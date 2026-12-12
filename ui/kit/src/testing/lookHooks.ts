// Test helpers for the look hooks (docs/superpowers/plans/2026-12-11-theme-format-2.md, K1b). Not exported from index.ts, not part of the package.
// The kit never imports @mini/sdk, so the variable names are written out by hand; the adoption checker asserts they equal the
// `variable` column of LOOK_SLOTS.

/** The 41 `--c-*` variables of spec 2.1 without the `--c-` prefix, in table order. */
export const LOOK_VARIABLES: readonly string[] = [
  "tab-sel-c",
  "seg-c",
  "seg-r",
  "thumb-c",
  "thumb-r",
  "thumb-sh",
  "row-r",
  "row-hov-c",
  "row-sel-c",
  "row-sel-ink-c",
  "row-sel-tile-c",
  "row-sel-badge-c",
  "tile-c",
  "tile-r",
  "tile-sh",
  "tilea-c",
  "tilea-sh",
  "badge-c",
  "badge-r",
  "chip-c",
  "chip-r",
  "chip-sh",
  "chip-glyph-c",
  "btn-c",
  "btn-r",
  "btn-sh",
  "btn-hov-sh",
  "field-r",
  "field-sh",
  "field-hov-sh",
  "card-c",
  "card-r",
  "card-sh",
  "group-c",
  "group-r",
  "group-sh",
  "label-wt",
  "pop-c",
  "pop-r",
  "pop-sh",
  "dlg-r",
];

/** The index of the `)` or `}` that closes the bracket opened just before `from`, skipping quoted strings; -1 when it never closes. */
export function closeAt(s: string, from: number, open: string, close: string): number {
  let depth = 1;
  let quote = "";
  for (let i = from; i < s.length; i++) {
    const c = s[i];
    if (quote) { if (c === "\\") i++; else if (c === quote) quote = ""; continue; }
    if (c === '"' || c === "'") quote = c;
    else if (c === open) depth++;
    else if (c === close && --depth === 0) return i;
  }
  return -1;
}

/** Replace each `var(--c-NAME, FALLBACK)` with FALLBACK (balanced parentheses; the fallback may hold commas and `var(...)`). */
export function stripHooks(css: string): string {
  const head = /var\(--c-[a-z0-9-]+\s*,\s*/g;
  let out = "";
  let last = 0;
  for (let m = head.exec(css); m; m = head.exec(css)) {
    const bodyStart = m.index + m[0].length;
    const end = closeAt(css, bodyStart, "(", ")");
    if (end < 0) break;
    out += css.slice(last, m.index) + stripHooks(css.slice(bodyStart, end).trim());
    last = end + 1;
    head.lastIndex = last;
  }
  return out + css.slice(last);
}

const GATE_SOURCE = /@media not \(\(forced-colors:\s*active\)\s*or\s*\(prefers-contrast:\s*more\)\)\s*\{/g;

/** Delete each gated `@media not ((forced-colors: active) or (prefers-contrast: more)){...}` block that holds `data-look`. */
export function dropGated(css: string): string {
  const GATE = new RegExp(GATE_SOURCE.source, "g");
  let out = "";
  let last = 0;
  for (let m = GATE.exec(css); m; m = GATE.exec(css)) {
    const end = closeAt(css, m.index + m[0].length, "{", "}");
    if (end < 0) break;
    if (css.slice(m.index, end).includes("data-look")) {
      out += css.slice(last, m.index);
      last = end + 1;
    }
    GATE.lastIndex = end + 1;
  }
  return out + css.slice(last);
}
