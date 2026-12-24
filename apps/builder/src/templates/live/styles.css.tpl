/* Tokens only: the kit sets colour, type, radii and motion for light and dark. */
.pulse { display: grid; gap: 14px; padding: 16px; max-width: 460px; margin: 0 auto; }
.add, .card { display: grid; gap: 10px; padding: 12px; border-radius: var(--r-xl); background: var(--raised); box-shadow: var(--card-shadow); }
.row { display: flex; gap: 8px; align-items: center; }
.row, .row:hover, .row:active { padding: 0; background: none; }
.row .inp { flex: 1; min-width: 0; }
.list { margin: 0; padding: 0; list-style: none; display: grid; gap: 4px; }
.item { display: flex; gap: 8px; align-items: center; padding: 6px 8px; border-radius: var(--r-sm); background: var(--wash); }
.item.done span { color: var(--muted); text-decoration: line-through; }
.muted { color: var(--muted); margin: 0; }
