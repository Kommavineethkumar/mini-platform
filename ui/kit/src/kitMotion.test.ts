import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/** Narrows a lookup the test has already established; throws rather than letting `null` flow on. */
const present = <T,>(value: T): NonNullable<T> => {
  if (value === null || value === undefined) throw new Error("expected a value");
  return value as NonNullable<T>;
};

// docs/design/design-system/motion.md §2: reduced motion (Mini's own setting or the system's) allows fades and colour changes
// and nothing that travels. Every kit rule whose transition moves something needs a reduced entry, in both forms.
const dir = dirname(fileURLToPath(import.meta.url));
const css = readdirSync(dir).filter((f) => f.endsWith(".css")).map((f) => ({ f, text: readFileSync(join(dir, f), "utf8").replace(/\/\*[\s\S]*?\*\//g, "") }));

const MOVES = new Set(["transform", "translate", "scale", "rotate", "left", "right", "top", "bottom", "inset", "width", "height", "max-height", "max-width", "all"]);
const FORM_A = ':root[data-motion="reduced"] ';
const FORM_B = ':root:not([data-motion="full"]) ';

const commas = (s: string) => s.split(/,(?![^()]*\))/).map((x) => x.trim()).filter(Boolean);
/** `:is(a, b)` lists inside a selector expanded into plain selectors. */
function expand(sel: string): string[] {
  const m = /:is\(([^()]*)\)/.exec(sel);
  if (!m) return [sel.trim()];
  return commas(present(m[1])).flatMap((p) => expand(sel.replace(m[0], p)));
}
const rules = css.flatMap(({ f, text }) => [...text.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ f, sel: present(m[1]).trim(), body: present(m[2]) })));

/** Selectors that have a reduced entry touching `transition`, per form. */
const covered = (form: string) => new Set(rules.filter((r) => r.sel.includes(form.trim()) && /transition/.test(r.body)).flatMap((r) => commas(r.sel).flatMap((s) => s.startsWith(form) ? expand(s.slice(form.length)) : [])));

describe("the kit's transitions under reduced motion", () => {
  const moving = rules.filter((r) => !r.sel.includes("data-motion") && !r.sel.startsWith("@")).flatMap((r) =>
    [...r.body.matchAll(/(?<![-\w])transition(?:-property)?\s*:\s*([^;]+)/g)].flatMap((d) => {
      const props = present(d[1]).split(/,(?![^()]*\))/).map((x) => present(x.trim().split(/\s+/)[0]));
      return props.some((p) => MOVES.has(p)) ? commas(r.sel).map((s) => ({ f: r.f, sel: s })) : [];
    }));

  it("finds the transitions that move something (the scan itself works)", () => {
    expect(moving.length).toBeGreaterThan(10);
    expect(moving.map((m) => m.sel)).toContain(".btn");
  });
  for (const [name, form] of [["Mini's own Reduced", FORM_A], ["the system's reduce setting", FORM_B]] as const) {
    it(`every one has an entry for ${name}`, () => {
      const have = covered(form);
      const missing = moving.filter((m) => !(have.has(m.sel) || expand(m.sel).some((e) => have.has(e)))).map((m) => `${m.f}: ${m.sel}`);
      expect(missing).toEqual([]);
    });
  }
  it("a control keeps its colour fade under reduced, but not its press and release", () => {
    const css = rules.find((r) => r.sel.startsWith(FORM_A) && r.sel.includes(".btn") && /transition-property/.test(r.body));
    expect(css?.body).toMatch(/background-color/);
    expect(css?.body).not.toMatch(/transform/);
  });
});
