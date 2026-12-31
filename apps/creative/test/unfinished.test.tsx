// @vitest-environment happy-dom
// Unfinished cards outlive Creative: words not added and edits not saved are there after it was closed, on this device, for the
// person who wrote them alone. Added, cancelled, old, or in a session that has gone, they are forgotten.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { KEEP_AFTER_MS, KEEP_FOR_MS, ownerOf, ASIDE_PREFIX, UnfinishedCards, unfinishedKey, unsentKey, UNFINISHED_PREFIX, type UnfinishedKv } from "../src/unfinished";

type Scope = { kind: string; key: string; workspaceId: string; label: { workspace: string }; role: string; capabilities: object; self?: { id: string; name: string } };
const fx = vi.hoisted(() => ({ rooms: new Map<string, unknown>(), scope: undefined as unknown, onScope: new Set<(s: unknown) => void>(), kv: new Map<string, unknown>(), kvUp: true }));
vi.mock("@mini/sdk", async original => ({ ...(await original<object>()), mini: {
  collab: {
    scope: () => fx.scope,
    onScope: (fn: (s: unknown) => void) => { fx.onScope.add(fn); return () => { fx.onScope.delete(fn); }; },
    room: async (name: string) => fx.rooms.get(name) ?? fx.rooms.get("*"),
  },
  kv: {
    get: async (k: string) => fx.kv.get(k),
    set: async (k: string, v: unknown) => { fx.kv.set(k, v); },
    delete: async (k: string) => { fx.kv.delete(k); },
    list: async (p: string) => { if (!fx.kvUp) throw new Error("No storage"); return [...fx.kv.keys()].filter((k) => k.startsWith(p)); },
  },
  onViewParams: () => () => {},
  activeInterval: () => () => {},
  settings: {}, on: () => () => {},
  ui: { setTitle: () => {} },
} }));

const rico = { id: "me", name: "Rico" }, amy = { id: "amy", name: "Amy" };
const team = (self: Scope["self"]): Scope => ({ kind: "workspace", key: "w:a/o/ws", workspaceId: "ws", label: { workspace: "Studio" }, role: "member", capabilities: { canRead: true, canWrite: true, canArrange: true, isPersonal: false }, self });
const card = (id: string, text: string) => ({ id, value: { t: "card", text, lane: "ideas", by: rico, at: 1 } });
function fakeRoom(entries: { id: string; value: unknown }[]) {
  return {
    scope: fx.scope, status: "live", readOnly: false,
    capabilities: { canArrange: true, canRead: true, canWrite: true },
    entries: () => [...entries], arrangement: () => ({}), presence: () => [], setPresence: vi.fn(), arrange: async () => {},
    subscribe: () => () => {}, get: (id: string) => entries.find((e) => e.id === id), close: vi.fn(),
    patch: vi.fn(async () => {}), batch: vi.fn(async () => {}), update: vi.fn(async () => {}),
  };
}
const listing = (...ids: string[]) => fakeRoom(ids.map((id, i) => ({ id, value: { title: `Session ${id}`, kind: "brainstorm", by: rico, at: i + 1 } })));

let root: HTMLDivElement;
const settle = () => act(async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); });
const openCreative = async () => { await act(async () => { render(<App />, root); }); await settle(); };
const closeCreative = async () => { await act(async () => { render(null, root); }); await settle(); };
beforeEach(() => {
  fx.scope = team(rico); fx.onScope.clear(); fx.kv.clear(); fx.kvUp = true;
  fx.rooms.set("sessions", listing("x1", "x2"));
  fx.rooms.set("*", fakeRoom([card("c1", "Hack week")]));
  root = document.body.appendChild(document.createElement("div"));
});
afterEach(async () => { await closeCreative(); root.remove(); for (const n of document.body.querySelectorAll(".slide-out")) n.remove(); });

const enter = async (id: string) => {
  const row = root.querySelector<HTMLButtonElement>(`.session-row[data-session="${id}"] .session-open`);
  if (!row) throw new Error(`Missing row ${id}`);
  await act(async () => { row.click(); });
  await settle();
};
const field = () => {
  const el = root.querySelector<HTMLTextAreaElement>('section.lane[aria-label="Ideas"] .lane-add textarea');
  if (!el) throw new Error("Missing add field");
  return el;
};
const editor = () => root.querySelector<HTMLTextAreaElement>(".card-edit textarea");
const type = (el: HTMLTextAreaElement | null, v: string) => act(() => { if (!el) throw new Error("Missing field"); el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); });
const press = (el: Element | null, key: string) => act(async () => { (el as HTMLElement).focus(); el?.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); });
const unfinished = () => [...root.querySelectorAll(".session-row")].filter((r) => r.querySelector(".unfinished")).map((r) => (r as HTMLElement).dataset.session);
const keptKeys = () => [...fx.kv.keys()].filter((k) => k.startsWith(UNFINISHED_PREFIX));

describe("closing Creative and opening it again", () => {
  it("finds the new card and the edit where they were, and the list says so", async () => {
    await openCreative();
    await enter("x1");
    await type(field(), "Ask the team about da");
    await press(root.querySelector('[data-card="c1"]'), "e");
    await type(editor(), "Hack week in Ma");
    await closeCreative();
    await openCreative();
    expect(unfinished()).toEqual(["x1"]);
    await enter("x1");
    expect(field().value).toBe("Ask the team about da");
    expect(editor()?.value).toBe("Hack week in Ma");
  });

  it("finds an edit that Escape closed still closed, with its words behind Edit", async () => {
    await openCreative();
    await enter("x1");
    await press(root.querySelector('[data-card="c1"]'), "e");
    await type(editor(), "Hack week in May");
    await press(editor(), "Escape");
    await closeCreative();
    await openCreative();
    await enter("x1");
    expect(editor()).toBeNull();
    expect(root.querySelector('[data-card="c1"] .card-text')?.textContent).toBe("Hack week");
    await act(async () => { root.querySelector<HTMLButtonElement>(".change-kept")?.click(); });
    expect(editor()?.value).toBe("Hack week in May");
  });

  it("forgets words that were added or cancelled", async () => {
    await openCreative();
    await enter("x1");
    await type(field(), "Try Lisbon");
    await press(root.querySelector('[data-card="c1"]'), "e");
    await type(editor(), "Never mind");
    await act(async () => { window.dispatchEvent(new Event("pagehide")); });
    expect(keptKeys()).toHaveLength(1);
    await act(async () => { [...(editor()?.closest("form")?.querySelectorAll("button") ?? [])].find((b) => b.textContent === "Cancel")?.click(); });
    await press(field(), "Enter");
    await settle();
    expect(keptKeys()).toEqual([]);
    await closeCreative();
    await openCreative();
    expect(unfinished()).toEqual([]);
  });

  it("never shows them to another account, also when it signs in with the session open", async () => {
    await openCreative();
    await enter("x1");
    await type(field(), "Only mine");
    await act(async () => { fx.scope = team(amy); for (const fn of [...fx.onScope]) fn(fx.scope); });
    // The words are read first, and then the session opens afresh.
    await settle();
    await settle();
    expect(field().value).toBe("");
    await type(field(), "Amy's own");
    await closeCreative();
    await openCreative();
    await enter("x1");
    expect(field().value).toBe("Amy's own");
    await closeCreative();
    fx.scope = team(rico);
    await openCreative();
    await enter("x1");
    expect(field().value).toBe("Only mine");
  });

  it("lets go of a session that is no longer on the list", async () => {
    await openCreative();
    await enter("x1");
    await type(field(), "Going");
    await closeCreative();
    expect(keptKeys()).toHaveLength(1);
    fx.rooms.set("sessions", listing("x2"));
    await openCreative();
    expect(keptKeys()).toEqual([]);
  });

  it("opens a session as usual when the storage cannot be read, and writes nothing over it", async () => {
    fx.kvUp = false;
    await openCreative();
    await enter("x1");
    await type(field(), "Still here");
    await closeCreative();
    expect(keptKeys()).toEqual([]);
  });
});

describe("the words kept on this device", () => {
  const owner = { scope: "w:a/o/ws", person: "me", workspace: "ws" };
  const kv: UnfinishedKv = {
    get: async <T,>(k: string) => fx.kv.get(k) as T | undefined, set: async (k, v) => { fx.kv.set(k, v); },
    delete: async (k) => { fx.kv.delete(k); }, list: async (p = "") => [...fx.kv.keys()].filter((k) => k.startsWith(p)),
  };
  const at = (session: string) => (fx.kv.get(unfinishedKey(owner, session)) as { at: number } | undefined)?.at;
  afterEach(() => { vi.useRealTimers(); });

  it("are written a moment after typing begins, and only when they changed", async () => {
    vi.useFakeTimers();
    let now = 1000;
    const cards = new UnfinishedCards(() => kv, () => now);
    await cards.open(owner);
    cards.unsent.set(unsentKey("x1", "ideas"), "One");
    expect(at("x1")).toBeUndefined();
    await vi.advanceTimersByTimeAsync(KEEP_AFTER_MS);
    expect(at("x1")).toBe(1000);
    now = 2000;
    cards.unsent.set(unsentKey("x1", "ideas"), "One");
    await vi.advanceTimersByTimeAsync(KEEP_AFTER_MS);
    expect(at("x1")).toBe(1000);
  });

  it("go after 30 days without a change, and stay when they cannot be read", async () => {
    const words = (when: number) => ({ at: when, lanes: { ideas: "Old" }, edits: {} });
    fx.kv.set(unfinishedKey(owner, "old"), words(0));
    fx.kv.set(unfinishedKey(owner, "new"), words(1000));
    fx.kv.set(unfinishedKey(owner, "bad"), { at: 1000, lanes: { ideas: 4 }, edits: { c1: { base: { t: "vote" }, text: "x" } } });
    const cards = new UnfinishedCards(() => kv, () => KEEP_FOR_MS + 500);
    await cards.open(owner);
    await Promise.resolve();
    expect([...cards.unsent.keys()]).toEqual([unsentKey("new", "ideas")]);
    await vi.waitFor(() => expect(keptKeys()).not.toContain(unfinishedKey(owner, "old")));
    await new Promise((r) => setTimeout(r, 5));
    expect(keptKeys()).toEqual([unfinishedKey(owner, "new"), unfinishedKey(owner, "bad")]);
  });

  it("that cannot be read, or only in part, are copied before new words are written there, and not written over without the copy", async () => {
    const bad = { at: 1000, lanes: { ideas: 4 }, edits: {} }, part = { at: 1000, lanes: { ideas: "Read", later: { rich: "Not read" } }, edits: {} };
    fx.kv.set(unfinishedKey(owner, "bad"), bad).set(unfinishedKey(owner, "part"), part);
    const aside = () => [...fx.kv].filter(([k]) => k.startsWith(ASIDE_PREFIX)).map(([, v]) => v);
    let full = true;
    const store: UnfinishedKv = { ...kv, set: async (k, v) => { if (full) throw new Error("The disk is full"); fx.kv.set(k, v); } };
    const cards = new UnfinishedCards(() => store, () => 2000);
    await cards.open(owner);
    const say = async (session: string, text: string) => { cards.unsent.set(unsentKey(session, "ideas"), text); cards.flush(); await new Promise((r) => setTimeout(r, 5)); };
    await say("bad", "New");
    expect([fx.kv.get(unfinishedKey(owner, "bad")), aside()]).toEqual([bad, []]);
    full = false;
    await say("bad", "New words");
    expect(aside()).toEqual([bad]);
    expect(fx.kv.get(unfinishedKey(owner, "bad"))).toMatchObject({ lanes: { ideas: "New words" } });
    // Finished with the words that were read: the rest is still in the copy.
    cards.unsent.delete(unsentKey("part", "ideas"));
    await new Promise((r) => setTimeout(r, 5));
    expect(aside()).toEqual([bad, part]);
    expect(fx.kv.has(unfinishedKey(owner, "part"))).toBe(false);
  });

  it("of two windows with one session open are all kept, and what one window added or cancelled goes alone", async () => {
    const key = unfinishedKey(owner, "x1"), lanes = () => (fx.kv.get(key) as { lanes: object; edits: object } | undefined)?.lanes;
    const wait = () => new Promise((r) => setTimeout(r, 5));
    const here = new UnfinishedCards(() => kv, () => 2000), there = new UnfinishedCards(() => kv, () => 2000);
    await here.open(owner); await there.open(owner);
    here.unsent.set(unsentKey("x1", "ideas"), "A long thought"); here.flush(); await wait();
    there.unsent.set(unsentKey("x1", "later"), "Another"); there.flush(); await wait();
    expect(lanes()).toEqual({ ideas: "A long thought", later: "Another" });
    there.unsent.delete(unsentKey("x1", "later")); await wait();
    expect(lanes()).toEqual({ ideas: "A long thought" });
    const base = { t: "card" as const, text: "Hack week", lane: "ideas", by: rico, at: 1 };
    there.unsaved.set(unsentKey("x1", "c1"), { base, text: "Hack month" }); there.flush(); await wait();
    here.unsent.delete(unsentKey("x1", "ideas")); await wait();
    expect(fx.kv.get(key)).toEqual({ at: 2000, lanes: {}, edits: { c1: { base, text: "Hack month" } } });
    there.unsaved.delete(unsentKey("x1", "c1")); await wait();
    expect(fx.kv.has(key)).toBe(false);
  });

  it("typed in the last moment are written at once when the window closes, beside the ones of the other window it knows of", async () => {
    const key = unfinishedKey(owner, "x1");
    fx.kv.set(key, { at: 1000, lanes: { ideas: "Theirs" }, edits: {} });
    const cards = new UnfinishedCards(() => kv, () => 2000);
    await cards.open(owner);
    cards.unsent.set(unsentKey("x1", "later"), "Last words");
    const get = vi.fn(kv.get), was = kv.get;
    kv.get = get as typeof kv.get;
    cards.flush(true);
    await new Promise((r) => setTimeout(r, 5));
    kv.get = was;
    expect(get).not.toHaveBeenCalled();
    expect(fx.kv.get(key)).toMatchObject({ lanes: { ideas: "Theirs", later: "Last words" } });
  });

  it("belong to nobody when the workspace does not say who is signed in", () => {
    expect(ownerOf({ kind: "workspace", key: "w" })).toBeNull();
    expect(ownerOf({ kind: "personal", key: "p:k" })).toEqual({ scope: "p:k", person: "me" });
    expect(ownerOf(team(amy))).toEqual({ scope: "w:a/o/ws", person: "amy", workspace: "ws" });
  });
});
