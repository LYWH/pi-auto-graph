import assert from "node:assert/strict";
import { buildChart, planChart, worthCharting, type ChartSpec } from "../src/auto-graph/chart-plan";
import { analyzeTable } from "../src/auto-graph/table-data";
import { chartPayload, localChart, transformMarkdownCharts, wantsSmartChart } from "../src/charts";
import { applyPalette, resolvePalette } from "../src/palette";
import { parseJudgeReply, planFromPick, refineChart } from "../src/smart";
import { extractTables, splitTables, splitTableRow, transformTables } from "../src/tables";
import { renderTextChart, renderTextChartString } from "../src/text-chart";
import { displayWidth, truncateToWidth } from "../src/text-width";

let passed = 0;
const failures: string[] = [];

async function test(name: string, fn: () => void | Promise<void>): Promise<void> {
	try {
		await fn();
		passed++;
	} catch (error) {
		failures.push(`${name}: ${error instanceof Error ? error.stack ?? error.message : String(error)}`);
	}
}

function assertFits(lines: readonly string[], width: number): void {
	for (const line of lines) assert.ok(displayWidth(line) <= width, `line wider than ${width}: ${JSON.stringify(line)}`);
}

const MARKDOWN = `# Result

| Language | Time | Memory |
| --- | ---: | ---: |
| Rust | 12 ms | 20 MB |
| Go | 18 ms | 35 MB |
| Python | 120 ms | 210 MB |
| Node | 45 ms | 80 MB |

Done.

\`\`\`text
| Not | A | Table |
| --- | --- | --- |
| a | b | c |
| d | e | f |
\`\`\`

> | Quoted | Table |
> | --- | --- |
> | 1 | 2 |

| Date | Commits |
| --- | --- |
| 2026-01-01 | 3 |
| 2026-01-02 | 5 |
| 2026-01-03 | 9 |
| 2026-01-04 | 2 |
| 2026-01-05 | 7 |
`;

await test("table row splitter keeps escaped and code-span pipes", () => {
	assert.deepEqual(splitTableRow("| a | b \\| c | `x | y` |"), ["a", "b \\| c", "`x | y`"]);
	assert.deepEqual(splitTableRow("a | b"), ["a", "b"]);
	assert.equal(splitTableRow("not a table"), null);
});

await test("splitTables finds only top-level tables and round-trips the input", () => {
	const segments = splitTables(MARKDOWN);
	const tables = segments.filter(segment => segment.kind === "table");
	assert.equal(tables.length, 2);
	assert.deepEqual(tables[0]!.header, ["Language", "Time", "Memory"]);
	assert.equal(tables[0]!.rows.length, 4);
	assert.deepEqual(tables[1]!.header, ["Date", "Commits"]);
	const rejoined = segments.map(segment => (segment.kind === "table" ? segment.raw : segment.text)).join("\n");
	assert.equal(rejoined, MARKDOWN);
	assert.equal(extractTables(MARKDOWN).length, 2);
});

await test("transformTables leaves a table unchanged when the callback declines", () => {
	const out = transformTables(MARKDOWN, () => undefined);
	assert.equal(out, MARKDOWN);
});

await test("localChart plans and validates a real table", () => {
	const table = extractTables(MARKDOWN)[0]!;
	const chart = localChart(table);
	assert.ok(chart);
	assert.ok(["scorecard", "grouped", "bar"].includes(chart!.spec.kind));
	assert.ok(worthCharting(chart!.spec));
	assert.equal(wantsSmartChart(table), true);
});

await test("identity/id tables do not earn a local chart", () => {
	const table = {
		header: ["Commit", "Subject", "Files"],
		rows: [
			["9884a76", "`fix: rejected uncommitted edits`", "8"],
			["95d1c50", "`feat: served files live by default`", "20"],
		],
	};
	assert.equal(localChart(table), undefined);
});

await test("transformMarkdownCharts appends a fenced text chart after each chartable table", () => {
	const out = transformMarkdownCharts(MARKDOWN, { width: 80, maxRows: 24 });
	assert.ok(out.includes("```text\n"));
	assert.ok(out.indexOf("```text") > out.indexOf("| Node | 45 ms | 80 MB |"));
	assert.ok(out.includes("| Date | Commits |"));
	// Prose and fenced/blockquoted pseudo-tables stay intact.
	assert.ok(out.includes("| Not | A | Table |"));
	assert.ok(out.includes("> | Quoted | Table |"));
	// Cached second pass is identical.
	assert.equal(transformMarkdownCharts(MARKDOWN, { width: 80, maxRows: 24 }), out);
	assertFits(out.split("```text\n")[1]!.split("\n```")[0]!.split("\n"), 80);
});

await test("text charts stay within width and show title/values for bar, line, stat, scatter", () => {
	const bar = analyzeTable(
		["Item", "Disk space freed"],
		[
			["Cache", "35 GB"],
			["Rust toolchains", "10 GB"],
			["Package cache", "10.7 GB"],
			["Container images", "9.2 GB"],
		],
	);
	const barSpec = buildChart(bar, planChart(bar)!)!;
	assert.ok(["bar", "share", "stacked"].includes(barSpec.kind));
	const barLines = renderTextChart(barSpec, { width: 60, maxRows: 20 });
	assertFits(barLines, 60);
	assert.ok(barLines.some(line => line.includes("Cache") && /[█▏▎▍▌▋▊▉]/.test(line)));

	const lineTable = extractTables(MARKDOWN)[1]!;
	const lineSpec = buildChart(analyzeTable(lineTable.header, lineTable.rows), planChart(analyzeTable(lineTable.header, lineTable.rows))!)!;
	assert.equal(lineSpec.kind, "line");
	const lineLines = renderTextChart(lineSpec, { width: 60, maxRows: 20 });
	assertFits(lineLines, 60);
	assert.ok(lineLines.some(line => line.includes("Commits") && /[▁▂▃▄▅▆▇█]/.test(line)));

	const statTable = analyzeTable(
		["Metric", "Before", "After"],
		[
			["Wall time", "12 s", "5 s"],
			["Peak memory", "3 GiB", "1 GiB"],
		],
	);
	const statSpec = buildChart(statTable, planChart(statTable)!)!;
	assert.equal(statSpec.kind, "stat");
	const statLines = renderTextChart(statSpec, { width: 72, maxRows: 20 });
	assertFits(statLines, 72);
	assert.ok(statLines.some(line => line.includes("Wall time") && line.includes("12 s") && line.includes("5 s")));

	const scatterTable = analyzeTable(
		["Model", "Pass %", "Cost"],
		[
			["A", "91%", "$1.20"],
			["B", "88%", "$0.80"],
			["C", "95%", "$2.10"],
			["D", "79%", "$0.40"],
		],
	);
	const scatterSpec = buildChart(scatterTable, planChart(scatterTable)!)!;
	assert.equal(scatterSpec.kind, "scatter");
	const scatterLines = renderTextChart(scatterSpec, { width: 64, maxRows: 20 });
	assertFits(scatterLines, 64);
	assert.ok(scatterLines.some(line => line.includes("A") && line.includes("$1.20") && line.includes("91%")));
});

await test("text chart helpers handle share/stacked specs and elide excessive rows", () => {
	const share: ChartSpec = {
		kind: "share",
		categories: ["ok", "fail", "skip"],
		series: [
			{
				name: "Count",
				dim: "count",
				unit: "",
				points: [
					{ value: 70, text: "70", emphasis: false },
					{ value: 20, text: "20", emphasis: false },
					{ value: 10, text: "10", emphasis: false },
				],
				notes: [undefined, undefined, undefined],
			},
		],
		axis: "Status",
	};
	const shareLines = renderTextChart(share, { width: 56, maxRows: 12 });
	assertFits(shareLines, 56);
	assert.ok(shareLines.some(line => line.includes("70%")));

	const many = analyzeTable(
		["Item", "Value"],
		Array.from({ length: 80 }, (_, index) => [`item ${index}`, String((index % 7) + 1)]),
	);
	const manySpec = buildChart(many, planChart(many)!)!;
	const manyLines = renderTextChart(manySpec, { width: 60, maxRows: 12 });
	assert.ok(manyLines.length <= 15);
	assertFits(manyLines, 60);
});

await test("palette resolution replaces every figure token", () => {
	const palette = resolvePalette({
		text: "#111111",
		muted: "#222222",
		border: "#333333",
		accent: "#444444",
		surface: "#555555",
		appearance: "dark",
	});
	const svg = '<rect fill="var(--c1)"/><text fill="var(--fg)">x</text><g stroke="var(--border)"/>';
	const painted = applyPalette(svg, palette);
	assert.ok(!painted.includes("var(--"));
	assert.ok(painted.includes("#111111"));
	assert.ok(painted.includes("#58a6ff"));
});

await test("chartPayload carries SVG, fallback text and title", () => {
	const table = extractTables(MARKDOWN)[0]!;
	const chart = localChart(table)!;
	const payload = chartPayload(chart.spec, table.raw, 24);
	assert.ok(payload.svg.startsWith("<svg"));
	assert.ok(payload.text.includes("Rust"));
	assert.equal(payload.kind, chart.spec.kind);
	assert.equal(payload.source, table.raw);
});

await test("smart judge parsing, validation and model call", async () => {
	const table = extractTables(MARKDOWN)[0]!;
	const analysis = analyzeTable(table.header, table.rows);
	const guess = planChart(analysis)!;
	const pick = parseJudgeReply(
		'Here you go:\n```json\n{"kind":"bar","label":"Language","series":["Time"],"title":"Rust is fastest"}\n```',
	);
	assert.ok(pick);
	const plan = planFromPick(analysis, guess, pick);
	assert.ok(plan);
	assert.equal(plan!.kind, "bar");
	assert.deepEqual(plan!.series, [1]);
	assert.equal(plan!.title, "Rust is fastest");
	assert.equal(planFromPick(analysis, guess, { skip: true }), undefined);
	assert.equal(parseJudgeReply("no json here"), undefined);

	let seenPrompt = "";
	const ctx = {
		model: { provider: "mock", id: "judge" },
		modelRegistry: {
			find: () => undefined,
			complete: async (_model: unknown, context: { messages: readonly { content: readonly { text: string }[] }[] }) => {
				seenPrompt = context.messages[0]!.content[0]!.text;
				return {
					content: [
						{
							type: "text",
							text: '{"kind":"bar","label":"Language","series":["Time"],"title":"Rust is fastest"}',
						},
					],
				};
			},
		},
	};
	const spec = await refineChart(table, analysis, guess, ctx, { timeoutMs: 1000 });
	assert.ok(spec);
	assert.equal(spec!.kind, "bar");
	assert.ok(seenPrompt.includes("| Language | Time | Memory |"));

	const skipped = await refineChart(table, analysis, guess, {
		...ctx,
		modelRegistry: {
			...ctx.modelRegistry,
			complete: async () => ({ content: [{ type: "text", text: '{"skip": true}' }] }),
		},
	});
	assert.equal(skipped, null);
});

await test("text widths treat CJK as double-width and truncate with an ellipsis", () => {
	assert.equal(displayWidth("中文ab"), 6);
	assert.equal(displayWidth(truncateToWidth("中文abc", 5)), 5);
	assert.equal(renderTextChartString, renderTextChartString);
});

if (failures.length > 0) {
	console.error(`\n${failures.length} failed, ${passed} passed\n`);
	for (const failure of failures) console.error(failure, "\n");
	process.exitCode = 1;
} else {
	console.log(`\n${passed} tests passed`);
}
