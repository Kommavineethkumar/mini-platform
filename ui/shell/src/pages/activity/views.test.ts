import { describe, expect, it, vi } from "vitest";
import type { ActivityEvent } from "@mini/types";
import { EVERYTHING, SAVED_KEY, countResults, freeName, loadSaved, narrowed, readResult, readSaved, samePick, storeSaved, suggestName, type SavedView } from "./views";

const ev = (o: Partial<ActivityEvent>): ActivityEvent => ({ id: "e", at: 1, actor: { kind: "user" }, kind: "action.invoke", summary: "", result: "ok", detail: {}, ...o });
const view = (o: Partial<SavedView> = {}): SavedView => ({ ...EVERYTHING, id: "v1", name: "Agent", actor: "mini-agent", ...o });

describe("quick filters", () => {
  it("tells what failed from what was refused, and what went outside from what stayed", () => {
    expect(countResults([
      ev({ result: "error" }), ev({ result: "denied" }), ev({ kind: "request.decided", result: "denied", detail: { decision: "deny" } }),
      ev({ kind: "request.decided", detail: { decision: "allow_once" } }), ev({ detail: { sideEffect: "external" } }), ev({ detail: { sideEffect: "local" } }), ev({ result: "error", detail: { sideEffect: "external" } }),
    ])).toEqual({ failed: 2, denied: 2, answered: 2, outside: 1, changes: 0 });
  });
  it("takes only a filter it knows from a link", () => { expect(readResult("failed")).toBe("failed"); expect(readResult("x")).toBeUndefined(); expect(readResult(3)).toBeUndefined(); });
});

describe("saved views", () => {
  it("knows its own filters again, however the search was typed", () => {
    expect(samePick(view({ q: "Bill " }), view({ q: "bill", id: "v2", name: "Other" }))).toBe(true);
    expect(samePick(view(), view({ result: "failed" }))).toBe(false);
    expect([narrowed(EVERYTHING), narrowed({ ...EVERYTHING, range: "today" }), narrowed(view())]).toEqual([false, false, true]);
  });
  it("starts from a name in the words of the filters", () => {
    expect(suggestName(view({ app: "dev.mini.notes", result: "failed" }), "Mini's agent", "Notes")).toBe("Mini's agent in Notes, did not work");
    expect(suggestName({ ...EVERYTHING, result: "outside" }, "", "")).toBe("Went outside Mini");
    expect(suggestName({ ...EVERYTHING, q: "bill", result: "outside" }, "", "")).toBe("“bill”, went outside Mini");
  });
  it("gives no name twice, and lets a view keep its own", () => {
    expect(freeName("agent", [view()])).toBe("agent 2");
    expect(freeName("Agent", [view()], "v1")).toBe("Agent");
  });
  it("reads back only what is whole", () => {
    expect(readSaved(JSON.stringify([view(), { id: "x" }, view({ range: "9y" as never }), null]))).toEqual([view()]);
    expect(readSaved("{")).toEqual([]);
    expect(readSaved(null)).toEqual([]);
  });
  it("holds one day, and never writes over what it cannot read", () => {
    const stored = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (k: string) => stored.get(k) ?? null, setItem: (k: string, v: string) => { stored.set(k, v); } });
    try {
      expect(storeSaved([view({ range: "day:2026-12-24" })])).toBe(true);
      expect(loadSaved().map((v) => v.range)).toEqual(["day:2026-12-24"]);
      const newer = { id: "n", name: "Newer", range: "a year" };
      stored.set(SAVED_KEY, JSON.stringify([view(), newer]));
      expect(storeSaved([])).toBe(true);
      expect(JSON.parse(stored.get(SAVED_KEY) ?? "")).toEqual([newer]);
      for (const raw of ["{", JSON.stringify({ v: 2, views: [] })]) { stored.set(SAVED_KEY, raw); expect(storeSaved([view()])).toBe(false); expect(stored.get(SAVED_KEY)).toBe(raw); }
    } finally { vi.unstubAllGlobals(); }
  });
});
