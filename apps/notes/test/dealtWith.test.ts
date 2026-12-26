// What a pane was opened with is handed over again when it starts again: what is done once is not done twice (dealtWith.ts).
import { beforeEach, describe, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ kv: new Map<string, unknown>(), instance: "p1", fail: false }));
vi.mock("@mini/sdk", () => ({ mini: {
  get view() { return { instance: m.instance }; },
  kv: { get: async (k: string) => { if (m.fail) throw new Error("no"); return m.kv.get(k); }, set: async (k: string, v: unknown) => { m.kv.set(k, structuredClone(v)); } },
} }));
import { digestOf, doneOnce, endedHere, onceOnly, setEnded } from "../src/dealtWith";
const settle = () => new Promise((r) => setTimeout(r, 0));

describe("the main view's params", () => {
  beforeEach(() => { m.kv.clear(); m.instance = "p1"; m.fail = false; });
  it("make a new note, ask a question and open a title for typing once in a pane", async () => {
    const p = { fresh: true, kind: "idea" };
    expect(doneOnce(p)).toBe(true);
    expect(await onceOnly(p, true)).toEqual(p);
    await settle();
    expect(await onceOnly(p, true)).toEqual({ kind: "idea" });
    // A press while the view is open is always a new one, and another pane has its own.
    expect(await onceOnly(p, false)).toEqual(p);
    m.instance = "p2";
    expect(await onceOnly(p, true)).toEqual(p);
    await settle();
    expect(await onceOnly({ noteId: "n_1", rename: true }, true)).toEqual({ noteId: "n_1", rename: true });
    await settle();
    expect(await onceOnly({ noteId: "n_1", rename: true }, true)).toEqual({ noteId: "n_1" });
    // A note another app made is laid out once (madeByApp.ui.test.tsx).
    expect(await onceOnly({ noteId: "n_1", made: "app" }, true)).toEqual({ noteId: "n_1", made: "app" });
    await settle();
    expect(await onceOnly({ noteId: "n_1", made: "app" }, true)).toEqual({ noteId: "n_1" });
    expect(JSON.stringify([...m.kv])).not.toContain("n_1");
  });
  it("leave everything else as it is, and go on when storage cannot be read", async () => {
    for (const p of [undefined, null, {}, { noteId: "n_1" }, { tag: "x" }]) { expect(doneOnce(p)).toBe(false); expect(await onceOnly(p, true)).toBe(p); }
    m.fail = true;
    expect(await onceOnly({ ask: "What did we say?" }, true)).toEqual({ ask: "What did we say?" });
  });
});

it("keeps the last thing of each pane, and drops what it cannot read", async () => {
  m.fail = false; m.kv.clear(); m.instance = "p1";
  await setEnded("a", { was: "saved", note: "n_1", added: false, opens: true });
  m.instance = "p2"; await setEnded("a", { was: "cancelled" });
  expect(await endedHere("a")).toEqual({ was: "cancelled" });
  m.instance = "p1"; expect(await endedHere("a")).toEqual({ was: "saved", note: "n_1", added: false, opens: true });
  await setEnded("a", null); expect(await endedHere("a")).toBeNull();
  m.kv.set("panes:over", [["p1", "a", { was: "saved" }], "x", ["p1", "b", { was: "cancelled" }]]);
  expect(await endedHere("a")).toBeNull(); expect(await endedHere("b")).toEqual({ was: "cancelled" });
  m.instance = ""; expect(await endedHere("b")).toBeNull();
  expect(digestOf({ a: 1 })).not.toBe(digestOf({ a: 2 }));
});
