// Action items (Labs; actionItems.ts): what a card's words say about who and when, the days on offer, the entries the room
// accepts, the order the line lists them in, and what a card's task starts with (whoWhen.ts).
import { describe, expect, it } from "vitest";
import {
  actionItemsText,
  actionId, actionItemsLab, actionsOf, byOwner, heldBy, inTasksText, looksLikeAction, newAction,
  ownerChoices, SENDING_HOLD_MS, sentText, toSend, type ActionItem,
} from "../src/actionItems";
import type { CardTask } from "../src/cardTaskItems";
import { validEntry, type Card, type Entry, type Item } from "../src/model";
import { boardPersonOf, cardSays, dayWords, dueOf, dueWords, guessDue, guessOwner, quickDays } from "../src/whoWhen";

const ME = { id: "u1", name: "Vinny Kumar" };
const PRIYA = { id: "u2", name: "Priya Shah" };
const BEN = { id: "u3", name: "Ben Ode" };
const PEOPLE = [ME, PRIYA, BEN];
// Thursday, December 18, 2026.
const TODAY = "2026-12-18";

const card = (text: string, more: Partial<Card> = {}): Card => ({ t: "card", lane: "ideas", text, by: ME, at: 1, ...more } as Card);
const todo = (cardId: string, more: Partial<ActionItem> = {}): ActionItem => ({ t: "todo", card: cardId, owner: null, due: null, by: ME, at: 10, ...more });

describe("the lab switch", () => {
  it("is off unless turned on", () => {
    expect(actionItemsLab(undefined)).toBe(false);
    expect(actionItemsLab({})).toBe(false);
    expect(actionItemsLab({ labsActionItems: true })).toBe(true);
  });
});

describe("when, from a card's words", () => {
  it.each([
    ["Send the deck today", "2026-12-18"],
    ["Book the room tomorrow", "2026-12-19"],
    ["Priya to send the deck by Friday", "2026-12-18"],
    ["Draft it by fri", "2026-12-18"],
    ["Call them on Monday", "2026-12-21"],
    ["Ship it next week", "2026-12-21"],
    ["Write it up in 3 days", "2026-12-21"],
    ["Review by Dec 23", "2026-12-23"],
    ["Review by 5 Jan", "2027-01-05"],
    ["Close out by 2027-02-01", "2027-02-01"],
    ["Wrap up by the end of the month", "2026-12-31"],
  ])("%s", (text, day) => expect(guessDue(text, TODAY)).toBe(day));

  it("leaves a card with no day alone, and does not read words that only look like days", () => {
    expect(guessDue("Ask legal about the logo", TODAY)).toBeNull();
    expect(guessDue("The sat nav is wrong", TODAY)).toBeNull();
    expect(guessDue("Mon dieu", TODAY)).toBeNull();
    for (const text of ["Decide 3 options", "Market 5 cities", "Option 2 may work", "Today's flow is confusing"]) expect(guessDue(text, TODAY), text).toBeNull();
    expect([guessDue("Review by 5 May", TODAY), guessDue("Review by September 3rd", TODAY)]).toEqual(["2027-05-05", null]);
  });

  it("is never a day that is past, nor one a year away that just was", () => {
    for (const text of ["Shipped Dec 3", "Was due Dec 17", "Closed on 2026-12-01", "Agreed Dec 20, 2025"]) expect(guessDue(text, TODAY), text).toBeNull();
    expect(guessDue("Launch Dec 20, 2027", TODAY)).toBe("2027-12-20");
  });

  it("counts from the day the card was written", () => {
    const on = (day: number) => new Date(2026, 11, day, 15).getTime();
    expect(dueOf({ text: "Send it tomorrow", at: on(18) }, TODAY)).toBe("2026-12-19");
    // Read again two days later, "tomorrow" is over; "by Monday" is still that Monday.
    expect(dueOf({ text: "Send it tomorrow", at: on(16) }, TODAY)).toBeNull();
    expect(dueOf({ text: "Send it by Monday", at: on(16) }, TODAY)).toBe("2026-12-21");
    expect(dueOf({ text: "Send it by Thursday", at: on(16) }, TODAY)).toBeNull();
  });
});

describe("who, from a card's words", () => {
  it("is the writer when they say they will", () => {
    expect(guessOwner("I'll send the deck", PEOPLE, BEN)).toEqual(BEN);
  });
  it("is a person named to do it, or tagged", () => {
    expect(guessOwner("Priya to book the room", PEOPLE, ME)).toEqual(PRIYA);
    expect(guessOwner("Book the room @Ben", PEOPLE, ME)).toEqual(BEN);
  });
  it("is no one when the words name no one, or more than one person fits", () => {
    expect(guessOwner("Book the room", PEOPLE, ME)).toBeNull();
    expect(guessOwner("Sam to book the room", [...PEOPLE, { id: "a", name: "Sam A" }, { id: "b", name: "Sam B" }], ME)).toBeNull();
  });
  it("is no one when someone else is to do it, or two people are, or a word only starts like a name", () => {
    for (const text of ["Ask Ben to join", "Hand over from Ben to the team", "Priya and Ben to draft it", "Bento to order"]) expect(guessOwner(text, PEOPLE, ME), text).toBeNull();
    expect(guessOwner("I can't find the settings", PEOPLE, BEN)).toBeNull();
    expect(guessOwner("I can send it", PEOPLE, BEN)).toEqual(BEN);
  });
  it("makes a new item with both guesses", () => {
    const item = newAction(card("Priya to send the deck tomorrow", { at: new Date(2026, 11, 18, 9).getTime() }), "c1", PEOPLE, ME, new Date(2026, 11, 18, 10).getTime());
    expect(item).toMatchObject({ t: "todo", card: "c1", owner: PRIYA, due: "2026-12-19", by: ME });
  });
});

describe("days on offer", () => {
  it("are today, tomorrow, this Friday and next week, each once", () => {
    expect(quickDays(TODAY)).toEqual([
      { day: "2026-12-18", label: "Today" }, { day: "2026-12-19", label: "Tomorrow" },
      { day: "2026-12-18", label: "This Friday" }, { day: "2026-12-21", label: "Next week" },
    ].filter((d, i, all) => all.findIndex((x) => x.day === d.day) === i));
    // A Monday: Friday is later this week.
    expect(quickDays("2026-12-21").map((d) => d.label)).toEqual(["Today", "Tomorrow", "This Friday", "Next week"]);
  });
  it("are said in a few words", () => {
    expect(dueWords("2026-12-18", TODAY, "en-US")).toBe("Today");
    expect(dueWords("2026-12-19", TODAY, "en-US")).toBe("Tomorrow");
    expect(dueWords("2026-12-22", TODAY, "en-US")).toBe("Tue");
    expect(dueWords("2027-01-02", TODAY, "en-US")).toBe("Jan 2");
    expect(dueWords("2026-12-15", TODAY, "en-US")).toBe("Was due Dec 15");
    expect([dayWords("2027-01-01", TODAY, "en-US"), dayWords("2026-12-15", TODAY, "en-US")]).toEqual(["Fri, Jan 1", "Was due Dec 15"]);
  });
});

describe("the entries a session keeps", () => {
  it("accepts an action item under its card's id only", () => {
    expect(validEntry(actionId("c1"), todo("c1"))).toBeNull();
    expect(validEntry(actionId("c2"), todo("c1"))).not.toBeNull();
    expect(validEntry("c1", todo("c1"))).not.toBeNull();
    expect(validEntry(actionId("c1"), card("hi"))).not.toBeNull();
  });
  it("refuses a bad owner, day or task", () => {
    expect(validEntry(actionId("c1"), todo("c1", { due: "Friday" }))).not.toBeNull();
    expect(validEntry(actionId("c1"), { ...todo("c1"), owner: { id: "", name: "" } })).not.toBeNull();
    expect(validEntry(actionId("c1"), { ...todo("c1"), task: { id: 5 } } as unknown as Item)).not.toBeNull();
    expect(validEntry(actionId("c1"), { ...todo("c1"), extra: 1 } as unknown as Item)).not.toBeNull();
    expect(validEntry(actionId("c1"), todo("c1", { owner: PRIYA, due: "2026-12-19", task: { id: "t1", by: ME, at: 3 }, sending: null }))).toBeNull();
  });
});

describe("the line", () => {
  const cards = new Map([["c1", card("Send the deck")], ["c2", card("Book the room")], ["c3", card("Ask legal")]]);
  const entries: Entry<Item>[] = [
    { id: "c1", value: cards.get("c1") as Card },
    { id: actionId("c2"), value: todo("c2", { owner: PRIYA, at: 20 }) },
    { id: actionId("c1"), value: todo("c1", { owner: ME, at: 30, task: { id: "t1", by: ME, at: 31 } }) },
    { id: actionId("c3"), value: todo("c3", { at: 40 }) },
    { id: actionId("gone"), value: todo("gone", { at: 50 }) },
  ];
  it("lists items oldest first with their card's words, and drops one whose card is gone", () => {
    expect(actionsOf(entries, cards).map((a) => [a.card, a.text])).toEqual([["c2", "Book the room"], ["c1", "Send the deck"], ["c3", "Ask legal"]]);
  });
  it("groups them by who does them, yours first and no one last", () => {
    expect(byOwner(actionsOf(entries, cards), ME.id).map((g) => g.owner?.name ?? "")).toEqual(["Vinny Kumar", "Priya Shah", ""]);
    expect(inTasksText(actionsOf(entries, cards))).toBe("1 in Tasks");
  });
  it("sends what is not in Tasks and not on its way there from someone else", () => {
    const now = 1_000_000;
    const list = actionsOf(entries.map((e) => (e.id === actionId("c2") ? { id: e.id, value: todo("c2", { owner: PRIYA, at: 20, sending: { by: BEN, at: now - 1000 } }) } : e)), cards);
    expect(toSend(list, ME.id, now).map((a) => a.card)).toEqual(["c3"]);
    const c2 = list.find((a) => a.card === "c2");
    expect(c2 && heldBy(c2, ME.id, now)).toEqual(BEN);
    expect(c2 && heldBy(c2, ME.id, now + SENDING_HOLD_MS)).toBeNull();
  });
  it("counts an item as in Tasks when its card has a task, and not when its own was deleted on the Board", () => {
    const link = (card: string, over: object): CardTask => ({ t: "task", card, title: "x", by: BEN, at: 60, state: "made", task: "t9", ...over }) as CardTask;
    const tasks = { task: (c: string) => (c === "c2" ? link("c2", {}) : c === "c3" ? link("c3", { state: "making", task: undefined }) : undefined), gone: (t: string) => t === "t1" };
    const list = actionsOf(entries, cards, tasks);
    expect(list.map((a) => [a.card, a.task?.id ?? null, a.sending?.by.name ?? null])).toEqual([["c2", "t9", null], ["c1", null, null], ["c3", null, "Ben Ode"]]);
    expect(toSend(list, ME.id, 61).map((a) => a.card)).toEqual(["c1"]);
    // An item sent before a card had one task keeps the one it has.
    expect(actionsOf(entries, cards, { ...tasks, gone: () => false }).find((a) => a.card === "c1")?.task?.id).toBe("t1");
  });
  it("offers Who's on it? for a card labelled Action or in a meeting's Actions lane", () => {
    expect(looksLikeAction(card("x", { label: "action" }), "brainstorm")).toBe(true);
    expect(looksLikeAction(card("x", { lane: "actions" }), "meeting")).toBe(true);
    expect(looksLikeAction(card("x"), "meeting")).toBe(false);
  });
  it("offers you, the people here and the writers, each once", () => {
    expect(ownerChoices(ME, [PRIYA, ME], [BEN, PRIYA]).map((p) => p.id)).toEqual(["u1", "u2", "u3"]);
  });
});

describe("what a card's task starts with", () => {
  const at = new Date(2026, 11, 18, 9).getTime(), board = [{ id: "u2", name: "Priya Shah" }, { id: "b9", name: "Ben Ode" }, { id: "s1", name: "Sam" }, { id: "s2", name: "Sam" }];
  it("is who and when its words say, only for somebody on the Board", () => {
    const of = (text: string, by = ME) => { const s = cardSays(card(text, { at, by }), undefined, TODAY); return [s.who(board)?.id ?? null, s.due]; };
    expect(of("Priya to send the deck by Monday")).toEqual(["u2", "2026-12-21"]);
    // Whoever wrote it, by the Board's own id for them; nobody when the Board does not list them, or lists two of that name.
    expect([of("I'll send the deck", BEN), of("I'll send the deck", ME), of("I'll send the deck", { id: "x", name: "Sam" })]).toEqual([["b9", null], [null, null], [null, null]]);
  });
  it("is what its action item says instead, once it has one", () => {
    const s = cardSays(card("Priya to send the deck by Monday", { at }), { owner: BEN, due: null }, TODAY);
    expect([s.who(board)?.id, s.due]).toEqual(["b9", null]);
    expect(cardSays(card("Priya to send it", { at }), { owner: null, due: "2026-12-15" }, TODAY)).toMatchObject({ due: "2026-12-15" });
    expect(cardSays(card("Priya to send it", { at }), { owner: null, due: null }, TODAY).who(board)).toBeNull();
  });
  it("finds a person by id before a name, however the Board writes it", () => {
    expect(boardPersonOf(PRIYA, [{ id: "z", name: "Priya Shah" }, { id: "user:u2", name: "P. Shah" }])?.id).toBe("user:u2");
    expect(boardPersonOf({ id: "q", name: "Priya" }, board)).toBeNull();
  });
});

describe("the line after Send to Tasks", () => {
  it("is told in one line afterwards", () => {
    expect(sentText(3, 0, 0)).toBe("Sent 3 action items to Tasks.");
    expect(sentText(1, 1, 1)).toBe("Sent 1 action item to Tasks. 1 owner is not on the board, so the task says who it is for. 1 could not be sent. Try again.");
    expect(sentText(0, 1, 0, 1, "Look on the Board before you try again.")).toBe("Someone else was first with 1 card. 1 could not be sent. Look on the Board before you try again.");
  });
});

describe("the copied summary", () => {
  const V = { id: "u1", name: "Vinny Kumar" };
  it("lists what, who, by when and whether it is in Tasks, after the lanes", () => {
    const text = actionItemsText([
      { text: "Book  the\nroom", owner: V, due: "2026-12-20", task: { id: "t1", by: V, at: 1 } },
      { text: "Send notes", owner: null, due: null, task: null },
    ], "en-US");
    expect(text).toBe("\n## Action items\n\n- Book the room (Vinny Kumar, by Dec 20, in Tasks)\n- Send notes (No one yet)\n");
  });
  it("adds nothing when there are none", () => { expect(actionItemsText([])).toBe(""); });
});
