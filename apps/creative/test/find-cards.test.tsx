// @vitest-environment happy-dom
// Find a card in a big session: words and labels narrow the lanes to the cards that match, on this screen only, while the
// counts, the leader of a lane and the recap still go by the whole board.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { boardOf, cardMatches, FIND_FROM, findCards, labelCounts, NO_FIND, voteId, writersOnBoard, type Card, type Entry, type Item } from "../src/model";

const fx = vi.hoisted(() => ({ room: undefined as unknown }));
vi.mock("@mini/sdk", async (original) => {
  const sdk = await original<typeof import("@mini/sdk")>();
  return {
    ...sdk,
    mini: {
      collab: { scope: () => ({ kind: "personal", key: "k", label: { workspace: "k" } }), onScope: () => () => {}, room: async () => fx.room },
      settings: {}, on: () => () => {}, ui: { setTitle: () => {} },
    },
    liveSession: () => ({ snapshot: () => null, subscribe: () => () => {}, close() {}, lookAt: vi.fn() }),
  };
});
const { Session } = await import("../src/Session");

const rico = { id: "u1", name: "Rico" };
const zoe = { id: "u2", name: "Zoë" };
const T0 = 1_700_000_000_000;
const card = (id: string, o: Partial<Card> = {}): Entry<Item> => ({ id, value: { t: "card", text: `Card ${id}`, lane: "ideas", by: rico, at: T0, ...o } });
const vote = (c: string, by = rico): Entry<Item> => ({ id: voteId(c, by.id), value: { t: "vote", card: c, by, at: T0 } });
/** Ten plain ideas, then four cards worth finding: fourteen in all. */
const big = (): Entry<Item>[] => [
  ...Array.from({ length: 10 }, (_, i) => card(`p${i}`, { text: `Plain idea ${i}`, at: T0 + i })),
  card("cafe", { text: "Meet at the Café", at: T0 + 20, label: "action" }),
  card("risk", { text: "The budget may slip", at: T0 + 21, label: "risk", by: zoe }),
  card("late", { text: "Budget for lunch", lane: "decided", at: T0 + 22 }),
  card("who", { text: "Ask for help", lane: "shortlist", at: T0 + 23, by: zoe }),
];

describe("finding cards in the model", () => {
  const board = boardOf(big(), "brainstorm", "u1");
  const ids = (words: string, label: Card["label"] = null) => [...(findCards(board, { words, label: label ?? null }) ?? [])].sort();

  it("matches every word in the text or the writer's name, in any order, case or accent", () => {
    expect(findCards(board, NO_FIND)).toBeNull();
    expect(findCards(board, { words: "   ", label: null })).toBeNull();
    expect(ids("BUDGET")).toEqual(["late", "risk"]);
    expect(ids("slip budget")).toEqual(["risk"]);
    expect(ids("cafe")).toEqual(["cafe"]);
    expect(ids("zoe")).toEqual(["risk", "who"]);
    expect(ids("nothing like it")).toEqual([]);
  });

  it("narrows to a label, alone or with words", () => {
    expect(ids("", "risk")).toEqual(["risk"]);
    expect(ids("budget", "action")).toEqual([]);
    expect(cardMatches({ text: "Budget", by: rico }, { words: "budget", label: "risk" })).toBe(false);
    expect(labelCounts(board)).toEqual({ idea: 0, question: 0, risk: 1, action: 1 });
  });

  it("narrows to a person, by who they are and not by their name in the words", () => {
    expect(writersOnBoard(board)).toEqual([{ id: "u1", name: "Rico", cards: 12 }, { id: "u2", name: "Zoë", cards: 2 }]);
    expect([...(findCards(board, { ...NO_FIND, by: "u2" }) ?? [])].sort()).toEqual(["risk", "who"]);
    expect([...(findCards(board, { words: "", label: "risk", by: "u1" }) ?? [])]).toEqual([]);
    // A card without a name belongs to nobody, so no filter gives its writer away.
    const unnamed = boardOf([{ id: "n", value: { t: "card", text: "Quiet", lane: "ideas", anon: true, at: T0 } as Item }], "brainstorm", "u1");
    expect(writersOnBoard(unnamed)).toEqual([]);
  });
});

// ---------------------------------------------------------------- on screen

function liveRoom(entries: Entry<Item>[], readOnly = false) {
  const watch = new Set<(e: { status: string }) => void>();
  const changed = () => { for (const fn of watch) fn({ status: "live" }); };
  return {
    scope: { kind: "personal", key: "k", label: { workspace: "k" }, self: rico },
    status: "live", readOnly, capabilities: { canArrange: !readOnly, canRead: true },
    entries: () => [...entries], arrangement: () => ({}), presence: () => [], setPresence: vi.fn(), arrange: async () => {},
    subscribe: (type: string, fn: (e: { status: string }) => void) => { if (type !== "change") return () => {}; watch.add(fn); return () => { watch.delete(fn); }; },
    get: (id: string) => entries.find((e) => e.id === id), close: vi.fn(),
    patch: vi.fn(async () => {}), batch: vi.fn(async () => {}),
    update: vi.fn(async (id: string, value: Item) => { entries.push({ id, value }); changed(); }),
  };
}

let root: HTMLDivElement;
beforeEach(() => { root = document.body.appendChild(document.createElement("div")); });
afterEach(async () => { await act(() => render(null, root)); root.remove(); });

const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
async function open(entries: Entry<Item>[], readOnly = false) {
  const room = liveRoom(entries, readOnly);
  fx.room = room;
  await act(async () => { render(<Session opening={{ session: "x1", title: "Offsite ideas", kind: "brainstorm" }} onBack={() => {}} />, root); });
  await settle();
  return room;
}
const search = () => root.querySelector<HTMLInputElement>('search input[aria-label="Find a card"]');
const type = (text: string) => act(() => { const i = search() as HTMLInputElement; i.value = text; i.dispatchEvent(new Event("input", { bubbles: true })); });
const filter = () => root.querySelector<HTMLButtonElement>(".card-find .card-filter");
const rows = () => [...document.body.querySelectorAll<HTMLElement>('[role="menu"] [role="menuitem"]')];
const words = (r: HTMLElement) => r.querySelector(".t")?.textContent;
const pickRow = async (word: string) => {
  await act(() => { filter()?.click(); });
  await act(() => { rows().find((r) => words(r)?.startsWith(word))?.click(); });
};
const showAll = () => [...root.querySelectorAll<HTMLButtonElement>(".card-find button")].find((b) => b.textContent === "Show all cards");
const lane = (title: string) => root.querySelector(`section.lane[aria-label="${title}"]`) as HTMLElement;
const shown = (title: string) => [...lane(title).querySelectorAll<HTMLElement>(".card[data-card]")].map((c) => c.dataset.card);
const key = (k: string, target: EventTarget = document.body) => act(() => { target.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); });

describe("finding cards in a session", () => {
  it("shows only once the board is big", async () => {
    await open(big().slice(0, FIND_FROM));
    expect(search()).toBeNull();
    await act(() => render(null, root));
    await open(big());
    expect(search()).not.toBeNull();
    // One button; its menu has the labels in use and the people who wrote, with their counts, and nothing else.
    expect(filter()?.textContent).toBe("Filter");
    expect(root.querySelectorAll(".card-find button")).toHaveLength(1);
    await act(() => { filter()?.click(); });
    expect(rows().map(words)).toEqual(["Risk, 1", "Action, 1", "Rico (you), 12", "Zoë, 2"]);
  });

  it("narrows the lanes to what matches, says how many, and leaves the board whole", async () => {
    await open(big());
    await type("budget");
    expect(shown("Ideas")).toEqual(["risk"]);
    expect(shown("Shortlist")).toEqual([]);
    expect(lane("Shortlist").textContent).toContain("No matches in this lane");
    expect(shown("Decided")).toEqual(["late"]);
    expect(lane("Ideas").querySelector(".count")?.textContent).toBe("1 of 12");
    expect(root.querySelector(".card-find [aria-live]")?.textContent).toBe("2 of 14 cards match");
    // The header and the recap still speak of every card.
    expect(root.querySelector("header.bar .tally")?.textContent).toContain("14 cards");
    expect(root.querySelector(".recap-toggle")?.textContent).toContain("14 cards");
    await key("Escape", search() as HTMLInputElement);
    expect(search()?.value).toBe("");
    expect(shown("Ideas")).toHaveLength(12);
  });

  it("narrows to a person from the same button, says so on it and how many, and one press shows all again", async () => {
    await open(big());
    expect(showAll()).toBeUndefined();
    await pickRow("Zoë");
    expect(filter()?.textContent).toBe("Zoë");
    expect(filter()?.getAttribute("aria-label")).toBe("Filter: Zoë");
    expect([...shown("Ideas"), ...shown("Shortlist")]).toEqual(["risk", "who"]);
    expect(lane("Ideas").querySelector(".count")?.textContent).toBe("1 of 12");
    expect(root.querySelector(".card-find [aria-live]")?.textContent).toBe("2 of 14 cards match");
    // A label narrows it further; picking the person again lets only them go.
    await pickRow("Risk");
    expect(filter()?.textContent).toBe("Risk, Zoë");
    expect(shown("Shortlist")).toEqual([]);
    await pickRow("Zoë");
    expect(filter()?.textContent).toBe("Risk");
    await act(() => { showAll()?.click(); });
    expect(shown("Ideas")).toHaveLength(12);
    expect(filter()?.textContent).toBe("Filter");
    expect(showAll()).toBeUndefined();
  });

  it("keeps the menu at ten rows, with the other people one step behind", async () => {
    const crowd = Array.from({ length: 12 }, (_, i) => card(`w${i}`, { text: `From ${i}`, by: { id: `w${i}`, name: `Person ${String(i).padStart(2, "0")}` }, at: T0 + 30 + i }));
    await open([...big(), ...crowd]);
    await act(() => { filter()?.click(); });
    expect(rows()).toHaveLength(10);
    await act(() => { rows().find((r) => words(r) === "More people")?.click(); });
    expect(rows().map(words)).toContain("Person 11, 1");
    expect(document.activeElement?.textContent).toBe("Back");
    await act(() => { rows().find((r) => words(r) === "Person 11, 1")?.click(); });
    expect(shown("Ideas")).toEqual(["w11"]);
  });

  it("narrows to a label, and Show all cards brings everything back", async () => {
    await open(big());
    await pickRow("Risk");
    expect(filter()?.textContent).toBe("Risk");
    expect(shown("Ideas")).toEqual(["risk"]);
    await type("lunch");
    expect(root.querySelector(".card-find [aria-live]")?.textContent).toBe("No cards match");
    await act(() => { showAll()?.click(); });
    expect(shown("Ideas")).toHaveLength(12);
    expect(document.activeElement).toBe(search());
  });

  it("narrows by a press on a card's label or its writer's name, together, while Shift and a press still selects", async () => {
    await open(big());
    const at = (id: string, only: string) => root.querySelector<HTMLElement>(`.card[data-card="${id}"] [data-only="${only}"]`) as HTMLElement;
    const press = (el: HTMLElement, shiftKey = false) => act(() => { el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, shiftKey })); });
    expect(at("risk", "label").title).toBe("Show only Risk cards");
    await press(at("risk", "by"));
    expect(filter()?.textContent).toBe("Zoë");
    expect([...shown("Ideas"), ...shown("Shortlist")]).toEqual(["risk", "who"]);
    await press(at("risk", "label"));
    expect(filter()?.textContent).toBe("Risk, Zoë");
    expect([...shown("Ideas"), ...shown("Shortlist")]).toEqual(["risk"]);
    await act(() => { showAll()?.click(); });
    await press(at("cafe", "label"), true);
    expect(root.querySelector('.card[data-card="cafe"]')?.classList.contains("picked")).toBe(true);
    expect(filter()?.textContent).toBe("Filter");
    // With one selected, a press selects the next, on the label too.
    await press(at("risk", "label"));
    expect(root.querySelectorAll(".card.picked")).toHaveLength(2);
    expect(filter()?.textContent).toBe("Filter");
  });

  it("offers the same from a card's menu, for the keyboard", async () => {
    await open(big().slice(8));
    await act(() => { root.querySelector<HTMLElement>('.card[data-card="risk"]')?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 4, clientY: 4 })); });
    const more = rows().find((r) => words(r)?.startsWith("More"));
    if (more) await act(() => { more.click(); });
    await act(() => { rows().find((r) => words(r) === "Show only Risk cards")?.click(); });
    expect(shown("Ideas")).toEqual(["risk"]);
    // A small board has no search of its own, and shows it while it is narrowed.
    await act(() => { showAll()?.click(); });
    expect(search()).toBeNull();
    // W on a card does what a press on its writer's name does.
    const risk = root.querySelector<HTMLElement>('.card[data-card="risk"]');
    expect(risk?.getAttribute("aria-keyshortcuts")).toContain(" W ");
    risk?.focus();
    await act(() => { risk?.dispatchEvent(new KeyboardEvent("keydown", { key: "w", bubbles: true, cancelable: true })); });
    expect(document.activeElement).toBe(root.querySelector('.card[data-card="risk"]'));
    expect([...shown("Ideas"), ...shown("Shortlist")]).toEqual(["risk", "who"]);
  });

  it("shows the questions nobody has answered yet, and says when the last one is", async () => {
    const ask = [card("q1", { text: "Which week?", label: "question", at: T0 + 40 }), card("q2", { text: "Who books?", label: "question", at: T0 + 41 })];
    const answered: Entry<Item> = { id: "a:q1:u2", value: { t: "answer", card: "q1", text: "The second", by: zoe, at: T0 + 50 } };
    const room = await open([...big(), ...ask, answered]);
    await act(() => { filter()?.click(); });
    expect(rows().map(words)).toEqual(["Question, 2", "Risk, 1", "Action, 1", "Not answered yet, 1", "Rico (you), 14", "Zoë, 2"]);
    await act(() => { rows().find((r) => words(r)?.startsWith("Not answered"))?.click(); });
    expect(shown("Ideas")).toEqual(["q2"]);
    expect(filter()?.textContent).toBe("Not answered yet");
    await act(async () => { await room.update("a:q2:u2", { t: "answer", card: "q2", text: "Me", by: zoe, at: T0 + 60 }); });
    await vi.waitFor(() => expect(root.querySelector(".card-find [aria-live]")?.textContent).toBe("Every question is answered"));
    await act(() => { showAll()?.click(); });
    await act(() => { filter()?.click(); });
    expect(rows().map(words).some((w) => w?.startsWith("Not answered"))).toBe(false);
  });

  it("lets go of a filter that hides the card a row of the recap goes to", async () => {
    await open(big());
    await pickRow("Zoë");
    await act(() => { root.querySelector<HTMLButtonElement>(".recap-toggle")?.click(); });
    const row = [...root.querySelectorAll<HTMLElement>(".recap-item")].find((r) => r.textContent?.includes("Budget for lunch"));
    await act(() => { row?.click(); });
    await vi.waitFor(() => expect((document.activeElement as HTMLElement | null)?.dataset.card).toBe("late"));
    expect(filter()?.textContent).toBe("Filter");
  });

  it("goes to the search with S and from it to the first card found with Enter", async () => {
    await open(big());
    await key("s");
    expect(document.activeElement).toBe(search());
    await type("help");
    await key("Enter", search() as HTMLInputElement);
    await settle();
    expect((document.activeElement as HTMLElement | null)?.dataset.card).toBe("who");
  });

  it("does not crown a new leader among the cards that match", async () => {
    // "Plain idea 0" leads its lane; three other cards match "plain idea" with fewer votes.
    await open([...big(), vote("p0"), vote("p0", zoe), vote("p1")]);
    await type("idea 1");
    expect(shown("Ideas")).toEqual(["p1"]);
    expect(root.querySelector(".top-mark")).toBeNull();
    await type("plain idea");
    expect([...root.querySelectorAll(".top-mark")].map((m) => m.closest<HTMLElement>(".card")?.dataset.card)).toEqual(["p0"]);
  });

  it("always shows a card added meanwhile: the search stays when it matches and lets go when it does not", async () => {
    await open(big());
    await type("budget");
    const add = async (text: string) => {
      const field = lane("Ideas").querySelector<HTMLTextAreaElement>(".lane-add textarea") as HTMLTextAreaElement;
      await act(() => { field.value = text; field.dispatchEvent(new Event("input", { bubbles: true })); });
      await act(async () => { field.form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
      await settle();
    };
    await add("Check the budget twice");
    expect(search()?.value).toBe("budget");
    expect(shown("Ideas")).toHaveLength(2);
    await add("Something else");
    expect(search()?.value).toBe("");
    expect(shown("Ideas")).toHaveLength(14);
  });

  it("works for someone who can only look", async () => {
    await open(big(), true);
    await type("zoe");
    expect([...shown("Ideas"), ...shown("Shortlist")]).toEqual(["risk", "who"]);
  });
});
