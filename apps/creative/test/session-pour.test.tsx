// @vitest-environment happy-dom
// Pour (Labs) in Creative: its own switch, declared in the manifest and off by default; off, the board has no Add pill. On, the
// pill's tiles are the board's lanes and a tile puts the cursor in that lane's Add box; a card dropped on the pill is kept
// (it stays on the board) and pours back out as a new card in its lane.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { CollabStatus } from "@mini/sdk";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { pourLab } from "@mini/kit";
import { Session } from "../src/Session";
const must = <T,>(x: T | null | undefined): T => { if (x == null) throw new Error("missing"); return x; };

const fx = vi.hoisted(() => ({ room: undefined as unknown, settings: {} as Record<string, unknown>, listeners: new Set<(s: Record<string, unknown>) => void>() }));
vi.mock("@mini/sdk", async original => {
  const sdk = await original<typeof import("@mini/sdk")>();
  const me = { id: "me", name: "Rico", hue: null, me: true, host: false, hand: null, reaction: null, focus: null };
  const snap = {
    state: null, phase: "idle", people: [me], hands: [], bursts: [], me: { id: "me", name: "Rico", hand: false, host: false },
    hostHere: false, canStart: true, canControl: false, canTakeOver: false,
  };
  return {
    ...sdk,
    mini: {
      collab: { scope: () => ({ kind: "personal", key: "k", label: { workspace: "k" } }), onScope: () => () => {}, room: async () => fx.room },
      get settings() { return fx.settings; }, on: (event: string, listener: (s: Record<string, unknown>) => void) => {
        if (event === "settings") fx.listeners.add(listener);
        return () => { fx.listeners.delete(listener); };
      }, ui: { setTitle: () => {} },
    },
    liveSession: () => ({ snapshot: () => snap, subscribe: () => () => {}, close() {}, lookAt: vi.fn() }),
  };
});

const by = { id: "me", name: "Rico" };
type Entry = { id: string; value: unknown };
function fakeRoom() {
  const entries: Entry[] = [];
  const replaced = new Set<() => void>();
  const changes = new Set<(e: { status: CollabStatus }) => void>();
  const changed = () => { for (const cb of changes) cb({ status: "live" }); };
  return {
    scope: { kind: "personal", key: "k", label: { workspace: "k" }, self: by },
    status: "live" as CollabStatus, readOnly: false,
    capabilities: { canArrange: true, canRead: true },
    entries: () => [...entries], arrangement: () => ({}), presence: () => [], setPresence: vi.fn(), arrange: async () => {},
    subscribe(event: string, cb: (e: { status: CollabStatus }) => void) {
      if (event === "change") changes.add(cb);
      if (event === "replaced") {
        const call = () => cb({ status: "live" });
        replaced.add(call);
        return () => { replaced.delete(call); };
      }
      return () => { changes.delete(cb); };
    },
    get: (id: string) => entries.find((e) => e.id === id), close: vi.fn(),
    patch: vi.fn(async () => {}), batch: vi.fn(async () => {}),
    update: vi.fn(async (id: string, value: unknown) => { entries.push({ id, value }); changed(); }),
    clear() { entries.length = 0; changed(); },
    replace() { entries.length = 0; for (const fn of replaced) fn(); changed(); },
  };
}

let root: HTMLDivElement;
beforeEach(() => {
  root = document.body.appendChild(document.createElement("div"));
  fx.settings = {};
  Element.prototype.scrollIntoView = () => {};
});
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  document.documentElement.removeAttribute("data-motion-off");
});

async function open(readOnly = false) {
  const room = fakeRoom();
  room.readOnly = readOnly;
  fx.room = room;
  await act(async () => { render(<Session opening={{ session: "x1", title: "Offsite ideas", kind: "brainstorm" }} onBack={() => {}} />, root); });
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  return room;
}
const lane = (title: string) => root.querySelector(`section.lane[aria-label="${title}"]`) as HTMLElement;
const pill = () => root.querySelector<HTMLButtonElement>(".pour-pill");
const tick = async (ms = 40) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const manifest = JSON.parse(readFileSync(resolve(__dirname, "../manifest.json"), "utf8")) as { settings?: { key: string; type: string; title: string; description: string; default: unknown }[] };

it("is a boolean app setting, off by default, named in plain words", () => {
  const s = manifest.settings?.find((x) => x.key === "labsPour");
  expect(s).toMatchObject({ type: "boolean", default: false });
  expect(s?.title.startsWith("Labs: ")).toBe(true);
  expect(pourLab({})).toBe(false);
  expect(pourLab({ labsPour: "yes" })).toBe(false);
  expect(pourLab({ labsPour: true })).toBe(true);
});

it("shows no pill while the switch is off", async () => {
  await open();
  expect(lane("Ideas")).not.toBeNull();
  expect(pill()).toBeNull();
});

it("shows no pill on a board this person can only look at", async () => {
  fx.settings = { labsPour: true };
  await open(true);
  expect(pill()).toBeNull();
});

it("offers the board's lanes, and a lane's tile puts the cursor in its Add box", async () => {
  fx.settings = { labsPour: true };
  await open();
  await act(async () => { must(pill()).click(); });
  const tiles = [...root.querySelectorAll<HTMLElement>(".pour-tile")];
  expect(tiles.map((t) => t.querySelector(".pour-tile-word")?.textContent)).toEqual(["Ideas", "Shortlist", "Decided"]);
  expect(root.querySelector(".pour-more")).toBeNull();
  await act(async () => { must(tiles[1]).click(); });
  await tick();
  expect(document.activeElement).toBe(lane("Shortlist").querySelector(".lane-add textarea"));
  expect(root.querySelector(".pour-sheet")).toBeNull();
});

it("keeps a card dropped on the pill, leaves it on the board, and pours it back as a new card", async () => {
  fx.settings = { labsPour: true };
  const room = await open();
  await act(async () => { await room.update("c1", { t: "card", text: "Picnic by the lake", lane: "ideas", by, at: 1 }); });
  await tick();
  const card = must(root.querySelector<HTMLElement>('[data-card="c1"]'));
  expect(card).not.toBeNull();
  const fire = (target: Element, names: string[]) => { for (const n of names) target.dispatchEvent(new Event(n, { bubbles: true, cancelable: true })); };
  await act(async () => { fire(card, ["dragstart", "DragStart"]); });
  await act(async () => { fire(must(pill()), ["dragenter", "DragEnter", "dragover", "DragOver"]); });
  await act(async () => { fire(must(pill()), ["drop", "Drop"]); });
  await tick();
  expect(root.textContent).toContain("Kept Picnic by the lake in the pocket");
  expect(room.update).toHaveBeenCalledTimes(1);
  await act(async () => { must(pill()).click(); });
  const back = root.querySelector<HTMLButtonElement>('[aria-label="Pour back Picnic by the lake"]');
  expect(back).not.toBeNull();
  await act(async () => { must(back).click(); });
  await tick();
  expect(room.update).toHaveBeenCalledTimes(2);
  expect(must(room.update.mock.calls[1])[1]).toMatchObject({ t: "card", text: "Picnic by the lake", lane: "ideas" });
});

it("does not pour a pocket card into another lane when the lane set changes", async () => {
  fx.settings = { labsPour: true };
  const room = await open();
  await act(async () => { await room.update("c1", { t: "card", text: "Picnic by the lake", lane: "ideas", by, at: 1 }); });
  await tick();
  const fire = (target: Element, names: string[]) => { for (const n of names) target.dispatchEvent(new Event(n, { bubbles: true, cancelable: true })); };
  await act(async () => { fire(must(root.querySelector('[data-card="c1"]')), ["dragstart", "DragStart"]); });
  await act(async () => { fire(must(pill()), ["dragenter", "DragEnter", "dragover", "DragOver", "drop", "Drop"]); });
  await tick();
  expect(root.textContent).toContain("Kept Picnic by the lake in the pocket");

  const changeKind = async (kind: "meeting" | "brainstorm") => {
    await act(async () => { render(<Session opening={{ session: "x1", title: "Offsite ideas", kind }} onBack={() => {}} />, root); });
  };
  const back = () => root.querySelector<HTMLButtonElement>('[aria-label="Pour back Picnic by the lake"]');
  await changeKind("meeting");
  expect(lane("Agenda")).not.toBeNull();
  await act(async () => { must(pill()).click(); });
  // Deliberately press the stale choice if it is still offered, proving it cannot write an unrelated card.
  if (back()) await act(async () => { must(back()).click(); });
  await tick();
  expect(room.update).toHaveBeenCalledTimes(1);
  expect(back()).toBeNull();
  if (root.querySelector(".pour-sheet")) await act(async () => { must(pill()).click(); });

  await changeKind("brainstorm");
  await act(async () => { must(pill()).click(); });
  await act(async () => { must(back()).click(); });
  await tick();
  expect(room.update).toHaveBeenCalledTimes(2);
  expect(must(room.update.mock.calls[1])[1]).toMatchObject({ t: "card", text: "Picnic by the lake", lane: "ideas" });
});

it("does not announce copied-card success before a refused write finishes", async () => {
  fx.settings = { labsPour: true };
  const room = await open();
  await act(async () => { await room.update("c1", { t: "card", text: "Picnic by the lake", lane: "ideas", by, at: 1 }); });
  await tick();
  const fire = (target: Element, names: string[]) => { for (const n of names) target.dispatchEvent(new Event(n, { bubbles: true, cancelable: true })); };
  await act(async () => { fire(must(root.querySelector('[data-card="c1"]')), ["dragstart", "DragStart"]); });
  await act(async () => { fire(must(pill()), ["dragenter", "DragEnter", "dragover", "DragOver", "drop", "Drop"]); });
  await tick();
  let refuse = (_e: Error) => {};
  room.update.mockImplementationOnce(() => new Promise((_resolve, reject) => { refuse = reject; }));
  await act(async () => { must(pill()).click(); });
  await act(async () => { must(root.querySelector<HTMLButtonElement>('[aria-label="Pour back Picnic by the lake"]')).click(); });
  await tick();
  expect(room.update).toHaveBeenCalledTimes(2);
  const premature = root.textContent?.includes("Poured back Picnic by the lake.");
  const kind = async (k: "meeting" | "brainstorm") => {
    await act(async () => { render(<Session opening={{ session: "x1", title: "Offsite ideas", kind: k }} onBack={() => {}} />, root); });
  };
  await kind("meeting");
  expect(lane("Agenda")).not.toBeNull();
  await act(async () => { refuse(new Error("fixture refusal")); });
  await tick();
  expect(room.update).toHaveBeenCalledTimes(2);
  expect(root.textContent).toContain("Could not confirm this card was added");
  const draft = must(root.querySelector<HTMLInputElement>('input[aria-label="Card draft"]'));
  expect(draft.readOnly).toBe(true);
  expect(draft.value).toBe("Picnic by the lake");
  await kind("brainstorm");
  await act(async () => { must(pill()).click(); });
  expect(root.querySelector('[aria-label="Pour back Picnic by the lake"]')).not.toBeNull();
  expect(premature).toBe(false);
});

it.each([false, true])("retires an old-generation pocket entry (selection queued: %s)", async (queued) => {
  fx.settings = { labsPour: true };
  const room = await open();
  await act(async () => { await room.update("c1", { t: "card", text: "Fixture card", lane: "ideas", by, at: 1 }); });
  await tick();
  const fire = (target: Element, names: string[]) => { for (const n of names) target.dispatchEvent(new Event(n, { bubbles: true, cancelable: true })); };
  await act(async () => { fire(must(root.querySelector('[data-card="c1"]')), ["dragstart", "DragStart"]); });
  await act(async () => { fire(must(pill()), ["dragenter", "DragEnter", "dragover", "DragOver", "drop", "Drop"]); });
  await tick();
  await act(() => { must(pill()).click(); });
  const option = () => root.querySelector<HTMLButtonElement>('[aria-label="Pour back Fixture card"]');
  expect(option()).not.toBeNull();
  if (queued) {
    // Keep the next frame under control: its callback belongs to the generation that queued it.
    const frames: FrameRequestCallback[] = [];
    const frame = vi.spyOn(globalThis, "requestAnimationFrame").mockImplementation((f) => frames.push(f));
    try {
      await act(() => { must(option()).click(); room.replace(); });
      expect(frames.length).toBeGreaterThan(0);
      const held = frames.splice(0);
      await act(() => { for (const f of held) f(0); });
    } finally { frame.mockRestore(); }
  } else {
    await act(() => room.replace());
    if (option()) await act(() => { option()?.click(); });
  }
  await tick();
  expect(root.querySelector('[data-card="c1"]')).toBeNull();
  expect(room.update).toHaveBeenCalledTimes(1);
  if (!root.querySelector(".pour-sheet")) await act(() => { must(pill()).click(); });
  expect(option()).toBeNull();
});

it.each([false, true])("cancels a queued pour when the Lab goes off (immediately back on: %s)", async (rapid) => {
  fx.settings = { labsPour: true };
  const room = await open();
  const changeSetting = (on: boolean) => {
    fx.settings = { labsPour: on };
    for (const listener of fx.listeners) listener(fx.settings);
  };
  const option = (text: string) => root.querySelector<HTMLButtonElement>(`[aria-label="Pour back ${text}"]`);
  const keep = async (id: string, text: string) => {
    await act(async () => { await room.update(id, { t: "card", text, lane: "ideas", by, at: 1 }); });
    await tick();
    const fire = (target: Element, names: string[]) => { for (const n of names) target.dispatchEvent(new Event(n, { bubbles: true, cancelable: true })); };
    await act(async () => { fire(must(root.querySelector(`[data-card="${id}"]`)), ["dragstart", "DragStart"]); });
    await act(async () => { fire(must(pill()), ["dragenter", "DragEnter", "dragover", "DragOver", "drop", "Drop"]); });
    await tick();
    await act(() => { must(pill()).click(); });
    expect(option(text)).not.toBeNull();
  };
  await keep("old", "Earlier card");
  const deferred: FrameRequestCallback[] = [];
  const frame = vi.spyOn(globalThis, "requestAnimationFrame").mockImplementation((f) => deferred.push(f));
  try {
    await act(() => {
      must(option("Earlier card")).click();
      changeSetting(false);
      if (rapid) changeSetting(true);
    });
    expect(!!pill()).toBe(rapid);
    expect(room.close).not.toHaveBeenCalled();
    expect(deferred.length).toBeGreaterThan(0);
    const held = deferred.splice(0);
    await act(() => { for (const f of held) f(0); });
    expect(room.update).toHaveBeenCalledTimes(1);
  } finally { frame.mockRestore(); }
  if (!rapid) await act(() => changeSetting(true));
  await keep("fresh", "Fresh card");
  expect(option("Earlier card")).toBeNull();
  await act(() => { must(option("Fresh card")).click(); });
  await tick();
  expect(room.update).toHaveBeenCalledTimes(3);
  expect(must(room.update.mock.calls[2])[1]).toMatchObject({ t: "card", text: "Fresh card", lane: "ideas" });
});
