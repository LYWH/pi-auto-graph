/** Optional `smart` mode: let a chat model refine a table's local chart plan. */
import * as fs from "node:fs";
import {
	buildChart,
	type ChartKind,
	type ChartPlan,
	type ChartSpec,
	worthCharting,
} from "./auto-graph/chart-plan";
import type { TableAnalysis } from "./auto-graph/table-data";
import type { TableBlock } from "./tables";

const KINDS: readonly ChartKind[] = [
	"bar",
	"paired",
	"grouped",
	"stacked",
	"line",
	"calendar",
	"heatmap",
	"multiples",
	"scorecard",
	"share",
	"treemap",
	"diverging",
	"scatter",
	"change",
	"progress",
	"timeline",
	"waterfall",
	"dots",
	"range",
	"slope",
	"butterfly",
	"bullet",
	"ladder",
	"histogram",
	"stat",
	"sankey",
];

/** Minimal view of a chat model returned by pi's model registry. */
export interface JudgeModel {
	readonly provider?: string;
	readonly id?: string;
}

/** One JSON value in a model reply. */
export type JudgeValue = string | number | boolean | null | readonly JudgeValue[] | { readonly [key: string]: JudgeValue };

/** The JSON object a smart judge replies with. */
export interface JudgePick {
	readonly [key: string]: JudgeValue | undefined;
}

interface ModelReply {
	readonly content?: readonly { readonly type?: string; readonly text?: string }[];
}

interface ModelRequestContext {
	readonly messages: readonly {
		readonly role: "user";
		readonly content: readonly { readonly type: "text"; readonly text: string }[];
		readonly timestamp: number;
	}[];
}

/** Minimal view of pi's `ExtensionContext` used for a model call. */
export interface ModelContext {
	readonly model?: JudgeModel;
	readonly modelRegistry: {
		find(provider: string, modelId: string): JudgeModel | undefined;
		complete(
			model: JudgeModel,
			context: ModelRequestContext,
			options?: { readonly signal?: AbortSignal },
		): Promise<ModelReply>;
	};
}

const JUDGE_PROMPT = loadPrompt();

function loadPrompt(): string {
	try {
		return fs.readFileSync(new URL("./prompts/smart-judge.md", import.meta.url), "utf8");
	} catch {
		return "";
	}
}

function resolveModel(ctx: ModelContext, selector: string | undefined): JudgeModel | undefined {
	if (selector) {
		const slash = selector.indexOf("/");
		if (slash > 0) {
			const model = ctx.modelRegistry.find(selector.slice(0, slash), selector.slice(slash + 1));
			if (model) return model;
		}
	}
	return ctx.model;
}

function columnName(analysis: TableAnalysis, index: number): string {
	const column = analysis.columns[index];
	return column ? column.header : `column ${index}`;
}

function describeGuess(analysis: TableAnalysis, guess: ChartPlan): string {
	const label = guess.label === undefined ? "none" : `"${columnName(analysis, guess.label)}"`;
	const series = guess.series.map(index => `"${columnName(analysis, index)}"`).join(", ");
	return `kind=${guess.kind}, label=${label}, series=[${series}]`;
}

function describeColumns(analysis: TableAnalysis): string {
	return analysis.columns
		.map(
			column =>
				`- "${column.header}" (${column.role}${column.dim ? `, ${column.dim}` : ""}${column.unit ? `, ${column.unit}` : ""})`,
		)
		.join("\n");
}

function isJudgeValue(value: unknown): value is JudgeValue {
	if (value === null) return true;
	const kind = typeof value;
	if (kind === "string" || kind === "number" || kind === "boolean") return true;
	if (Array.isArray(value)) return value.every(isJudgeValue);
	if (kind === "object") return Object.values(value as Record<string, unknown>).every(isJudgeValue);
	return false;
}

/** Extract the JSON object from a model reply that may fence or surround it with prose. */
export function parseJudgeReply(text: string): JudgePick | undefined {
	const trimmed = text.trim();
	const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
	const candidate = fenced ? fenced[1]! : trimmed;
	const start = candidate.indexOf("{");
	const end = candidate.lastIndexOf("}");
	if (start < 0 || end <= start) return undefined;
	let parsed: unknown;
	try {
		parsed = JSON.parse(candidate.slice(start, end + 1));
	} catch {
		return undefined;
	}
	if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return undefined;
	if (!isJudgeValue(parsed)) return undefined;
	return parsed as JudgePick;
}

/** Validate a model's pick against the table and turn it into a plan; undefined when unusable. */
export function planFromPick(analysis: TableAnalysis, guess: ChartPlan, pick: JudgePick | undefined): ChartPlan | undefined {
	if (!pick) return undefined;
	if (pick.skip === true) return undefined;
	const kind =
		typeof pick.kind === "string" && (KINDS as readonly string[]).includes(pick.kind) ? (pick.kind as ChartKind) : guess.kind;
	const headerIndex = (value: JudgeValue | undefined): number | undefined => {
		if (typeof value !== "string") return undefined;
		return analysis.columns.find(column => column.header === value)?.index;
	};
	const label = pick.label === null ? undefined : headerIndex(pick.label) ?? guess.label;
	let series: number[] | undefined;
	if (Array.isArray(pick.series)) {
		const picked = pick.series.map(header => {
			if (typeof header !== "string") return undefined;
			const column = analysis.columns.find(entry => entry.header === header);
			return column && column.role === "measure" ? column.index : undefined;
		});
		if (picked.length > 0 && picked.every((index): index is number => index !== undefined)) series = picked;
	}
	series ??= [...guess.series];
	// Keep the local plan's meaning fields only when the kind stays; a new kind starts from a clean plan.
	const base: ChartPlan = kind === guess.kind ? { ...guess, kind, label, series } : { kind, label, series, transpose: false };
	const title = typeof pick.title === "string" && pick.title.trim() ? pick.title.trim() : guess.title;
	return title ? { ...base, title } : base;
}

/** Ask the configured chat model to refine `table`'s local chart. */
export async function refineChart(
	table: TableBlock,
	analysis: TableAnalysis,
	guess: ChartPlan,
	ctx: ModelContext,
	options: { readonly model?: string; readonly timeoutMs?: number } = {},
): Promise<ChartSpec | null | undefined> {
	const model = resolveModel(ctx, options.model);
	if (!model) return undefined;
	const prompt = JUDGE_PROMPT.replace("{{table}}", table.raw)
		.replace("{{columns}}", describeColumns(analysis))
		.replace("{{guess}}", describeGuess(analysis, guess));
	const timeout = AbortSignal.timeout(options.timeoutMs ?? 8000);
	let reply: ModelReply;
	try {
		reply = await ctx.modelRegistry.complete(
			model,
			{ messages: [{ role: "user", content: [{ type: "text", text: prompt }], timestamp: Date.now() }] },
			{ signal: timeout },
		);
	} catch {
		return undefined;
	}
	const content = reply.content ?? [];
	const text = content
		.filter(part => part.type === "text" && typeof part.text === "string")
		.map(part => part.text ?? "")
		.join("\n");
	const pick = parseJudgeReply(text);
	if (pick === undefined) return undefined;
	if (pick.skip === true) return null;
	const plan = planFromPick(analysis, guess, pick);
	if (!plan || plan.series.length === 0) return undefined;
	const spec = buildChart(analysis, plan);
	if (!spec || !worthCharting(spec)) return undefined;
	return spec;
}
