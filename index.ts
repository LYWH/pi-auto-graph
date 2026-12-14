/**
 * pi-auto-graph: charts drawn under numeric tables in pi's assistant replies.
 *
 * - `text` (default): a synchronous Markdown transformer appends a plain-text
 *   Unicode chart after each top-level table that earns one. Runs on every
 *   final assistant render (including replayed sessions and width changes).
 * - `image`: a turn-end hook stores the chart's SVG in a custom entry
 *   (`auto-graph-chart`), rendered as a rasterized image when
 *   `@resvg/resvg-js` is installed and as the text chart otherwise.
 * - `smart`: like `image`, after asking a chat model to refine the local guess.
 * - `off`: tables stay tables.
 *
 * Configuration lives in `~/.pi/agent/auto-graph.json` and can be changed with
 * `/auto-graph <off|text|image|smart> [--model provider/model]` or the
 * `--auto-graph <mode>` CLI flag.
 */
import { chartPayload, localChart, transformMarkdownCharts, wantsSmartChart } from "./src/charts";
import { Lru } from "./src/cache";
import { type AutoGraphConfig, loadConfig, parseMode, saveConfig } from "./src/config";
import { registerChartEntry } from "./src/entry";
import { refineChart } from "./src/smart";
import { extractTables } from "./src/tables";

interface MarkdownTransformContext {
	readonly messageType: string;
	readonly isStreaming: boolean;
	readonly availableWidth: number;
}

interface AssistantContentPart {
	readonly type?: string;
	readonly text?: string;
}

interface AssistantMessageView {
	readonly role?: string;
	readonly content?: readonly AssistantContentPart[];
}

interface TurnEndView {
	readonly message?: AssistantMessageView;
	readonly messageEntryId?: string;
}

interface PiUi {
	notify(message: string, type?: "info" | "warning" | "error"): void;
}

interface PiContext {
	readonly mode?: string;
	readonly model?: { readonly provider?: string; readonly id?: string };
	readonly modelRegistry: {
		find(provider: string, modelId: string): { readonly provider?: string; readonly id?: string } | undefined;
		complete(
			model: { readonly provider?: string; readonly id?: string },
			context: {
				readonly messages: readonly {
					readonly role: "user";
					readonly content: readonly { readonly type: "text"; readonly text: string }[];
					readonly timestamp: number;
				}[];
			},
			options?: { readonly signal?: AbortSignal },
		): Promise<{ readonly content?: readonly { readonly type?: string; readonly text?: string }[] }>;
	};
	readonly ui?: PiUi;
}

interface PiApi {
	registerFlag(name: string, options: { description?: string; type: "string" }): void;
	getFlag(name: string): boolean | string | undefined;
	registerCommand(
		name: string,
		options: { description: string; handler: (args: string, ctx: PiContext) => Promise<void> | void },
	): void;
	registerMarkdownTransformer(
		transformer: (markdown: string, context: MarkdownTransformContext) => string,
		options?: { messageTypes?: readonly string[] },
	): void;
	registerEntryRenderer(
		customType: string,
		renderer: (
			entry: { readonly customType: string; readonly data?: unknown },
			options: { readonly expanded: boolean },
			theme: { readonly colors?: Record<string, unknown>; readonly appearance?: unknown; fg(token: string, text: string): string },
		) => object | undefined,
	): void;
	appendEntry(customType: string, data?: unknown): void;
	on(event: "turn_end", handler: (event: TurnEndView, ctx: PiContext) => Promise<void> | void): void;
	on(event: "session_start", handler: (event: unknown, ctx: PiContext) => Promise<void> | void): void;
}

const ENTRY_TYPE = "auto-graph-chart";
const SEEN_LIMIT = 512;

function assistantText(message: AssistantMessageView | undefined): string {
	if (!message || message.role !== "assistant") return "";
	return (message.content ?? [])
		.filter(part => part.type === "text" && typeof part.text === "string")
		.map(part => part.text ?? "")
		.join("\n\n");
}

export default function piAutoGraph(pi: PiApi): void {
	const config: AutoGraphConfig = loadConfig();
	const cache = new Lru<string, string>(256);
	const seen = new Set<string>();

	pi.registerFlag("auto-graph", {
		description: "Charts under assistant tables: off, text, image or smart (overrides auto-graph.json)",
		type: "string",
	});

	pi.registerMarkdownTransformer(
		(markdown, context) => {
			if (config.mode !== "text") return markdown;
			if (context.isStreaming) return markdown;
			if (!markdown.includes("|")) return markdown;
			return transformMarkdownCharts(markdown, {
				width: context.availableWidth,
				maxRows: config.maxRows,
				cache,
			});
		},
		{ messageTypes: ["assistant"] },
	);

	registerChartEntry(pi);

	pi.on("session_start", (_event, _ctx) => {
		const flag = pi.getFlag("auto-graph");
		if (typeof flag === "string") {
			const mode = parseMode(flag);
			if (mode) config.mode = mode;
		}
	});

	pi.on("turn_end", async (event, ctx) => {
		if (config.mode !== "image" && config.mode !== "smart") return;
		if (ctx.mode && ctx.mode !== "tui") return;
		const message = event.message;
		if (!message || message.role !== "assistant") return;
		const text = assistantText(message);
		if (!text.includes("|")) return;
		const tables = extractTables(text);
		let index = 0;
		for (const table of tables) {
			index++;
			const chart = localChart(table);
			if (!chart) continue;
			const key = `${event.messageEntryId ?? ""}:${index}`;
			if (seen.has(key)) continue;
			seen.add(key);
			if (seen.size > SEEN_LIMIT) {
				const oldest = seen.values().next();
				if (!oldest.done) seen.delete(oldest.value);
			}
			let spec = chart.spec;
			if (config.mode === "smart" && wantsSmartChart(table)) {
				const refined = await refineChart(table, chart.analysis, chart.guess, ctx, {
					model: config.model,
					timeoutMs: 8000,
				});
				if (refined === null) continue;
				if (refined) spec = refined;
			}
			pi.appendEntry(ENTRY_TYPE, chartPayload(spec, table.raw, config.maxRows));
		}
	});

	pi.registerCommand("auto-graph", {
		description: "Charts under assistant tables: /auto-graph <off|text|image|smart> [--model provider/id]",
		handler: async (args, ctx) => {
			const tokens = args.trim().split(/\s+/).filter(Boolean);
			let modeArg: string | undefined;
			let modelArg: string | undefined;
			for (let index = 0; index < tokens.length; index++) {
				const token = tokens[index]!;
				if (token === "--model" || token === "-m") modelArg = tokens[++index];
				else if (!modeArg) modeArg = token;
				else if (!modelArg) modelArg = token;
			}
			let changed = false;
			if (modeArg !== undefined) {
				const mode = parseMode(modeArg);
				if (!mode) {
					ctx.ui?.notify(`auto-graph: unknown mode "${modeArg}" (expected off, text, image or smart)`, "warning");
					return;
				}
				config.mode = mode;
				changed = true;
			}
			if (modelArg !== undefined && modelArg.trim()) {
				config.model = modelArg.trim();
				changed = true;
			}
			if (changed) {
				saveConfig(config);
				cache.clear();
			}
			const summary = `auto-graph: ${config.mode}${config.model ? ` (judge ${config.model})` : ""}`;
			ctx.ui?.notify(changed ? `${summary} — saved to ~/.pi/agent/auto-graph.json` : summary, "info");
		},
	});
}
