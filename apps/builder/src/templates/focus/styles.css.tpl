/* Tokens only: the kit sets colour, type, radii and motion for light and dark. */
.focus { display: grid; gap: 14px; padding: 16px; max-width: 460px; margin: 0 auto; }
.clock, .notes { display: grid; gap: 10px; padding: 12px; border-radius: var(--r-xl); background: var(--raised); box-shadow: var(--card-shadow); }
.time { font-size: 44px; line-height: 1; font-weight: 650; letter-spacing: -.02em; text-align: center; padding: 8px 0 2px; }
.lengths, .row { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
.row, .row:hover, .row:active { padding: 0; background: none; }
.clock .row { justify-content: center; }
.lengths { justify-content: center; }
.chip { border: 0; cursor: default; }
.chip.on { background: var(--sel); box-shadow: inset 0 0 0 1px var(--hair3); }
.inp { height: auto; padding: 8px 10px; resize: vertical; font-family: inherit; }
.list { margin: 0; padding: 0; list-style: none; display: grid; gap: 4px; }
.list li { padding: 6px 8px; border-radius: var(--r-sm); background: var(--wash); }
.muted { color: var(--muted); margin: 0; }
