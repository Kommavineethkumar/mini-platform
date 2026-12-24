// Session commands (Labs): what the bar lists for what is typed, and in which order.
import { describe, expect, it, vi } from "vitest";
import { commandsFor, commandsLab, laneOf, reactOfDigit, remember, remembered, sessionCommands, type CommandDo, type CommandWorld } from "../src/commands";

const lanes = [{ id: "ideas", title: "Ideas" }, { id: "shortlist", title: "Shortlist" }, { id: "decided", title: "Decided" }];
const cards = [
  { id: "a", text: "A picnic by the river", lane: "ideas", by: "Rico", mine: false, label: null },
  { id: "b", text: "Book the boat early", lane: "shortlist", by: "Asha", mine: true, label: "action" as const },
];

function world(o: Partial<CommandWorld> = {}): CommandWorld {
  return {
    lanes, addLane: "ideas", cards, card: null, writable: true, cardReacts: false, live: null, people: [], wave: false,
    copy: true, showVotes: false, full: false, peopleShown: false, round: null, ...o,
  };
}
const running = { running: true, canStart: false, canControl: true, hand: false, timer: false, onScreen: null };

function spies(): CommandDo {
  const f = () => vi.fn();
  return {
    add: f(), goTo: f(), goToLane: f(), addHere: f(), vote: f(), label: f(), move: f(), edit: f(), cardReact: f(), react: f(), hand: f(),
    timer: f(), stopTimer: f(), start: f(), show: f(), wave: f(), people: f(), listPeople: f(), bring: f(), copy: f(), showVotes: f(), board: f(),
    app: f(), full: f(), keys: f(), round: f(), finishRound: f(),
  };
}
const titles = (w: CommandWorld, q: string, recent: string[] = []) => commandsFor(w, spies(), q, recent).map((c) => c.title);

describe("the switch", () => {
  it("is off unless Creative's labsCommands is on", () => {
    expect(commandsLab({})).toBe(false);
    expect(commandsLab(null)).toBe(false);
    expect(commandsLab({ labsCommands: "yes" })).toBe(false);
    expect(commandsLab({ labsCommands: true })).toBe(true);
  });
});

describe("the empty bar", () => {
  it("lists the card's own commands first, then live, lanes and the session", () => {
    const w = world({ card: cards[0] ?? null, live: running });
    const groups = [...new Set(commandsFor(w, spies(), "").map((c) => c.group))];
    expect(groups).toEqual(["This card", "Live", "Lanes", "Session"]);
  });

  it("puts the commands used lately on top, under Recent", () => {
    const list = commandsFor(world({ live: running }), spies(), "", ["live.hand", "gone.away", "session.copy"]);
    expect(list.slice(0, 2).map((c) => [c.group, c.title])).toEqual([["Recent", "Raise your hand"], ["Recent", "Copy summary"]]);
    expect(list.filter((c) => c.id === "live.hand")).toHaveLength(1);
  });

  it("offers only what this person can do: no writing when they can only look, no timer unless they run it", () => {
    const look = commandsFor(world({ card: cards[0] ?? null, writable: false, live: { ...running, canControl: false } }), spies(), "").map((c) => c.id);
    expect(look).not.toContain("card.vote");
    expect(look).not.toContain("session.addfield");
    expect(look.some((id) => id.startsWith("live.timer"))).toBe(false);
    expect(look).toContain("live.hand");
  });

  it("shows each command's key, so the next time is one key away", () => {
    const keys = Object.fromEntries(sessionCommands(world({ card: cards[0] ?? null, live: running }), spies()).filter((c) => c.keys).map((c) => [c.id, c.keys]));
    expect(keys).toMatchObject({ "card.vote": "V", "card.edit": "E", "card.add": "N", "live.react.agree": "1", "live.react.unsure": "5", "live.hand": "H", "session.keys": "?", "session.addfield": "/" });
  });
});

describe("typing", () => {
  it("finds a command by the start of its words, and by its initials", () => {
    expect(titles(world({ live: running }), "raise")[0]).toBe("Raise your hand");
    expect(titles(world({ live: running }), "ryh")[0]).toBe("Raise your hand");
  });

  it("finds cards by their words and goes to them", () => {
    const d = spies();
    const list = commandsFor(world(), d, "boat");
    const hit = list.find((c) => c.group === "Cards");
    expect(hit?.title).toBe("Book the boat early");
    expect(hit?.sub).toBe("Shortlist · Asha");
    hit?.run();
    expect(d.goTo).toHaveBeenCalledWith("b");
  });

  it("turns words into a new card, in the lane they start with", () => {
    const d = spies();
    const list = commandsFor(world(), d, "Short: rent bikes");
    expect(list[0]?.title).toBe("Add “rent bikes” to Shortlist");
    list[0]?.run();
    expect(d.add).toHaveBeenCalledWith("shortlist", "rent bikes");
    expect(laneOf("Nowhere: x", lanes)).toBeNull();
    expect(laneOf("ideas:   a b", lanes)).toEqual({ lane: "ideas", text: "a b" });
  });

  it("puts a strong command match before the new card, and a sentence's new card first", () => {
    expect(titles(world({ live: running }), "raise")[1]).toBe("Add “raise” to Ideas");
    expect(titles(world({ live: running }), "raise the budget now")[0]).toBe("Add “raise the budget now” to Ideas");
  });

  it("tells how to pick another lane", () => {
    expect(commandsFor(world(), spies(), "rent bikes").find((c) => c.group === "Add")?.sub).toBe("Start with “Shortlist:” to add it there");
  });

  it("reads a number as a timer of that length, for whoever runs the session", () => {
    const d = spies();
    const list = commandsFor(world({ live: running }), d, "7 min");
    expect(list[0]?.title).toBe("Timer for 7 minutes");
    list[0]?.run();
    expect(d.timer).toHaveBeenCalledWith(7);
    expect(titles(world({ live: { ...running, canControl: false } }), "7")).not.toContain("Timer for 7 minutes");
    expect(titles(world({ live: running }), "500")).not.toContain("Timer for 500 minutes");
  });

  it("lists people after @, and goes to the card each is looking at", () => {
    const d = spies();
    const people = [
      { id: "p1", name: "Asha", hue: 2, hand: true, host: false, at: cards[0] ?? null, looking: true },
      { id: "p2", name: "Ben", hue: 3, hand: false, host: true, at: null, looking: false },
    ];
    const list = commandsFor(world({ people, live: running }), d, "@");
    expect(list.map((c) => [c.title, c.sub])).toEqual([["Asha, hand up", "Looking at A picnic by the river"], ["Ben", "Here"]]);
    list[0]?.run();
    expect(d.goTo).toHaveBeenCalledWith("a");
    list[1]?.run();
    expect(d.listPeople).toHaveBeenCalled();
    expect(commandsFor(world({ people, live: running }), d, "@be").map((c) => c.title)).toEqual(["Ben"]);
  });

  it("waves at a person by name when Playful sessions is on", () => {
    const people = [{ id: "p1", name: "Asha", hue: 2, hand: false, host: false, at: null, looking: false }];
    expect(titles(world({ people, live: running, wave: true }), "wave")).toEqual(expect.arrayContaining(["Wave at everyone", "Wave at Asha"]));
  });
});

describe("keys", () => {
  it("maps 1 to 5 onto the reactions in the live bar's order", () => {
    expect(["1", "2", "3", "4", "5", "6", "0", "a"].map(reactOfDigit)).toEqual(["agree", "applause", "love", "laugh", "unsure", null, null, null]);
  });

  it("remembers on this device, newest first, and survives a broken store", () => {
    const m = new Map<string, string>();
    const store = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); } };
    remember(store, "r", "a");
    remember(store, "r", "b");
    expect(remember(store, "r", "a")).toEqual(["a", "b"]);
    expect(remembered({ getItem: () => "{nope" }, "r")).toEqual([]);
    expect(remembered(null, "r")).toEqual([]);
  });
});
