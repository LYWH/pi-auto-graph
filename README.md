# pi-auto-graph

Charts under numeric tables in pi assistant replies.

The chart planning and SVG rendering core is vendored from oh-my-pi's
`tui.autoGraph` feature (`packages/coding-agent/src/auto-graph/`); this package
adapts it to **pi's extension API** (`@earendil-works/pi-coding-agent`), where:

- assistant Markdown can only be changed through a **synchronous, string →
  string** `registerMarkdownTransformer`, and pi's Markdown renderer draws text
  only (no images or SVG);
- durable rich output has to go through `pi.appendEntry()` +
  `pi.registerEntryRenderer()` as a **separate custom entry** block.

So the package ships three modes:

| Mode | How it draws | When it runs |
| --- | --- | --- |
| `text` (default) | A plain-text Unicode chart appended after the table inside the assistant Markdown | Final assistant render, synchronously, cached |
| `image` | A custom `auto-graph-chart` entry; rendered as a PNG via `@resvg/resvg-js` when installed, otherwise the text chart | On `turn_end`, after the assistant turn's content |
| `smart` | Like `image`, after asking a chat model to refine the local chart choice | On `turn_end`, waits up to 8s for the model |
| `off` | Tables stay tables | — |

## Install

Try without saving:

```bash
pi -e ./extensions/pi-auto-graph
```

Install as a local package (from the repository root):

```bash
pi install ./extensions/pi-auto-graph
```

Enable image rendering (optional; `text` and `smart` data paths work without it):

```bash
cd extensions/pi-auto-graph
npm install            # pulls the optional @resvg/resvg-js rasterizer
```

`smart` uses the session model unless a judge model is configured.

## Configure

Configuration is stored in `~/.pi/agent/auto-graph.json`:

```json
{
  "mode": "text",
  "model": "provider/model-id",
  "maxRows": 36
}
```

- `mode`: `off`, `text`, `image` or `smart`.
- `model`: optional `provider/model-id` used by `smart`; defaults to the session model.
- `maxRows`: most lines a chart may occupy (8–120, default 36).

From inside pi:

```text
/auto-graph                         # show the current mode
/auto-graph image                   # switch mode and save
/auto-graph smart --model provider/model-id
/auto-graph off
```

Or pass `--auto-graph <mode>` on the pi command line; it overrides the config
file for that run.

## How it works

- `src/auto-graph/` — vendored omp core: `analyzeTable`, `planChart`,
  `buildChart`, `worthCharting`, `renderChartSvg` (zero dependencies beyond
  each other). Only change from upstream: the Infinity walk uses typed property
  access instead of `Reflect.get`.
- `src/tables.ts` — top-level GFM table scanner: preserves source spans, skips
  fenced code, blockquotes and indented code.
- `src/text-chart.ts` — plain-text renderer for the `ChartSpec` kinds
  (bars/multi-series, matrix/heatmap/scorecard, parts/share/stacked, sparkline
  for line/calendar, scatter, stat, multiples, sankey).
- `src/charts.ts` — shared local pipeline and LRU cache (keyed by width bucket
  + table source).
- `src/palette.ts` — resolves `chart-svg`'s `var(--fg)`, `var(--c1)`… tokens
  from pi's theme colors (via `colorToHex`).
- `src/entry.ts` — `auto-graph-chart` entry renderer: SVG → PNG through the
  optional rasterizer, shown with pi-tui's `Image`; falls back to the text
  chart.
- `src/smart.ts` — optional model judge: one chat completion with a JSON answer
  validated against the table and `buildChart`.
- `src/config.ts` — `~/.pi/agent/auto-graph.json` loader/saver.
- `index.ts` — extension wiring: transformer, config command/flag, `turn_end`
  entry appender.

## Known limits (from pi's extension API)

- pi's Markdown cannot render images or SVG, so **`text` is the only inline
  mode**; charts are plain Unicode text.
- `image`/`smart` charts are **custom entries appended after the assistant
  turn** (and its tool cards), not nodes under each table. A reply with several
  tables gets several entries in order.
- `registerMarkdownTransformer` is synchronous, so `smart` cannot refine inline
  text charts; `smart` always uses the entry path.
- Mode changes apply to new renders/turns; existing replayed messages keep
  whatever the transformer/entries give them after a redraw or restart.
- Only interactive mode; print/RPC/ACP are untouched (the transformer and entry
  renderers are interactive-only, and `turn_end` skips non-TUI contexts).
- `smart` awaits the model in `turn_end` (8s timeout) when a table looks worth
  judging; a slow model delays the next step.

## Tests

Run the self-contained assertions (no host packages needed):

```bash
# with bun
bun test/selftest.ts

# without bun, using pi's bundled jiti
node ~/.pi/agent/npm/node_modules/jiti/lib/jiti-cli.mjs test/selftest.ts
```
