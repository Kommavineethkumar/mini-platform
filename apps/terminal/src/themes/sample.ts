// What a theme's small terminal shows: a few lines as programs print them, each stretch in the colour it asks for. The same lines for
// every theme, so that only the colours differ; or the lines of the person's own terminal.
import type { Palette, Picture } from "../atwork/picture";
import { ANSI_KEYS, type ColorKey } from "./model";

export type Piece = readonly [key: ColorKey, text: string, mark?: "selected" | "cursor"];
export type Line = readonly Piece[];
export type SampleId = "tests" | "changes" | "files" | "yours";
export const SAMPLES: readonly { value: Exclude<SampleId, "yours">; label: string }[] = [
  { value: "tests", label: "Running tests" }, { value: "changes", label: "Changes to a file" }, { value: "files", label: "A list of files" },
];

const f = (text: string): Piece => ["foreground", text];
const quiet = (text: string): Piece => ["brightBlack", text];
const ask = (text: string): Line => [["blue", "~/shop"], ["magenta", " main "], ["green", "› "], f(text)];
const wait: Line = [["blue", "~/shop"], ["magenta", " main "], ["green", "› "], ["cursor", " ", "cursor"]];

export const LINES: Record<Exclude<SampleId, "yours">, readonly Line[]> = {
  tests: [
    ask("npm test"),
    [["green", "✓"], f(" adds an item to the cart "), quiet("12 ms")],
    [["green", "✓"], f(" keeps the cart after a reload "), quiet("31 ms")],
    [["red", "✗ rounds the total down"]],
    [quiet("  expected "), ["green", "12.40"], quiet(" but got "), ["red", "12.41"]],
    [quiet("  at "), ["cyan", "src/cart.ts:48"]],
    [["yellow", "1 failed"], f(", "), ["foreground", "24 passed", "selected"]],
    wait,
  ],
  changes: [
    ask("git diff"),
    [["brightWhite", "src/cart.ts"]],
    [["cyan", "@@ -46,3 +46,4 @@"], quiet(" total()")],
    [f("  const sum = add(items);")],
    [["red", "- return Math.floor(sum);"]],
    [["green", "+ const tax = "], ["brightGreen", "rate(country)"], ["green", ";"]],
    [["green", "+ return "], ["foreground", "round(sum + tax)", "selected"], ["green", ";"]],
    wait,
  ],
  files: [
    ask("ls -l"),
    [quiet("drwxr-xr-x  "), ["blue", "src"]],
    [quiet("drwxr-xr-x  "), ["blue", "tests"]],
    [quiet("-rwxr-xr-x  "), ["brightGreen", "build.sh"], quiet("     2.1 K")],
    [quiet("-rw-r--r--  "), ["foreground", "README.md", "selected"], quiet("    4.8 K")],
    [quiet("-rw-r--r--  "), ["yellow", "prices.csv"], quiet("  310 K")],
    [quiet("lrwxr-xr-x  "), ["cyan", "latest"], quiet(" → "), ["magenta", "v2.4"]],
    wait,
  ],
};

/** The colours by name in place of colours, so that one picture of the terminal can be drawn in any theme. */
export const NAMED: Palette = Object.fromEntries(ANSI_KEYS.map((k) => [k, `var(--tp-${k})`]));
const ROWS = 8;
/** The last lines on the person's own screen, as lines of a sample. Null when there is nothing on it to look at. */
export function yours(p: Picture | null): readonly Line[] | null {
  if (!p) return null;
  const from = Math.max(0, p.lines.length - ROWS), lines = p.lines.slice(from);
  if (lines.filter((l) => l.trim()).length < 2) return null;
  return lines.map((text, i) => {
    const out: Piece[] = [];
    let at = 0;
    for (const ink of p.inks?.[from + i] ?? []) {
      const key = ANSI_KEYS.find((k) => NAMED[k] === ink.color);
      if (!key) continue; // a colour of the program's own, which no theme changes
      if (ink.from > at) out.push(["foreground", text.slice(at, ink.from)]);
      out.push([key, text.slice(ink.from, ink.to)]);
      at = ink.to;
    }
    if (at < text.length) out.push(["foreground", text.slice(at)]);
    return out;
  });
}
