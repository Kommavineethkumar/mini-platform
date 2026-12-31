// @vitest-environment happy-dom
// Voting for a real session (a limit each, votes hidden until shown), card labels, the keyboard shortcuts sheet and
// Save as file: the model's rules and what the screen does with them.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  boardOf, itemProblem, LABELS, nextLabel, recapOf, RULES_ID, rulesOf, validItem, veil, voteId, votesLeft, votesLeftText,
  type Card, type Entry, type Item,
} from "../src/model";
import { recapGroups, recapParts, recapText } from "../src/recapOrder";
import { recapFileName } from "../src/saveFile";
import { KEYS, keyLabel, SESSION_SHORTCUTS, HOME_SHORTCUTS, shortcutsFor } from "../src/shortcuts";

type Snap = Record<string, unknown>;
const fx = vi.hoisted(() => ({ room: undefined as unknown, snap: undefined as unknown as Record<string, unknown> }));
vi.mock("@mini/sdk", async (original) => {
  const sdk = await original<typeof import("@mini/sdk")>();
  return {
    ...sdk,
    mini: {
      collab: { scope: () => ({ kind: "personal", key: "k", label: { workspace: "k" } }), onScope: () => () => {}, room: async () => fx.room },
      settings: {}, on: () => () => {}, ui: { setTitle: () => {} },
    },
    liveSession: () => ({
      snapshot: () => fx.snap, subscribe: () => () => {}, close() {}, lookAt: vi.fn(),
      spotlight: vi.fn(async () => ({ ok: true })), start: vi.fn(async () => ({ ok: true })),
    }),
  };
});
const { Session } = await import("../src/Session");

function must<T>(x: T | null | undefined, what: string): T {
  if (x === null || x === undefined) throw new Error(`Missing ${what}`);
  return x;
}

const rico = { id: "u1", name: "Rico" };
const amy = { id: "u3", name: "Amy" };
const T0 = 1_700_000_000_000;
const card = (id: string, o: Partial<Card> = {}): Entry<Item> => ({ id, value: { t: "card", text: `Card ${id}`, lane: "ideas", by: rico, at: T0, ...o } });
const vote = (c: string, by = rico): Entry<Item> => ({ id: voteId(c, by.id), value: { t: "vote", card: c, by, at: T0 } });
const rules = (votes: number, hidden = false): Entry<Item> => ({ id: RULES_ID, value: { t: "rules", votes, hidden, by: rico, at: T0 } });

const idle = (): Snap => ({
  state: null, phase: "idle", people: [], hands: [], bursts: [], me: { id: "u1", name: "Rico", hand: false, host: false },
  hostHere: false, canStart: true, canControl: false, canTakeOver: false,
});
const guest = (): Snap => ({
  ...idle(), phase: "live", canStart: false, canControl: false,
  state: { title: "Offsite ideas", kind: "brainstorm", host: amy, startedAt: 1, endedAt: null, timer: null, spotlight: null },
});

describe("the voting rules in the model", () => {
  it("reads free voting when no rules were set, and the rules when they were", () => {
    expect(rulesOf([card("a")])).toEqual({ votes: 0, hidden: false });
    expect(rulesOf([card("a"), rules(3, true)])).toEqual({ votes: 3, hidden: true });
  });

  it("refuses rules it cannot read, and rules or cards in each other's place", () => {
    expect(itemProblem({ t: "rules", votes: -1, hidden: false, by: rico, at: T0 })).not.toBeNull();
    expect(itemProblem({ t: "rules", votes: 2.5, hidden: false, by: rico, at: T0 })).not.toBeNull();
    expect(itemProblem({ t: "rules", votes: 3, hidden: "yes", by: rico, at: T0 })).not.toBeNull();
    expect(validItem(RULES_ID, rules(3).value)).toBeNull();
    expect(validItem("other", rules(3).value)).not.toBeNull();
    expect(validItem(RULES_ID, card("a").value)).not.toBeNull();
    // A rules value under another id is not read either.
    expect(rulesOf([{ id: "x", value: rules(5).value }])).toEqual({ votes: 0, hidden: false });
  });

  it("counts the votes left from the votes given on cards still on the board, never below 0", () => {
    const entries = [card("a"), card("b"), card("c"), vote("a"), vote("b"), vote("gone"), vote("c", amy)];
    const board = boardOf(entries, "brainstorm", "u1");
    expect(votesLeft(board, { votes: 3, hidden: false })).toBe(1);
    expect(votesLeft(board, { votes: 1, hidden: false })).toBe(0);
    expect(votesLeft(board, { votes: 0, hidden: false })).toBeNull();
    expect([0, 1, 2].map(votesLeftText)).toEqual(["No votes left", "1 vote left", "2 votes left"]);
  });

  it("hides every count but whether this person voted", () => {
    const board = veil(boardOf([card("a"), card("b"), vote("a"), vote("b", amy), vote("a", amy)], "brainstorm", "u1", true));
    expect(board.votes).toBe(0);
    expect(must(board.lanes[0], "lane").cards.map((c) => [c.id, c.votes, c.mine, c.voters.length])).toEqual([["a", 0, true, 0], ["b", 0, false, 0]]);
  });
});

describe("card labels in the model", () => {
  it("keeps old cards valid, takes one of the four labels or none, and refuses any other", () => {
    expect(itemProblem(card("a").value)).toBeNull();
    for (const label of [...LABELS, null]) expect(itemProblem({ ...card("a").value, label })).toBeNull();
    expect(itemProblem({ ...card("a").value, label: "urgent" })).not.toBeNull();
  });

  it("steps through the labels and back to none", () => {
    expect([undefined, "idea", "question", "risk", "action"].map((l) => nextLabel(l as never))).toEqual(["idea", "question", "risk", "action", null]);
  });

  it("names labels in the summary and the recap", () => {
    const entries = [card("a", { text: "Ship it", label: "action" }), card("b", { text: "Too slow?", label: "question", at: T0 + 1 }), vote("a")];
    const board = boardOf(entries, "brainstorm", "u1");
    expect(recapText("Offsite", "brainstorm", board, "16 December 2026")).toContain("## Actions\n\n- [ ] Ship it (Ideas, 1 vote)\n\n## Ideas\n\n- Question: Too slow?");
    const r = recapOf(board);
    expect(r.top).toEqual([{ id: "a", text: "Ship it", lane: "Ideas", votes: 1, label: "action" }]);
    // On screen a label is left out where the heading over the card says it.
    expect(recapGroups(recapParts("brainstorm", board)).map((g) => [g.title, ...g.cards.map((c) => [c.text, c.lane, c.label, c.votes])])).toEqual([["Actions", ["Ship it", "Ideas", undefined, 1]], ["Ideas", ["Too slow?", "", "question", 0]]]);
  });

  it("names a recap file after the session, without characters a file system refuses", () => {
    expect(recapFileName("Offsite: ideas / Q1?")).toBe("Offsite ideas Q1.md");
    expect(recapFileName("   ")).toBe("Session recap.md");
  });
});

// ---------------------------------------------------------------- on screen

function fakeRoom(entries: Entry<Item>[], readOnly = false) {
  return {
    scope: { kind: "personal", key: "k", label: { workspace: "k" }, self: rico },
    status: "live", readOnly,
    capabilities: { canArrange: !readOnly, canRead: true },
    entries: () => [...entries], arrangement: () => ({}), presence: () => [], setPresence: vi.fn(), arrange: async () => {},
    subscribe: () => () => {}, get: (id: string) => entries.find((e) => e.id === id), close: vi.fn(),
    patch: vi.fn(async () => {}), batch: vi.fn(async () => {}), update: vi.fn(async () => {}),
  };
}

let root: HTMLDivElement;
beforeEach(() => { root = document.body.appendChild(document.createElement("div")); fx.snap = idle(); });
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  for (const n of document.body.querySelectorAll("[role=menu], [role=dialog]")) n.remove();
});

async function open(entries: Entry<Item>[], readOnly = false) {
  const room = fakeRoom(entries, readOnly);
  fx.room = room;
  await act(async () => { render(<Session opening={{ session: "x1", title: "Offsite ideas", kind: "brainstorm" }} onBack={() => {}} />, root); });
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  return room;
}

const cardEl = (id: string) => must(root.querySelector<HTMLElement>(`.card[data-card="${id}"]`), `card ${id}`);
const voteOf = (id: string) => must(cardEl(id).querySelector<HTMLButtonElement>("button.vote"), "vote");
const meter = () => root.querySelector<HTMLElement>('.vote-meter');
const items = () => [...document.body.querySelectorAll<HTMLElement>('[role="menuitem"]')];
const item = (name: string) => items().find((i) => i.textContent?.trim().startsWith(name));
const click = (el: Element | null | undefined) => act(() => { expect(el, "element to click").toBeTruthy(); (el as HTMLElement).click(); });
const more = () => [...root.querySelectorAll<HTMLElement>("header.bar button")].find((b) => b.getAttribute("aria-label") === "More");
const key = (el: EventTarget, k: string, o: KeyboardEventInit = {}) => act(() => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o })); });

describe("a vote limit", () => {
  it("says how many votes are left near the cards, and nothing when voting is free", async () => {
    await open([card("a"), card("b")]);
    expect(meter()).toBeNull();
    await act(() => render(null, root));
    await open([card("a"), card("b"), vote("a"), rules(3)]);
    expect(meter()?.textContent).toContain("2 votes left");
    expect(meter()?.querySelectorAll(".vote-dot")).toHaveLength(3);
    expect(meter()?.querySelectorAll(".vote-dot.on")).toHaveLength(1);
  });

  it("with no votes left, says why kindly instead of voting, and still lets a vote be taken back", async () => {
    const room = await open([card("a"), card("b"), card("c"), vote("a"), vote("b"), rules(2)]);
    expect(meter()?.textContent).toContain("No votes left");
    const spent = voteOf("c");
    expect(spent.getAttribute("aria-disabled")).toBe("true");
    expect(spent.disabled).toBe(false);
    expect(spent.title).toBe("You have used all 2 of your votes. Take one back to vote for another card.");
    vi.useFakeTimers();
    try {
      await click(spent);
      await act(() => { vi.advanceTimersByTime(1); });
      expect(room.update).not.toHaveBeenCalled();
      expect(meter()?.textContent).toContain("Take one back to vote for another card.");
      expect(root.textContent).not.toMatch(/!/);
    } finally { vi.useRealTimers(); }
    await click(voteOf("a"));
    expect(room.batch).toHaveBeenCalledWith([{ op: "del", id: voteId("a", "u1") }]);
  });

  it("tells someone over a lowered limit how many votes to take back, not one", async () => {
    // Five votes given while voting was free, then the host sets a limit of 3.
    const five = ["a", "b", "c", "d", "e"];
    await open([...five.map((id) => card(id)), card("f"), ...five.map((id) => vote(id)), rules(3)]);
    expect(meter()?.textContent).toContain("2 votes over the limit");
    const why = "The limit is 3 votes each and you have given 5. Take 3 back to vote for another card.";
    expect(voteOf("f").title).toBe(why);
    vi.useFakeTimers();
    try {
      await click(voteOf("f"));
      await act(() => { vi.advanceTimersByTime(1); });
      expect(meter()?.textContent).toContain(why);
      expect(root.querySelector('main > [role="status"].sr-only')?.textContent).toBe(why);
    } finally { vi.useRealTimers(); }
    await act(() => render(null, root));
    // One vote over a limit of one, and exactly at the limit.
    await open([card("a"), card("b"), vote("a"), vote("b"), rules(1)]);
    expect(meter()?.textContent).toContain("1 vote over the limit");
    await act(() => render(null, root));
    await open([card("a"), card("b"), vote("a"), vote("b"), rules(2)]);
    expect(meter()?.textContent).toContain("No votes left");
  });

  it("is set from More, Voting, by whoever runs the session", async () => {
    const room = await open([card("a")]);
    await click(more());
    await click(item("Voting"));
    expect(items().map((i) => i.textContent?.trim())).toEqual(["Back", "No vote limit", "3 votes each", "5 votes each", "Hide votes for now"]);
    expect(item("No vote limit")?.getAttribute("aria-current")).toBe("true");
    await click(item("3 votes each"));
    expect(room.update).toHaveBeenCalledWith(RULES_ID, expect.objectContaining({ t: "rules", votes: 3, hidden: false }));
    expect(items()).toHaveLength(0);
  });

  it("is not offered to a guest while the host runs the session, nor to someone who can only look", async () => {
    fx.snap = guest();
    await open([card("a")]);
    await click(more());
    expect(item("Voting")).toBeUndefined();
    expect(item("Keyboard shortcuts")).toBeTruthy();
  });
});

describe("hidden votes", () => {
  it("shows nobody's count, keeps the person's own vote, and does not order by votes", async () => {
    await open([card("a"), card("b"), vote("a"), vote("a", amy), vote("b", amy), rules(0, true)]);
    expect(voteOf("a").textContent).toBe("Voted");
    expect(voteOf("a").getAttribute("aria-label")).toBe("Take back your vote for Card a, votes hidden");
    expect(voteOf("b").textContent).toBe("Hidden");
    expect(root.querySelector("header.bar")?.textContent).toContain("2 cards");
    expect(root.querySelector("header.bar")?.textContent).not.toContain("vote");
    expect(meter()?.textContent).toContain("Votes are hidden until they are shown.");
    await click(more());
    expect(item("Most votes first")).toBeUndefined();
    expect(item("Show votes")).toBeTruthy();
  });

  it("are shown by whoever runs the session, from the line near the cards or More", async () => {
    const room = await open([card("a"), vote("a"), rules(3, true)]);
    const show = [...(meter()?.querySelectorAll("button") ?? [])].find((b) => b.textContent?.trim() === "Show votes");
    await click(show);
    expect(room.update).toHaveBeenCalledWith(RULES_ID, expect.objectContaining({ votes: 3, hidden: false }));
  });

  it("leave the counts out of the recap while hidden", async () => {
    await open([card("a"), vote("a", amy), rules(0, true)]);
    await click(root.querySelector(".recap-toggle"));
    expect(root.querySelector(".recap")?.textContent).toContain("Votes are hidden until they are shown.");
    expect(root.querySelector(".recap-top")).toBeNull();
  });
});

describe("card labels on screen", () => {
  it("shows a label as its word on the card", async () => {
    await open([card("a", { label: "risk" }), card("b")]);
    expect(cardEl("a").querySelector(".label-chip")?.textContent).toBe("Risk");
    expect(cardEl("a").querySelector('.label-chip[data-label="risk"] svg')).not.toBeNull();
    expect(cardEl("b").querySelector(".label-chip")).toBeNull();
  });

  it("is set from the card's More, Label, which opens the four labels in place", async () => {
    const room = await open([card("a")]);
    await click(cardEl("a").querySelector('button[aria-label="More for Card a"]'));
    await click(item("Label"));
    expect(items().map((i) => i.textContent?.trim())).toEqual(["Back", "Idea", "Question", "Risk", "Action", "No label"]);
    expect(document.activeElement?.textContent?.trim()).toBe("Back");
    await click(item("Back"));
    expect(item("Edit")).toBeTruthy();
    await click(item("Label"));
    await click(item("Question"));
    expect(room.patch).toHaveBeenCalledWith("a", { label: "question" }, expect.objectContaining({ text: "Card a" }));
  });

  it("steps to the next label with L on the card", async () => {
    const room = await open([card("a", { label: "action" })]);
    cardEl("a").focus();
    await key(cardEl("a"), "l");
    expect(room.patch).toHaveBeenCalledWith("a", { label: null }, expect.objectContaining({ label: "action" }));
  });
});

describe("the keyboard shortcuts sheet", () => {
  const sheet = () => document.querySelector<HTMLElement>('[role="dialog"][aria-label="Keyboard shortcuts"]');

  it("opens with ? outside a field, lists the session's keys from one list, and closes with Escape", async () => {
    await open([card("a")]);
    await key(document.body, "?");
    expect(sheet()).not.toBeNull();
    const keys = [...(sheet()?.querySelectorAll("kbd") ?? [])].map((k) => k.textContent);
    for (const k of [KEYS.find, KEYS.help, "F", "V", "E", "L", "1", "2", "3", "Delete", "Shift+Enter", "F2"]) expect(keys).toContain(k);
    expect(sheet()?.querySelectorAll(".keys-row")).toHaveLength(SESSION_SHORTCUTS.flatMap((g) => g.rows).length);
    await key(must(sheet(), "sheet"), "Escape");
    expect(sheet()).toBeNull();
  });

  it("does not open while typing in a field", async () => {
    await open([card("a")]);
    const field = must(root.querySelector<HTMLTextAreaElement>(".lane-add textarea"), "add field");
    field.focus();
    await key(field, "?");
    expect(sheet()).toBeNull();
  });

  it("is reachable from More, and leaves out the keys that write for someone who can only look", async () => {
    vi.useFakeTimers();
    try {
      await open([card("a")], true);
      await click(more());
      await click(item("Keyboard shortcuts"));
      await act(() => { vi.advanceTimersByTime(1); });
    } finally { vi.useRealTimers(); }
    expect(sheet()).not.toBeNull();
    const words = sheet()?.textContent ?? "";
    expect(words).not.toContain("Vote, or take your vote back");
    expect(words).toContain("Previous or next card in the lane");
    expect(shortcutsFor(SESSION_SHORTCUTS, true).flatMap((g) => g.rows).every((r) => !r.writes)).toBe(true);
  });

  it("agrees with the guide: every key it lists is in docs/apps/creative.md", () => {
    const doc = readFileSync(resolve(__dirname, "../../../docs/apps/creative.md"), "utf8");
    const keyTable = doc.slice(doc.indexOf("## Keyboard"));
    for (const g of [...SESSION_SHORTCUTS, ...HOME_SHORTCUTS]) for (const r of g.rows) for (const k of r.keys) {
      const listed = k.length === 1 ? keyTable.includes(`\`${k}\``) || keyTable.includes(`| ${k} |`) : keyTable.includes(keyLabel(k));
      expect(listed, `key ${k}`).toBe(true);
    }
  });
});

describe("Save as file", () => {
  it("hands the summary to the downloads as Markdown from the recap", async () => {
    const created: Blob[] = [];
    const url = Object.getOwnPropertyDescriptor(URL, "createObjectURL");
    Object.defineProperty(URL, "createObjectURL", { configurable: true, value: (b: Blob) => { created.push(b); return "blob:x"; } });
    const revoke = Object.getOwnPropertyDescriptor(URL, "revokeObjectURL");
    Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: () => {} });
    try {
      await open([card("a", { text: "Ship it", label: "action" })]);
      await click(root.querySelector(".recap-toggle"));
      const buttons = [...root.querySelectorAll<HTMLButtonElement>(".recap-foot button")].map((b) => b.textContent?.trim());
      expect(buttons).toEqual(["Copy summary", "Send or save", "What next"]);
      expect(root.querySelector(".recap-foot .btn.primary")?.textContent?.trim()).toBe("What next");
      await click([...root.querySelectorAll(".recap-foot button")].find((b) => b.textContent?.trim() === "Send or save"));
      await click([...document.body.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((b) => b.textContent?.trim() === "Save as file"));
      expect(created).toHaveLength(1);
      expect(must(created[0], "blob").type).toContain("text/markdown");
      expect(await must(created[0], "blob").text()).toContain("- [ ] Ship it");
      expect(root.querySelector(".recap [role=status]")?.textContent).toBe("Sent to your downloads");
    } finally {
      if (url) Object.defineProperty(URL, "createObjectURL", url);
      if (revoke) Object.defineProperty(URL, "revokeObjectURL", revoke);
    }
  });
});

describe("the shortcuts sheet in a scrolled session", () => {
  it("leaves no transform on the session after it slides in, so a fixed dialog stays on screen", () => {
    const css = readFileSync(resolve(__dirname, "../src/styles.css"), "utf8");
    const rule = css.split("\n").find((l) => l.startsWith(".creative-app.session.slide-in {")) ?? "";
    expect(rule).toContain("creative-slide-in");
    expect(rule).toMatch(/ backwards; \}$/);
  });
});

it.each([false, true])("returns Voting Back to its exact row when votes are hidden=%s", async hidden => {
  const room = await open([card("a"), card("b"), ...(hidden ? [rules(3, true)] : [])]);
  const trigger = must(more(), "session options button");
  await act(() => { trigger.focus(); });
  await click(trigger);
  const voting = must(item("Voting"), "main Voting row");
  await act(() => { voting.focus(); });
  await click(voting);
  const back = must(item("Back"), "Voting Back row");
  expect(document.activeElement).toBe(back);
  await click(back);
  const returned = must(item("Voting"), "current Voting row");
  expect(document.activeElement).toBe(returned);
  await click(returned);
  expect(item("Hide votes for now")).toBeTruthy();
  await key(document.activeElement ?? document.body, "Escape");
  expect(items()).toHaveLength(0);
  expect(document.activeElement).toBe(trigger);
  expect(room.update).not.toHaveBeenCalled();
  expect(room.patch).not.toHaveBeenCalled();
  expect(room.batch).not.toHaveBeenCalled();
});
