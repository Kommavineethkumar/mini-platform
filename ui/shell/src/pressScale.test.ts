import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { readCssTree } from "../../kit/src/kitMotion.scan";

// Spec D3: one press scale. Every rule that scales a control while it is pressed reads `--press-scale` (tokens.css), so
// the controls shrink by the same amount. Scans the kit and the shell, comments stripped; keyframes have no `:active`.
const here = dirname(fileURLToPath(import.meta.url));
const kit = join(here, "../../kit/src");
const files = [...readCssTree(kit).map((c) => ({ ...c, f: `kit/${c.f}` })), ...readCssTree(here).map((c) => ({ ...c, f: `shell/${c.f}` }))];

// A frame pack owns its own feel and this project does not change the other packs; their press scales are a follow-up.
const PACK_DIR = "shell/frame/frames/";
// Not a control a person presses: the icon inside a pressed row.
const ALLOWED = [".sidebar .sb-site:active .sb-site-icon"];

const norm = (s: string) => s.replace(/\s+/g, " ").trim();

/** `file: selector` for every `:active` rule (outside the packs) that scales something by anything but the token. */
function offenders(records: { f: string; text: string }[]): string[] {
  const out: string[] = [];
  for (const { f, text } of records) {
    if (f.startsWith(PACK_DIR)) continue;
    for (const m of text.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const sel = norm(m[1] ?? "");
      if (!sel.includes(":active") || ALLOWED.includes(sel)) continue;
      for (const decl of (m[2] ?? "").split(";")) {
        const [prop, ...rest] = decl.split(":");
        const name = norm(prop ?? "");
        const value = norm(rest.join(":"));
        // The standalone `scale:` property must be exactly the token; `transform` may hold other functions, but any scale in it must be the token.
        const wrong = name === "scale" ? value !== "var(--press-scale)" : name === "transform" && value.replaceAll("scale(var(--press-scale))", "").includes("scale");
        if (wrong) out.push(`${f}: ${sel}`);
      }
    }
  }
  return out.sort();
}

// Rules that must exist: a control whose press has to scale. A guard that only flags wrong values passes when the rule is deleted.
const REQUIRED = [".btn", ".ib", ".sb-pin"];
/** The required controls with no `:active` rule (outside the packs) that scales by the token. */
function missingPress(records: { f: string; text: string }[]): string[] {
  const have = new Set<string>();
  for (const { f, text } of records) {
    if (f.startsWith(PACK_DIR)) continue;
    for (const m of text.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      if (!/(^|[;\s])(scale:\s*var\(--press-scale\)|transform:\s*scale\(var\(--press-scale\)\))/.test(m[2] ?? "")) continue;
      for (const p of norm(m[1] ?? "").split(",")) {
        const c = /^(\.[\w-]+):active(?::not\(:disabled\))?(?::where\(:not\(\[aria-disabled="true"\]\)\))?$/.exec(p.trim());
        if (c?.[1]) have.add(c[1]);
      }
    }
  }
  return REQUIRED.filter((r) => !have.has(r));
}

describe("one press scale", () => {
  it("--press-scale is .97 on :root", () => {
    const tokens = readFileSync(join(kit, "tokens.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    expect(tokens).toMatch(/:root\s*\{[^}]*--press-scale:\s*\.97\s*;/);
  });

  it("every :active rule that scales a control uses scale(var(--press-scale))", () => {
    expect(offenders(files)).toEqual([]);
  });

  it("--press-scale is 1 under reduced motion, in the in-app form and the system form", () => {
    const tokens = readFileSync(join(kit, "tokens.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    expect(tokens).toMatch(/:root\[data-motion="reduced"\]\s*\{[^}]*--press-scale:\s*1\s*;/);
    expect(tokens).toMatch(
      /@media \(prefers-reduced-motion: reduce\)\s*\{\s*:root:not\(\[data-motion="full"\]\)\s*\{[^}]*--press-scale:\s*1\s*;/,
    );
  });

  it("the scanner reports a wrong press scale in any form and passes the token", () => {
    const run = (text: string) => offenders([{ f: "x.css", text }]);
    expect(run(".x:active { scale: .96; }")).toEqual(["x.css: .x:active"]);
    expect(run(".x:active { transform: translateY(1px) scale(.98); }")).toEqual(["x.css: .x:active"]);
    expect(run("@media (min-width: 1px) { .x:active { scale: .96; } }")).toEqual(["x.css: .x:active"]);
    expect(run(".a, .x:active { scale: .96; }")).toEqual(["x.css: .a, .x:active"]);
    expect(run(".x:active { scale: var(--press-scale); }")).toEqual([]);
    expect(run(".x:active { transform: scale(var(--press-scale)); }")).toEqual([]);
    expect(run("@keyframes k { 50% { transform: scale(.9); } }")).toEqual([]);
  });

  it("the controls that must press have a rule that scales by the token: deleting one fails", () => {
    expect(missingPress(files)).toEqual([]);
    const without = files.map((c) => (c.f === "shell/sidebar.css" ? { ...c, text: c.text.replace(/\.sb-pin:active\s*\{[^}]*\}/, "") } : c));
    expect(missingPress(without)).toEqual([".sb-pin"]);
    expect(missingPress([{ f: "kit/x.css", text: ".btn:active:not(:disabled) { transform: scale(.9); }" }])).toEqual([".btn", ".ib", ".sb-pin"]);
    expect(missingPress([{ f: "kit/x.css", text: ".btn:active { scale: var(--press-scale); }" }])).toEqual([".ib", ".sb-pin"]);
  });

  it("reads the kit and the shell, and the one known icon is the only thing allowed", () => {
    expect(files.some((c) => c.f === "kit/tokens.css")).toBe(true);
    expect(files.some((c) => c.f === "shell/sidebar.css")).toBe(true);
    expect(files.some((c) => c.f.startsWith(PACK_DIR))).toBe(true);
    expect(ALLOWED).toHaveLength(1);
  });
});
