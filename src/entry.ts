/**
 * Custom entry rendering for rich charts: `auto-graph-chart` entries store the
 * token-colored SVG of a chart; the renderer paints it with the current pi
 * theme, rasterizes it to PNG when `@resvg/resvg-js` is installed, and shows
 * it through pi-tui's `Image`. Without the rasterizer (or on terminals
 * without an image protocol) the plain-text chart stored beside it is shown.
 */
import { Buffer } from "node:buffer";
import { createRequire } from "node:module";
import { Box, Image, Text, colorToHex } from "@earendil-works/pi-tui";
import type { ChartEntryPayload } from "./charts";
import { Lru } from "./cache";
import { applyPalette, paletteFromTheme, resolvePalette } from "./palette";

interface ResvgRender {
	asPng(): Uint8Array;
}

interface ResvgInstance {
	render(): ResvgRender;
}

type ResvgConstructor = new (svg: string, options?: Record<string, unknown>) => ResvgInstance;

/** Theme surface the entry renderer reads (pi's `Theme` satisfies it). */
export interface EntryRenderTheme {
	readonly colors?: Record<string, unknown>;
	readonly appearance?: unknown;
	fg(token: string, text: string): string;
}

/** The slice of `ExtensionAPI` this module registers with. */
export interface EntryRegistrar {
	registerEntryRenderer(
		customType: string,
		renderer: (
			entry: { readonly customType: string; readonly data?: unknown },
			options: { readonly expanded: boolean },
			theme: EntryRenderTheme,
		) => object | undefined,
	): void;
}

/** Directory pi's terminal renderer shows a rasterized chart in, in cells. */
const MAX_WIDTH_CELLS = 76;
const MAX_HEIGHT_CELLS = 28;
const PNG_CACHE_LIMIT = 48;

function loadResvg(): ResvgConstructor | undefined {
	try {
		const require = createRequire(import.meta.url);
		const mod = require("@resvg/resvg-js") as { Resvg?: ResvgConstructor };
		return mod.Resvg;
	} catch {
		return undefined;
	}
}

const Resvg = loadResvg();
const pngCache = new Lru<string, { readonly base64: string }>(PNG_CACHE_LIMIT);

/** FNV-1a hash, for the PNG cache key (the whole SVG is too large to keep as a key). */
function hash(text: string): string {
	let value = 0x811c9dc5;
	for (let index = 0; index < text.length; index++) {
		value ^= text.charCodeAt(index);
		value = Math.imul(value, 0x01000193);
	}
	return (value >>> 0).toString(36);
}

/** Whether the optional rasterizer is available in this install. */
export function hasRasterizer(): boolean {
	return Resvg !== undefined;
}

/** Rasterize a token-colored SVG with `palette` to base64 PNG; undefined when no rasterizer or failure. */
export function rasterizeSvg(
	svg: string,
	palette: Readonly<Record<string, string>>,
): { readonly base64: string } | undefined {
	if (!Resvg) return undefined;
	const key = `${hash(svg)}:${hash(Object.values(palette).join("|"))}`;
	const cached = pngCache.get(key);
	if (cached) return cached;
	try {
		const painted = applyPalette(svg, palette);
		const image = new Resvg(painted, {
			fitTo: { mode: "width", value: 1440 },
			font: { loadSystemFonts: true },
		});
		const png = image.render().asPng();
		const rendered = { base64: Buffer.from(png).toString("base64") };
		pngCache.set(key, rendered);
		return rendered;
	} catch {
		return undefined;
	}
}

/** Register the `auto-graph-chart` entry renderer on `pi`. */
export function registerChartEntry(pi: EntryRegistrar): void {
	pi.registerEntryRenderer("auto-graph-chart", (entry, _options, theme) => {
		const data = entry.data as Partial<ChartEntryPayload> | undefined;
		if (!data) return undefined;
		const box = new Box(0, 1);
		if (typeof data.svg === "string" && data.svg) {
			const palette = resolvePalette(paletteFromTheme(theme, colorToHex));
			const png = rasterizeSvg(data.svg, palette);
			if (png) {
				box.addChild(
					new Image(
						png.base64,
						"image/png",
						{ fallbackColor: (text: string) => theme.fg("muted", text) },
						{ maxWidthCells: MAX_WIDTH_CELLS, maxHeightCells: MAX_HEIGHT_CELLS },
					),
				);
				return box;
			}
		}
		if (typeof data.text === "string" && data.text.trim()) {
			box.addChild(new Text(data.text, 0, 0));
			return box;
		}
		return undefined;
	});
}
