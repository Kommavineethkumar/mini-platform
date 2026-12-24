// @vitest-environment happy-dom
// Several votes on a card (Labs) on the screen: with a vote limit, a round + beside a card's vote puts another vote on
// it, up to 3, the vote takes one back at a time, and the vote line shows the votes left as coins. Off by default.
import type { CollabStatus } from "@mini/sdk";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Session } from "../src/Session";
import { RULES_ID, voteId } from "../src/model";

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
    patch: vi.fn(async () => {}), batch: vi.fn(async () => {}), update: vi.fn(async () => {}),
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
// Cards on the board, not the copies a leaving card draws while it goes.
const said = () => root.querySelector('main > span.sr-only[role="status"]')?.textContent;

async function open(settings: Record<string, unknown>, list: Row[]) {
  fx.settings = settings;
  fx.room = fakeRoom(list);
  await act(async () => { render(<Session opening={{ session: "x1", title: "Offsite ideas", kind: "brainstorm" }} onBack={() => {}} />, root); });
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  return fx.room as ReturnType<typeof fakeRoom>;
}
const flush = async () => { await act(async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); }); };
const rules = (votes: number): Row => ({ id: RULES_ID, value: { t: "rules", votes, hidden: false, by, at: 1 } });
const voteRow = (card: string, who: { id: string; name: string }, at: number, n?: number): Row => ({ id: voteId(card, who.id), value: n === undefined ? { t: "vote", card, by: who, at } : { t: "vote", card, by: who, at, n } });
const cardEl = (id: string) => root.querySelector<HTMLElement>(`.card[data-card="${id}"]`);
const more = (id: string) => cardEl(id)?.querySelector<HTMLButtonElement>("button.vote-more") ?? null;
const voteBtn = (id: string) => cardEl(id)?.querySelector<HTMLButtonElement>("button.vote") ?? null;
const must = <T,>(x: T | null): T => {
  if (x === null) throw new Error("missing element");
  return x;
};
const ON = { labsCoins: true };

describe("Several votes on a card", () => {
  it("shows nothing new with the lab off", async () => {
    await open({}, [rules(3), cardRow("c1", "Weekly demo", 1), voteRow("c1", by, 2)]);
    expect(more("c1")).toBeNull();
    expect(root.querySelector(".coin-stack")).toBeNull();
    expect(root.querySelector(".vote-meter.coins")).toBeNull();
  });

  it("shows no + without a vote limit, where there is nothing to spend", async () => {
    await open(ON, [cardRow("c1", "Weekly demo", 1), voteRow("c1", by, 2)]);
    expect(more("c1")).toBeNull();
  });

  it("shows no + before this person votes for the card", async () => {
    await open(ON, [rules(3), cardRow("c1", "Weekly demo", 1)]);
    expect(more("c1")).toBeNull();
    expect(voteBtn("c1")?.getAttribute("aria-label")).toBe("Vote for Weekly demo, 0 votes");
  });

  it("puts another vote on a card, keeping when the first was given", async () => {
    const room = await open(ON, [rules(3), cardRow("c1", "Weekly demo", 1), voteRow("c1", by, 2)]);
    expect(root.querySelector(".vote-meter.coins")).not.toBeNull();
    expect(cardEl("c1")?.querySelectorAll(".coin-stack .coin").length).toBe(1);
    const plus = must(more("c1"));
    expect(plus.getAttribute("aria-label")).toBe("Put another vote on Weekly demo, you have 1 on it");
    await act(async () => { plus.click(); });
    await flush();
    expect(room.update).toHaveBeenCalledWith(voteId("c1", "me"), { t: "vote", card: "c1", by, at: 2, n: 2 });
    expect(said()).toBe("2 of your votes are on Weekly demo");
  });

  it("draws a coin for each vote and stops at three", async () => {
    await open(ON, [rules(5), cardRow("c1", "Weekly demo", 1), voteRow("c1", by, 2, 3)]);
    expect(cardEl("c1")?.querySelectorAll(".coin-stack .coin").length).toBe(3);
    expect(more("c1")).toBeNull();
    expect(voteBtn("c1")?.getAttribute("aria-label")).toBe("Take back one of your 3 votes for Weekly demo, 3 votes");
    expect(root.querySelector(".vote-left")?.textContent).toBe("2 votes left");
  });

  it("takes one back at a time with the vote", async () => {
    const room = await open(ON, [rules(5), cardRow("c1", "Weekly demo", 1), voteRow("c1", by, 2, 3)]);
    await act(async () => { must(voteBtn("c1")).click(); });
    await flush();
    expect(room.update).toHaveBeenCalledWith(voteId("c1", "me"), { t: "vote", card: "c1", by, at: 2, n: 2 });
    expect(room.batch).not.toHaveBeenCalled();
    expect(said()).toBe("2 of your votes are on Weekly demo");
  });

  it("leaves one vote without a count, as any vote is stored", async () => {
    const room = await open(ON, [rules(5), cardRow("c1", "Weekly demo", 1), voteRow("c1", by, 2, 2)]);
    await act(async () => { must(voteBtn("c1")).click(); });
    await flush();
    expect(room.update).toHaveBeenCalledWith(voteId("c1", "me"), { t: "vote", card: "c1", by, at: 2 });
  });

  it("says why when no votes are left, and stores nothing", async () => {
    const room = await open(ON, [rules(2), cardRow("c1", "Weekly demo", 1), cardRow("c2", "Cake", 2), voteRow("c1", by, 3), voteRow("c2", by, 4)]);
    const plus = must(more("c1"));
    expect(plus.getAttribute("aria-disabled")).toBe("true");
    expect(plus.classList.contains("spent")).toBe(true);
    await act(async () => { plus.click(); });
    await flush();
    await act(async () => { await new Promise((r) => setTimeout(r, 1)); });
    expect(room.update).not.toHaveBeenCalled();
    expect(said()).toBe("You have used all 2 of your votes. Take one back to vote for another card.");
  });

  it("counts other people's votes on the card", async () => {
    await open(ON, [rules(3), cardRow("c1", "Weekly demo", 1), voteRow("c1", by, 2), voteRow("c1", ben, 3, 3)]);
    expect(cardEl("c1")?.querySelector(".vote-n")?.textContent).toBe("4");
    expect(cardEl("c1")?.querySelectorAll(".coin-stack .coin").length).toBe(1);
  });
});
