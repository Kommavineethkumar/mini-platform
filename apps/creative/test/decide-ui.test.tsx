// @vitest-environment happy-dom
// Weigh up a choice (Labs) on the screen: off by default (no menu row, no panel); on, a question can be put to cards from
// More, reasons and places are written as their own entries, whoever put the question decides, and the decided record shows.
import type { CollabStatus } from "@mini/sdk";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { decisionId, reasonId, spotId } from "../src/decide";
import { Session } from "../src/Session";

const fx = vi.hoisted(() => ({ room: undefined as unknown, settings: {} as Record<string, unknown>, heard: [] as ((s: Record<string, unknown>) => void)[] }));

vi.mock("@mini/sdk", async original => {
  const sdk = await original<typeof import("@mini/sdk")>();
  return {
    ...sdk,
    mini: {
      collab: { scope: () => ({ kind: "personal", key: "k", label: { workspace: "k" } }), onScope: () => () => {}, room: async () => fx.room },
      get settings() { return fx.settings; },
      on: (event: string, cb: (s: Record<string, unknown>) => void) => { if (event === "settings") fx.heard.push(cb); return () => {}; },
      ui: { setTitle: () => {} },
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

const by = { id: "me", name: "Rico" };
type Row = { id: string; value: unknown };
const ben = { id: "ben", name: "Ben" };
const cardRow = (id: string, text: string, at: number, who = by): Row => ({ id, value: { t: "card", text, lane: "ideas", by: who, at } });

function fakeRoom(list: Row[]) {
  const status: CollabStatus = "live";
  const watch = new Set<() => void>();
  return {
    scope: { kind: "personal", key: "k", label: { workspace: "k" }, self: by }, status, readOnly: false,
    capabilities: { canArrange: true, canRead: true },
    entries: () => [...list], arrangement: () => ({}), presence: () => [], setPresence: vi.fn(), arrange: async () => {},
    subscribe(event: string, cb: () => void) {
      if (event !== "change") return () => {};
      watch.add(cb);
      return () => { watch.delete(cb); };
    },
    change: () => { for (const cb of watch) cb(); },
    get: (id: string) => list.find(e => e.id === id), close: vi.fn(),
    patch: vi.fn(async () => {}), batch: vi.fn(async () => {}), update: vi.fn(async () => {}), remove: vi.fn(async () => {}),
  };
}

let root: HTMLDivElement;
beforeEach(() => { root = document.body.appendChild(document.createElement("div")); });
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  fx.settings = {};
  fx.heard = [];
  vi.restoreAllMocks();
});
function must<T>(x: T | null | undefined): T {
  if (x === null || x === undefined) throw new Error("missing");
  return x;
}

const items = () => [...document.body.querySelectorAll<HTMLElement>('[role="menuitem"]')];
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 10)); });

async function open(settings: Record<string, unknown>, list: Row[]) {
  fx.settings = settings;
  fx.room = fakeRoom(list);
  await act(async () => { render(<Session opening={{ session: "x1", title: "Offsite ideas", kind: "brainstorm" }} onBack={() => {}} />, root); });
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  return fx.room as ReturnType<typeof fakeRoom>;
}
const D = decisionId("k1");
const cards = (): Row[] => [cardRow("c1", "The barn", 1, ben), cardRow("c2", "The rooftop", 2)];
const question = (done: unknown = null): Row => ({ id: D, value: { t: "decision", q: "Which venue?", choices: [{ card: "c1", text: "The barn" }, { card: "c2", text: "The rooftop" }], done, by, at: 5 } });
const more = () => act(() => { root.querySelector<HTMLElement>('button[aria-label="More"]')?.click(); });
const button = (label: string) => [...document.body.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === label || b.getAttribute("aria-label") === label);

describe("weigh up a choice", () => {
  it("offers nothing while the switch is off", async () => {
    await open({}, [...cards(), question()]);
    expect(root.querySelector(".dz-panel")).toBeNull();
    await more();
    expect(items().some((i) => i.textContent?.includes("Weigh up a choice"))).toBe(false);
  });

  it("puts a question to the picked cards from More", async () => {
    const room = await open({ labsDecide: true }, cards());
    expect(root.querySelector(".dz-panel")).toBeNull();
    await more();
    const row = items().find((i) => i.textContent?.includes("Weigh up a choice"));
    expect(row).toBeTruthy();
    await act(() => { must(row).click(); });
    await settle();
    const dialog = document.body.querySelector(".mini-dialog");
    expect(dialog?.textContent).toContain("What are you deciding?");
    expect(button("Start")?.disabled).toBe(true);
    for (const box of must(dialog).querySelectorAll<HTMLInputElement>('input[type="checkbox"]')) await act(() => { box.click(); });
    expect(button("Start")?.disabled).toBe(false);
    await act(() => { must(button("Start")).click(); });
    const [id, value] = room.update.mock.calls.at(-1) as unknown as [string, { t: string; q: string; choices: { card: string }[] }];
    expect(id.startsWith("dc:")).toBe(true);
    expect(value).toEqual(expect.objectContaining({ t: "decision", q: "Which one should we go with?" }));
    expect(value.choices.map((c) => c.card).sort()).toEqual(["c1", "c2"]);
  });

  it("brings a question that did not go through back with its words and cards, to put again once", async () => {
    const list = cards(), room = await open({ labsDecide: true }, list);
    room.update.mockRejectedValueOnce(new Error("no line"));
    await more();
    await act(() => { must(items().find((i) => i.textContent?.includes("Weigh up a choice"))).click(); });
    await settle();
    const field = must(document.body.querySelector<HTMLInputElement>('.mini-dialog input[type="text"], .mini-dialog input:not([type])'));
    await act(() => { field.value = "Where do we go?"; field.dispatchEvent(new Event("input", { bubbles: true })); });
    for (const box of document.body.querySelectorAll<HTMLInputElement>('.mini-dialog input[type="checkbox"]')) await act(() => { box.click(); });
    await act(() => { must(button("Start")).click(); });
    await settle();
    const dialog = must(document.body.querySelector(".mini-dialog"));
    expect(dialog.querySelector('[role="alert"]')?.textContent).toContain("Couldn't put the question");
    expect(dialog.textContent).toContain("2 picked");
    await act(() => { must(button("Start")).click(); });
    await settle();
    const [first, second] = room.update.mock.calls as unknown as [string, { q: string }][];
    expect(must(second)[1].q).toBe("Where do we go?");
    expect(must(second)[0]).toBe(must(first)[0]);
    expect(document.body.querySelector(".mini-dialog")).toBeNull();
  });

  it("does not count a picked card that somebody deletes before the question is put", async () => {
    const list = cards(), room = await open({ labsDecide: true }, list);
    await more();
    await act(() => { must(items().find((i) => i.textContent?.includes("Weigh up a choice"))).click(); });
    await settle();
    for (const box of document.body.querySelectorAll<HTMLInputElement>('.mini-dialog input[type="checkbox"]')) await act(() => { box.click(); });
    expect(button("Start")?.disabled).toBe(false);
    await act(() => { list.splice(0, 1); room.change(); });
    await settle();
    expect(button("Start")?.disabled).toBe(true);
    expect(document.body.querySelector(".mini-dialog")?.textContent).toContain("pick one more");
  });

  it("adds a reason for a choice as its own entry, and shows the balance", async () => {
    const room = await open({ labsDecide: true }, [...cards(), question(), { id: reasonId(D, "r0"), value: { t: "reason", d: D, card: "c2", side: "against", text: "Too windy", big: true, by: ben, at: 6 } }]);
    const panel = root.querySelector(".dz-panel");
    expect(panel?.querySelector(".dz-q")?.textContent).toBe("Which venue?");
    expect(panel?.textContent).toContain("Too windy");
    expect(panel?.textContent).toContain("Leans against · 0 for, 1 against");
    expect(panel?.textContent).toContain("Weighed by Ben");
    const field = must(must(panel).querySelector<HTMLInputElement>('input[aria-label="A reason about The barn"]'));
    await act(() => { field.value = "Room for everyone"; field.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(() => { must(button("For The barn")).click(); });
    const [id, value] = room.update.mock.calls.at(-1) as unknown as [string, unknown];
    expect(id.startsWith(`dr:${D}:`)).toBe(true);
    expect(value).toEqual(expect.objectContaining({ t: "reason", d: D, card: "c1", side: "for", text: "Room for everyone", big: false }));
  });

  it("places a choice on the square from the tray and moves it with the keys", async () => {
    const room = await open({ labsDecide: true }, [...cards(), question(), { id: spotId(D, "c1", "me"), value: { t: "spot", d: D, card: "c1", impact: 50, effort: 50, by, at: 6 } }]);
    const tab = [...root.querySelectorAll<HTMLElement>('[role="tab"]')].find((t) => t.textContent === "Impact and effort");
    await act(() => { must(tab).click(); });
    expect(root.querySelector(".dz-square")).toBeTruthy();
    expect(root.querySelector(".dz-legend")?.textContent).toContain("placed by 1");
    await act(() => { must(button("Place The rooftop on the square")).click(); });
    expect(room.update).toHaveBeenLastCalledWith(spotId(D, "c2", "me"), expect.objectContaining({ t: "spot", card: "c2", impact: 50, effort: 50 }));
    const mine = must(root.querySelector<HTMLButtonElement>(".dz-mine"));
    await act(() => { mine.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true })); });
    expect(room.update).toHaveBeenLastCalledWith(spotId(D, "c1", "me"), expect.objectContaining({ impact: 55, effort: 50 }));
  });

  it("keeps the keyboard on a choice as it goes onto the square and off it again", async () => {
    const list = [...cards(), question()];
    const room = await open({ labsDecide: true }, list);
    const tell = (next: Row[]) => act(async () => { list.splice(0, list.length, ...next); room.change(); await Promise.resolve(); });
    await act(() => { must([...root.querySelectorAll<HTMLElement>('[role="tab"]')].find((t) => t.textContent === "Impact and effort")).click(); });
    const chip = must(button("Place The rooftop on the square"));
    chip.focus();
    await act(() => { chip.click(); });
    const spot: Row = { id: spotId(D, "c2", "me"), value: { t: "spot", d: D, card: "c2", impact: 50, effort: 50, by, at: 7 } };
    await tell([...list, spot]);
    const mine = must(root.querySelector<HTMLButtonElement>(".dz-mine"));
    expect(document.activeElement).toBe(mine);
    await act(() => { mine.dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true })); });
    await tell(list.filter((x) => x !== spot));
    expect(document.activeElement).toBe(must(button("Place The rooftop on the square")));
  });

  it("keeps the keyboard in the panel while deciding", async () => {
    const list = [...cards(), question()];
    const room = await open({ labsDecide: true }, list);
    must(button("Decide")).focus();
    await act(() => { must(button("Decide")).click(); });
    expect(document.activeElement?.textContent).toBe("Which one did you decide on?");
    must(button("Not yet")).focus();
    await act(() => { must(button("Not yet")).click(); });
    expect(document.activeElement).toBe(must(button("Decide")));
    await act(() => { must(button("Decide")).click(); });
    const row = must(root.querySelector<HTMLButtonElement>(".dz-chooser-row"));
    row.focus();
    await act(() => { row.click(); });
    await act(async () => { list[2] = question({ card: "c1", by, at: 9 }); room.change(); await Promise.resolve(); });
    expect(root.querySelector(".dz-record")).toBeTruthy();
    expect(document.activeElement).toBe(root.querySelector(".dz-chosen-text"));
  });

  it("decides, and shows the record", async () => {
    const list = [...cards(), question()];
    const room = await open({ labsDecide: true }, list);
    await act(() => { must(button("Decide")).click(); });
    const pick = [...root.querySelectorAll<HTMLButtonElement>(".dz-chooser-row")].find((b) => b.textContent?.includes("The barn"));
    await act(() => { must(pick).click(); });
    expect(room.patch).toHaveBeenCalledWith(D, { done: expect.objectContaining({ card: "c1", by }) }, expect.objectContaining({ t: "decision" }));
    list[2] = question({ card: "c1", by, at: 9 });
    await act(() => { room.change(); });
    await settle();
    expect(root.querySelector(".dz-stamp")?.textContent).toContain("Decided");
    expect(root.querySelector(".dz-chosen-text")?.textContent).toBe("The barn");
    expect(root.querySelector('.dz-panel ~ span.sr-only[role="status"], span.sr-only[role="status"]')).toBeTruthy();
    expect(button("Open it again")).toBeTruthy();
  });
});
