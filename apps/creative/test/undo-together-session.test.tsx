// @vitest-environment happy-dom
// Undo together (Labs): in a live session, Ctrl+Z takes back only your own last change and keeps what someone did
// after you; a card you remove waits on the shelf in Changes for anyone to put back. Off by default, and with the switch
// off the session is exactly as before.
import type { CollabStatus } from "@mini/sdk";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Session } from "../src/Session";

const fx = vi.hoisted(() => ({ room: undefined as unknown, settings: {} as Record<string, unknown> }));

vi.mock("@mini/sdk", async original => {
  const sdk = await original<typeof import("@mini/sdk")>();
  return {
    ...sdk,
    mini: {
      collab: { scope: () => ({ kind: "personal", key: "k", label: { workspace: "k" } }), onScope: () => () => {}, room: async () => fx.room },
      get settings() { return fx.settings; }, on: () => () => {}, ui: { setTitle: () => {} },
    },
    liveSession: () => ({
      snapshot: () => ({
        state: null, phase: "idle", people: [], hands: [], bursts: [], me: { id: "me", name: "Rico", hand: false, host: false },
        hostHere: false, canStart: true, canControl: false, canTakeOver: false,
      }),
      subscribe: () => () => {}, close() {}, lookAt: vi.fn(),
    }),
  };
});

const me = { id: "me", name: "Rico" };
const asha = { id: "asha", name: "Asha", hue: 200 };
type Row = { id: string; value: Record<string, unknown> };
type Op = { op: "set"; id: string; value: Record<string, unknown> } | { op: "del"; id: string };

/** A room that keeps what is written to it and tells its listeners, as the real one does. */
function fakeRoom(list: Row[]) {
  const status: CollabStatus = "live";
  const listeners = new Set<(e: unknown) => void>();
  const emit = (entries: Row[], removed: string[], origin: "local" | "remote", by?: unknown) => {
    for (const fn of listeners) fn({ entries, removed, origin, by });
  };
  const apply = (ops: Op[], origin: "local" | "remote", by?: unknown) => {
    const set: Row[] = [], removed: string[] = [];
    for (const o of ops) {
      const at = list.findIndex((r) => r.id === o.id);
      if (o.op === "set") { const row = { id: o.id, value: o.value }; if (at >= 0) list[at] = row; else list.push(row); set.push(row); }
      else if (at >= 0) { list.splice(at, 1); removed.push(o.id); }
    }
    emit(set, removed, origin, by);
  };
  return {
    scope: { kind: "personal", key: "k", label: { workspace: "k" }, self: me }, status, readOnly: false,
    capabilities: { canArrange: true, canRead: true },
    entries: () => [...list], arrangement: () => ({}), presence: () => [], setPresence: vi.fn(), arrange: async () => {},
    subscribe: (type: string, fn: (e: unknown) => void) => { if (type === "change") listeners.add(fn); return () => listeners.delete(fn); },
    get: (id: string) => list.find((e) => e.id === id), close: vi.fn(),
    batch: vi.fn(async (ops: Op[]) => { apply(ops, "local"); }),
    patch: vi.fn(async () => {}), update: vi.fn(async () => {}),
    /** Me, writing from the board. */
    mine: (ops: Op[]) => apply(ops, "local"),
    /** Someone else, from another computer. */
    theirs: (ops: Op[], by: unknown) => apply(ops, "remote", by),
    list,
  };
}

const card = (text: string, lane = "ideas", by: unknown = me) => ({ t: "card", text, lane, by, at: 10 });
let root: HTMLDivElement;
beforeEach(() => { root = document.body.appendChild(document.createElement("div")); localStorage.clear(); });
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  fx.settings = {};
});

async function open(settings: Record<string, unknown>) {
  fx.settings = settings;
  const room = fakeRoom([{ id: "c1", value: card("Hack week") }, { id: "c2", value: card("Book club", "ideas", asha) }]);
  fx.room = room;
  await act(async () => { render(<Session opening={{ session: "x1", title: "Offsite ideas", kind: "brainstorm" }} onBack={() => {}} />, root); });
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  return room;
}
const press = async (key: string, mods: KeyboardEventInit = { ctrlKey: true }) => {
  await act(async () => { document.body.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...mods })); });
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
};
const text = (id: string) => (fx.room as ReturnType<typeof fakeRoom>).list.find((r) => r.id === id)?.value.text;
const openMore = async () => { await act(() => { root.querySelector<HTMLButtonElement>('.bar button[aria-label="More"]')?.click(); }); };
const menuItem = (words: string) => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((m) => m.textContent?.includes(words));

describe("Undo together in a session", () => {
  it("is off by default: Ctrl+Z changes nothing and Changes is not in More", async () => {
    const room = await open({});
    await act(async () => { room.mine([{ op: "set", id: "c1", value: card("Hack month") }]); });
    await press("z");
    expect(text("c1")).toBe("Hack month");
    expect(room.batch).not.toHaveBeenCalled();
    await openMore();
    expect(menuItem("Changes")).toBeUndefined();
  });

  it("takes back my own edit with Ctrl+Z, and puts it in again with Ctrl+Shift+Z", async () => {
    const room = await open({ labsUndoTogether: true });
    await act(async () => { room.mine([{ op: "set", id: "c1", value: card("Hack month") }]); });
    await press("z");
    expect(text("c1")).toBe("Hack week");
    await press("z", { ctrlKey: true, shiftKey: true });
    expect(text("c1")).toBe("Hack month");
  });

  it("says a card put in again was added, not removed", async () => {
    const room = await open({ labsUndoTogether: true });
    await act(async () => { room.mine([{ op: "set", id: "c9", value: card("Movie night") }]); });
    await press("z");
    expect(text("c9")).toBeUndefined();
    const said = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); return root.textContent; };
    expect(await said()).toContain("Undid: added “Movie night”.");
    await press("y");
    expect(text("c9")).toBe("Movie night");
    expect(await said()).toContain("Redid: added “Movie night”.");
  });

  it("keeps what someone else wrote after me", async () => {
    const room = await open({ labsUndoTogether: true });
    await act(async () => { room.mine([{ op: "set", id: "c1", value: card("Hack month", "later") }]); });
    await act(async () => { room.theirs([{ op: "set", id: "c1", value: card("Hack season", "later") }], asha); });
    await press("z");
    // My move goes back; Asha's words stay.
    expect(room.list.find((r) => r.id === "c1")?.value).toMatchObject({ text: "Hack season", lane: "ideas" });
    expect(root.textContent).toContain("Asha");
  });

  it("does not take back someone else's change", async () => {
    const room = await open({ labsUndoTogether: true });
    await act(async () => { room.theirs([{ op: "set", id: "c2", value: card("Book month", "ideas", asha) }], asha); });
    await press("z");
    expect(text("c2")).toBe("Book month");
    expect(room.batch).not.toHaveBeenCalled();
  });

  it("leaves Ctrl+Z to a field you are typing in", async () => {
    const room = await open({ labsUndoTogether: true });
    await act(async () => { room.mine([{ op: "set", id: "c1", value: card("Hack month") }]); });
    const field = root.appendChild(document.createElement("input"));
    await act(async () => { field.dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true, cancelable: true })); });
    expect(text("c1")).toBe("Hack month");
  });

  it("keeps a card I remove on the shelf, where anyone can put it back from Changes", async () => {
    const room = await open({ labsUndoTogether: true });
    await act(async () => { room.mine([{ op: "del", id: "c1" }]); });
    await act(async () => { await Promise.resolve(); });
    expect(room.list.find((r) => r.id === "sh:c1")?.value).toMatchObject({ t: "shelf", card: "c1" });
    await openMore();
    await act(() => { menuItem("Changes")?.click(); });
    const put = [...document.querySelectorAll<HTMLButtonElement>(".history-shelf button")].find((b) => b.textContent?.includes("Put back"));
    expect(put).toBeDefined();
    await act(async () => { put?.click(); await Promise.resolve(); });
    expect(text("c1")).toBe("Hack week");
    expect(room.list.some((r) => r.id === "sh:c1")).toBe(false);
  });

  it("puts a removed card back with the answers and stickers people gave it", async () => {
    const room = await open({ labsUndoTogether: true });
    const answer = { id: "a:c1:asha", value: { t: "answer", card: "c1", text: "In March, I think", by: { id: "asha", name: "Asha" }, at: 20 } };
    const sticker = { id: "k:c1:asha:star", value: { t: "sticker", card: "c1", kind: "star", x: 0.5, y: 0.5, tilt: 3, by: { id: "asha", name: "Asha" }, at: 21 } };
    await act(async () => { room.theirs([{ op: "set", ...answer }, { op: "set", ...sticker }], asha); });
    const c1 = root.querySelector<HTMLElement>('.card[data-card="c1"]');
    await act(async () => { c1?.focus(); c1?.dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true, cancelable: true })); await Promise.resolve(); });
    expect(text("c1")).toBeUndefined();
    expect(room.list.some((r) => r.id === answer.id)).toBe(false);
    await openMore();
    await act(() => { menuItem("Changes")?.click(); });
    const put = [...document.querySelectorAll<HTMLButtonElement>(".history-shelf button")].find((b) => b.textContent?.includes("Put back"));
    await act(async () => { put?.click(); await Promise.resolve(); });
    expect(text("c1")).toBe("Hack week");
    expect(text(answer.id)).toBe("In March, I think");
    expect(room.list.find((r) => r.id === sticker.id)?.value).toEqual(sticker.value);
  });

  const changes = async () => {
    await openMore();
    if (!menuItem("Changes")) await act(() => { menuItem("More for this session")?.click(); });
    await act(() => { menuItem("Changes")?.click(); });
    expect(document.querySelector(".history")).not.toBeNull();
    return () => document.querySelector(".history")?.textContent ?? "";
  };
  const wrote = (words: string, by: unknown, at = Date.now()) => ({ ...card(words, "ideas", by), at });

  it("names nobody for a card without a name, not even who removed it", async () => {
    const room = await open({ labsUndoTogether: true });
    const anon = { t: "card", text: "Pay is unfair", lane: "ideas", anon: true, at: 20 };
    await act(async () => { room.theirs([{ op: "set", id: "n1", value: anon }], undefined); });
    // The words of a card are changed by who wrote it, most likely, and so are its notes.
    await act(async () => { room.theirs([{ op: "set", id: "n1", value: { ...anon, text: "Pay is not fair" } }], asha); });
    await act(async () => { room.theirs([{ op: "set", id: "cd:n:n1", value: { t: "detail", part: "notes", card: "n1", text: "Look at last year", by: null, at: 30 } }], asha); });
    const read = await changes();
    expect(read()).toContain("Pay is not fair");
    expect(read()).toContain("Someone");
    expect(read()).not.toContain("Asha");
    // Mine, removed: everyone would read on the shelf who did it.
    await act(async () => { room.mine([{ op: "set", id: "n2", value: { ...anon, text: "I want to leave" } }]); });
    await act(async () => { room.mine([{ op: "del", id: "n2" }]); });
    await act(async () => { await Promise.resolve(); });
    expect(room.list.some((r) => r.id === "sh:n2")).toBe(false);
    // One that an older Mini kept says that it was removed, and not by whom.
    await act(async () => { room.theirs([{ op: "del", id: "n1" }, { op: "set", id: "sh:n1", value: { t: "shelf", card: "n1", items: [{ id: "n1", value: anon }], by: { id: "asha", name: "Asha" }, at: Date.now() } }], asha); });
    expect(document.querySelector(".history-shelf")?.textContent).toContain("Removed just now");
    expect(read()).not.toContain("Asha");
  });

  it("does not read out in Changes what lies face down in a writing round", async () => {
    const room = await open({ labsUndoTogether: true, labsRound: true });
    const now = Date.now();
    await act(async () => { room.theirs([{ op: "set", id: "round", value: { t: "round", starts: now - 1000, ends: now + 60_000, by: { id: "asha", name: "Asha" }, at: now - 1000 } }], asha); });
    const secret = wrote("Close the shop", { id: "asha", name: "Asha" });
    await act(async () => { room.theirs([{ op: "set", id: "s1", value: secret }], asha); });
    await act(async () => { room.theirs([{ op: "del", id: "s1" }, { op: "set", id: "sh:s1", value: { t: "shelf", card: "s1", items: [{ id: "s1", value: secret }], by: { id: "asha", name: "Asha" }, at: now } }], asha); });
    // Mine, taken away again before anyone could read it, stays unread.
    await act(async () => { room.mine([{ op: "set", id: "s2", value: wrote("Sell the van", me) }]); });
    await act(async () => { room.mine([{ op: "del", id: "s2" }]); });
    await act(async () => { await Promise.resolve(); });
    expect(room.list.some((r) => r.id === "sh:s2")).toBe(false);
    const read = await changes();
    expect(read()).not.toContain("Close the shop");
  });

  it("lists what another breakout table did only once everyone is back", async () => {
    const room = await open({ labsUndoTogether: true, labsBreakout: true });
    const read = await changes();
    const now = Date.now(), who = { id: "asha", name: "Asha" };
    const tables = { t: "breakout", groups: [{ id: "g0", name: "Ember", hue: 0, people: [me] }, { id: "g1", name: "Fern", hue: 2, people: [who] }], starts: now - 1000, ends: now + 60_000, by: who, at: now - 1000 };
    await act(async () => { room.theirs([{ op: "set", id: "breakout", value: tables }], asha); });
    await act(async () => { room.theirs([{ op: "set", id: "t1", value: wrote("Fern's plan", who) }], asha); });
    const gone = wrote("Fern's first try", who);
    await act(async () => { room.theirs([{ op: "set", id: "t2", value: gone }], asha); });
    await act(async () => { room.theirs([{ op: "del", id: "t2" }, { op: "set", id: "sh:t2", value: { t: "shelf", card: "t2", items: [{ id: "t2", value: gone }], by: who, at: now } }], asha); });
    expect(read()).not.toContain("Fern's");
    await act(async () => { room.theirs([{ op: "set", id: "breakout", value: { ...tables, ends: Date.now() - 1 } }], asha); });
    expect(read()).toContain("Fern's plan");
    expect(document.querySelector(".history-shelf")?.textContent).toContain("Fern's first try");
  });
});
