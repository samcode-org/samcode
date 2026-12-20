---
"@samcode-code/tui": patch
---

New logo and accessible brand colours in the TUI. The welcome box draws the `{ ■ }` symbol in brand green next to the `SamCode` wordmark in the text colour (3 rows instead of 4, no amber), and the header shows `{■} samcode`. Replies are marked with a green `■` instead of the amber `✦`. Every text colour in `samcode-dark` and `samcode-light` now reaches WCAG AA (4.5:1) on the background and panels: lighter subtle text, comments and danger in dark; a lighter panel, darker amber, warning, subtle text and comments in light. Markdown headings use the text colour, and light-mode success has its own green (`#116329`), so "passed" is no longer the brand colour.
