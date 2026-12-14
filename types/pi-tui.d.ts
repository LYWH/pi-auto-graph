/**
 * Local type surface of the host-provided `@earendil-works/pi-tui` for this
 * standalone pi package (pi maps the real module at runtime; the repository
 * checkout does not install it).
 */
declare module "@earendil-works/pi-tui" {
	export type Color =
		| string
		| { readonly kind: "indexed"; readonly index: number }
		| { readonly kind: "rgb"; readonly r: number; readonly g: number; readonly b: number }
		| { readonly kind: "oklch"; readonly l: number; readonly c: number; readonly h: number };

	export function colorToHex(color: Color): string;

	export class Box {
		constructor(paddingX?: number, paddingY?: number, bgFn?: (text: string) => string);
		addChild(child: unknown): void;
		clear(): void;
	}

	export class Text {
		constructor(text?: string, paddingX?: number, paddingY?: number, customBgFn?: (text: string) => string);
	}

	export class Image {
		constructor(
			base64Data: string,
			mimeType: string,
			theme: { fallbackColor: (text: string) => string },
			options?: { maxWidthCells?: number; maxHeightCells?: number },
		);
	}
}
