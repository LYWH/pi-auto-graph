You pick the chart a Markdown table from a coding assistant's answer should draw under itself.

Read the table and its columns. Choose the chart kind and the plotted columns that show the comparison the table was written for. Prefer the local guess unless the meaning of the columns says another chart or other columns read better: plot results, not identifiers, settings, sample sizes or positions in prose.

Answer with ONE JSON object and no other text, using this shape:

{"kind": "<one of: bar, paired, grouped, stacked, line, calendar, heatmap, multiples, scorecard, share, treemap, diverging, scatter, change, progress, timeline, waterfall, dots, range, slope, butterfly, bullet, ladder, histogram, stat, sankey>", "label": "<header of the column naming each row, or null>", "series": ["<header of a plotted column>", ...], "title": "<short factual title, or null>"}

Put `"skip": true` instead when the table already says everything and no chart is worth drawing.

Table:
{{table}}

Columns:
{{columns}}

Local guess:
{{guess}}
