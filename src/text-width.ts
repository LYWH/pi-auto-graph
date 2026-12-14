/** Terminal column width of one code point, in the plain-text charts the extension prints. */
function charWidth(code: number): number {
	if (code === 0) return 0;
	// Combining marks and variation selectors take no cell.
	if ((code >= 0x0300 && code <= 0x036f) || (code >= 0x200b && code <= 0x200f) || code === 0xfe0f) return 0;
	// CJK, Hangul, fullwidth forms, emoji and other wide code points.
	if (
		(code >= 0x1100 && code <= 0x115f) ||
		(code >= 0x2e80 && code <= 0xa4cf) ||
		(code >= 0xac00 && code <= 0xd7a3) ||
		(code >= 0xf900 && code <= 0xfaff) ||
		(code >= 0xfe10 && code <= 0xfe6f) ||
		(code >= 0xff00 && code <= 0xff60) ||
		(code >= 0xffe0 && code <= 0xffe6) ||
		(code >= 0x1f300 && code <= 0x1f64f) ||
		(code >= 0x1f900 && code <= 0x1f9ff) ||
		(code >= 0x20000 && code <= 0x3fffd)
	)
		return 2;
	return 1;
}

/** Visible terminal columns of `text` (ANSI escapes are not expected in generated charts). */
export function displayWidth(text: string): number {
	let width = 0;
	for (const ch of text) width += charWidth(ch.codePointAt(0) ?? 0);
	return width;
}

/** `text` clipped with an ellipsis to fit `width` columns. */
export function truncateToWidth(text: string, width: number): string {
	if (width <= 0) return "";
	if (displayWidth(text) <= width) return text;
	if (width === 1) return "…";
	let out = "";
	let used = 0;
	const limit = width - 1;
	for (const ch of text) {
		const w = charWidth(ch.codePointAt(0) ?? 0);
		if (used + w > limit) break;
		out += ch;
		used += w;
	}
	return `${out}…`;
}

/** `text` padded on the right with spaces to `width` columns (never cut). */
export function padEndWidth(text: string, width: number): string {
	const used = displayWidth(text);
	return used >= width ? text : text + " ".repeat(width - used);
}

/** `text` padded on the left with spaces to `width` columns (never cut). */
export function padStartWidth(text: string, width: number): string {
	const used = displayWidth(text);
	return used >= width ? text : " ".repeat(width - used) + text;
}
