// @vitest-environment happy-dom
// Card order feel: when votes reorder a lane the cards slide to their new places (nothing moves under reduced motion),
// and a long card shows its first lines with a named "Show more" / "Show less" toggle.
import type { CollabStatus } from "@mini/sdk";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { boardOf, ranksOf, RULES_ID, type Entry, type Item } from "../src/model";
import { orderKey, Session } from "../src/Session";

const fx = vi.hoisted(() => ({ room: undefined as unknown }));

vi.mock("@mini/sdk", async original => {
  const sdk = await original<typeof import("@mini/sdk")>();
  return {
    ...sdk,
    mini: {
      collab: { scope: () => ({ kind: "personal", key: "k", label: { workspace: "k" } }), onScope: () => () => {}, room: async () => fx.room },
      settings: {}, on: () => () => {}, ui: { setTitle: () => {} },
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
const LONG = Array.from({ length: 12 }, (_, i) => `Line ${i + 1}`).join("\n");
const vote = (card: string, id: string, at: number) => ({ id: `v:${card}:${id}`, value: { t: "vote", card, by: { id, name: id }, at } });
const entries = () => [
  { id: "c1", value: { t: "card", text: "Hack week", lane: "ideas", by, at: 1 } },
  { id: "c2", value: { t: "card", text: "Customer day", lane: "ideas", by, at: 2 } },
  { id: "c3", value: { t: "card", text: LONG, lane: "ideas", by, at: 3 } },
  vote("c2", "asha", 4), vote("c2", "ben", 5),
];

function fakeRoom(list: { id: string; value: unknown }[]) {
  const status: CollabStatus = "live";
  return {
    scope: { kind: "personal", key: "k", label: { workspace: "k" }, self: by }, status, readOnly: false,
    capabilities: { canArrange: true, canRead: true },
    entries: () => [...list], arrangement: () => ({}), presence: () => [], setPresence: vi.fn(), arrange: async () => {},
    subscribe: () => () => {}, get: (id: string) => list.find(e => e.id === id), close: vi.fn(),
    patch: vi.fn(async () => {}), batch: vi.fn(async () => {}), update: vi.fn(async () => {}),
  };
}

// Each card sits 40px below the one before it; everything else is at the origin.
const ROW = 40;
const rect = (top: number) => ({ x: 0, y: top, left: 0, top, right: 200, bottom: top + ROW, width: 200, height: ROW, toJSON() {} }) as DOMRect;
let root: HTMLDivElement;
beforeEach(() => {
  localStorage.clear();
  root = document.body.appendChild(document.createElement("div"));
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    if (!this.classList.contains("card") || !this.parentElement) return rect(0);
    return rect([...this.parentElement.children].indexOf(this) * ROW);
  });
  // The long card overflows its six lines while folded; the short ones fit.
  vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockImplementation(function (this: HTMLElement) {
    return this.classList.contains("card-text") && (this.textContent ?? "").includes("Line 12") ? 240 : 20;
  });
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(function (this: HTMLElement) {
    return this.classList.contains("clamped") ? 120 : 240;
  });
});
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  for (const n of document.body.querySelectorAll("[role=menu]")) n.remove();
  document.documentElement.removeAttribute("data-motion");
  vi.restoreAllMocks();
});

async function open(session = "x1", list: { id: string; value: unknown }[] = entries()) {
  fx.room = fakeRoom(list);
  await act(async () => { render(<Session key={session} opening={{ session, title: "Offsite ideas", kind: "brainstorm" }} onBack={() => {}} />, root); });
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
}
const card = (id: string) => root.querySelector<HTMLElement>(`.card[data-card="${id}"]`) as HTMLElement;
const order = () => [...root.querySelectorAll<HTMLElement>(".card")].map(c => c.dataset.card);
const sortByVotes = () => pickOrder("Most votes first");
async function pickOrder(label: string) {
  await act(() => { root.querySelector<HTMLElement>('header button[aria-label="More"]')!.click(); });
  const item = [...document.body.querySelectorAll<HTMLElement>('[role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"]')].find(n => n.textContent?.includes(label));
  await act(() => { item!.click(); });
}

it("slides cards to their new places when votes reorder the lane", async () => {
  document.documentElement.setAttribute("data-motion", "full");
  await open();
  expect(order()).toEqual(["c1", "c2", "c3"]);
  await sortByVotes();
  expect(order()).toEqual(["c2", "c1", "c3"]);
  // Each moved card starts where it was and travels; the one that stayed put is left alone.
  expect(card("c2").style.transform).toBe(`translate(0px, ${ROW}px)`);
  expect(card("c1").style.transform).toBe(`translate(0px, ${-ROW}px)`);
  expect(card("c3").style.transform).toBe("");
});

it("puts cards straight in their new places under reduced motion", async () => {
  document.documentElement.setAttribute("data-motion", "reduced");
  await open();
  await sortByVotes();
  expect(order()).toEqual(["c2", "c1", "c3"]);
  for (const id of ["c1", "c2", "c3"]) expect(card(id).style.transform).toBe("");
});

it("remembers the order for that session on this device, and forgets it with Oldest first", async () => {
  await open();
  await sortByVotes();
  await act(() => render(null, root));
  await open("x2");
  expect(order()).toEqual(["c1", "c2", "c3"]);
  await act(() => render(null, root));
  await open();
  expect(order()).toEqual(["c2", "c1", "c3"]);
  await pickOrder("Oldest first");
  expect(order()).toEqual(["c1", "c2", "c3"]);
  expect(localStorage.getItem(orderKey("x1"))).toBeNull();
});

it("gives the first three of a lane their place by votes, and none to cards with as many votes as another", () => {
  const places = (...votes: number[]) => {
    const list = votes.flatMap((n, i) => [{ id: `c${i}`, value: { t: "card", text: `Card ${i}`, lane: "ideas", by, at: i } }, ...Array.from({ length: n }, (_, k) => vote(`c${i}`, `p${k}`, 9))]);
    return [...ranksOf(boardOf(list as Entry<Item>[], "brainstorm", "me").lanes[0]?.cards ?? [])];
  };
  expect(places(1, 5, 0, 3, 2)).toEqual([["c1", 1], ["c3", 2], ["c4", 3]]);
  expect(places(3, 3, 2, 1)).toEqual([["c2", 3]]);
  expect(places(4, 2, 1, 1)).toEqual([["c0", 1], ["c1", 2]]);
  expect(places(0, 0, 0)).toEqual([]);
  // Two cards are no contest.
  expect(places(2, 1)).toEqual([]);
});

it("shows the places while the cards go by votes, in words for a screen reader, and never while votes are hidden", async () => {
  const places = () => [...root.querySelectorAll<HTMLElement>(".rank-mark")].map((m) => [m.closest<HTMLElement>(".card")?.dataset.card, m.querySelector("[aria-hidden]")?.textContent]);
  const list = [...entries(), vote("c1", "asha", 6)];
  await open("x1", list);
  expect(places()).toEqual([]);
  expect(card("c2").querySelector(".top-mark")?.textContent).toBe("Top");
  await sortByVotes();
  expect(places()).toEqual([["c2", "1"], ["c1", "2"]]);
  expect(card("c2").querySelectorAll(".top-mark")).toHaveLength(1);
  expect(card("c1").querySelector(".rank-mark .sr-only")?.textContent).toBe("Second most votes in this lane");
  await act(() => render(null, root));
  await open("x1", [...list, { id: RULES_ID, value: { t: "rules", votes: 0, hidden: true, by, at: 1 } }]);
  expect(places()).toEqual([]);
});

it("folds a long card to its first lines behind a named Show more toggle", async () => {
  await open();
  expect(card("c1").querySelector(".card-text-toggle")).toBeNull();
  const text = card("c3").querySelector<HTMLElement>(".card-text")!;
  const toggle = card("c3").querySelector<HTMLButtonElement>("button.card-text-toggle")!;
  expect(text.classList.contains("clamped")).toBe(true);
  expect(toggle.textContent).toBe("Show more");
  expect(toggle.getAttribute("aria-expanded")).toBe("false");
  expect(toggle.getAttribute("aria-controls")).toBe(text.id);
  await act(() => { toggle.click(); });
  expect(text.classList.contains("clamped")).toBe(false);
  expect(toggle.textContent).toBe("Show less");
  expect(toggle.getAttribute("aria-expanded")).toBe("true");
  await act(() => { toggle.click(); });
  expect(text.classList.contains("clamped")).toBe(true);
  expect(toggle.textContent).toBe("Show more");
});

it("keeps the new pieces still under reduced motion and lets a card's own transform through after its entrance", () => {
  const css = readFileSync(resolve(__dirname, "../src/styles.css"), "utf8");
  expect(css).toMatch(/\.card-text\.clamped \{[^}]*-webkit-line-clamp: 6/);
  expect(css).toMatch(/\.card-text-toggle \{[^}]*transition: color var\(--dur-fast\) var\(--ease\)/);
  const reduced = css.split("\n").filter((l) => l.startsWith("@media (prefers-reduced-motion: reduce)")).join("\n");
  expect(reduced).toContain(".creative-app .card-text-toggle { transition: none; animation: none; }");
  expect(css).toContain(':root[data-motion="reduced"] .creative-app .card-text-toggle { transition: none; animation: none; }');
  // The entrance grows the card from a little smaller (0.96) as it fades in: opacity and transform only.
  expect(css).toContain(".creative-app .card { animation: creative-card-in var(--dur-enter) var(--ease, ease-out) backwards; }");
  expect(css).toContain("@keyframes creative-card-in { from { opacity: 0; transform: scale(.96); } to { opacity: 1; transform: none; } }");
});

it("plays a card's entrance once, so a card that votes move does not fade in again", async () => {
  await open();
  const card = root.querySelector<HTMLElement>('.card[data-card="c1"]')!;
  expect(card.hasAttribute("data-in")).toBe(false);
  const ended = (name: string, target: Element = card) => {
    const e = new Event("animationend", { bubbles: true });
    Object.defineProperty(e, "animationName", { value: name });
    target.dispatchEvent(e);
  };
  // An animation inside the card, or another one on it, is not its entrance.
  await act(() => { ended("creative-card-in", card.querySelector(".card-text")!); ended("creative-fade"); });
  expect(card.hasAttribute("data-in")).toBe(false);
  await act(() => { ended("creative-card-in"); });
  expect(card.hasAttribute("data-in")).toBe(true);
  const css = readFileSync(resolve(__dirname, "../src/styles.css"), "utf8");
  expect(css).toContain(".creative-app .card[data-in]:not(.back) { animation: none; }");
});
