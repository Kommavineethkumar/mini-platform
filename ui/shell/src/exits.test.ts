// Every surface motion.css asks to fade away has a component that leaves the copy (kit exit.ts): the CSS alone does nothing.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const SRC = __dirname;
const files = (readdirSync(SRC, { recursive: true }) as string[]).filter((f) => f.endsWith(".tsx") && !f.includes(".test."))
  .map((f) => readFileSync(join(SRC, f), "utf8")).filter((s) => /\b(use(Exit|Leaving|Backdrop)|leaveGhost)[<(]/.test(s));
const css = readFileSync(join(SRC, "motion.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const asked = [...css.matchAll(/([^{}]+)\{[^{}]*--exit: on/g)].flatMap((m) => (m[1] ?? "").split(",")).map((s) => s.trim().split(/[.\[ ]/).filter(Boolean)[0] ?? "");

describe("surfaces that fade away", () => {
  it("finds them", () => { expect(asked.length).toBeGreaterThan(25); });
  it.each([...new Set(asked)])(".%s leaves its copy from its component", (name) => {
    expect(files.some((s) => new RegExp(`[\\s"\`]${name}[\\s"\`$]`).test(s))).toBe(true);
  });
});
