// @vitest-environment happy-dom
// Several cards at once: picked with Shift, Ctrl or X, then moved, labelled, copied or deleted from one bar, each with one Undo.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HOLD_PICK_MS } from "../src/holdPick";
import { boardOf, RULES_ID, voteId, type Item } from "../src/model";
import { nextFold } from "../src/PickedBar";
import { NO_PICKS, pickedCards, pickedStay, pickedText, pickNext, pickRange, togglePick, tooFewVotes } from "../src/picked";
import { Session, VOTES_SPENT } from "../src/Session";

const fx = vi.hoisted(() => ({ room: undefined as unknown }));
vi.mock("@mini/sdk", async original => ({
  ...(await original<object>()),
  mini: {
    collab: { scope: () => ({ kind: "personal", key: "k", label: { workspace: "k" } }), onScope: () => () => {}, room: async () => fx.room },
    settings: {}, on: () => () => {}, ui: { setTitle: () => {} },
  },
  liveSession: () => ({
    snapshot: () => ({ state: null, phase: "idle", people: [], hands: [], bursts: [], me: { id: "me", name: "Rico", hand: false, host: false }, hostHere: false, canStart: true, canControl: false, canTakeOver: false }),
    subscribe: () => () => {}, close() {}, spotlight: vi.fn(async () => ({ ok: true })), lookAt: vi.fn(),
  }),
}));

type Row = { id: string; value: Item };
const by = { id: "me", name: "Rico" }, amy = { id: "amy", name: "Amy" };
const card = (id: string, at: number, lane = "ideas", label?: "idea" | "risk"): Row => ({ id, value: { t: "card", text: `Card ${id}`, lane, by, at, ...(label ? { label } : {}) } });

/** A room whose writes land in `rows`, as the real one does. */
function fakeRoom(rows: Row[], readOnly = false) {
  const changed = new Set<() => void>();
  const room = {
    scope: { kind: "personal", key: "k", label: { workspace: "k" }, self: by }, status: "live", readOnly,
    capabilities: { canArrange: true, canRead: true },
    entries: () => [...rows], arrangement: () => ({}), presence: () => [], setPresence: vi.fn(), arrange: async () => {},
    subscribe(event: string, cb: () => void) { if (event === "change") changed.add(cb); return () => { changed.delete(cb); }; },
    changed: () => { for (const f of [...changed]) f(); },
    get: (id: string) => rows.find((e) => e.id === id), close: vi.fn(),
    patch: vi.fn(async (id: string, change: object) => {
      const i = rows.findIndex((e) => e.id === id), was = rows[i];
      if (was) rows[i] = { id, value: { ...was.value, ...change } as Item };
      room.changed();
    }),
    update: vi.fn(async (id: string, value: Item) => { rows.push({ id, value }); room.changed(); }),
    batch: vi.fn(async (ops: { op: string; id: string; value?: Item }[]) => {
      for (const o of ops) { const i = rows.findIndex((e) => e.id === o.id); if (o.op === "del" && i >= 0) rows.splice(i, 1); if (o.op === "set" && o.value) rows.push({ id: o.id, value: o.value }); }
      room.changed();
    }),
  };
  return room;
}

let root: HTMLDivElement;
beforeEach(() => { localStorage.clear(); root = document.body.appendChild(document.createElement("div")); });
afterEach(async () => { await act(() => render(null, root)); root.remove(); });
const flush = () => act(async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); });
async function open(rows: Row[], readOnly = false) {
  const room = fakeRoom(rows, readOnly);
  fx.room = room;
  await act(async () => { render(<Session opening={{ session: "x1", title: "Offsite ideas", kind: "brainstorm" }} onBack={() => {}} />, root); });
  await flush();
  return room;
}
const el = (id: string) => { const e = root.querySelector<HTMLElement>(`[data-card="${id}"]`); if (!e) throw new Error(`Missing ${id}`); return e; };
const press = (id: string, keys: MouseEventInit = {}, on = ".card-text") => act(async () => { el(id).querySelector(on)?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ...keys })); });
const key = (id: string, k: string, o: KeyboardEventInit = {}) => act(async () => { el(id).focus(); el(id).dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o })); });
const picked = () => [...root.querySelectorAll<HTMLElement>(".card.picked")].map((c) => c.dataset.card);
const bar = () => root.querySelector<HTMLElement>(".picked-bar");
const named = (name: string, within: ParentNode = document) => [...within.querySelectorAll<HTMLElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").trim() === name);
const click = async (e: HTMLElement | undefined) => { await act(async () => { expect(e, "element to click").toBeTruthy(); e?.click(); }); await flush(); };
const inBar = (name: string) => click(named(name, bar() ?? undefined));
const lane = (id: string) => el(id).closest("section.lane")?.getAttribute("aria-label");
const undoText = () => root.querySelector(".creative-undo")?.textContent ?? "";
const undo = () => click(named("Undo"));

describe("a selected card's look", () => {
  const css = readFileSync(resolve(__dirname, "../src/picked.css"), "utf8");
  it("is quieter than the focus ring, which stays the only outline a card draws", () => {
    for (const rule of css.match(/\.card\.picked \{[^}]*\}/g) ?? []) expect(rule).not.toContain("outline");
    expect(css).toMatch(/\.card\.picked \{ border-color: var\(--hair3\);[^}]*var\(--sel\)/);
    expect(css).toMatch(/forced-colors: active\) \{ \.creative-app \.card\.picked \{ border-color: Highlight; \}/);
  });
});

describe("a bar too narrow for its steps", () => {
  it("folds two first, since More takes one place itself, then one at a time, and keeps the first in sight", () => {
    expect(nextFold(0, 6, false)).toBe(0);
    expect([0, 2, 3, 4, 5].map((f) => nextFold(f, 6, true))).toEqual([2, 3, 4, 5, 5]);
    expect(nextFold(0, 1, true)).toBe(0);
  });

  it("puts what does not fit into one More on the same line, with the same words", async () => {
    // Each button is 90 wide, and the bar has room for four beside its count.
    const wide = vi.spyOn(Element.prototype, "scrollWidth", "get").mockImplementation(function (this: Element) { return this.classList.contains("picked-bar") ? this.querySelectorAll(":scope > button").length * 90 : 0; });
    const room = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(function (this: HTMLElement) { return this.classList.contains("picked-bar") ? 360 : 0; });
    try {
      const r = await open([card("a", 1), card("b", 2)]);
      await press("a", { ctrlKey: true });
      await press("b", { ctrlKey: true });
      const inIt = () => [...(bar()?.querySelectorAll<HTMLElement>(":scope > button") ?? [])].map((b) => b.getAttribute("aria-label") ?? b.textContent);
      await vi.waitFor(() => expect(inIt()).toEqual(["Move to", "Label", "More for the selected cards", "Clear the selection"]));
      await inBar("More for the selected cards");
      const rows = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].map((i) => i.textContent?.trim());
      expect(rows()).toEqual(["Make tasks", "Vote", "Send to", "Copy", "Delete"]);
      // Send to shows its places in the same menu, with a way back to the row that opened it.
      await click([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((i) => i.textContent?.trim() === "Send to"));
      expect(rows()[0]).toBe("Back");
      expect(rows().some((t) => t?.startsWith("A board"))).toBe(true);
      await click([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')][0]);
      expect(rows()).toEqual(["Make tasks", "Vote", "Send to", "Copy", "Delete"]);
      await click([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((i) => i.textContent?.trim() === "Delete"));
      expect(r.get("a")).toBeUndefined();
      expect(undoText()).toContain("2 cards deleted");
    } finally { wide.mockRestore(); room.mockRestore(); }
  });
});

describe("which cards are picked", () => {
  const board = boardOf([card("a", 1), card("b", 2), card("c", 3), card("d", 4, "decided")], "brainstorm", "me");
  it("goes by one press, and by Shift between two cards of a lane", () => {
    const a = togglePick(NO_PICKS, "a");
    expect([...pickRange(a, "c", board.lanes).ids]).toEqual(["a", "b", "c"]);
    // Shift again, nearer: from the same first card, and nothing picked before is let go.
    expect([...pickRange(pickRange(a, "c", board.lanes), "b", board.lanes).ids]).toEqual(["a", "b", "c"]);
    expect([...pickRange(a, "d", board.lanes).ids]).toEqual(["a", "d"]);
    expect(togglePick(a, "a")).toBe(NO_PICKS);
  });
  it("grows and shrinks card by card with Shift and an arrow, on either side of where it began", () => {
    const lanes = board.lanes, b = pickNext(NO_PICKS, "b", "c", lanes);
    expect([...b.ids]).toEqual(["b", "c"]);
    const back = pickNext(b, "c", "b", lanes);
    expect([...back.ids]).toEqual(["b"]);
    expect([...pickNext(back, "b", "a", lanes).ids]).toEqual(["a", "b"]);
    // At the end of the lane it keeps what is there; what was selected in another lane stays.
    expect([...pickNext(togglePick(NO_PICKS, "d"), "c", "c", lanes).ids]).toEqual(["d", "c"]);
  });
  it("reads them in the order of the board, without the ones that are gone, as a list", () => {
    const p = { ids: new Set(["d", "gone", "b"]), from: null };
    expect(pickedText(pickedCards(p, board.lanes))).toBe("- Card b\n- Card d");
  });
});

describe("several cards on the board", () => {
  const rows = () => [card("a", 1), card("b", 2), card("c", 3), card("d", 4, "decided")];

  it("picks with Ctrl, Shift, X and then a plain press, and lets go with Escape", async () => {
    await open(rows());
    await press("a");
    expect(bar()).toBeNull();
    await press("a", { ctrlKey: true });
    expect(picked()).toEqual(["a"]);
    expect(el("a").querySelector(".picked-mark")?.textContent).toBe("Selected");
    expect(document.activeElement).toBe(el("a"));
    await press("c", { shiftKey: true });
    expect(picked()).toEqual(["a", "b", "c"]);
    expect(bar()?.querySelector(".picked-n")?.textContent).toBe("3 cards selected");
    await press("b");
    expect(picked()).toEqual(["a", "c"]);
    await key("d", "x");
    expect(picked()).toEqual(["a", "c", "d"]);
    // A button on a card does its own thing.
    await press("b", {}, ".vote");
    expect(picked()).toEqual(["a", "c", "d"]);
    await act(async () => { document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    expect(picked()).toEqual([]);
    expect(bar()).toBeNull();
  });

  it("selects the whole lane with Ctrl+A on a card, and leaves Ctrl+A in a field alone", async () => {
    await open(rows());
    await key("d", "x");
    await key("b", "a", { ctrlKey: true });
    expect(picked()).toEqual(["a", "b", "c", "d"]);
    const field = root.querySelector("textarea") as HTMLTextAreaElement;
    const e = new KeyboardEvent("keydown", { key: "a", ctrlKey: true, bubbles: true, cancelable: true });
    await act(async () => { field.dispatchEvent(e); });
    expect(e.defaultPrevented).toBe(false);
  });

  it("takes the selection on with Shift and an arrow, and the keyboard with it", async () => {
    await open(rows(), true);
    await key("a", "ArrowDown", { shiftKey: true });
    await key("b", "ArrowDown", { shiftKey: true });
    expect(picked()).toEqual(["a", "b", "c"]);
    expect(document.activeElement).toBe(el("c"));
    await key("c", "ArrowDown", { shiftKey: true });
    expect(picked()).toEqual(["a", "b", "c"]);
    await key("c", "ArrowUp", { shiftKey: true });
    expect(picked()).toEqual(["a", "b"]);
    // Without Shift the arrows only move.
    await key("b", "ArrowDown");
    expect(picked()).toEqual(["a", "b"]);
  });

  it("votes for them in one step within the votes left, says when there are too few, and Undo takes only those back", async () => {
    const mine = { id: voteId("a", "me"), value: { t: "vote" as const, card: "a", by, at: 9 } };
    const all: Row[] = [...rows(), mine, { id: voteId("b", "amy"), value: { t: "vote", card: "b", by: amy, at: 9 } }, { id: RULES_ID, value: { t: "rules", votes: 3, hidden: false, by, at: 1 } as Item }];
    await open(all);
    const count = () => ["a", "b", "c", "d"].map((id) => el(id).querySelector(".vote-n")?.textContent);
    for (const id of ["a", "b", "c", "d"]) await key(id, "x");
    // Two votes left, three cards without one: none is given.
    await inBar("Vote");
    expect(root.querySelector(".creative-notice")?.textContent).toContain(tooFewVotes(2, 3));
    expect(count()).toEqual(["1", "1", "0", "0"]);
    await key("d", "x");
    await inBar("Vote");
    expect(count()).toEqual(["1", "2", "1", "0"]);
    expect(undoText()).toContain("Voted for 2 cards");
    expect(named("Voted", bar() ?? undefined)?.getAttribute("aria-pressed")).toBe("true");
    await undo();
    expect(count()).toEqual(["1", "1", "0", "0"]);
    // V on a selected card does the same, and again takes the votes back.
    await key("a", "x");
    await key("b", "v");
    await flush();
    expect(count()).toEqual(["1", "2", "1", "0"]);
    await key("b", "v");
    await flush();
    expect(count()).toEqual(["1", "1", "0", "0"]);
    expect(undoText()).toContain("Votes taken back from 2 cards");
    await undo();
    expect(count()).toEqual(["1", "2", "1", "0"]);
  });

  it("never goes over the vote limit by Undo: a vote given to another card since stays there", async () => {
    const v = (c: string, who = by): Row => ({ id: voteId(c, who.id), value: { t: "vote", card: c, by: who, at: 9 } });
    const limit: Row = { id: RULES_ID, value: { t: "rules", votes: 2, hidden: false, by, at: 1 } as Item };
    const count = () => ["a", "b", "c", "d"].map((id) => el(id).querySelector(".vote-n")?.textContent);
    // Both votes taken back, one given to another card, then Undo: only one can come back.
    await open([...rows(), v("a"), v("b"), limit]);
    await key("a", "x"); await key("b", "x"); await key("b", "v"); await flush();
    expect(count()).toEqual(["0", "0", "0", "0"]);
    await key("a", "Escape");
    await key("c", "v"); await flush();
    await undo();
    expect(count()).toEqual(["1", "0", "1", "0"]);
    expect(root.querySelector(".creative-notice")?.textContent).toContain(VOTES_SPENT);
    // A deleted card comes back with Amy's vote, and without mine, which is on another card now.
    await act(() => render(null, root));
    const room = await open([...rows(), v("a"), v("b"), v("a", amy), limit]);
    await key("a", "Delete"); await flush();
    expect(room.get("a")).toBeUndefined();
    await key("c", "v"); await flush();
    await undo();
    expect(count()).toEqual(["1", "1", "1", "0"]);
    expect(room.get(voteId("a", "me"))).toBeUndefined();
    expect(root.querySelector(".creative-notice")?.textContent).toContain(VOTES_SPENT);
    // Several deleted at once, the same.
    await act(() => render(null, root));
    await open([...rows(), v("a"), v("b"), v("a", amy), limit]);
    await key("a", "x"); await key("b", "x"); await inBar("Delete");
    await key("c", "v"); await flush();
    await undo();
    expect(count()).toEqual(["2", "0", "1", "0"]);
    // Someone over a lowered limit gets back every vote they had when nothing else changed.
    await act(() => render(null, root));
    await open([...rows(), v("a"), v("b"), v("c"), limit]);
    await key("a", "Delete"); await flush();
    await undo();
    expect(count()).toEqual(["1", "1", "1", "0"]);
  });

  it("undoes with Ctrl+Z while the notice shows, never from a field", async () => {
    await open(rows());
    const z = async (on: Element, o: KeyboardEventInit = {}) => {
      const e = new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true, cancelable: true, ...o });
      await act(async () => { on.dispatchEvent(e); });
      await flush();
      return e.defaultPrevented;
    };
    expect(await z(document.body)).toBe(false);
    await key("a", "3");
    await flush();
    expect(lane("a")).toBe("Decided");
    expect(await z(root.querySelector("textarea") as Element)).toBe(false);
    expect(await z(document.body, { shiftKey: true })).toBe(false);
    expect(lane("a")).toBe("Decided");
    expect(await z(document.body)).toBe(true);
    expect(lane("a")).toBe("Ideas");
    expect(root.querySelector(".creative-undo")).toBeNull();
    expect(await z(document.body)).toBe(false);
  });

  it("moves them together, and Undo puts each back where it was", async () => {
    await open(rows());
    for (const id of ["a", "b", "d"]) await key(id, "x");
    await inBar("Move to");
    await click(named("Decided", document.querySelector('[role="menu"]') ?? undefined));
    expect(["a", "b", "c", "d"].map(lane)).toEqual(["Decided", "Decided", "Ideas", "Decided"]);
    // The one already there did not move.
    expect(undoText()).toContain("2 cards moved to Decided");
    expect(picked()).toEqual(["a", "b", "d"]);
    await undo();
    expect(["a", "b", "c", "d"].map(lane)).toEqual(["Ideas", "Ideas", "Ideas", "Decided"]);
    expect(root.querySelector(".creative-undo")).toBeNull();
  });

  it("offers only the lanes some of them can go to, each with its own mark", async () => {
    await open(rows());
    const items = () => [...document.querySelectorAll<HTMLElement>('[role="menu"] [role="menuitem"]')];
    await key("a", "x");
    await key("b", "x");
    await inBar("Move to");
    expect(items().map((i) => i.textContent)).toEqual(["Shortlist", "Decided"]);
    const marks = items().map((i) => i.querySelector("svg")?.innerHTML);
    expect(new Set(marks).size).toBe(2);
    // The same mark stands before the lane's name on the board.
    expect(root.querySelector('section.lane[aria-label="Decided"] h2 svg')?.innerHTML).toBe(marks[1]);
    await inBar("Move to");
    await key("d", "x");
    await inBar("Move to");
    expect(items().map((i) => i.textContent)).toEqual(["Ideas", "Shortlist", "Decided"]);
  });

  it("leaves a card someone else has moved since, and says so", async () => {
    const all = rows(), room = await open(all);
    await key("a", "x");
    await key("b", "x");
    // The keys act on every selected card.
    await key("b", "3");
    await flush();
    expect(undoText()).toContain("2 cards moved to Decided");
    await act(async () => { await room.patch("a", { lane: "shortlist" }); });
    await undo();
    expect([lane("a"), lane("b")]).toEqual(["Shortlist", "Ideas"]);
    expect(root.querySelector(".creative-notice")?.textContent).toContain(pickedStay(1));
  });

  it("labels them together, and Undo gives each the label it had", async () => {
    await open([card("a", 1, "ideas", "idea"), card("b", 2), card("c", 3, "ideas", "risk")]);
    for (const id of ["a", "b", "c"]) await key(id, "x");
    await inBar("Label");
    await click(named("Risk", document.querySelector('[role="menu"]') ?? undefined));
    const labels = () => ["a", "b", "c"].map((id) => el(id).querySelector(".label-chip")?.textContent ?? null);
    expect(labels()).toEqual(["Risk", "Risk", "Risk"]);
    expect(undoText()).toContain("2 cards labelled as Risk");
    await undo();
    expect(labels()).toEqual(["Idea", null, "Risk"]);
  });

  it("deletes them with their votes in one step, and Undo brings all of it back", async () => {
    const all = [...rows(), { id: voteId("b", "amy"), value: { t: "vote" as const, card: "b", by: amy, at: 9 } }];
    await open(all);
    await key("a", "x");
    await key("b", "x");
    await inBar("Delete");
    expect(all.map((r) => r.id)).toEqual(["c", "d"]);
    expect(bar()).toBeNull();
    expect(undoText()).toContain("2 cards deleted");
    await undo();
    expect(all).toHaveLength(5);
    expect(el("b").querySelector(".vote-n")?.textContent).toBe("1");
    expect(document.activeElement).toBe(el("a"));
  });

  it("copies them as a list, also for someone who can only look, who can send them on and gets no step that changes the board", async () => {
    const writeText = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
    await open(rows(), true);
    await key("c", "x");
    await key("a", "x");
    expect([...(bar()?.querySelectorAll("button") ?? [])].map((b) => b.getAttribute("aria-label") ?? b.textContent)).toEqual(["Send to", "Copy", "Clear the selection"]);
    await inBar("Copy");
    expect(writeText).toHaveBeenCalledWith("- Card a\n- Card c");
    expect(named("Copied", bar() ?? undefined)).toBeTruthy();
    await inBar("Clear the selection");
    expect(picked()).toEqual([]);
    writeText.mockRestore();
  });

  it("offers Select in the card's menu, for a finger", async () => {
    await open(rows());
    await click(named("More for Card b"));
    await click([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((i) => i.textContent?.startsWith("Select")));
    expect(picked()).toEqual(["b"]);
    await press("c");
    expect(picked()).toEqual(["b", "c"]);
  });

  it("offers what acts on all of them in the menu of a card selected with others, and says how many", async () => {
    await open([...rows(), { id: voteId("b", "amy"), value: { t: "vote" as const, card: "b", by: amy, at: 9 } }]);
    for (const id of ["a", "b"]) await key(id, "x");
    await click(named("More for Card b"));
    const items = () => [...document.querySelectorAll<HTMLElement>('[role="menu"] [role="menuitem"]')].map((i) => i.textContent);
    expect(items()).toEqual(["2 cards selected", expect.stringMatching(/^Copy/), expect.stringMatching(/^Unselect/), "Label", "Move to Shortlist", "Move to Decided", "Delete 2 cards"]);
    await click(named("Move to Decided"));
    expect(["a", "b", "c"].map(lane)).toEqual(["Decided", "Decided", "Ideas"]);
    await click(named("More for Card b"));
    await click(named("Delete 2 cards"));
    expect(root.querySelector('[data-card="a"], [data-card="b"]')).toBeNull();
    // One card alone keeps its own menu.
    await key("c", "x");
    await click(named("More for Card c"));
    expect(items()).toContain("Edit");
    expect(items()).toContain("Delete");
    expect(items().length).toBeLessThanOrEqual(10);
  });

  it("selects a card a finger rests on, not one it scrolls over or a button, and letting go is not a second press", async () => {
    await open(rows());
    vi.useFakeTimers();
    try {
      const touch = (id: string, type: string, y = 40, on = ".card-text") => act(async () => {
        const e = new Event(type, { bubbles: true, cancelable: true });
        Object.defineProperty(e, "touches", { value: type === "touchend" ? [] : [{ clientX: 40, clientY: y }] });
        el(id).querySelector(on)?.dispatchEvent(e);
      });
      const rest = () => act(async () => { vi.advanceTimersByTime(HOLD_PICK_MS); });
      await touch("a", "touchstart");
      await touch("a", "touchmove", 60);
      await rest();
      await touch("a", "touchend");
      await touch("a", "touchstart", 40, ".vote");
      await rest();
      await touch("a", "touchend");
      expect(picked()).toEqual([]);
      await touch("b", "touchstart");
      await rest();
      expect(picked()).toEqual(["b"]);
      await touch("b", "touchend");
      await press("b");
      expect(picked()).toEqual(["b"]);
      // The next tap is a press of its own.
      await touch("c", "touchstart");
      await touch("c", "touchend");
      await press("c");
      expect(picked()).toEqual(["b", "c"]);
    } finally { vi.useRealTimers(); }
  });

  it("does not act on a selected card that a deletion by someone else took away", async () => {
    const all = rows(), room = await open(all);
    await key("a", "x");
    await key("b", "x");
    await act(async () => { await room.batch([{ op: "del", id: "a" }]); });
    expect(bar()?.textContent).toContain("1 card selected");
    await inBar("Delete");
    expect(all.map((r) => r.id)).toEqual(["c", "d"]);
  });
});
