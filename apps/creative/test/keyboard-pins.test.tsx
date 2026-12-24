// @vitest-environment happy-dom
// Comment pins (Labs) by keyboard: Comment leads to the cards and Enter picks one, and the keyboard stays with the card when
// its comment is resolved or deleted and the pin goes.
import type { CollabStatus } from "@mini/sdk";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Session } from "../src/Session";

const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("not on the page"); return v; };

const fx = vi.hoisted(() => ({ rooms: new Map<string, unknown>(), settings: {} as Record<string, unknown>, toasts: [] as string[] }));

vi.mock("@mini/sdk", async (original) => {
  const sdk = await original<typeof import("@mini/sdk")>();
  return {
    ...sdk,
    mini: {
      collab: { scope: () => ({ kind: "personal", key: "k", label: { workspace: "k" } }), onScope: () => () => {}, room: async (name: string) => fx.rooms.get(name.startsWith("p.") ? "pins" : "board") },
      get settings() { return fx.settings; },
      on: () => () => {},
      ui: { setTitle: () => {}, toast: (t: string) => { fx.toasts.push(t); } },
    },
  };
});

const by = { id: "me", name: "Rico" };
const ana = { id: "ana", name: "Ana" };
type Row = { id: string; value: unknown };

function fakeRoom(list: Row[]) {
  const status: CollabStatus = "live";
  const watch = new Set<() => void>();
  const room = {
    scope: { kind: "personal", key: "k", label: { workspace: "k" }, self: by }, status, readOnly: false,
    capabilities: { canArrange: true, canRead: true },
    entries: () => [...list], arrangement: () => ({}), presence: () => [], setPresence: vi.fn(), arrange: async () => {},
    subscribe(event: string, cb: () => void) {
      if (event !== "change") return () => {};
      watch.add(cb);
      return () => { watch.delete(cb); };
    },
    change: () => { for (const cb of watch) cb(); },
    get: (id: string) => list.find((e) => e.id === id), close: vi.fn(),
    patch: vi.fn(async () => {}),
    batch: vi.fn(async (ops: { op: string; id: string }[]) => { for (const o of ops) if (o.op === "del") list.splice(list.findIndex((e) => e.id === o.id), 1); room.change(); }),
    update: vi.fn(async (id: string, value: unknown) => {
      const i = list.findIndex((e) => e.id === id);
      if (i >= 0) list[i] = { id, value }; else list.push({ id, value });
      room.change();
    }),
    put(row: Row) { list.push(row); room.change(); },
  };
  return room;
}

let root: HTMLDivElement;
// happy-dom lays nothing out: give every element a box, so pins have somewhere to go.
const box = { x: 0, y: 0, left: 0, top: 0, right: 200, bottom: 120, width: 200, height: 120, toJSON: () => ({}) } as DOMRect;
beforeEach(() => {
  root = document.body.appendChild(document.createElement("div"));
  localStorage.clear();
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(box);
});
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  fx.settings = {};
  fx.rooms.clear();
  fx.toasts = [];
  vi.restoreAllMocks();
});
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 10)); });
const cards: Row[] = [
  { id: "c1", value: { t: "card", text: "Smaller first release", lane: "ideas", by, at: 1 } },
  { id: "c2", value: { t: "card", text: "Ask the support team", lane: "ideas", by: ana, at: 2 } },
];

async function open(settings: Record<string, unknown>, pins: Row[] = []) {
  fx.settings = settings;
  const board = fakeRoom([...cards]);
  const pinRoom = fakeRoom(pins);
  fx.rooms.set("board", board);
  fx.rooms.set("pins", pinRoom);
  await act(async () => { render(<Session opening={{ session: "x1", title: "Offsite ideas", kind: "brainstorm" }} onBack={() => {}} />, root); });
  await settle();
  await settle();
  return pinRoom;
}
const dock = () => root.querySelector(".pin-dock");
const pins = () => [...root.querySelectorAll<HTMLButtonElement>(".pins-layer .pin")];
const dialog = () => document.body.querySelector<HTMLElement>('[role="dialog"]');
const card = (id: string) => root.querySelector<HTMLElement>(`.card[data-card="${id}"]`);
function press(key: string, target: EventTarget = document.body) {
  target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
}

const at = () => document.activeElement as HTMLElement | null;
const button = (name: string, within: ParentNode = document.body) => [...within.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === name || b.getAttribute("aria-label") === name);
/** Pressed from the keyboard: it has the keyboard, and its click carries no pointer. */
const enter = async (b: HTMLButtonElement | undefined) => {
  b?.focus();
  expect(at()).toBe(b);
  await act(async () => { b?.click(); });
  await settle();
};

describe("comment pins by keyboard", () => {
  it("Comment leads to the cards, and Enter opens the comment on the one chosen", async () => {
    await open({ labsPins: true });
    await enter(button("Comment", must(dock())));
    expect(dock()?.textContent).toContain("Choose a card, then press Enter");
    const first = at();
    expect(first?.matches(".card[data-card]")).toBe(true);
    await act(async () => { press("ArrowDown", must(first)); });
    const chosen = must(at());
    expect(chosen.dataset.card).not.toBe(first?.dataset.card);
    await act(async () => { press("Enter", chosen); });
    await settle();
    expect(dialog()?.getAttribute("aria-label")).toBe("New comment");
    expect(dialog()?.textContent).toContain(chosen.dataset.card === "c1" ? "Smaller first release" : "Ask the support team");
  });

  it("stopping goes back to Comment", async () => {
    await open({ labsPins: true });
    await enter(button("Comment", must(dock())));
    await enter(button("Stop placing a comment", must(dock())));
    expect(at()).toBe(button("Comment", must(dock())));
  });

  it("Enter on a card does nothing while no comment is being placed", async () => {
    await open({ labsPins: true });
    card("c1")?.focus();
    await act(async () => { press("Enter", must(card("c1"))); });
    await settle();
    expect(dialog()).toBeNull();
  });

  it.each([["Resolve", ana], ["Delete", by]])("%s keeps the keyboard with the card its pin was on", async (name, who) => {
    await open({ labsPins: true }, [{ id: "p:a", value: { t: "pin", on: { card: "c2" }, text: "Who owns this?", by: who, at: 5 } }]);
    await enter(pins()[0]);
    await enter(button(name, must(dialog())));
    expect(pins()).toHaveLength(0);
    expect(at()).toBe(card("c2"));
  });
});
