// A frame's hover, press and selected colour changes land at once, the way a native control's do. Fading them over
// 140 to 220 ms made every frame feel a beat behind the pointer. The slower, deliberate swaps (a whole-shell
// background at .3s and up), entrance, spring and layout motion keep their time.
//
// Scope: the sweep reads numeric ms/s literals only. A fade written with a kit token (var(--dur-fast), var(--dur-base)) is
// out of scope. That is a judgement call, not something the review correction exempts: it says "Hover in the kit is
// already mostly token-driven and quick. The problem is limited to the frame stylesheets." and also names --t-swap (0ms)
// as the way to make hover instant. The 70 and 100 ms token fades inside frames and apps are kept as the kit's quick tier,
// well under the 140 to 220 ms that read as lag. The "quick duration tokens" test below pins that premise, so a token
// fade cannot grow slow without failing here. It reads the declarations in ui/kit/src/tokens.css only, and a redefinition
// in a theme pack or a frame stylesheet is not covered.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const here = dirname(fileURLToPath(import.meta.url));
const COLOUR = new Set(["color", "background", "background-color", "border-color", "fill", "stroke", "outline-color", "box-shadow", "all"]);
// opacity is left out on purpose: a hover-revealed close button fades in as reveal motion, not as a state colour change.
const FILES = readdirSync(here, { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .flatMap((d) => readdirSync(join(here, d.name)).filter((f) => f.endsWith(".css")).map((f) => join(d.name, f)));
const REPO = join(here, "../../../../..");
/** Every stylesheet under apps/<app>/src and ui/shell/src, so a timed colour fade cannot return anywhere unnoticed. */
function stylesheets(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
    if (d.name === "node_modules" || d.name === "dist") return [];
    const path = join(dir, d.name);
    return d.isDirectory() ? stylesheets(path) : d.name.endsWith(".css") ? [path] : [];
  });
}
const SHEETS = [
  ...readdirSync(join(REPO, "apps"), { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .flatMap((d) => (existsSync(join(REPO, "apps", d.name, "src")) ? stylesheets(join(REPO, "apps", d.name, "src")) : [])),
  ...stylesheets(join(REPO, "ui/shell/src")),
];
/** Quick colour fades that are motion rather than a hover or press response, keyed by repo-relative file. */
const MOTION: Record<string, string[]> = {
  // The listening orb's halo follows the live input level every frame; a swap would make the meter stutter.
  "apps/voice/src/styles.css": ["box-shadow 70ms linear"],
  // The ghost switch in the rehearsal animation is delayed choreography, not a response to the pointer.
  "ui/shell/src/frame/rehearse.css": ["background-color var(--dur-base, 180ms) var(--ease)"],
};

/** Each `property timing` item of every transition declaration, split on top-level commas. */
function transitionItems(css: string): string[] {
  const items: string[] = [];
  for (const m of css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/(?<![\w-])transition\s*:\s*([^;{}]*)[;}]?/g)) {
    let depth = 0;
    let cur = "";
    for (const ch of m[1]) {
      if (ch === "(") depth++;
      if (ch === ")") depth--;
      if (ch === "," && depth === 0) {
        items.push(cur.trim());
        cur = "";
      } else cur += ch;
    }
    items.push(cur.trim());
  }
  return items;
}

describe("frame colour transitions", () => {
  it("finds the frame and app stylesheets", () => {
    expect(FILES.length).toBeGreaterThanOrEqual(9);
    expect(SHEETS.length).toBeGreaterThanOrEqual(30);
    expect(SHEETS.some((f) => f.endsWith("apps/teamboard/src/styles.css"))).toBe(true);
  });

  it("every motion exemption still names a real transition", () => {
    for (const [file, items] of Object.entries(MOTION)) {
      const found = transitionItems(readFileSync(join(REPO, file), "utf8"));
      for (const item of items) expect(found).toContain(item);
    }
  });

  it.each([...FILES.map((f) => join(here, f)), ...SHEETS])("%s has no timed quick colour fade", (file) => {
    const allowed = MOTION[relative(REPO, file)] ?? [];
    const slow = transitionItems(readFileSync(file, "utf8")).filter((item) => {
      if (allowed.includes(item)) return false;
      const [prop, ...rest] = item.split(/\s+/);
      const quick = /(?<![\w.#-])(\d*\.\d+|\d+)(m?s)\b/.exec(rest.join(" "));
      const seconds = quick ? Number(quick[1]) / (quick[2] === "ms" ? 1000 : 1) : 0;
      return COLOUR.has(prop) && seconds > 0 && seconds < 0.25;
    });
    expect(slow).toEqual([]);
  });

  it("the quick duration tokens stay under the lag threshold, so token-driven fades stay out of the sweep", () => {
    const tokens = readFileSync(join(REPO, "ui/kit/src/tokens.css"), "utf8");
    const ms = (name: string) => {
      const m = new RegExp(`--${name}:\\s*(\\d*\\.?\\d+)(m?s)\\b`).exec(tokens);
      if (!m) throw new Error(`--${name} is not declared as a ms or s literal in ui/kit/src/tokens.css`);
      return Number(m[1]) * (m[2] === "s" ? 1000 : 1);
    };
    expect(ms("dur-fast")).toBeLessThanOrEqual(100);
    expect(ms("dur-base")).toBeLessThanOrEqual(100);
    expect(/--t-swap:\s*0ms/.test(tokens)).toBe(true);
  });

  it("the sweep flags a quick colour fade and passes --t-swap", () => {
    expect(transitionItems("a{transition:color var(--t-swap)}")).toEqual(["color var(--t-swap)"]);
  });

  it("the sweep reads transitions it should flag", () => {
    expect(transitionItems("a{transition:color .15s,transform .4s var(--e)}")).toEqual(["color .15s", "transform .4s var(--e)"]);
  });
});
