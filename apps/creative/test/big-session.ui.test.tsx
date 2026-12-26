// @vitest-environment happy-dom
// What gets in the way in a session with many cards: matches that begin above what is in sight, an order that hides in a menu,
// a filter that filters nothing, and an idea that was there already.
import { readFileSync } from "node:fs";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { type Card, type Entry, type Item, voteId } from "../src/model";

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

const rico = { id: "u1", name: "Rico" }, zoe = { id: "u2", name: "Zoë" };
const T0 = 1_700_000_000_000;
const card = (id: string, text: string, o: Partial<Card> = {}): Entry<Item> => ({ id, value: { t: "card", text, lane: "ideas", by: rico, at: T0, ...o } });
const many = (): Entry<Item>[] => [...Array.from({ length: 14 }, (_, i) => card(`p${i}`, `Plain idea ${i}`, { at: T0 + i })), card("hack", "Hack week", { at: T0 + 30, lane: "shortlist" })];
const vote = (c: string): Entry<Item> => ({ id: voteId(c, rico.id), value: { t: "vote", card: c, by: rico, at: T0 } });

function liveRoom(entries: Entry<Item>[]) {
  const watch = new Set<(e: { status: string }) => void>();
  const changed = () => { for (const fn of watch) fn({ status: "live" }); };
  const drop = (id: string) => { const i = entries.findIndex((e) => e.id === id); if (i >= 0) entries.splice(i, 1); };
  return {
    scope: { kind: "personal", key: "k", label: { workspace: "k" }, self: rico }, status: "live", readOnly: false, capabilities: { canArrange: true, canRead: true },
    entries: () => [...entries], arrangement: () => ({}), presence: () => [], setPresence: vi.fn(), arrange: async () => {},
    subscribe: (type: string, fn: (e: { status: string }) => void) => { if (type !== "change") return () => {}; watch.add(fn); return () => { watch.delete(fn); }; },
    get: (id: string) => entries.find((e) => e.id === id), close: vi.fn(), patch: vi.fn(async () => {}),
    batch: vi.fn(async (ops: { op: string; id: string }[]) => { for (const o of ops) if (o.op !== "set") drop(o.id); changed(); }),
    update: vi.fn(async (id: string, value: Item) => { drop(id); entries.push({ id, value }); changed(); }),
  };
}

let root: HTMLDivElement;
beforeEach(() => { root = document.body.appendChild(document.createElement("div")); localStorage.clear(); });
afterEach(async () => { await act(() => render(null, root)); root.remove(); });
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
async function open(entries: Entry<Item>[], kind: "brainstorm" | "meeting" = "brainstorm") {
  fx.room = liveRoom(entries);
  await act(async () => { render(<Session opening={{ session: "x1", title: "Offsite", kind }} onBack={() => {}} />, root); });
  await settle();
}
const button = (word: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === word);
const press = async (word: string) => { await act(async () => { button(word)?.click(); }); await settle(); };
const list = () => root.querySelector<HTMLElement>('section.lane[aria-label="Ideas"] > ul') as HTMLElement;
const shown = () => [...list().querySelectorAll<HTMLElement>(".card[data-card]")].map((c) => c.dataset.card);
const search = async (text: string) => { await act(() => { const i = root.querySelector('input[aria-label="Find a card"]') as HTMLInputElement; i.value = text; i.dispatchEvent(new Event("input", { bubbles: true })); }); };
const write = async (text: string, lane = "Ideas") => {
  const field = root.querySelector<HTMLTextAreaElement>(`section.lane[aria-label="${lane}"] .lane-add textarea`) as HTMLTextAreaElement;
  await act(() => { field.value = text; field.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(async () => { field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
  await settle();
};
const notice = () => root.querySelector(".creative-undo-float")?.textContent ?? "";

it("shows matches from the top of a scrolled lane, and goes back to where it was read", async () => {
  await open(many());
  list().scrollTop = 400;
  list().dispatchEvent(new Event("scroll"));
  await search("idea 3");
  expect(list().scrollTop).toBe(0);
  await search("");
  expect(list().scrollTop).toBe(400);
});

it("puts the most voted first with one press beside the search, once there are votes, and back", async () => {
  await open(many());
  expect(button("Most votes first")).toBeUndefined();
  await act(() => render(null, root));
  await open([...many(), vote("p9")]);
  list().scrollTop = 400;
  await press("Most votes first");
  expect(button("Most votes first")?.getAttribute("aria-pressed")).toBe("true");
  expect(shown()[0]).toBe("p9");
  expect(list().scrollTop).toBe(0);
  await press("Most votes first");
  expect(shown()[0]).toBe("p0");
});

it("has no Filter while it could only show every card", async () => {
  await open(many());
  expect(button("Filter")).toBeUndefined();
  await act(() => render(null, root));
  await open([...many(), card("z", "Zebra crossing", { by: zoe })]);
  expect(button("Filter")).toBeDefined();
});

it("adds an idea that is there already, and says so with a way to see it and to take the new one back", async () => {
  await open(many());
  await write("hack  week.");
  expect(shown()).toHaveLength(15);
  expect(notice()).toContain("is already in Shortlist");
  await press("Show it");
  await settle();
  expect((document.activeElement as HTMLElement).dataset.card).toBe("hack");
  await press("Undo");
  expect(shown()).toHaveLength(14);
  await write("Something new");
  expect(notice()).not.toContain("already");
});

it("takes the same words in another lane of a meeting for something else", async () => {
  await open([card("a", "Budget", { lane: "agenda" })], "meeting");
  await write("Budget", "Notes");
  expect(notice()).not.toContain("already");
  await write("budget", "Agenda");
  expect(notice()).toContain("is already in Agenda");
});

it("keeps the add field in sight where the page scrolls as one, clear of the card just added", () => {
  const css = readFileSync("src/styles.css", "utf8");
  expect(css).toMatch(/\.lanes\.one > \.lane > \.lane-add:not\(\[data-waits\]\) \{ position: sticky; bottom:/);
  expect(css).toMatch(/\.lanes\.one \.card \{ scroll-margin-bottom:/);
});
