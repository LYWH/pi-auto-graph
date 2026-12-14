/**
 * Top-level GFM table extraction from assistant Markdown.
 *
 * Tables are found by a line scanner rather than a full Markdown lexer: the
 * extension only needs the cells and the exact source span of each top-level
 * table, and must leave fenced code, blockquotes and indented code untouched.
 */

/** One table found in Markdown. */
export interface TableBlock {
	readonly kind: "table";
	/** Header cells (raw Markdown of each cell). */
	readonly header: readonly string[];
	/** Body rows (raw Markdown of each cell). */
	readonly rows: readonly (readonly string[])[];
	/** Exact source lines of the table (header, delimiter row and body rows). */
	readonly raw: string;
}

/** A run of prose between tables. */
export interface TextBlock {
	readonly kind: "text";
	readonly text: string;
}

export type MarkdownSegment = TextBlock | TableBlock;

const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const FENCE_CLOSE = /^ {0,3}(`{3,}|~{3,})[ \t]*$/;
const DELIMITER_CELL = /^:?-+:?$/;
const INDENTED_OR_QUOTED = /^(?: {4}|\t| {0,3}>)/;

/** Split one GFM table row into trimmed cell sources; `|` inside backtick spans and `\|` stay in the cell. */
export function splitTableRow(line: string): string[] | null {
	let text = line.trim();
	if (!text.includes("|")) return null;
	if (text.startsWith("|")) text = text.slice(1);
	if (text.endsWith("|") && !text.endsWith("\\|")) text = text.slice(0, -1);
	const cells: string[] = [];
	let current = "";
	let inCode = false;
	let escaped = false;
	for (const ch of text) {
		if (escaped) {
			current += ch;
			escaped = false;
			continue;
		}
		if (ch === "\\") {
			current += ch;
			escaped = true;
			continue;
		}
		if (ch === "`") {
			inCode = !inCode;
			current += ch;
			continue;
		}
		if (ch === "|" && !inCode) {
			cells.push(current.trim());
			current = "";
			continue;
		}
		current += ch;
	}
	cells.push(current.trim());
	return cells;
}

/** Whether `line` is a GFM delimiter row for a table of `columns` columns. */
function isDelimiterRow(line: string, columns: number): boolean {
	const cells = splitTableRow(line);
	if (!cells || cells.length !== columns || !cells.every(cell => DELIMITER_CELL.test(cell.trim()))) return false;
	// A bare `---` is a horizontal rule; a one-column table needs an explicit pipe.
	return columns > 1 || line.includes("|");
}

/**
 * Split `markdown` into prose and top-level table segments. Joining the
 * segments' `text` / `raw` with `\n` reproduces the input byte for byte (line
 * endings as given).
 */
export function splitTables(markdown: string): MarkdownSegment[] {
	const lines = markdown.split("\n");
	const segments: MarkdownSegment[] = [];
	let prose: string[] = [];
	let fence: { readonly char: string; readonly length: number } | undefined;

	const flush = (): void => {
		if (prose.length === 0) return;
		segments.push({ kind: "text", text: prose.join("\n") });
		prose = [];
	};

	for (let i = 0; i < lines.length; i++) {
		const line = lines[i]!;
		const open = FENCE.exec(line);
		if (open) {
			const marker = open[1]!;
			if (!fence) fence = { char: marker[0]!, length: marker.length };
			else if (marker[0] === fence.char && marker.length >= fence.length && FENCE_CLOSE.test(line)) fence = undefined;
			prose.push(line);
			continue;
		}
		if (fence || INDENTED_OR_QUOTED.test(line)) {
			prose.push(line);
			continue;
		}
		if (line.includes("|") && i + 1 < lines.length) {
			const header = splitTableRow(line);
			if (header && header.length > 0 && isDelimiterRow(lines[i + 1]!, header.length)) {
				const rows: string[][] = [];
				let end = i + 2;
				while (end < lines.length) {
					const next = lines[end]!;
					if (next.trim() === "" || !next.includes("|") || INDENTED_OR_QUOTED.test(next) || FENCE.test(next)) break;
					const cells = splitTableRow(next);
					if (!cells) break;
					rows.push(cells);
					end++;
				}
				flush();
				segments.push({ kind: "table", header, rows, raw: lines.slice(i, end).join("\n") });
				i = end - 1;
				continue;
			}
		}
		prose.push(line);
	}
	flush();
	return segments;
}

/** Every top-level table in `markdown`, in order. */
export function extractTables(markdown: string): TableBlock[] {
	const out: TableBlock[] = [];
	for (const segment of splitTables(markdown)) if (segment.kind === "table") out.push(segment);
	return out;
}

/**
 * Rewrite `markdown`, replacing each table for which `replacement` returns a
 * string with that string. Unchanged tables stay byte-identical.
 */
export function transformTables(
	markdown: string,
	replacement: (table: TableBlock) => string | undefined,
): string {
	const segments = splitTables(markdown);
	let changed = false;
	const parts = segments.map(segment => {
		if (segment.kind === "text") return segment.text;
		const next = replacement(segment);
		if (next === undefined) return segment.raw;
		changed = true;
		return next;
	});
	return changed ? parts.join("\n") : markdown;
}
