import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { TRANSLATE_LANGUAGES, TRANSLATE_LIMITS } from "@mini/types";
import { makeCondense } from "../src/condense";

const host = readFileSync(new URL("../../../crates/mini-caps/src/translate.rs", import.meta.url), "utf8");

describe("condense/translate", () => {
  it("names the same languages and limits as the host", () => {
    const rows = [...host.slice(host.indexOf("pub const LANGUAGES")).split("];")[0]!.matchAll(/\("([\w-]+)", "([^"]+)"\)/g)].map((m) => [m[1], m[2]]);
    expect(rows).toEqual(TRANSLATE_LANGUAGES.map((l) => [...l]));
    const limit = (name: string) => Number(new RegExp(`${name}: usize = ([\\d_]+)`).exec(host)?.[1]?.replace(/_/g, ""));
    expect([limit("MAX_TEXTS"), limit("MAX_TEXT_CHARS"), limit("MAX_TOTAL_CHARS")]).toEqual([TRANSLATE_LIMITS.texts, TRANSLATE_LIMITS.textChars, TRANSLATE_LIMITS.chars]);
  });

  it("sends only the passages, the languages and the model, and keeps nothing", async () => {
    const calls: unknown[] = [];
    const c = makeCondense({ cap: async (capability, op, args) => { calls.push({ capability, op, args }); return { texts: ["Hello", null], to: "en" } as never; } });
    const req = { texts: ["Bonjour", "Salut"], to: "en", from: "fr", system: "x" } as const;
    expect(await c.translate({ ...req, texts: [...req.texts] })).toEqual({ texts: ["Hello", null], to: "en" });
    await c.translate({ texts: ["Bonjour"], to: "en", provider: "p", model: "m" });
    expect(calls).toEqual([
      { capability: "condense", op: "translate", args: { texts: ["Bonjour", "Salut"], to: "en", from: "fr" } },
      { capability: "condense", op: "translate", args: { texts: ["Bonjour"], to: "en", provider: "p", model: "m" } },
    ]);
  });
});
