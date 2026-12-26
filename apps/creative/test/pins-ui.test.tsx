// @vitest-environment happy-dom
// Comment pins (Labs) on the screen: off by default, then a Comment pill, C to place a pin on a card, a thread to reply in
// with @ mentions, resolve, and other people's pins arriving live.
import type { CollabStatus } from "@mini/sdk";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Session } from "../src/Session";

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
      if (event !== "change" && event !== "access") return () => {};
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
async function type(field: HTMLTextAreaElement, text: string) {
  await act(async () => {
    field.value = text;
    field.setSelectionRange(text.length, text.length);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

describe("comment pins", () => {
  it("a reply being written stays to be copied when its writer may only view from then on, or the comment is resolved", async () => {
    const room = await open({ labsPins: true }, [{ id: "p:a", value: { t: "pin", on: { card: "c1" }, text: "Too small?", by: ana, at: 5 } }]);
    const reply = () => dialog()?.querySelector<HTMLTextAreaElement>('[aria-label="Reply"]'), send = () => [...(dialog()?.querySelectorAll("button") ?? [])].find((b) => b.textContent === "Reply");
    await act(async () => { pins()[0]?.click(); }); await settle();
    await type(reply() as HTMLTextAreaElement, "Not for a first try");
    const may = (yes: boolean) => act(async () => { room.readOnly = !yes; room.change(); });
    await may(false);
    expect(reply()?.value).toBe("Not for a first try"); expect(send()?.disabled).toBe(true);
    expect(dialog()?.textContent).toContain("You can only view this session now, so this can't be sent. Copy your words if you still need them.");
    await may(true);
    expect(send()?.disabled).toBe(false);
    const pin = room.entries()[0]?.value as object;
    await act(async () => { await room.update("p:a", { ...pin, done: { by: ana, at: 9 } }); }); await settle();
    expect(reply()?.value).toBe("Not for a first try");
    expect(dialog()?.textContent).toContain("This was resolved before you sent your reply.");
  });

  it("shows nothing while the switch is off", async () => {
    await open({}, [{ id: "p:a", value: { t: "pin", on: { card: "c1" }, text: "Hidden", by: ana, at: 5 } }]);
    expect(root.querySelector(".pins-layer")).toBeNull();
    expect(dock()).toBeNull();
    expect(card("c1")?.closest("section.lane")?.getAttribute("data-lane")).toBe("ideas");
  });

  it("offers Comment, and C on a card opens a new comment that pins there for everyone", async () => {
    const room = await open({ labsPins: true });
    expect(dock()?.textContent).toContain("Comment");
    const c1 = card("c1");
    expect(c1).not.toBeNull();
    await act(async () => { if (c1) press("c", c1); });
    await settle();
    const d = dialog();
    expect(d?.getAttribute("aria-label")).toBe("New comment");
    expect(d?.textContent).toContain("On “Smaller first release”");
    const field = d?.querySelector("textarea");
    expect(field).toBeTruthy();
    if (!field) return;
    await type(field, "Could this ship by May?");
    await act(async () => { field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
    await settle();
    expect(room.update).toHaveBeenCalledTimes(1);
    const [id, value] = room.update.mock.calls[0] as unknown as [string, Record<string, unknown>];
    expect(id.startsWith("p:")).toBe(true);
    expect(value).toMatchObject({ t: "pin", on: { card: "c1" }, text: "Could this ship by May?", by });
    expect(dock()?.querySelector(".pin-dock-list")?.textContent).toBe("1");
  });

  it("mentions someone with @, replies, and resolves", async () => {
    const room = await open({ labsPins: true }, [{ id: "p:a", value: { t: "pin", on: { card: "c2" }, text: "Who owns this?", by: ana, at: 5 } }]);
    const pin = pins()[0];
    expect(pin?.getAttribute("aria-label")).toBe("Ana's comment, 1 new");
    await act(async () => { pin?.click(); });
    await settle();
    const d = dialog();
    expect(d?.textContent).toContain("Who owns this?");
    const field = d?.querySelector("textarea");
    if (!field) throw new Error("no reply field");
    await type(field, "I can, @An");
    const options = [...(d?.querySelectorAll('[role="option"]') ?? [])].map((o) => o.textContent);
    expect(options).toEqual(["Ana"]);
    await act(async () => { field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
    expect(field.value).toBe("I can, @Ana ");
    await act(async () => { field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
    await settle();
    const [noteId, noteValue] = room.update.mock.calls[0] as unknown as [string, Record<string, unknown>];
    expect(noteId.startsWith("n:a:")).toBe(true);
    expect(noteValue).toMatchObject({ t: "note", pin: "p:a", text: "I can, @Ana", to: [ana] });
    const resolve = [...(dialog()?.querySelectorAll("button") ?? [])].find((b) => b.textContent === "Resolve");
    await act(async () => { resolve?.click(); });
    await settle();
    const last = room.update.mock.calls.at(-1) as unknown as [string, Record<string, unknown>];
    expect(last[0]).toBe("p:a");
    expect(last[1]).toMatchObject({ done: { by } });
    expect(pins()).toHaveLength(0);
  });

  it("tells you when someone else mentions you, as their pin arrives", async () => {
    const room = await open({ labsPins: true });
    await act(async () => { room.put({ id: "p:b", value: { t: "pin", on: { card: "c1" }, text: "@Rico have a look", by: ana, at: Date.now(), to: [by] } }); });
    await settle();
    expect(pins()[0]?.classList.contains("for-me")).toBe(true);
    expect(fx.toasts).toContain("Ana mentioned you in a comment");
  });
});
