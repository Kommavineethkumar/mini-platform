// The kit's fixed scales (type size, line height, weight, radius, spacing, border width, opacity, duration), read
// from tokens.css itself: every scale token is declared exactly once in :root, each scale climbs strictly, and nothing
// that tokens.css declared before the scales were added has changed.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const here = dirname(fileURLToPath(import.meta.url));
const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "");
const code = strip(readFileSync(join(here, "tokens.css"), "utf8"));

/** Every `--name: value;` in the text, in source order. */
function declarations(text: string): [string, string][] {
  return [...text.matchAll(/(--[\w-]+)\s*:\s*([^;}]+)[;}]/g)].map((m) => [m[1]!, m[2]!.trim()]);
}
/** The bodies of every rule whose selector is exactly `:root` (braces balanced). */
function rootBodies(): string[] {
  const out: string[] = [];
  for (const m of code.matchAll(/^:root \{/gm)) {
    const open = m.index! + m[0].length - 1;
    let depth = 0;
    for (let i = open; i < code.length; i++) {
      if (code[i] === "{") depth++;
      else if (code[i] === "}" && --depth === 0) {
        out.push(code.slice(open + 1, i));
        break;
      }
    }
  }
  return out;
}
const rootDecls = rootBodies().flatMap(declarations);
const countAll = (name: string) => declarations(code).filter(([n]) => n === name).length;
const countRoot = (name: string) => rootDecls.filter(([n]) => n === name).length;
const rootValue = (name: string) => rootDecls.find(([n]) => n === name)![1];

/** The leading number of a value: `12px`, `calc(12px * var(--text-scale))`, `240ms`, `1.45`, `40`. */
function num(value: string): number {
  const m = value.match(/-?\d*\.?\d+/);
  if (!m) throw new Error(`no number in "${value}"`);
  return Number(m[0]);
}

/** The tokens each scale added (this phase), then each scale's full ascending ladder (existing + added). */
const added = {
  type: ["--fs-lg"],
  weight: ["--fw-regular", "--fw-medium", "--fw-semibold", "--fw-bold"],
  lineHeight: ["--lh-flat", "--lh-loose"],
  radius: ["--r-2xs", "--r-3xl", "--r-round", "--r-pill"],
  spacing: ["--sp-05", "--sp-15", "--sp-25", "--sp-35"],
  border: ["--bw", "--bw-md", "--bw-strong", "--bw-heavy"],
  opacity: ["--op-disabled", "--op-dim", "--op-soft", "--op-strong"],
  duration: ["--dur-slow", "--dur-loop-fast", "--dur-loop", "--dur-loop-slow"],
};
const ladders: Record<string, string[]> = {
  "type size": ["--fs-micro", "--fs-meta", "--fs-sm", "--fs-body", "--fs-title", "--fs-lead", "--fs-lg", "--fs-head"],
  "font weight": ["--fw-regular", "--fw-medium", "--fw-semibold", "--fw-bold"],
  "line height": ["--lh-flat", "--lh-tight", "--lh", "--lh-loose"],
  radius: ["--r-2xs", "--r-xs", "--r-sm", "--r-md", "--r-lg", "--r-xl", "--r-2xl", "--r-3xl", "--r-pill"],
  spacing: ["--sp-05", "--sp-1", "--sp-15", "--sp-2", "--sp-25", "--sp-3", "--sp-35", "--sp-4", "--sp-5", "--sp-6", "--sp-8", "--sp-10", "--sp-12"],
  "border width": ["--bw", "--bw-md", "--bw-strong", "--bw-heavy"],
  // --op-disabled is not a step: it is the least that keeps a disabled label readable (disabledRead.test.ts).
  opacity: ["--op-dim", "--op-soft", "--op-strong"],
  "duration (UI)": ["--dur-fast", "--dur-base", "--dur-layout", "--dur-enter", "--dur-slow"],
  "duration (loop)": ["--dur-loop-fast", "--dur-loop", "--dur-loop-slow"],
};

describe("scale tokens are declared exactly once, in :root", () => {
  for (const [scale, names] of Object.entries(added)) {
    it(`${scale}: ${names.join(" ")}`, () => {
      for (const name of names) {
        expect(countAll(name), `${name} declarations in tokens.css`).toBe(name === "--bw-md" ? 2 : 1); // and once more below a 2x screen, checked next
        expect(countRoot(name), `${name} declarations in :root`).toBe(1);
      }
    });
  }
});

it("below a 2x screen the middle line width is a whole pixel, the only other place it is set", () => {
  expect(code).toContain("@media (max-resolution: 1.99dppx){html:root{--bw-md:2px}}");
});

describe("the scales climb strictly", () => {
  for (const [scale, names] of Object.entries(ladders)) {
    it(scale, () => {
      const values = names.map((n) => {
        expect(countRoot(n), `${n} in :root`).toBeGreaterThan(0);
        // --dur-exit and --lh-style aliases are not on a ladder; the shapes (--r-round) are not numeric steps.
        return num(rootValue(n));
      });
      values.forEach((v, i) => {
        if (i > 0) expect(v, `${names[i]} (${v}) must exceed ${names[i - 1]} (${values[i - 1]})`).toBeGreaterThan(values[i - 1]!);
      });
    });
  }

  it("--r-pill is a capsule, --r-round a circle, both outside the numeric steps", () => {
    expect(rootValue("--r-round")).toBe("50%");
    expect(num(rootValue("--r-pill"))).toBeGreaterThan(num(rootValue("--r-3xl")));
  });

  it("every type size multiplies by --text-scale, like the existing --fs-* tokens", () => {
    for (const name of ladders["type size"]!) expect(rootValue(name), name).toMatch(/^calc\(\d+(\.\d+)?px \* var\(--text-scale\)\)$/);
  });
});

describe("nothing declared before the scales has changed", () => {
  // The base is the commit the scales were added on top of. A clone without that history cannot compare, so it skips.
  const base = "6c2c2e15";
  let before: string | null = null;
  try {
    before = strip(execFileSync("git", ["show", `${base}:ui/kit/src/tokens.css`], { cwd: here, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 8 << 20 }));
  } catch {
    before = null;
  }
  const tally = (text: string, key: (d: [string, string]) => string) => {
    const m = new Map<string, number>();
    for (const d of declarations(text)) m.set(key(d), (m.get(key(d)) ?? 0) + 1);
    return m;
  };

  it.skipIf(before === null)("every earlier name:value declaration is still there, as many times", () => {
    const old = tally(before!, ([n, v]) => `${n}: ${v}`);
    const now = tally(code, ([n, v]) => `${n}: ${v}`);
    // Deliberate changes since, each with its reason. The overlay materials were raised so text stays legible with no
    // blur behind them (headless engines, native pages; tokens.test.ts "Materials" holds the contrast floor).
    const changed = new Set(["--mat-thin: rgba(250,250,252,.8)", "--mat-regular: rgba(250,250,252,.88)", "--mat-chrome: rgba(250,250,252,.92)",
      "--mat-thin: rgba(20,20,23,.72)", "--mat-regular: rgba(20,20,23,.88)", "--mat-chrome: rgba(20,20,23,.92)",
      // The agent's light ink was 4.18-4.33:1 on its own wash (K-4; contrastMatrix.test.ts measures ink on the fills).
      // The dialog's top edge also clears the corner under macOS's window buttons (--traffic-clear, 0px off macOS).
      "--dlg-top: calc(12 * var(--dvh))", "--dlg-top: max(calc(var(--safe-top) + 12px), calc(8 * var(--dvh)))",
      "--agent-ink: #a84d09",
      // The ok and danger light inks were 4.39-4.47:1 on their own wash over the Night and Pearl field surfaces.
      "--ok-ink: #146c37", "--danger-ink: #b4232a",
      // The selected-row pill is a touch lighter in light and a touch stronger in dark (browser-chrome DESIGN.md D5: about 7% black, 12% white).
      "--sel-strong: rgba(0,0,0,.08)", "--sel-strong: rgba(255,255,255,.115)",
      // The system font is the default text face; Google Sans is an explicit choice (textFont.ts), so --sans no longer starts with it.
      '--sans: "Google Sans", "Product Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif',
      // --mono gained the CJK faces (var(--cjk)) ahead of the generic family, like --sans (textFont.ts, tokens.css).
      '--mono: "Google Sans Code", ui-monospace, "SF Mono", "Cascadia Mono", Menlo, Consolas, monospace',
      // White on the dark badge red was 3.6:1; the dark badge now uses the light red so its count reads at 4.5:1
      // (tokens.test.ts "badge" holds the floor).
      "--badge-red: #ff453a",
      // Increase Contrast no longer resets the focus ring to the raw accent, which undid its contrast clamp (C1;
      // tokens.test.ts holds that no contrast rule declares --focus-ring).
      "--focus-ring: var(--sys-accent)",
      // Glass reads as glass: the overlay blur went from 12-16px to 20-30px, the range the design-system vision screens
      // use (docs/design/mini-vision/screens/mini-ui.css); the opaque fills above keep text legible with no blur.
      "--mat-thin-filter: blur(14px) saturate(1.5)", "--mat-regular-filter: blur(16px) saturate(1.6)",
      "--mat-chrome-filter: blur(12px) saturate(1.3)", "--ns-glass-filter: blur(16px) saturate(1.4)",
      // The six elevations are each a cut edge, a contact shadow and a soft one under it (elevation.test.ts holds their shape).
      "--pill-shadow: 0 0 0 .5px rgba(0,0,0,.18),0 1px 1.5px rgba(0,0,0,.07),inset 0 1px 0 var(--highlight)",
      "--hover-shadow: 0 0 0 .5px rgba(0,0,0,.16),0 2px 6px rgba(0,0,0,.07),inset 0 1px 0 var(--highlight)",
      "--card-shadow: 0 0 0 .5px rgba(0,0,0,.16),0 1px 2px rgba(0,0,0,.06)", "--card-shadow: 0 0 0 1px rgba(255,255,255,.09),inset 0 1px 0 rgba(255,255,255,.045)",
      "--pop-shadow: 0 0 0 .5px rgba(0,0,0,.15),0 2px 6px rgba(0,0,0,.05),0 22px 56px -16px rgba(0,0,0,.26)",
      "--win-shadow: 0 0 0 .5px rgba(0,0,0,.15),0 4px 12px rgba(0,0,0,.05),0 30px 70px -20px rgba(0,0,0,.28)",
      "--canvas-shadow: 0 0 0 .5px rgba(0,0,0,.16),0 1px 3px rgba(0,0,0,.06)"]);
    const lost = [...old].filter(([k, c]) => !changed.has(k) && (now.get(k) ?? 0) < c).map(([k]) => k);
    expect(lost).toEqual([]);
  });

  it.skipIf(before === null)("no earlier token was redeclared (the same name is declared as often as before)", () => {
    const old = tally(before!, ([n]) => n);
    const now = tally(code, ([n]) => n);
    // Deliberate: the Compact density step moved here from the shell (styles.css) so apps tighten too; it redeclares the
    // density tokens exactly once more. Text on the accent (D-15) is now worked out from the accent where the engine can
    // (tokens.css @supports block), which redeclares --on-accent once more over its plain white fallback.
    // The system accent is drawn through a theme pack's lightness bound where relative colour exists (D-33), which
    // redeclares --sys-accent six times: light and dark, from the default blue, AccentColor and WebKit's keyword.
    const more: Record<string, number> = { "--sys-accent": 6 };
    for (const k of ["--row", "--hit", "--hit-sm", "--hit-lg", "--icon-hit", "--field-h", "--menu-row", "--seg-h", "--on-accent"]) more[k] = 1;
    // The solid-materials block is written twice: once for the system's Reduce Transparency, which Mini's "Off" choice
    // (html[data-transparency="full"]) can cancel, and once for Increase Contrast and forced colours, which it cannot.
    for (const k of ["--mat-thin", "--mat-regular", "--mat-chrome", "--mat-rim", "--mat-thin-filter", "--mat-regular-filter", "--mat-chrome-filter",
      "--blur", "--ns-glass", "--ns-glass-pill", "--ns-composer-bg", "--ns-glass-filter", "--ns-stage-glow"]) more[k] = (more[k] ?? 0) + 1;
    // Increase Contrast strengthens the selected-row pill's edge (four contrast blocks: system and Mini's own choice,
    // light and dark), and stops redeclaring the focus ring there so its contrast clamp holds (C1).
    more["--sel-strong-line"] = (more["--sel-strong-line"] ?? 0) + 4;
    more["--focus-ring"] = (more["--focus-ring"] ?? 0) - 4;
    // Below a 2x screen the raised surfaces are drawn once more with a whole-pixel ring: a half pixel one loses its top and left.
    for (const k of ["--pill-shadow", "--hover-shadow", "--ns-pill-shadow", "--card-shadow", "--pop-shadow", "--win-shadow", "--canvas-shadow", "--ns-card-rim"]) more[k] = (more[k] ?? 0) + 1;
    // On a 2x screen the dark edges are drawn once more, as one device pixel (elevation.test.ts).
    for (const k of ["--pill-shadow", "--hover-shadow", "--card-shadow", "--pop-shadow", "--win-shadow", "--canvas-shadow"]) more[k] = (more[k] ?? 0) + 1;
    // Linux gets the three materials as solid colours (Settings says "a tinted solid"): the web view there may draw no blur.
    for (const k of ["--mat-thin", "--mat-regular", "--mat-chrome"]) more[k] = (more[k] ?? 0) + 1;
    // Increase Contrast draws a clear edge round menus and dialogs as well (the same four blocks as the pill's edge).
    for (const k of ["--pop-shadow", "--win-shadow"]) more[k] = (more[k] ?? 0) + 4;
    const grown = [...old].filter(([k, c]) => (now.get(k) ?? 0) !== c + (more[k] ?? 0)).map(([k]) => k);
    expect(grown).toEqual([]);
  });

  it("the earlier members of the extended scales keep today's values", () => {
    const today: Record<string, string> = {
      "--fs-micro": "calc(10.5px * var(--text-scale))", "--fs-meta": "calc(11px * var(--text-scale))", "--fs-sm": "calc(12px * var(--text-scale))",
      "--fs-body": "calc(13px * var(--text-scale))", "--fs-title": "calc(14px * var(--text-scale))", "--fs-lead": "calc(15px * var(--text-scale))",
      "--fs-head": "calc(20px * var(--text-scale))", "--lh": "1.45", "--lh-tight": "1.25",
      "--r-xs": "4px", "--r-sm": "6px", "--r-md": "8px", "--r-lg": "10px", "--r-xl": "12px", "--r-2xl": "14px",
      "--sp-1": "4px", "--sp-2": "8px", "--sp-3": "12px", "--sp-4": "16px", "--sp-5": "20px", "--sp-6": "24px", "--sp-8": "32px", "--sp-10": "40px", "--sp-12": "48px",
      "--dur-fast": "70ms", "--dur-base": "100ms", "--dur-layout": "140ms", "--dur-enter": "170ms", "--dur-exit": "100ms",
    };
    for (const [name, value] of Object.entries(today)) expect(rootValue(name), name).toBe(value);
  });
});
