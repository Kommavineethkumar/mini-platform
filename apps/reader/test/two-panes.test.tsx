// @vitest-environment happy-dom
// Two Reader panes write to the same list at the same moment (stored.ts `onTop`): each keeps what the other wrote.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const h = vi.hoisted(() => ({ kv: new Map<string, unknown>(), other: undefined as (() => void) | undefined, old: false }));
vi.mock("@mini/sdk", () => {
  const between = () => { const f = h.other; h.other = undefined; f?.(); };
  return { mini: {
    settings: { labsRecall: true }, context: { workspace: "ws" }, on: () => () => {},
    kv: {
      get: async (k: string) => { const v = structuredClone(h.kv.get(k)); if (h.other) { await 0; between(); } return v; },
      set: async (k: string, v: unknown) => { h.kv.set(k, structuredClone(v)); },
      compareExchange: async (k: string, was: unknown, next: unknown) => {
        if (h.old) return undefined;
        if (JSON.stringify(h.kv.get(k)) !== JSON.stringify(was)) return false;
        h.kv.set(k, structuredClone(next)); return true;
      },
    },
  } };
});
import { loadSittings, saveSitting } from "../src/sitting/store";
import { sitKey, writeSittings, type Sitting } from "../src/sitting/model";
import { onTop, UNREAD } from "../src/stored";
import { rate, readRecall, recallKey, writeRecall } from "../src/study/recall";
import { useRecall, type RecallApi } from "../src/study/useRecall";
import { addExcerpt, EMPTY_STUDY, removeExcerpt } from "../src/study/model";

beforeEach(() => { h.kv.clear(); h.other = undefined; h.old = false; });
const ribbon = (path: string, id: string): Sitting => ({ id, path, title: "", from: 1, stop: 9, at: 1000, far: 1 });

describe("a place to read to", () => {
  it("is kept beside the one another pane hung at the same moment", async () => {
    h.other = () => { h.kv.set(sitKey("ws"), writeSittings([ribbon("b.pdf", "bbbbbbbbbbbb")])); };
    await saveSitting("ws", ribbon("a.pdf", "aaaaaaaaaaaa"));
    expect((await loadSittings("ws")).map((s) => s.path)).toEqual(["a.pdf", "b.pdf"]);
  });
  it("is never written over a list that a newer Reader made", async () => {
    h.kv.set(sitKey("ws"), { v: 2, days: {} });
    await expect(saveSitting("ws", ribbon("a.pdf", "aaaaaaaaaaaa"))).rejects.toThrow(UNREAD);
    expect(h.kv.get(sitKey("ws"))).toEqual({ v: 2, days: {} });
  });
});

describe("a review", () => {
  it("keeps what was rated in another pane at the same moment", async () => {
    const KEY = recallKey("ws", "a.pdf"), ids = ["x1aaaaaaaaa", "x2aaaaaaaaa"], host = document.createElement("div"), told: string[] = [];
    const study = ids.reduce((s, id, n) => addExcerpt(s, { page: n + 1, quote: `Passage ${n}`, rects: [], rot: 0, chapter: "" }, id, n + 1), EMPTY_STUDY);
    const held = { on: true, keeps: true, study, go() {}, setOpen() {} } as never, deps = { tell: (t: string) => { told.push(t); }, say() {} };
    let api = null as unknown as RecallApi;
    const View = () => { api = useRecall(held, { path: "a.pdf", generation: 1, status: "ready" }, deps); return null; };
    const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 10)); });
    await act(async () => { render(<View />, host); }); await settle();
    await act(async () => { api.start(); }); await act(async () => { api.show(); });
    const [mine, theirs] = [api.current?.id as string, ids.find((id) => id !== api.current?.id) as string];
    h.other = () => { h.kv.set(KEY, writeRecall({ [theirs]: rate(undefined, 4, 5000) })); };
    await act(async () => { api.grade(3); }); await settle();
    expect(Object.keys(readRecall(h.kv.get(KEY))).sort()).toEqual([mine, theirs].sort());
    await act(async () => { render(null, host); });
  });
  it("says at its end when the next one comes back, the one rated last among them", async () => {
    const ids = ["x1aaaaaaaaa", "x2aaaaaaaaa"], host = document.createElement("div"), told: string[] = [];
    const study = ids.reduce((s, id, n) => addExcerpt(s, { page: n + 1, quote: `Passage ${n}`, rects: [], rot: 0, chapter: "" }, id, n + 1), EMPTY_STUDY);
    let api = null as unknown as RecallApi;
    const held = { on: true, keeps: true, loaded: true, study, go() {}, setOpen() {} } as never, deps = { tell: (t: string) => { told.push(t); }, say() {} };
    const View = () => { api = useRecall(held, { path: "a.pdf", generation: 1, status: "ready" }, deps); return null; };
    await act(async () => { render(<View />, host); await new Promise((r) => setTimeout(r, 10)); });
    await act(async () => { api.start(); });
    for (const grade of [4, 3] as const) { await act(async () => { api.show(); }); await act(async () => { api.grade(grade); await new Promise((r) => setTimeout(r, 10)); }); }
    expect(told).toEqual(["Review done: 2 excerpts. The next one comes back tomorrow."]);
    await act(async () => { render(null, host); });
  });
  it("goes on with the next excerpt when the one it is at is removed, and ends when none is left", async () => {
    const ids = ["x1aaaaaaaaa", "x2aaaaaaaaa"], host = document.createElement("div");
    let study = ids.reduce((s, id, n) => addExcerpt(s, { page: n + 1, quote: `Passage ${n}`, rects: [], rot: 0, chapter: "" }, id, n + 1), EMPTY_STUDY);
    let api = null as unknown as RecallApi;
    const deps = { tell() {}, say() {} };
    const View = () => { api = useRecall({ on: true, keeps: true, loaded: true, study, go() {}, setOpen() {} } as never, { path: "a.pdf", generation: 1, status: "ready" }, deps); return null; };
    const draw = () => act(async () => { render(<View />, host); await new Promise((r) => setTimeout(r, 10)); });
    const space = () => { const e = new KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented; };
    await draw();
    await act(async () => { api.start(); });
    expect(api.current?.id).toBe(ids[0]);
    study = removeExcerpt(study, ids[0] as string);
    await draw();
    expect(api.current?.id).toBe(ids[1]);
    expect(api.round).toMatchObject({ queue: [ids[1]], total: 1, shown: false });
    study = removeExcerpt(study, ids[1] as string);
    await draw();
    expect(api.round).toBeNull();
    expect(space()).toBe(false);
    await act(async () => { render(null, host); });
  });
});

it("a host from before swaps is written to as it was", async () => {
  h.old = true;
  await onTop((await import("@mini/sdk")).mini.kv, "k", "ws", (raw) => [raw, 1]);
  expect(h.kv.get("k")).toEqual([undefined, 1]);
});
