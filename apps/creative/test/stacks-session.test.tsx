// @vitest-environment happy-dom
// Card stacks (Labs) on the board: a stack shows its top card and "N more like this", opens in place, and is built and
// taken apart from the card's menu or by dropping one card on another. Off by default, and with the switch off the
// board is exactly as before.
import type { CollabStatus } from "@mini/sdk";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { RULES_ID, stackId, stackNameId, voteId } from "../src/model";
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

const by = { id: "me", name: "Rico" };
const ben = { id: "ben", name: "Ben" };
type Row = { id: string; value: unknown };
const cardRow = (id: string, text: string, at: number, lane = "ideas"): Row => ({ id, value: { t: "card", text, lane, by, at } });
const link = (card: string, onto: string, at = 50): Row => ({ id: stackId(card), value: { t: "stack", card, onto, by, at } });
const naming = (card: string, name: string): Row => ({ id: stackNameId(card), value: { t: "stackname", card, name, by, at: 70 } });
const entries = (): Row[] => [
  cardRow("c1", "Hack week", 10), cardRow("c2", "Hackathon in spring", 20), cardRow("c3", "Book club", 30),
  cardRow("c4", "Ship log", 40, "shortlist"),
  { id: voteId("c1", "ben"), value: { t: "vote", card: "c1", by: ben, at: 60 } },
  { id: voteId("c2", "ben"), value: { t: "vote", card: "c2", by: ben, at: 61 } },
];

function fakeRoom(list: Row[], readOnly = false) {
  const status: CollabStatus = "live";
  const watch = new Set<() => void>();
  return {
    scope: { kind: "personal", key: "k", label: { workspace: "k" }, self: by }, status, readOnly,
    capabilities: { canArrange: true, canRead: true },
    entries: () => [...list], arrangement: () => ({}), presence: () => [], setPresence: vi.fn(), arrange: async () => {},
    subscribe(event: string, cb: () => void) {
      if (event !== "change") return () => {};
      watch.add(cb);
      return () => { watch.delete(cb); };
    },
    change: () => { for (const cb of watch) cb(); },
    get: (id: string) => list.find(e => e.id === id), close: vi.fn(),
    patch: vi.fn(async () => {}), batch: vi.fn(async () => {}), update: vi.fn(async () => {}),
  };
}

// happy-dom has no `ondragstart` (and kin) on elements, so Preact would bind "DragStart"; give it the browser's props.
const DRAG_PROPS = ["ondragstart", "ondragend", "ondragenter", "ondragover", "ondragleave", "ondrop"];
const shimmed: string[] = [];
beforeAll(() => {
  for (const p of DRAG_PROPS) {
    if (p in HTMLElement.prototype) continue;
    Object.defineProperty(HTMLElement.prototype, p, { value: null, writable: true, configurable: true });
    shimmed.push(p);
  }
});
afterAll(() => { for (const p of shimmed) delete (HTMLElement.prototype as unknown as Record<string, unknown>)[p]; });

type FakeRoom = ReturnType<typeof fakeRoom>;
let root: HTMLDivElement;
beforeEach(() => { root = document.body.appendChild(document.createElement("div")); });
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  for (const n of document.body.querySelectorAll("[role=menu]")) n.remove();
  fx.settings = {};
});

async function open(settings: Record<string, unknown>, extra: Row[] = [], list = [...entries(), ...extra]) {
  fx.settings = settings;
  fx.room = fakeRoom(list);
  await act(async () => { render(<Session opening={{ session: "x1", title: "Offsite ideas", kind: "brainstorm" }} onBack={() => {}} />, root); });
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  return fx.room as FakeRoom;
}
const settle = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });
const card = (text: string) => [...root.querySelectorAll<HTMLElement>(".card[data-card]")].find(c => c.querySelector(".card-text")?.textContent === text);
const texts = () => [...root.querySelectorAll(".card[data-card] .card-text")].map(c => c.textContent);
const said = () => root.querySelector('main > span.sr-only[role="status"]')?.textContent;
const named = (name: string) => [...document.querySelectorAll<HTMLElement>("button")].find(b => b.getAttribute("aria-label") === name);
const row = (text: string) => [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find(i => i.textContent?.trim() === text);
const rows = () => [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].map(i => i.textContent?.trim());
const click = (el: Element | null | undefined) => act(async () => { expect(el, "element to click").toBeTruthy(); (el as HTMLElement).click(); });
async function fire(el: Element, type: string): Promise<Event> {
  const e = new Event(type, { bubbles: true, cancelable: true });
  await act(() => { el.dispatchEvent(e); });
  return e;
}

describe("card stacks", () => {
  it("changes nothing while the switch is off, even with stacks saved", async () => {
    await open({}, [link("c2", "c1")]);
    expect(texts()).toContain("Hackathon in spring");
    expect(root.querySelector(".stack-more, .stack-edge")).toBeNull();
    await click(named("More for Hack week"));
    expect(rows()).not.toContain("Stack onto");
  });

  it("shows a closed stack as its top card with how many are under it, and opens it in place", async () => {
    await open({ labsStacks: true }, [link("c2", "c1")]);
    expect(texts()).toEqual(["Hack week", "Book club", "Ship log"]);
    const top = card("Hack week");
    const more = top?.querySelector<HTMLButtonElement>(".stack-more");
    expect(more?.textContent).toBe("1 more like this");
    expect(more?.getAttribute("aria-expanded")).toBe("false");
    expect(more?.getAttribute("aria-description")).toBe("2 votes in this stack");
    expect(top?.querySelectorAll(".stack-edge")).toHaveLength(1);

    await click(more);
    expect(texts()).toEqual(["Hack week", "Hackathon in spring", "Book club", "Ship log"]);
    expect(card("Hackathon in spring")?.classList.contains("tucked")).toBe(true);
    expect(card("Hack week")?.querySelector(".stack-more")?.getAttribute("aria-expanded")).toBe("true");
    expect(card("Hack week")?.querySelector(".stack-edge")).toBeNull();
  });

  it("stacks a card onto another from its menu, nearest cards first, and says so", async () => {
    const room = await open({ labsStacks: true });
    await click(named("More for Book club"));
    await click(row("Stack onto"));
    expect(rows()).toEqual(["Back", "Hackathon in spring", "Hack week"]);
    await click(row("Hack week"));
    await settle();
    expect(room.batch).toHaveBeenCalledWith([{ op: "set", id: stackId("c3"), value: expect.objectContaining({ t: "stack", card: "c3", onto: "c1", by }) }]);
    expect(said()).toBe("Stacked Book club with Hack week");
  });

  it("takes a card out of its stack, and spreads a whole stack, from the menu", async () => {
    const room = await open({ labsStacks: true }, [link("c2", "c1"), link("c3", "c1", 51)]);
    await click(card("Hack week")?.querySelector(".stack-more"));
    await click(named("More for Book club"));
    expect(rows()).not.toContain("Stack onto");
    await click(row("Take out of the stack"));
    await settle();
    expect(room.batch).toHaveBeenLastCalledWith([{ op: "del", id: stackId("c3") }]);
    expect(said()).toBe("Took Book club out of its stack");

    await click(named("More for Hack week"));
    await click(row("Spread out the stack"));
    await settle();
    expect(room.batch).toHaveBeenLastCalledWith([{ op: "del", id: stackId("c2") }, { op: "del", id: stackId("c3") }]);
    expect(said()).toBe("Took 2 cards out of the stack");
  });

  it("puts a moved stack back whole with Undo, and a card moved out of a stack back in it", async () => {
    const list = [...entries(), link("c2", "c1")];
    const room = await open({ labsStacks: true }, [], list);
    // Writes land in the list, as in a real room.
    Object.assign(room, {
      patch: async (id: string, change: object) => {
        const e = list.find(x => x.id === id);
        if (e) e.value = { ...(e.value as object), ...change };
        room.change();
      },
      batch: async (ops: { op: string; id: string; value?: unknown }[]) => {
        for (const o of ops) {
          const i = list.findIndex(x => x.id === o.id);
          if (i >= 0) list.splice(i, 1);
          if (o.op === "set") list.push({ id: o.id, value: o.value });
        }
        room.change();
      },
    });
    const laneNow = (id: string) => (list.find(e => e.id === id)?.value as { lane: string } | undefined)?.lane;
    const wait = () => act(async () => { await new Promise(r => setTimeout(r, 5)); });
    const undo = async () => { await click([...root.querySelectorAll("button")].find(b => b.textContent === "Undo")); await wait(); };

    await click(named("More for Hack week"));
    await click(row("Move to Decided"));
    await wait();
    expect([laneNow("c1"), laneNow("c2")]).toEqual(["decided", "decided"]);
    await undo();
    expect([laneNow("c1"), laneNow("c2")]).toEqual(["ideas", "ideas"]);
    expect(card("Hack week")?.querySelector(".stack-more")?.textContent).toBe("1 more like this");

    await click(card("Hack week")?.querySelector(".stack-more"));
    await click(named("More for Hackathon in spring"));
    await click(row("Move to Decided"));
    await wait();
    expect(list.some(e => e.id === stackId("c2"))).toBe(false);
    await undo();
    expect(laneNow("c2")).toBe("ideas");
    expect(card("Hack week")?.querySelector(".stack-more")?.textContent).toBe("1 more like this");
  });

  it("stacks a card dropped on the middle of another, with the words Stack here while it is over it", async () => {
    const room = await open({ labsStacks: true });
    const book = card("Book club");
    const hack = card("Hack week");
    if (!book || !hack) throw new Error("missing card");
    await fire(book, "dragstart");
    const over = await fire(hack, "dragover");
    expect(over.defaultPrevented).toBe(true);
    expect(card("Hack week")?.classList.contains("stack-over")).toBe(true);
    expect(card("Hack week")?.textContent).toContain("Stack here");
    await fire(card("Hack week") as Element, "drop");
    await fire(book, "dragend");
    await settle();
    expect(room.batch).toHaveBeenCalledWith([{ op: "set", id: stackId("c3"), value: expect.objectContaining({ card: "c3", onto: "c1" }) }]);
    // The lane does not also take it as a move.
    expect(room.patch).not.toHaveBeenCalled();
    expect(root.querySelector(".stack-over")).toBeNull();
  });

  it("takes no drop onto a card while the switch is off", async () => {
    const room = await open({});
    const book = card("Book club");
    const hack = card("Hack week");
    if (!book || !hack) throw new Error("missing card");
    await fire(book, "dragstart");
    await fire(hack, "dragover");
    expect(root.querySelector(".stack-over")).toBeNull();
    await fire(hack, "drop");
    await fire(book, "dragend");
    expect(room.batch).not.toHaveBeenCalled();
  });

  it("slides a card that goes into a closed stack up under its top card, and leaves no picture of a delete", async () => {
    const list = entries();
    const room = await open({ labsStacks: true }, [], list);
    list.push(link("c3", "c1"));
    await act(() => room.change());
    expect(texts()).toEqual(["Hack week", "Hackathon in spring", "Ship log"]);
    const pics = [...root.querySelectorAll<HTMLElement>(".card-gone")];
    expect(pics).toHaveLength(1);
    expect(pics[0]?.classList.contains("tucking")).toBe(true);
    expect(pics[0]?.textContent).toContain("Book club");
    expect(card("Hack week")?.querySelector(".stack-more")?.textContent).toBe("1 more like this");
  });
});

describe("naming a stack", () => {
  const field = () => root.querySelector<HTMLInputElement>(".stack-name-field");
  const type = (value: string) => act(() => {
    const f = field();
    if (!f) throw new Error("no name field");
    f.value = value;
    f.dispatchEvent(new Event("input", { bubbles: true }));
  });

  it("names a stack from its top card's menu, shows the name, and says so", async () => {
    const room = await open({ labsStacks: true }, [link("c2", "c1")]);
    await click(named("More for Hack week"));
    expect(rows()).toContain("Name the stack");
    await click(row("Name the stack"));
    expect(document.activeElement).toBe(field());
    expect(field()?.getAttribute("aria-label")).toBe("Name of the stack");
    await type("  Team time  ");
    await act(() => { field()?.form?.requestSubmit(); });
    await settle();
    expect(room.update).toHaveBeenCalledWith(stackNameId("c1"), expect.objectContaining({ t: "stackname", card: "c1", name: "Team time", by }));
    expect(said()).toBe("Named the stack Team time");
    expect(field()).toBeNull();
  });

  it("shows a saved name above the top card, offers to rename it, and takes it off when saved empty", async () => {
    const room = await open({ labsStacks: true }, [link("c2", "c1"), naming("c1", "Team time")]);
    expect(card("Hack week")?.querySelector(".stack-name")?.textContent).toBe("Team time");
    await click(named("More for Hack week"));
    await click(row("Rename the stack"));
    expect(field()?.value).toBe("Team time");
    await type("");
    await act(() => { field()?.form?.requestSubmit(); });
    await settle();
    expect(room.batch).toHaveBeenLastCalledWith([{ op: "del", id: stackNameId("c1") }]);
    expect(said()).toBe("Took the stack's name off");
  });

  it("keeps the name as it was on Escape, and offers no name for a card with nothing under it", async () => {
    const room = await open({ labsStacks: true }, [link("c2", "c1"), naming("c3", "Alone")]);
    expect(card("Book club")?.querySelector(".stack-name")).toBeNull();
    await click(named("More for Book club"));
    expect(rows()).not.toContain("Name the stack");
    await act(() => { document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    for (const n of document.body.querySelectorAll("[role=menu]")) n.remove();
    await click(named("More for Hack week"));
    await click(row("Name the stack"));
    await type("Team time");
    await act(() => { field()?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    expect(field()).toBeNull();
    expect(room.update).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(card("Hack week"));
  });

  it.each(["composition", "legacy", "handled", "repeat"])("keeps the stack name draft on %s Escape", async kind => {
    const room = await open({ labsStacks: true }, [link("c2", "c1"), naming("c1", "Team time")]);
    await click(named("More for Hack week"));
    await click(row("Rename the stack"));
    const name = field();
    if (!name) throw new Error("Missing stack name field");
    const draft = "A new 私のテーマ";
    await type(draft);
    name.setSelectionRange(2, 6);
    const key = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true, isComposing: kind === "composition", repeat: kind === "repeat" });
    if (kind === "legacy") Object.defineProperty(key, "keyCode", { value: 229 });
    if (kind === "handled") key.preventDefault();
    await act(() => { name.dispatchEvent(key); });
    expect(field()).toBe(name);
    expect(document.activeElement).toBe(name);
    expect(name.value).toBe(draft);
    expect([name.selectionStart, name.selectionEnd]).toEqual([2, 6]);
    expect(room.update).not.toHaveBeenCalled();
    expect(room.batch).not.toHaveBeenCalled();

    await act(() => { name.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    expect(field()).toBeNull();
    expect(document.activeElement).toBe(card("Hack week"));
    expect(card("Hack week")?.querySelector(".stack-name")?.textContent).toBe("Team time");
    expect(room.update).not.toHaveBeenCalled();
    expect(room.batch).not.toHaveBeenCalled();
  });

  it("lists the stacks under Themes in the recap, and copies them, with the votes left out while hidden", async () => {
    const writeText = vi.fn(async (_t: string) => {});
    const had = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    try {
      await open({ labsStacks: true }, [link("c2", "c1"), naming("c1", "Team time")]);
      await act(() => { root.querySelector<HTMLButtonElement>(".recap-toggle")?.click(); });
      const themes = [...root.querySelectorAll<HTMLElement>(".recap-theme")];
      expect(themes).toHaveLength(1);
      expect(themes[0]?.textContent).toContain("Team time");
      expect(themes[0]?.textContent).toContain("2 cards, 2 votes");
      await act(async () => {
        [...root.querySelectorAll<HTMLButtonElement>(".recap button")].find((b) => b.textContent === "Copy summary")?.click();
        await Promise.resolve(); await Promise.resolve();
      });
      expect(writeText.mock.calls[0]?.[0]).toMatch(/## Themes\n\n- Team time \(.+\): 2 cards, 2 votes\n/);
    } finally {
      if (had) Object.defineProperty(navigator, "clipboard", had); else Reflect.deleteProperty(navigator, "clipboard");
    }
    await act(() => render(null, root));
    await open({ labsStacks: true }, [link("c2", "c1"), { id: RULES_ID, value: { t: "rules", votes: 0, hidden: true, by, at: 1 } }]);
    await act(() => { root.querySelector<HTMLButtonElement>(".recap-toggle")?.click(); });
    const hidden = root.querySelector(".recap-theme")?.textContent ?? "";
    expect(hidden).toContain("Hack week");
    expect(hidden).not.toContain("vote");
  });

  it("shows no names or themes while the switch is off", async () => {
    await open({}, [link("c2", "c1"), naming("c1", "Team time")]);
    expect(root.querySelector(".stack-name")).toBeNull();
    await act(() => { root.querySelector<HTMLButtonElement>(".recap-toggle")?.click(); });
    expect(root.querySelector(".recap-theme")).toBeNull();
  });
});

it.each(["Label", "Stack onto"])("returns card submenu %s to its exact row without acting", async section => {
  const room = await open({ labsStacks: true });
  const trigger = named("More for Book club");
  expect(trigger).toBeTruthy();
  await act(() => trigger?.focus());
  await click(trigger);
  const opening = row(section);
  await act(() => opening?.focus());
  await click(opening);
  expect(document.activeElement).toBe(row("Back"));
  await click(row("Back"));
  const returned = row(section);
  expect(returned).toBeTruthy();
  expect(document.activeElement).toBe(returned);
  await click(returned);
  expect(document.activeElement).toBe(row("Back"));
  await act(() => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
  expect(rows()).toHaveLength(0);
  expect(document.activeElement).toBe(trigger);
  expect(room.update).not.toHaveBeenCalled();
  expect(room.patch).not.toHaveBeenCalled();
  expect(room.batch).not.toHaveBeenCalled();
});

it("keeps Back in the same card menu when peers remove all potential stack targets", async () => {
  const list = entries();
  const room = await open({ labsStacks: true }, [], list);
  const trigger = named("More for Book club");
  expect(trigger).toBeTruthy();
  await act(() => trigger?.focus());
  await click(trigger);
  await click(row("Stack onto"));
  expect(document.activeElement).toBe(row("Back"));
  list.splice(0, list.length, ...list.filter(({ id }) => id !== "c1" && id !== "c2"));
  await act(() => room.change());
  await click(row("Back"));
  expect(row("Stack onto")).toBeUndefined();
  const menu = document.querySelector('[role="menu"][aria-label="Card options"]');
  expect(menu?.contains(document.activeElement)).toBe(true);
  expect(document.activeElement).toBe(menu?.querySelector('button[role="menuitem"]:not(:disabled)'));
  expect(room.update).not.toHaveBeenCalled();
  expect(room.patch).not.toHaveBeenCalled();
  expect(room.batch).not.toHaveBeenCalled();
});
