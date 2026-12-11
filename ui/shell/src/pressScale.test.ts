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
function offenders(): string[] {
  const out: string[] = [];
  for (const { f, text } of files) {
    if (f.startsWith(PACK_DIR)) continue;
    for (const m of text.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const sel = norm(m[1] ?? "");
      if (!sel.includes(":active") || ALLOWED.includes(sel)) continue;
      for (const decl of (m[2] ?? "").split(";")) {
        const [prop, ...rest] = decl.split(":");
        const value = norm(rest.join(":"));
        if (!["transform", "scale"].includes(norm(prop ?? "")) || !/scale/.test(value)) continue;
        if (value.replace("scale(var(--press-scale))", "").includes("scale")) out.push(`${f}: ${sel}`);
      }
    }
  }
  return out.sort();
}

describe("one press scale", () => {
  it("--press-scale is .97 on :root", () => {
    const tokens = readFileSync(join(kit, "tokens.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    expect(tokens).toMatch(/:root\s*\{[^}]*--press-scale:\s*\.97\s*;/);
  });

  it("every :active rule that scales a control uses scale(var(--press-scale))", () => {
    expect(offenders()).toEqual([]);
  });

  it("reads the kit and the shell, and the one known icon is the only thing allowed", () => {
    expect(files.some((c) => c.f === "kit/tokens.css")).toBe(true);
    expect(files.some((c) => c.f === "shell/sidebar.css")).toBe(true);
    expect(files.some((c) => c.f.startsWith(PACK_DIR))).toBe(true);
    expect(ALLOWED).toHaveLength(1);
  });
});
