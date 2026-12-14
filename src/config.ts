import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

/** How assistant tables become charts (`tui.autoGraph` equivalent for pi). */
export type AutoGraphMode = "off" | "text" | "image" | "smart";

export interface AutoGraphConfig {
	mode: AutoGraphMode;
	/** `provider/model-id` of the chat model that refines charts under `smart`. */
	model?: string;
	/** Most lines a text chart may occupy. */
	maxRows: number;
}

const DEFAULT_CONFIG: AutoGraphConfig = { mode: "text", maxRows: 36 };

export function configPath(): string {
	return path.join(os.homedir(), ".pi", "agent", "auto-graph.json");
}

export function parseMode(value: unknown): AutoGraphMode | undefined {
	return value === "off" || value === "text" || value === "image" || value === "smart" ? value : undefined;
}

/** Read `~/.pi/agent/auto-graph.json`; a missing or malformed file falls back to `text`. */
export function loadConfig(): AutoGraphConfig {
	try {
		const raw = JSON.parse(fs.readFileSync(configPath(), "utf8")) as Record<string, unknown>;
		const config: AutoGraphConfig = { ...DEFAULT_CONFIG };
		const mode = parseMode(raw.mode);
		if (mode) config.mode = mode;
		if (typeof raw.model === "string" && raw.model.trim()) config.model = raw.model.trim();
		if (typeof raw.maxRows === "number" && Number.isFinite(raw.maxRows)) {
			config.maxRows = Math.max(8, Math.min(120, Math.round(raw.maxRows)));
		}
		return config;
	} catch {
		return { ...DEFAULT_CONFIG };
	}
}

/** Persist `config` to `~/.pi/agent/auto-graph.json`. */
export function saveConfig(config: AutoGraphConfig): void {
	const file = configPath();
	fs.mkdirSync(path.dirname(file), { recursive: true });
	fs.writeFileSync(file, `${JSON.stringify(config, null, 2)}\n`, "utf8");
}
