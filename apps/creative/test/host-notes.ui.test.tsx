// @vitest-environment happy-dom
// How it went, for the host (Labs): only the person who hosted a session that has ended gets the notes, from the recap;
// who was here is kept on this device while they host.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { voteId, type Entry, type Item } from "../src/model";

const fx = vi.hoisted(() => ({
  room: undefined as unknown,
  snap: undefined as unknown as Record<string, unknown>,
  settings: {} as Record<string, unknown>,
  listeners: new Set<() => void>(),
}));

vi.mock("@mini/sdk", async (original) => {
  const sdk = await original<typeof import("@mini/sdk")>();
  return {
    ...sdk,
    mini: {
      collab: { scope: () => ({ kind: "personal", key: "k", label: { workspace: "k" } }), onScope: () => () => {}, room: async () => fx.room },
      get settings() { return fx.settings; }, on: () => () => {}, ui: { setTitle: () => {} },
    },
    liveSession: () => ({
      snapshot: () => fx.snap,
      subscribe: (f: () => void) => { fx.listeners.add(f); return () => { fx.listeners.delete(f); }; },
      close() {}, lookAt: vi.fn(), spotlight: vi.fn(async () => ({ ok: true })), start: vi.fn(async () => ({ ok: true })),
    }),
  };
});
const { Session } = await import("../src/Session");
const { loadSeen } = await import("../src/hostNotes");

const rico = { id: "u1", name: "Rico" };
const mae = { id: "u2", name: "Mae" };
const T0 = 1_700_000_000_000;
const card = (id: string, by = rico, at = T0 + 60_000): Entry<Item> => ({ id, value: { t: "card", text: `Card ${id}`, lane: "ideas", by, at } });
const vote = (c: string, by: { id: string; name: string }): Entry<Item> => ({ id: voteId(c, by.id), value: { t: "vote", card: c, by, at: T0 + 120_000 } });
const person = (p: { id: string; name: string }, me: boolean) => ({ ...p, hue: me ? null : 2, me, host: p.id === "u1", hand: null, reaction: null, focus: null });

function snap(phase: "live" | "ended", host = rico): Record<string, unknown> {
  return {
    state: { title: "Offsite ideas", kind: "brainstorm", host, startedAt: T0, endedAt: phase === "ended" ? T0 + 20 * 60_000 : null, timer: null, spotlight: null },
    phase, people: [person(rico, true), person(mae, false)], hands: [], bursts: [],
    me: { id: "u1", name: "Rico", hand: false, host: host.id === "u1" && phase === "live" },
    hostHere: phase === "live", canStart: false, canControl: phase === "live" && host.id === "u1", canTakeOver: false,
  };
}

function fakeRoom(entries: Entry<Item>[]) {
  return {
    scope: { kind: "personal", key: "k", label: { workspace: "k" }, self: rico },
    status: "live", readOnly: false, capabilities: { canArrange: true, canRead: true },
    entries: () => [...entries], arrangement: () => ({}), presence: () => [], setPresence: vi.fn(), arrange: async () => {},
    subscribe: () => () => {}, get: (id: string) => entries.find((e) => e.id === id), close: vi.fn(),
    patch: vi.fn(async () => {}), batch: vi.fn(async () => {}), update: vi.fn(async () => {}),
  };
}

let root: HTMLDivElement;
beforeEach(() => {
  root = document.body.appendChild(document.createElement("div"));
  fx.listeners.clear();
  fx.settings = { labsHostNotes: true };
  localStorage.clear();
  sessionStorage.clear();
});
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  for (const d of document.querySelectorAll(".creative-host-notes")) d.closest("dialog, [role=dialog]")?.remove();
});

async function open(session: string, host = rico) {
  fx.snap = snap("live", host);
  fx.room = fakeRoom([card("a"), card("b", mae), vote("a", mae)]);
  await act(async () => { render(<Session opening={{ session, title: "Offsite ideas", kind: "brainstorm" }} onBack={() => {}} />, root); });
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
}
const end = (host = rico) => act(() => { fx.snap = snap("ended", host); for (const f of fx.listeners) f(); });
const notesButton = () => [...root.querySelectorAll<HTMLButtonElement>("section.recap button")].find((b) => b.textContent === "How it went");

describe("How it went, for the host", () => {
  it("keeps who was here while I host, and offers the notes in the recap once it ends", async () => {
    await open("hn-1");
    expect(loadSeen("hn-1").map((p) => p.name)).toEqual(["Rico", "Mae"]);
    expect(notesButton()).toBeUndefined();
    await end();
    const button = notesButton();
    expect(button).toBeDefined();
    await act(() => { button?.click(); });
    const dialog = document.querySelector(".creative-host-notes");
    expect(dialog?.textContent).toContain("Only you see these notes.");
    expect(dialog?.textContent).toContain("It ran for 20 minutes. 2 people came, 2 added cards and 1 voted.");
    expect(dialog?.textContent).toContain("What drew people in");
    expect(dialog?.textContent).toContain("Card a");
  });

  it("is not offered to someone who did not host", async () => {
    await open("hn-2", mae);
    await end(mae);
    expect(root.querySelector("section.recap")).not.toBeNull();
    expect(notesButton()).toBeUndefined();
  });

  it("is not offered with the lab off, and keeps nobody", async () => {
    fx.settings = {};
    await open("hn-3");
    expect(loadSeen("hn-3")).toEqual([]);
    await end();
    expect(notesButton()).toBeUndefined();
  });
});
