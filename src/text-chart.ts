/**
 * Plain-text rendering of a {@link ChartSpec} for pi's Markdown transcript.
 * pi-tui's Markdown draws text only (no images or SVG), so the inline path
 * renders charts with Unicode blocks and box-drawing characters. The output is
 * deterministic, theme-free and width-bounded.
 */
import type { ChartPoint, ChartSeries, ChartSpec } from "./auto-graph/chart-plan";
import { displayWidth, padEndWidth, padStartWidth, truncateToWidth } from "./text-width";

export interface TextChartOptions {
	/** Available terminal columns (fenced block contents are inset by pi's Markdown). */
	readonly width: number;
	/** Most lines the chart may occupy; overflowing categories are elided. */
	readonly maxRows?: number;
}

const FULL = "█";
const PARTIAL = ["", "▏", "▎", "▍", "▌", "▋", "▊", "▉"];
const SPARK = ["▁", "▂", "▃", "▄", "▅", "▆", "▇", "█"];
const SHADES = ["░", "▒", "▓", "█"];
const DEFAULT_MAX_ROWS = 36;

/** A horizontal bar `0..width` representing `value` of `max`. */
function bar(value: number, max: number, width: number): string {
	if (!(value > 0) || !(max > 0) || width <= 0) return "";
	const cells = Math.min(width, (value / max) * width);
	let full = Math.floor(cells);
	let frac = Math.floor((cells - full) * 8);
	if (frac >= 8) {
		full++;
		frac = 0;
	}
	if (full >= width) return FULL.repeat(width);
	const out = FULL.repeat(full) + (PARTIAL[frac] ?? "");
	return out || "▏";
}

/** A bar from `low` to `high` positioned on a `min..max` track (for range/ladder charts). */
function rangeBar(low: number, high: number, min: number, max: number, width: number): string {
	if (width <= 0 || !(max > min)) return "";
	const clamp = (v: number) => Math.max(0, Math.min(1, (v - min) / (max - min)));
	const start = Math.round(clamp(low) * width);
	const end = Math.max(start + 1, Math.round(clamp(high) * width));
	return " ".repeat(Math.min(start, width - 1)) + FULL.repeat(Math.max(1, Math.min(width - start, end - start)));
}

/** A signed bar centred on zero: negative values grow left, positive values right. */
function signedBar(value: number, maxAbs: number, width: number): string {
	const half = Math.max(1, Math.floor(width / 2));
	const len = maxAbs > 0 ? Math.min(half, Math.max(value === 0 ? 0 : 1, Math.round((Math.abs(value) / maxAbs) * half))) : 0;
	const left = value < 0 ? " ".repeat(half - len) + FULL.repeat(len) : " ".repeat(half);
	const right = value > 0 ? FULL.repeat(len) + " ".repeat(half - len) : " ".repeat(half);
	return `${left}│${right}`;
}

/** Sparkline for finite values; non-finite entries become gaps. */
function sparkline(values: readonly number[]): string {
	const finite = values.filter(Number.isFinite);
	if (finite.length === 0) return "";
	let min = Math.min(...finite);
	let max = Math.max(...finite);
	const flat = min === max;
	if (flat) min = max - 1;
	let out = "";
	for (const value of values) {
		if (!Number.isFinite(value)) {
			out += "·";
			continue;
		}
		const level = flat ? 3 : Math.round(((value - min) / (max - min)) * 7);
		out += SPARK[Math.max(0, Math.min(7, level))];
	}
	return out;
}

/** Downsample values to at most `width` points, keeping each bucket's maximum. */
function fitSpark(values: readonly number[], width: number): number[] {
	if (values.length <= width) return [...values];
	const out: number[] = [];
	for (let i = 0; i < width; i++) {
		const start = Math.floor((i * values.length) / width);
		const end = Math.max(start + 1, Math.floor(((i + 1) * values.length) / width));
		const bucket = values.slice(start, end).filter(Number.isFinite);
		out.push(bucket.length ? Math.max(...bucket) : Number.NaN);
	}
	return out;
}

/** Point text as the table wrote it, else the formatted value. */
function pointText(point: ChartPoint | null, fallback = "—"): string {
	if (!point) return fallback;
	return point.text || String(point.value);
}

function seriesPointText(series: ChartSeries, at: number): string {
	const point = series.points[at];
	if (point) return point.text || String(point.value);
	return series.notes[at] ?? "—";
}

function statusMark(status: string | undefined): string {
	switch (status) {
		case "good":
			return "✓";
		case "warn":
			return "!";
		case "bad":
			return "✗";
		case "pending":
			return "…";
		default:
			return "";
	}
}

function isLogWorthy(values: readonly number[]): boolean {
	const positive = values.filter(value => value > 0);
	if (positive.length < 2) return false;
	const min = Math.min(...positive);
	const max = Math.max(...positive);
	return min > 0 && max / min >= 100;
}

/** Title, subtitle and caption frame shared by all renderings. */
function frame(spec: ChartSpec, width: number, body: string[], maxRows: number): string[] {
	const lines: string[] = [];
	if (spec.title) lines.push(truncateToWidth(spec.title, width));
	if (spec.subtitle) lines.push(truncateToWidth(spec.subtitle, width));
	if (lines.length) lines.push("");
	const room = Math.max(4, maxRows - lines.length);
	if (body.length > room) {
		body = [...body.slice(0, room - 1), "…"];
	}
	lines.push(...body);
	if (spec.caption) {
		lines.push("");
		lines.push(truncateToWidth(spec.caption, width));
	}
	return lines;
}

/** Display labels: group headers plus member names when groups are present. */
interface DisplayRow {
	readonly index: number;
	readonly label: string;
	readonly group: string | undefined;
	readonly firstOfGroup: boolean;
}

function displayRows(spec: ChartSpec): DisplayRow[] {
	if (!spec.groups || spec.groups.length === 0) {
		return spec.categories.map((label, index) => ({ index, label, group: undefined, firstOfGroup: false }));
	}
	const rows: DisplayRow[] = [];
	let at = 0;
	for (const group of spec.groups) {
		for (let i = 0; i < group.members.length && at < spec.categories.length; i++, at++) {
			const member = group.members[i] || spec.categories[at] || "";
			rows.push({ index: at, label: member, group: group.name || undefined, firstOfGroup: i === 0 && !!group.name });
		}
	}
	while (at < spec.categories.length) {
		rows.push({ index: at, label: spec.categories[at]!, group: undefined, firstOfGroup: false });
		at++;
	}
	return rows;
}

/** Sparkline rendering for `line` and `calendar`: compact even with many x values. */
function renderSpark(spec: ChartSpec, width: number, maxRows: number): string[] {
	const body: string[] = [];
	const nameWidth = Math.min(
		18,
		Math.max(4, ...spec.series.map(series => displayWidth(series.name))),
	);
	const chartWidth = Math.max(8, width - nameWidth - 24);
	for (const series of spec.series) {
		const raw = spec.categories.map((_, at) => {
			const point = series.points[at];
			return point && Number.isFinite(point.value) ? point.value : Number.NaN;
		});
		const values = fitSpark(raw, chartWidth);
		const finite = raw.filter(Number.isFinite);
		const first = finite[0];
		const last = finite[finite.length - 1];
		let edge = "";
		if (first !== undefined && last !== undefined) edge = `${formatEdge(first)} → ${formatEdge(last)}`;
		if (spec.kind === "calendar" && spec.calendar) {
			edge = `total ${formatEdge(spec.calendar.total)} · peak ${formatEdge(spec.calendar.peak ?? 0)}`;
		}
		body.push(`${padEndWidth(truncateToWidth(series.name, nameWidth), nameWidth)} ${sparkline(values)} ${edge}`.trimEnd());
	}
	const firstCategory = spec.categories[0];
	const lastCategory = spec.categories[spec.categories.length - 1];
	if (firstCategory && lastCategory && spec.categories.length > 1) {
		const span = `${firstCategory} → ${lastCategory}`;
		body.push(truncateToWidth(span, width));
	}
	return frame(spec, width, body, maxRows);
}

function formatEdge(value: number): string {
	const magnitude = Math.abs(value);
	if (magnitude >= 1e6) return `${Number((value / 1e6).toFixed(2))}M`;
	if (magnitude >= 1e4) return `${Number((value / 1e3).toFixed(1))}k`;
	if (Number.isInteger(value)) return String(value);
	return String(Number(value.toFixed(3)));
}

/** `stat` rendering: one line per metric across the categories (usually Before → After). */
function renderStat(spec: ChartSpec, width: number, maxRows: number): string[] {
	const body: string[] = [];
	const nameWidth = Math.min(22, Math.max(6, ...spec.series.map(series => displayWidth(series.name))));
	for (const series of spec.series) {
		const cells = spec.categories.map((category, at) => {
			const point = series.points[at];
			return `${category} ${pointText(point ?? null)}`;
		});
		const line = `${padEndWidth(truncateToWidth(series.name, nameWidth), nameWidth)}  ${cells.join("  →  ")}`;
		body.push(truncateToWidth(line, width));
	}
	return frame(spec, width, body, maxRows);
}

/** Cell matrix for `heatmap` and `scorecard`, with per-column mini bars and shading. */
function renderMatrix(spec: ChartSpec, width: number, maxRows: number): string[] {
	const body: string[] = [];
	const rows = displayRows(spec);
	const labelWidth = Math.min(22, Math.max(6, ...rows.map(row => displayWidth(row.label))));
	const seriesCount = spec.series.length;
	const textWidth = 7;
	const barWidth = Math.max(3, Math.min(6, Math.floor((width - labelWidth - 3 - seriesCount * (textWidth + 1)) / seriesCount)));
	const cellWidth = textWidth + 1 + barWidth;
	const globalValues = spec.series.flatMap(series =>
		series.points.flatMap(point => (point && Number.isFinite(point.value) ? [Math.abs(point.value)] : [])),
	);
	const globalMax = Math.max(0, ...globalValues);
	const columnMax = spec.series.map(series =>
		Math.max(
			0,
			...series.points.flatMap(point => (point && Number.isFinite(point.value) ? [Math.abs(point.value)] : [])),
		),
	);
	const header = `${" ".repeat(labelWidth)}  ${spec.series
		.map(series => padEndWidth(truncateToWidth(series.name, cellWidth), cellWidth))
		.join(" ")}`.trimEnd();
	body.push(truncateToWidth(header, width));
	body.push(truncateToWidth(`${"─".repeat(labelWidth)}──${spec.series.map(() => "─".repeat(cellWidth)).join(" ")}`, width));
	for (const row of rows) {
		if (row.firstOfGroup && row.group) body.push(truncateToWidth(row.group, width));
		const label = `${row.group ? "  " : ""}${row.label}`;
		const cells = spec.series.map((series, seriesIndex) => {
			const point = series.points[row.index];
			const text = padEndWidth(truncateToWidth(pointText(point ?? null), textWidth), textWidth);
			let max = globalMax;
			if (spec.kind === "scorecard" || spec.shading === "series") max = columnMax[seriesIndex] ?? globalMax;
			else if (spec.shading === "row") {
				max = Math.max(
					0,
					...spec.series.flatMap(entry => {
						const p = entry.points[row.index];
						return p && Number.isFinite(p.value) ? [Math.abs(p.value)] : [];
					}),
				);
			}
			const value = point && Number.isFinite(point.value) ? Math.abs(point.value) : 0;
			const mini = (max > 0 ? bar(value, max, barWidth) : "").padEnd(barWidth, " ");
			return `${text} ${mini}`.trimEnd().padEnd(cellWidth, " ");
		});
		body.push(truncateToWidth(`${padEndWidth(truncateToWidth(label, labelWidth), labelWidth)}  ${cells.join(" ")}`.trimEnd(), width));
	}
	return frame(spec, width, body, maxRows);
}

/** `share`, `treemap` and one-level `stacked` charts: parts of one whole. */
function renderParts(spec: ChartSpec, width: number, maxRows: number): string[] {
	const body: string[] = [];
	const labelWidth = Math.min(
		24,
		Math.max(6, ...spec.categories.map(label => displayWidth(label)), ...spec.series.map(series => displayWidth(series.name))),
	);
	const barWidth = Math.max(8, Math.min(32, width - labelWidth - 18));
	if (spec.series.length === 1 || spec.kind === "share" || spec.kind === "treemap") {
		const series = spec.series[0]!;
		const total = series.points.reduce((sum, point) => sum + Math.max(0, point?.value ?? 0), 0);
		for (let at = 0; at < spec.categories.length; at++) {
			const point = series.points[at];
			const value = point && Number.isFinite(point.value) ? point.value : 0;
			const share = total > 0 ? (100 * value) / total : 0;
			const row = `${padEndWidth(truncateToWidth(spec.categories[at]!, labelWidth), labelWidth)}  ${bar(
				value,
				total,
				barWidth,
			).padEnd(barWidth, " ")} ${padStartWidth(pointText(point ?? null), 8)} ${share.toFixed(0).padStart(3)}%`;
			body.push(truncateToWidth(row, width));
		}
	} else {
		// Stacked bars: one block per category, a line per part with its share of the row's total.
		for (let at = 0; at < spec.categories.length; at++) {
			const points = spec.series.map(series => series.points[at] ?? null);
			const rowTotal = points.reduce((sum, point) => sum + (point && Number.isFinite(point.value) ? Math.max(0, point.value) : 0), 0);
			const wholePoint = spec.whole?.points[at];
			const totalText = wholePoint ? wholePoint.text : rowTotal > 0 ? formatEdge(rowTotal) : "";
			body.push(truncateToWidth(`${spec.categories[at]}${totalText ? ` (${totalText})` : ""}`, width));
			for (let seriesIndex = 0; seriesIndex < spec.series.length; seriesIndex++) {
				const series = spec.series[seriesIndex]!;
				const point = points[seriesIndex];
				const value = point && Number.isFinite(point.value) ? point.value : 0;
				const share = rowTotal > 0 ? (100 * value) / rowTotal : 0;
				const partLabel = `${"  "}${padEndWidth(truncateToWidth(series.name, labelWidth - 2), labelWidth - 2)}`;
				body.push(
					truncateToWidth(
						`${partLabel}  ${bar(share, 100, barWidth).padEnd(barWidth, " ")} ${share.toFixed(0).padStart(3)}% ${pointText(point)}`,
						width,
					),
				);
			}
		}
	}
	return frame(spec, width, body, maxRows);
}

/** `scatter`: one row per category showing its x and y values, with a y bar. */
function renderScatter(spec: ChartSpec, width: number, maxRows: number): string[] {
	const body: string[] = [];
	const series = spec.series[0];
	if (!series) return frame(spec, width, body, maxRows);
	const labelWidth = Math.min(22, Math.max(6, ...spec.categories.map(label => displayWidth(label))));
	const xTexts = spec.x?.texts ?? spec.categories.map(() => "");
	const xWidth = Math.max(4, ...xTexts.map(text => displayWidth(text)));
	const yTexts = spec.categories.map((_, at) => seriesPointText(series, at));
	const yWidth = Math.max(4, ...yTexts.map(text => displayWidth(text)));
	const barWidth = Math.max(6, Math.min(30, width - labelWidth - xWidth - yWidth - 8));
	const max = Math.max(0, ...series.points.flatMap(point => (point && Number.isFinite(point.value) ? [point.value] : [])));
	const heading = `x = ${spec.x?.name ?? "—"}, y = ${series.name}`;
	body.push(truncateToWidth(heading, width));
	for (let at = 0; at < spec.categories.length; at++) {
		const point = series.points[at];
		const value = point && Number.isFinite(point.value) ? point.value : 0;
		const row = `${padEndWidth(truncateToWidth(spec.categories[at]!, labelWidth), labelWidth)}  ${padStartWidth(
			truncateToWidth(xTexts[at] ?? "", xWidth),
			xWidth,
		)}  ${bar(value, max, barWidth).padEnd(barWidth, " ")} ${padStartWidth(yTexts[at]!, yWidth)}`;
		body.push(truncateToWidth(row, width));
	}
	return frame(spec, width, body, maxRows);
}

/** `multiples`: each series gets its own axis and block. */
function renderMultiples(spec: ChartSpec, width: number, maxRows: number): string[] {
	const body: string[] = [];
	const rows = displayRows(spec);
	const labelWidth = Math.min(22, Math.max(6, ...rows.map(row => displayWidth(row.label))));
	const barWidth = Math.max(6, Math.min(40, width - labelWidth - 12));
	for (const series of spec.series) {
		const max = Math.max(
			0,
			...series.points.flatMap(point => (point && Number.isFinite(point.value) ? [Math.abs(point.value)] : [])),
		);
		body.push(truncateToWidth(series.name, width));
		for (const row of rows) {
			const point = series.points[row.index];
			const value = point && Number.isFinite(point.value) ? point.value : 0;
			const text = seriesPointText(series, row.index);
			body.push(
				truncateToWidth(
					`  ${padEndWidth(truncateToWidth(row.label, labelWidth), labelWidth)}  ${bar(Math.abs(value), max, barWidth).padEnd(
						barWidth,
						" ",
					)} ${text}`,
					width,
				),
			);
		}
		body.push("");
	}
	if (body[body.length - 1] === "") body.pop();
	return frame(spec, width, body, maxRows);
}

/** `sankey`: source → target flows, sized by their amount. */
function renderSankey(spec: ChartSpec, width: number, maxRows: number): string[] {
	const body: string[] = [];
	const sankey = spec.sankey;
	if (!sankey) return frame(spec, width, body, maxRows);
	const max = Math.max(0, ...sankey.flows.map(flow => flow.point.value));
	const flowTexts = sankey.flows.map(flow => `${sankey.sources[flow.source]?.name ?? "?"} → ${sankey.targets[flow.target]?.name ?? "?"}`);
	const labelWidth = Math.min(30, Math.max(6, ...flowTexts.map(text => displayWidth(text))));
	const barWidth = Math.max(6, Math.min(28, width - labelWidth - 12));
	for (let i = 0; i < sankey.flows.length; i++) {
		const flow = sankey.flows[i]!;
		const row = `${padEndWidth(truncateToWidth(flowTexts[i]!, labelWidth), labelWidth)}  ${bar(flow.point.value, max, barWidth).padEnd(
			barWidth,
			" ",
		)} ${pointText(flow.point)}`;
		body.push(truncateToWidth(row, width));
	}
	body.push(`total ${pointText(sankey.total)}`);
	return frame(spec, width, body, maxRows);
}

/** Bar-like kinds: `bar`, `grouped`, `paired`, `dots`, `range`, `ladder`, `slope`, `bullet`, `progress`, `diverging`, `change`, `butterfly`, `waterfall`, `histogram`, `timeline`. */
function renderBars(spec: ChartSpec, width: number, maxRows: number): string[] {
	const body: string[] = [];
	const rows = displayRows(spec);
	const series = spec.series;
	const multi = series.length > 1;
	const labelWidth = Math.min(26, Math.max(6, ...rows.map(row => displayWidth(row.label))));
	const nameWidth = multi
		? Math.min(14, Math.max(4, ...series.map(entry => displayWidth(entry.name))))
		: 0;
	const values = series.flatMap(entry =>
		entry.points.flatMap(point => {
			if (!point || !Number.isFinite(point.value)) return [];
			const out = [point.value];
			if (spec.kind === "range" || spec.kind === "ladder") {
				if (point.upper !== undefined && Number.isFinite(point.upper)) out.push(point.upper);
			}
			return out;
		}),
	);
	const anyNegative = values.some(value => value < 0);
	const signed = spec.kind === "diverging" || (anyNegative && spec.kind !== "change");
	const change = spec.kind === "change";
	const log = !signed && !change && isLogWorthy(values);
	const ranged = spec.kind === "range" || spec.kind === "ladder";
	const min = ranged ? Math.min(...values) : Math.min(0, ...values);
	const max = ranged ? Math.max(...values) : Math.max(0, ...values);
	const maxAbs = Math.max(0, ...values.map(value => Math.abs(value)));
	const valueTexts = rows.flatMap(row =>
		series.map(entry => (entry.points[row.index] ? seriesPointText(entry, row.index) : entry.notes[row.index] ?? "—")),
	);
	const valueWidth = Math.min(16, Math.max(3, ...valueTexts.map(text => displayWidth(text))));
	const barWidth = Math.max(
		6,
		Math.min(40, width - labelWidth - (multi ? nameWidth + 1 : 0) - valueWidth - 4),
	);
	const axisNote = log ? " (log scale)" : "";
	const headerParts = [`${spec.axis}${axisNote}`];
	if (multi) headerParts.push(series.map(entry => entry.name).join(" · "));
	if (spec.kind === "change" && spec.baseline) headerParts.push(`vs ${spec.baseline}`);
	body.push(truncateToWidth(headerParts.join(" — "), width));

	let renderedLines = 1;
	const limit = Math.max(4, maxRows - 1);
	const push = (line: string): boolean => {
		if (renderedLines >= limit) return false;
		body.push(truncateToWidth(line, width));
		renderedLines++;
		return true;
	};

	const project = (value: number): number => {
		if (change) {
			// Factors of change around 1×: plot log2 offsets so 2× and 0.5× read as equal gaps.
			return Math.log2(Math.max(value, Number.MIN_VALUE));
		}
		if (log) return Math.max(0, Math.log10(Math.max(value, Number.MIN_VALUE)));
		return value;
	};
	const base = 0;
	const projectedValues = values.map(project);
	const projectedAbs = Math.max(0, ...projectedValues.map(value => Math.abs(value)));

	for (const row of rows) {
		if (row.firstOfGroup && row.group) {
			if (!push(row.group)) break;
		}
		const indent = row.group ? "  " : "";
		const label = truncateToWidth(`${indent}${row.label}`, labelWidth);
		for (let seriesIndex = 0; seriesIndex < series.length; seriesIndex++) {
			const entry = series[seriesIndex]!;
			const point = entry.points[row.index];
			const value = point && Number.isFinite(point.value) ? point.value : Number.NaN;
			const text = point ? seriesPointText(entry, row.index) : entry.notes[row.index] ?? "—";
			const displayName = multi ? padEndWidth(truncateToWidth(entry.name, nameWidth), nameWidth) : "";
			let mark: string;
			if (!Number.isFinite(value)) {
				mark = " ".repeat(barWidth);
			} else if (spec.kind === "range" || spec.kind === "ladder") {
				const low = value;
				const high = point?.upper !== undefined && Number.isFinite(point.upper) ? point.upper : value;
				mark = rangeBar(Math.min(low, high), Math.max(low, high), min, max, barWidth).padEnd(barWidth, " ");
			} else if (signed || change) {
				const projected = project(value);
				mark = signedBar(projected, projectedAbs > 0 ? projectedAbs : 1, barWidth);
			} else if (log) {
				mark = bar(project(value) - base, Math.max(1e-9, Math.log10(Math.max(max, 1))), barWidth).padEnd(barWidth, " ");
			} else if (spec.kind === "progress") {
				mark = bar(value, 100, barWidth).padEnd(barWidth, " ");
			} else {
				mark = bar(value, Math.max(max, 1e-9), barWidth).padEnd(barWidth, " ");
			}
			const labelCell = seriesIndex === 0 ? padEndWidth(label, labelWidth) : " ".repeat(labelWidth);
			const nameCell = multi ? ` ${displayName}` : "";
			const suffix = spec.kind === "bullet" && spec.targets?.[row.index] ? ` / ${spec.targets[row.index]!.text}` : "";
			const line = `${labelCell}${nameCell} ${mark} ${padStartWidth(text + suffix, valueWidth + (suffix ? suffix.length : 0))}`;
			if (!push(line)) break;
		}
		if (renderedLines >= limit) {
			if (row.index < rows[rows.length - 1]!.index) body.push("…");
			break;
		}
	}
	return frame(spec, width, body, maxRows + 2);
}

/** The plain-text chart for `spec`, `width` columns wide. */
export function renderTextChart(spec: ChartSpec, options: TextChartOptions): string[] {
	const width = Math.max(24, Math.floor(options.width) || 72);
	const maxRows = Math.max(6, Math.floor(options.maxRows ?? DEFAULT_MAX_ROWS));
	switch (spec.kind) {
		case "line":
		case "calendar":
			return renderSpark(spec, width, maxRows);
		case "stat":
			if (spec.transposed) return renderStat(spec, width, maxRows);
			return renderBars(spec, width, maxRows);
		case "heatmap":
		case "scorecard":
			return renderMatrix(spec, width, maxRows);
		case "stacked":
		case "share":
		case "treemap":
			return renderParts(spec, width, maxRows);
		case "scatter":
			return renderScatter(spec, width, maxRows);
		case "multiples":
			return renderMultiples(spec, width, maxRows);
		case "sankey":
			return renderSankey(spec, width, maxRows);
		default:
			return renderBars(spec, width, maxRows);
	}
}

/** Convenience: the text chart joined with newlines. */
export function renderTextChartString(spec: ChartSpec, options: TextChartOptions): string {
	return renderTextChart(spec, options).join("\n");
}
