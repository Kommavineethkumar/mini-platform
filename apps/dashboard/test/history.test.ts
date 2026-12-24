// Undo and Redo for the layout (core/history.ts), and what the store does with them.
import { describe, expect, it, vi } from "vitest";
import { back, carry, forward, historyKey, MAX_STEPS, NO_HISTORY, record, type Step } from "../src/core/history";
import { DOC_KEY, parseImport } from "../src/core/doc";
import { INBOX_PREFIX, queueSpec } from "../src/core/inbox";
import type { HostApi } from "../src/client";
import { Store, type Kv } from "../src/store";
import type { CustomWidget, Doc, Instance } from "../src/core/types";

const tile = (id: string, b = "clock"): Instance => ({ id, ref: { t: "builtin", id: b }, size: "m" });
const doc = (items: Instance[], o: Partial<Doc> = {}): Doc => ({ v: 1, items, customs: {}, edited: true, seeded: [], ...o });
const ids = (d: Doc | null | undefined) => (d?.items ?? []).map((i) => i.id);

describe("history", () => {
  const step = (before: Doc): Step => ({ before, said: "Back." });

  it("goes back and forward one change at a time, and a new change ends what could be done again", () => {
    const a = doc([tile("a")]), ab = doc([tile("a"), tile("b")]), b = doc([tile("b")]);
    let h = record(record(NO_HISTORY, step(a)), step(ab));
    const one = back(h, b);
    expect(ids(one?.doc)).toEqual(["a", "b"]);
    const two = back(one?.history ?? h, ab);
    expect(ids(two?.doc)).toEqual(["a"]);
    expect(back(two?.history ?? h, a)).toBeNull();
    const again = forward(two?.history ?? h, a);
    expect(ids(again?.doc)).toEqual(["a", "b"]);
    h = record(two?.history ?? h, step(a));
    expect(forward(h, b)).toBeNull();
  });

  it("keeps a bounded number of changes", () => {
    let h = NO_HISTORY;
    for (let i = 0; i < MAX_STEPS + 5; i++) h = record(h, step(doc([tile(`t${i}`)])));
    expect(h.undo).toHaveLength(MAX_STEPS);
    expect(ids(h.undo[0]?.before)).toEqual(["t5"]);
  });

  it("never offers a tile twice: what was already offered or placed stays noted", () => {
    const h = record(NO_HISTORY, step(doc([], { seeded: ["x"], inboxSeen: ["q1"] })));
    expect(back(h, doc([], { seeded: ["y"], inboxSeen: ["q2"] }))?.doc).toMatchObject({ seeded: ["x", "y"], inboxSeen: ["q1", "q2"] });
  });

  it("tiles that arrived by themselves join what is kept; a whole new layout does not", () => {
    const c: CustomWidget = { id: "c1", title: "Built", source: { action: "x" }, template: "list", map: {}, refreshSec: 60 };
    const was = doc([tile("a")]), now = doc([tile("a"), { id: "n", ref: { t: "custom", id: "c1" }, size: "m" }], { customs: { c1: c } });
    const h = carry(record(NO_HISTORY, step(doc([tile("a"), tile("gone")]))), was, now);
    expect(ids(h?.undo[0]?.before)).toEqual(["a", "gone", "n"]);
    expect(h?.undo[0]?.before.customs.c1).toEqual(c);
    expect(carry(NO_HISTORY, was, doc([tile("z")]))).toBeNull();
  });

  it("reads the keys, but not while text is being typed", () => {
    const key = (o: Partial<KeyboardEvent>, target: EventTarget | null = null) => historyKey({ key: "z", ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, repeat: false, isComposing: false, defaultPrevented: false, target, ...o });
    expect(key({ metaKey: true })).toBe("undo");
    expect(key({ ctrlKey: true })).toBe("undo");
    expect(key({ ctrlKey: true, shiftKey: true, key: "Z" })).toBe("redo");
    expect(key({ ctrlKey: true, key: "y" })).toBe("redo");
    expect(key({})).toBeNull();
    expect(key({ metaKey: true, key: "y" })).toBeNull();
    const field = { closest: () => ({}) } as unknown as EventTarget;
    expect(key({ metaKey: true }, field)).toBeNull();
  });
});

function host(): HostApi {
  return {
    async widgets() { return { decls: [], source: "widgets" }; }, async actions() { return []; },
    async invokeRead() { return { kind: "metric", value: 1 }; }, async invokePerson() { return {}; },
    async activity() { return []; }, async requests() { return { ok: true, requests: [] }; },
    async summary() { return { count: 0, apps: [], sessions: null, source: "actions" }; },
    appIconUrl: () => "", openView: vi.fn(), async askAgent() { return "intent"; }, toast: vi.fn(),
  };
}
function setup(items: Instance[], o: { customs?: Doc["customs"]; workspace?: () => string } = {}) {
  const data = new Map<string, unknown>([[DOC_KEY, doc(items, { customs: o.customs ?? {} })]]);
  const kv: Kv = {
    async get(k) { return structuredClone(data.get(k) ?? null); }, async set(k, v) { data.set(k, structuredClone(v)); },
    async delete(k) { data.delete(k); }, async list(p) { return [...data.keys()].filter((k) => k.startsWith(p ?? "")); },
  };
  return { data, s: new Store({ host: host(), kv, saveDelayMs: 0, workspace: o.workspace }) };
}

describe("Undo on the dashboard", () => {
  it("brings back a removed tile where it was, with its settings and a widget the person built", async () => {
    const c: CustomWidget = { id: "c1", title: "Sales", source: { action: "x" }, template: "list", map: {}, refreshSec: 60 };
    const mine: Instance = { id: "m", ref: { t: "custom", id: "c1" }, size: "l", title: "My sales", input: { n: 1 } };
    const { s, data } = setup([tile("a"), mine, tile("z")], { customs: { c1: c } });
    await s.load();
    s.remove("m"); s.did("My sales removed.");
    expect(s.doc.value?.customs).toEqual({});
    expect(s.toastOffer.value).toBe("undo");
    s.undo();
    expect(ids(s.doc.value)).toEqual(["a", "m", "z"]);
    expect(s.doc.value?.items[1]).toEqual(mine);
    expect(s.doc.value?.customs.c1).toEqual(c);
    expect(s.toastText.value).toBe("My sales is back.");
    expect(s.toastOffer.value).toBe("redo");
    await s.flush();
    expect(ids(data.get(DOC_KEY) as Doc)).toEqual(["a", "m", "z"]);
    s.redo();
    expect(ids(s.doc.value)).toEqual(["a", "z"]);
    s.dispose();
  });

  it("takes back a move, a size, a look, a reset and an import, newest first", async () => {
    const { s } = setup([tile("a"), tile("b", "links")]);
    await s.load();
    s.reorder(["b", "a"], "b"); s.resize("a", "s"); s.styleTile("a", { tint: "ok" });
    const built = s.doc.value;
    s.resetToDefault();
    const read = parseImport(JSON.stringify({ items: [{ id: "i", ref: { t: "builtin", id: "clock" }, size: "s" }] }));
    if (!read.ok) throw new Error(read.error);
    s.replaceDoc(read.doc);
    s.undo(); s.undo();
    expect(s.doc.value?.items).toEqual(built?.items);
    s.undo();
    expect(s.doc.value?.items.find((i) => i.id === "a")?.style).toBeUndefined();
    s.undo();
    expect(s.doc.value?.items.find((i) => i.id === "a")?.size).toBe("m");
    s.undo();
    expect(ids(s.doc.value)).toEqual(["a", "b"]);
    expect(s.canUndo.value).toBe(false);
    s.dispose();
  });

  it("settings and a new name are one change, and a press that changes nothing is none", async () => {
    const { s } = setup([tile("a")]);
    await s.load();
    s.resize("a", "m"); s.did("Clock and date, size M.");
    expect(s.canUndo.value).toBe(false);
    expect(s.toastOffer.value).toBeUndefined();
    s.asOne("Old settings.", "a", () => { s.setSettings("a", { x: 1 }); s.rename("a", "Home"); });
    s.undo();
    expect(s.doc.value?.items[0]).toEqual(tile("a"));
    expect(s.canUndo.value).toBe(false);
    s.dispose();
  });

  it("a widget the Agent built meanwhile stays when an older change is taken back", async () => {
    const { s, data } = setup([tile("a"), tile("b")]);
    await s.load();
    s.remove("a");
    const { inbox } = queueSpec([], { title: "Built", action: "x.y.v1", template: "metric" });
    const entry = inbox[0] as { id: string };
    data.set(INBOX_PREFIX + entry.id, entry);
    await s.pullInbox();
    expect(s.doc.value?.items).toHaveLength(2);
    s.undo();
    expect(s.doc.value?.items.map((i) => (i.ref.t === "custom" ? "built" : i.id))).toEqual(["a", "b", "built"]);
    await s.pullInbox();
    expect(s.doc.value?.items).toHaveLength(3);
    s.dispose();
  });

  it("a shared layout that took the place of the person's own can be taken back", async () => {
    const { s, data } = setup([tile("a"), tile("b", "links")]);
    await s.load();
    data.set(`${INBOX_PREFIX}l_1`, { id: "l_1", layout: { name: "Team", items: [{ widget: "builtin:clock", size: "s" }] }, at: 1 });
    await s.pullInbox();
    expect(s.doc.value?.items).toHaveLength(1);
    expect(s.toastOffer.value).toBe("undo");
    s.undo();
    expect(ids(s.doc.value)).toEqual(["a", "b"]);
    s.dispose();
  });

  it("does not reach into another workspace", async () => {
    let ws = "one";
    const { s } = setup([tile("a"), tile("b")], { workspace: () => ws });
    await s.load();
    s.remove("a");
    ws = "two";
    await s.load();
    expect(s.canUndo.value).toBe(false);
    s.dispose();
  });
});
