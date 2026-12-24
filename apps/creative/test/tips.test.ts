// Tips while you learn Creative (Labs): the rules. One tip at a time, only when it fits, never what the person already
// did, shown once, and all of them off with one press.
import { describe, expect, it } from "vitest";
import {
  boardFacts, EMPTY_TIPS, markTipDone, markTipSeen, newlyDone, nextTip, parseTips, placeTip, serializeTips, setTipsOff, type TipFacts, tipsLab, tipText,
} from "../src/tips";
import type { Board } from "../src/model";

const facts = (f: Partial<TipFacts> = {}): TipFacts => ({
  ready: true, readonly: false, mine: 0, cards: 0, moved: false, voted: false, votesLeft: null, live: false, liveDone: false, host: false,
  onScreen: false, stacksOn: false, crowded: false, stacked: false, ...f,
});

describe("the switch", () => {
  it("is on only when the setting is exactly true", () => {
    expect(tipsLab({ labsTips: true })).toBe(true);
    expect(tipsLab({ labsTips: "true" })).toBe(false);
    expect(tipsLab({})).toBe(false);
    expect(tipsLab(null)).toBe(false);
  });
});

describe("which tip comes next", () => {
  it("starts with adding a card on an empty board, then moving it once there is one", () => {
    expect(nextTip(EMPTY_TIPS, facts())).toBe("add");
    expect(nextTip(EMPTY_TIPS, facts({ mine: 1, cards: 1 }))).toBe("move");
  });

  it("offers nothing before the board is ready, to a reader, or with tips off", () => {
    expect(nextTip(EMPTY_TIPS, facts({ ready: false }))).toBeNull();
    expect(nextTip(EMPTY_TIPS, facts({ readonly: true }))).toBeNull();
    expect(nextTip({ ...EMPTY_TIPS, off: true }, facts())).toBeNull();
  });

  it("never teaches what the person already did, or a tip already shown", () => {
    expect(nextTip(markTipSeen(EMPTY_TIPS, "add"), facts())).toBeNull();
    const f = facts({ mine: 2, cards: 4, moved: true });
    expect(nextTip(EMPTY_TIPS, f)).toBe("vote");
    expect(nextTip(EMPTY_TIPS, { ...f, voted: true })).toBeNull();
    expect(newlyDone(EMPTY_TIPS, { ...f, voted: true })).toEqual(["add", "move", "vote"]);
    expect(newlyDone(markTipDone(EMPTY_TIPS, "add"), f)).toEqual(["move"]);
  });

  it("only suggests voting with a few cards and votes to spend", () => {
    expect(nextTip(EMPTY_TIPS, facts({ mine: 1, cards: 2, moved: true }))).toBeNull();
    expect(nextTip(EMPTY_TIPS, facts({ mine: 1, cards: 3, moved: true, votesLeft: 0 }))).toBeNull();
  });

  it("puts the live tip first in a running session, and lets a vote in the room jump the queue", () => {
    expect(nextTip(EMPTY_TIPS, facts({ live: true }))).toBe("live");
    const busy = facts({ live: true, liveDone: true, mine: 1, cards: 5, voterFirst: "Asha" });
    expect(nextTip(EMPTY_TIPS, busy)).toBe("vote");
    expect(tipText("vote", { voterFirst: "Asha", votesLeft: 2 })).toBe("Asha just voted. Press the arrow on a card you like to vote too. You have 2 votes.");
    expect(tipText("vote", { votesLeft: 1 })).toBe("Press the arrow on a card to vote for it. You have 1 vote.");
  });

  it("shows the screen tip only to whoever runs a live session, and grouping only for a crowded lane with stacks on", () => {
    const done = { live: true, liveDone: true, voted: true, moved: true, mine: 1, cards: 3 };
    expect(nextTip(EMPTY_TIPS, facts({ ...done, host: true }))).toBe("screen");
    expect(nextTip(EMPTY_TIPS, facts({ ...done, host: true, onScreen: true }))).toBeNull();
    expect(nextTip(EMPTY_TIPS, facts({ ...done, crowded: true }))).toBeNull();
    expect(nextTip(EMPTY_TIPS, facts({ ...done, crowded: true, stacksOn: true }))).toBe("group");
  });
});

describe("what this device keeps", () => {
  it("reads only what it knows and keeps everything else out", () => {
    expect(parseTips(null)).toEqual(EMPTY_TIPS);
    expect(parseTips("not json")).toEqual(EMPTY_TIPS);
    expect(parseTips(JSON.stringify({ seen: ["add", "nope", "add"], done: ["vote"], off: true }))).toEqual({ seen: ["add"], done: ["vote"], off: true });
    const m = markTipDone(markTipSeen(EMPTY_TIPS, "move"), "add");
    expect(parseTips(serializeTips(m))).toEqual(m);
  });

  it("turning tips back on offers what was shown but not done, and keeps what was learned", () => {
    const m = setTipsOff(markTipDone(markTipSeen(EMPTY_TIPS, "move"), "add"), true);
    expect(m.off).toBe(true);
    expect(setTipsOff(m, false)).toEqual({ seen: [], done: ["add"], off: false });
  });
});

describe("the board's own facts", () => {
  const card = (id: string, by: string, extra: Record<string, unknown> = {}) => ({ id, card: { t: "card", text: id, lane: "a", by: { id: by, name: by }, at: 1 }, votes: 0, voters: [] as string[], mine: false, ...extra });
  const board = (cards: ReturnType<typeof card>[]) => ({ cards: cards.length, lanes: [{ lane: { id: "a", title: "A" }, cards }] }) as unknown as Board;

  it("counts my cards, sees my vote and names someone else who voted", () => {
    const b = board([card("1", "me"), card("2", "asha", { voters: ["Asha"], votes: 1 }), card("3", "me")]);
    expect(boardFacts(b, "me")).toEqual({ mine: 2, voted: false, otherVoter: "Asha" });
    expect(boardFacts(board([card("1", "asha", { voters: ["Rico"], mine: true })]), "me")).toEqual({ mine: 0, voted: true });
  });

  it("calls a lane crowded at six cards", () => {
    expect(boardFacts(board(Array.from({ length: 6 }, (_, i) => card(`${i}`, "x"))), "me").crowdedLane).toBe("a");
  });
});

describe("where the tip sits", () => {
  const view = { width: 800, height: 600 };
  it("goes below its control, centred on it, with the notch pointing at it", () => {
    expect(placeTip({ left: 300, top: 100, width: 40, height: 20 }, { width: 200, height: 80 }, view)).toEqual({ left: 220, top: 130, side: "below", notch: 100 });
  });
  it("goes above when there is no room below, and stays inside the window", () => {
    const p = placeTip({ left: 780, top: 560, width: 16, height: 20 }, { width: 200, height: 80 }, view);
    expect(p.side).toBe("above");
    expect(p.top).toBe(470);
    expect(p.left).toBe(588);
    expect(p.notch).toBe(182);
  });
});
