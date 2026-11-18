// Colours written by hand in a stylesheet. A Mini app takes colour from the kit's tokens, so it follows light, dark and high contrast.

export interface HardColor { line: number; value: string; property: string }

/** Every `#hex`, `rgb()` or `hsl()` in a declaration value (never an `#id` selector), with the line it is on. */
export function hardcodedColors(css: string): HardColor[] {
  // Comments become spaces, keeping newlines, so the line numbers stay true.
  const text = css.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, " "));
  const out: HardColor[] = [];
  // Matches arrive in source order, so one forward walk over the newlines numbers every line (a rescan per colour is quadratic on a long sheet).
  let line = 1, newline = text.indexOf("\n");
  const lineAt = (offset: number) => { while (newline !== -1 && newline < offset) { line++; newline = text.indexOf("\n", newline + 1); } return line; };
  for (const d of text.matchAll(/([a-zA-Z-]+)\s*:\s*([^;{}]+)(?=[;}])/g)) {
    const value = d[2]!;
    const at = d.index! + d[0].length - value.length;
    for (const c of value.matchAll(/#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})(?![0-9a-zA-Z_-])|\b(?:rgb|rgba|hsl|hsla)\([^)]*\)/g)) {
      out.push({ line: lineAt(at + c.index!), value: c[0], property: d[1]!.toLowerCase() });
    }
  }
  return out;
}
