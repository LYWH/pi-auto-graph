/**
 * Resolve the figure CSS tokens `chart-svg` emits (`var(--fg)`, `var(--c1)`, …)
 * against pi's resolved theme colors, so a rasterized chart follows the
 * terminal appearance. pi's `Theme.colors` holds `Color` objects (indexed,
 * rgb or oklch); `@earendil-works/pi-tui`'s `colorToHex` converts them.
 */

/** pi-tui's concrete color shapes, in the subset this module reads. */
export type ThemeColor =
	| string
	| { readonly kind: "indexed"; readonly index: number }
	| { readonly kind: "rgb"; readonly r: number; readonly g: number; readonly b: number }
	| { readonly kind: "oklch"; readonly l: number; readonly c: number; readonly h: number };

export type ColorToHex = (color: ThemeColor) => string;

export interface PaletteColors {
	readonly text: string;
	readonly muted: string;
	readonly border: string;
	readonly accent: string;
	readonly surface: string;
	readonly appearance?: "dark" | "light";
}

const SERIES_DARK = ["#58a6ff", "#f0883e", "#3fb950", "#bc8cff", "#ff7b72", "#39c5cf"];
const SERIES_LIGHT = ["#0969da", "#bc4c00", "#1a7f37", "#8250df", "#cf222e", "#0e7c86"];

/** CSS token name → concrete color. */
export function resolvePalette(colors: PaletteColors): Record<string, string> {
	const series = colors.appearance === "light" ? SERIES_LIGHT : SERIES_DARK;
	const cleared = (value: string, fallback: string) => (value && value !== "" ? value : fallback);
	const text = cleared(colors.text, "#1f2328");
	const muted = cleared(colors.muted, "#656d76");
	const border = cleared(colors.border, muted);
	const accent = cleared(colors.accent, "#0969da");
	const surface = cleared(colors.surface, "transparent");
	const palette: Record<string, string> = {
		fg: text,
		muted,
		border,
		accent,
		surface,
	};
	for (let index = 0; index < series.length; index++) palette[`c${index + 1}`] = series[index]!;
	return palette;
}

/** Replace every `var(--name)` in `svg` with its palette color (unknown tokens become `currentColor`). */
export function applyPalette(svg: string, palette: Readonly<Record<string, string>>): string {
	return svg.replace(/var\(--([a-z0-9-]+)\)/gi, (_match, name: string) => palette[name] ?? "currentColor");
}

/** Map pi's `Theme` instance to {@link PaletteColors}. */
export function paletteFromTheme(
	theme: { readonly colors?: Record<string, unknown>; readonly appearance?: unknown },
	toHex?: ColorToHex,
): PaletteColors {
	const colors = theme.colors ?? {};
	const pick = (key: string, fallback: string): string => {
		const value = colors[key];
		if (typeof value === "string" && value) return value;
		if (toHex && value && typeof value === "object") {
			try {
				const hex = toHex(value as ThemeColor);
				if (hex) return hex;
			} catch {
				// Fall through to the fallback color.
			}
		}
		return fallback;
	};
	return {
		text: pick("text", "#1f2328"),
		muted: pick("muted", "#656d76"),
		border: pick("border", pick("muted", "#656d76")),
		accent: pick("accent", "#0969da"),
		surface: pick("customMessageBg", pick("selectedBg", "transparent")),
		appearance: theme.appearance === "light" ? "light" : "dark",
	};
}
