import { describe, expect, it } from "vitest";
import type { WorkerCtx } from "./worker";
import { wholeText, withWholeText } from "./wholeText";

const cut = `${"a".repeat(3)}😀`.slice(0, 4);

describe("wholeText", () => {
  it("drops half an emoji wherever it stands and keeps whole ones", () => {
    expect(wholeText(`${cut}…`)).toBe("aaa…");
    expect(wholeText("😀".slice(1))).toBe("");
    expect(wholeText({ list: [{ [cut]: cut, n: 1 }], ok: "a😀b שלום" })).toEqual({ list: [{ aaa: "aaa", n: 1 }], ok: "a😀b שלום" });
  });
  it("hands on what is whole as it is", () => {
    const v = { list: [{ t: "😀" }, null, 3], at: new Date(0) };
    expect(wholeText(v)).toBe(v);
  });
});

describe("withWholeText", () => {
  it("answers, stores and asks other apps without halves", async () => {
    const seen: unknown[] = [];
    const ctx = Object.freeze({ actor: { kind: "user" }, cap: async (...a: unknown[]) => { seen.push(a); return cut; }, invoke: async (...a: unknown[]) => { seen.push(a); return {}; }, log() {} }) as unknown as WorkerCtx;
    const w = withWholeText({
      async "x.v1"(input: { t: string }, c: WorkerCtx) {
        await c.cap("storage.kv", "set", { key: "k", value: { t: cut } });
        await c.invoke("y.v1", { t: cut });
        return { t: input.t.slice(0, 1), who: c.actor.kind };
      },
    });
    expect(await w["x.v1"]({ t: "😀" }, ctx)).toEqual({ t: "", who: "user" });
    expect(seen).toEqual([["storage.kv", "set", { key: "k", value: { t: "aaa" } }], ["y.v1", { t: "aaa" }]]);
  });
});
