/** Shared local pipeline: Markdown table cells → analysis → plan → ChartSpec and rendered outputs. */
import { buildChart, type ChartPlan, type ChartSpec, planChart, shouldJudge, worthCharting } from "./auto-graph/chart-plan";
import { renderChartSvg } from "./auto-graph/chart-svg";
import { analyzeTable, type TableAnalysis } from "./auto-graph/table-data";
import { Lru } from "./cache";
import { renderTextChartString } from "./text-chart";
import { type TableBlock, extractTables, transformTables } from "./tables";

/** A table's parsed analysis, local guess and validated spec. */
export interface LocalChart {
	readonly analysis: TableAnalysis;
	readonly guess: ChartPlan;
	readonly spec: ChartSpec;
}

/** The local chart for one table block, or undefined when no chart is worth drawing. */
export function localChart(table: Pick<TableBlock, "header" | "rows">): LocalChart | undefined {
	const analysis = analyzeTable(table.header, table.rows);
	const guess = planChart(analysis);
	if (!guess) return undefined;
	const spec = buildChart(analysis, guess);
	if (!spec || !worthCharting(spec)) return undefined;
	return { analysis, guess, spec };
}

/** Chart payload stored in a custom entry and rendered by the extension's entry renderer. */
export interface ChartEntryPayload {
	readonly svg: string;
	readonly text: string;
	readonly title?: string;
	readonly kind: string;
	readonly source: string;
}

/** Build the durable entry payload for `spec` (`text` is the rasterizer-free fallback). */
export function chartPayload(spec: ChartSpec, source: string, maxRows: number): ChartEntryPayload {
	return {
		svg: renderChartSvg(spec),
		text: renderTextChartString(spec, { width: 76, maxRows }),
		title: spec.title,
		kind: spec.kind,
		source,
	};
}

export interface TextChartTransformOptions {
	readonly width: number;
	readonly maxRows: number;
	/** Cache shared across calls (LRU keyed by width bucket + table source). */
	readonly cache?: Lru<string, string>;
}

const textCache = new Lru<string, string>(256);

function widthBucket(width: number): number {
	return Math.max(40, Math.min(120, Math.round(width / 8) * 8));
}

/** Append a plain-text chart after each top-level table that earns one. */
export function transformMarkdownCharts(markdown: string, options: TextChartTransformOptions): string {
	if (!markdown.includes("|")) return markdown;
	const cache = options.cache ?? textCache;
	const width = widthBucket(options.width);
	return transformTables(markdown, table => {
		const key = `${width}:${table.raw}`;
		const cached = cache.get(key);
		if (cached !== undefined) return cached;
		const chart = localChart(table);
		if (!chart) return undefined;
		const body = renderTextChartString(chart.spec, { width, maxRows: options.maxRows });
		if (!body.trim()) return undefined;
		const rendered = `${table.raw}\n\n\`\`\`text\n${body}\n\`\`\``;
		cache.set(key, rendered);
		return rendered;
	});
}

/** Tables of one assistant text block that the local planner would chart. */
export function chartTables(markdown: string): { table: TableBlock; chart: LocalChart }[] {
	const out: { table: TableBlock; chart: LocalChart }[] = [];
	for (const table of extractTables(markdown)) {
		const chart = localChart(table);
		if (chart) out.push({ table, chart });
	}
	return out;
}

/** Whether a table should be offered to the smart judge (multi-series or ambiguous tables). */
export function wantsSmartChart(table: Pick<TableBlock, "header" | "rows">): boolean {
	const analysis = analyzeTable(table.header, table.rows);
	const guess = planChart(analysis);
	return shouldJudge(analysis, guess);
}
