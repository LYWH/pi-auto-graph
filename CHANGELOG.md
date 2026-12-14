# Changelog

## [0.1.0]

- Added `text` mode: charts drawn as plain Unicode text after assistant tables through a synchronous Markdown transformer.
- Added `image` mode: durable `auto-graph-chart` entries rasterized with optional `@resvg/resvg-js` and shown through pi-tui's `Image`, with a text fallback.
- Added `smart` mode: a chat model refines the local chart choice, validated against the table.
- Added `/auto-graph` command, `--auto-graph` flag, and `~/.pi/agent/auto-graph.json` configuration.
