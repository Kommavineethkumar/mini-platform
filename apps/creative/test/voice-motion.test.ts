// Respecting reduced motion everywhere: Creative's net (voice.css) stops looping animations inside .creative-app when the
// system asks for less motion, even before Mini's own motion setting has been read. This keeps every looping animation in
// Creative's style sheets under a part the net names, so none slips past it.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const SRC = join(__dirname, "../src");
const sheets = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? sheets(join(dir, d.name)) : d.name.endsWith(".css") ? [join(dir, d.name)] : []));

/** Each rule's selector and body, keyframes and comments left out. */
function rules(css: string): { selector: string; body: string }[] {
  const out: { selector: string; body: string }[] = [];
  const text = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const re = /([^{}]+)\{([^{}]*)\}/g;
  for (let m = re.exec(text); m; m = re.exec(text)) out.push({ selector: (m[1] ?? "").trim(), body: m[2] ?? "" });
  return out;
}

describe("reduced motion in Creative", () => {
  it("keeps the net that stops loops when the system asks for less motion", () => {
    const css = readFileSync(join(SRC, "voice.css"), "utf8");
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)[\s\S]*:is\(\.creative-app, [^)]*\) \*[\s\S]*animation-iteration-count: 1 !important/);
  });

  it("puts every looping animation under a part the net names", () => {
    const roots = /:is\((\.creative-app, [^)]*)\) \*/.exec(readFileSync(join(SRC, "voice.css"), "utf8"))?.[1]?.split(", ") ?? [];
    expect(roots.length).toBeGreaterThan(1);
    const loose: string[] = [];
    for (const file of sheets(SRC)) {
      for (const r of rules(readFileSync(file, "utf8"))) {
        if (!/\binfinite\b/.test(r.body) || /^(from|to|\d+%)/.test(r.selector)) continue;
        const parts = r.selector.split(",").map((s) => s.trim());
        for (const p of parts) if (!roots.some((root) => p.split(/\s+/).some((x) => x.startsWith(root) && !/^[\w-]/.test(x.slice(root.length))))) loose.push(`${file.slice(SRC.length + 1)}: ${p}`);
      }
    }
    expect(loose).toEqual([]);
  });
});
