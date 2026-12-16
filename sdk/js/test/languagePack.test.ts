// Language packs (CR IDE4): the TypeScript side of crates/mini-contract/src/language_pack.rs.
// The cases are shared: crates/mini-contract runs the same sdk/js/contract/language-pack.cases.json.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { isRelativePath, kindProblems, languagePackProblem } from "@mini/types";

type Case = { name: string; languagePack: unknown; capabilities?: unknown[]; error?: string };
const doc = JSON.parse(readFileSync(new URL("../contract/language-pack.cases.json", import.meta.url), "utf8")) as {
  base: Record<string, unknown> & { pack: Record<string, unknown> };
  cases: Case[];
};

const manifestOf = (c: Case) => ({
  ...doc.base,
  pack: { ...doc.base.pack, languagePack: c.languagePack },
  ...(c.capabilities ? { capabilities: c.capabilities } : {}),
});

describe("languagePack: the cases the Rust side is checked against too", () => {
  it("still has its cases", () => expect(doc.cases.length).toBeGreaterThanOrEqual(20));

  for (const c of doc.cases) {
    it(c.name, () => {
      const m = manifestOf(c);
      expect(languagePackProblem(c.languagePack, m.capabilities)).toBe(c.error ?? null);
      // Installing goes through the kinds check, which runs the same checker at the same point as Rust.
      expect(kindProblems(m)[0]).toBe(c.error);
    });
  }
});

describe("languagePack: what the fixture cannot show", () => {
  const good = doc.cases[0]?.languagePack as Record<string, unknown>;

  it("names the first unknown key in sorted order, as Rust's sorted maps do", () => {
    expect(languagePackProblem({ ...good, zebra: 1, alpha: 1 }, doc.base.capabilities)).toMatch(/^pack\.languagePack\.alpha is not a known field/);
  });

  it("counts lengths in UTF-8 bytes, as Rust does", () => {
    const a = isRelativePath("é".repeat(128)); // 256 bytes
    const b = isRelativePath("é".repeat(129)); // 258 bytes, though only 129 characters
    expect([a, b]).toEqual([true, false]);
  });

  it("treats a null block as absent, as the Rust Option does", () => {
    const m = manifestOf({ name: "null", languagePack: null });
    expect(kindProblems(m)[0]).toBe("pack.type is language, so the pack needs a pack.languagePack block");
  });
});
