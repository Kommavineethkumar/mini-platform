// Hand-offs from and to Creative (docs/design/cross-app-flow.md, "Canvas, Creative and Builder"): exactly what "Put on a
// board" and "Make an app from this" send, that hidden votes send no count and no order made from them, that no name or id
// of a person leaves, and what Creative reads when another app asks it to start a session.
import { describe, expect, it, vi } from "vitest";
import { cardAsked } from "../src/landing";
import { boardOf, veil, voteId, type Card, type Entry, type Item, type Vote } from "../src/model";
import {
  APPS_PATH, cardPrefill, HANDOFF_MAX_AGE_MS, noteText, readSessionArrival, SEND_LIMITS, sendTo, sessionPrefill, TAKE_LIMITS, toBuilder, toCanvas, type SessionBack,
} from "../src/handoff";
import { arrivalScreen } from "../src/sessionInStep";

const rico = { id: "u1", name: "Rico" };
const nova = { id: "u2", name: "Nova" };
const T0 = 1_700_000_000_000;
const card = (id: string, o: Partial<Card> = {}): Entry<Item> => ({ id, value: { t: "card", text: `Card ${id}`, lane: "ideas", by: rico, at: T0, ...o } });
const vote = (cardId: string, by = rico, at = T0): Entry<Item> => ({ id: voteId(cardId, by.id), value: { t: "vote", card: cardId, by, at } satisfies Vote });
/** The value, or a failed test when it is missing. */
const must = <T,>(v: T | undefined): T => { if (v === undefined) throw new Error("expected a value"); return v; };
const S: SessionBack = { session: "s-offsite", title: "Offsite ideas", kind: "brainstorm" };
const entries = [
  card("a", { text: "Walk and talk", at: T0 + 1, label: "idea" }), card("b", { text: "Lunch out?", at: T0 + 2, label: "question" }),
  card("c", { text: "Book the room", lane: "decided", at: T0 + 3, label: "action" }),
  vote("b", rico), vote("b", nova), vote("a", nova),
];

describe("Put on a board, as Creative sends it", () => {
  it("sends exactly the session's title, what it is, a group per lane and the way back, most votes first", () => {
    const p = toCanvas(S, boardOf(entries, "brainstorm", "u1"), false, "abc12345def", T0);
    expect(Object.keys(p)).toEqual(["handoff"]);
    expect(Object.keys(p.handoff)).toEqual(["v", "id", "at", "from", "title", "about", "groups", "back"]);
    expect(Object.keys(p.handoff.back)).toEqual(["session", "title", "kind"]);
    expect(p.handoff).toMatchObject({ v: 1, id: "abc12345def", at: T0, from: "creative", title: "Offsite ideas", back: S });
    expect(p.handoff.groups).toEqual([
      { title: "Ideas", items: ["Question: Lunch out?\n\n2 votes", "Idea: Walk and talk\n\n1 vote"] },
      { title: "Shortlist", items: [] },
      { title: "Decided", items: ["Action: Book the room"] },
    ]);
    expect(p.handoff.about).toBe("Brainstorm · 3 cards · 3 votes");
    for (const g of p.handoff.groups) expect(Object.keys(g)).toEqual(["title", "items"]);
  });

  it("never sends who wrote or voted, nor anyone's id", () => {
    const text = JSON.stringify(toCanvas(S, boardOf(entries, "brainstorm", "u1"), false, "abc12345def", T0));
    for (const secret of ["Rico", "Nova", "u1", "u2", "mine", "voters"]) expect(text).not.toContain(secret);
  });

  it("sends no count and no order made from votes while the votes are hidden", () => {
    const p = toCanvas(S, veil(boardOf(entries, "brainstorm", "u1")), true, "abc12345def", T0);
    expect(p.handoff.groups[0]).toEqual({ title: "Ideas", items: ["Idea: Walk and talk", "Question: Lunch out?"] });
    expect(p.handoff.about).toBe("Brainstorm · 3 cards · Votes hidden");
    expect(JSON.stringify(p)).not.toMatch(/\d+ votes?\b/);
    // even when handed a board that still has counts, the hidden flag keeps them out
    const leaky = toCanvas(S, boardOf(entries, "brainstorm", "u1"), true, "abc12345def", T0);
    expect(must(leaky.handoff.groups[0]).items).toEqual(["Idea: Walk and talk", "Question: Lunch out?"]);
    expect(leaky.handoff.about).not.toMatch(/vote(s)? ·|\d votes/);
  });

  it("keeps to Canvas's limits and says when it left cards out", () => {
    const many = Array.from({ length: 60 }, (_, i) => card(`k${i}`, { at: T0 + i, text: `${i} ${"x".repeat(495)}` }));
    const p = toCanvas(S, boardOf(many, "brainstorm", "u1"), false, "abc12345def", T0);
    expect(must(p.handoff.groups[0]).items.length).toBe(SEND_LIMITS.groupItems);
    expect(must(p.handoff.groups[0]).items.every((i) => i.length <= SEND_LIMITS.item)).toBe(true);
    expect(p.handoff.about).toContain(`The first ${SEND_LIMITS.groupItems} cards of each lane`);
    expect(noteText(must(must(boardOf([card("z", { label: null })], "brainstorm", "u1").lanes[0]).cards[0]), false)).toBe("Card z");
  });
});

describe("Make an app from this, as Creative sends it", () => {
  it("sends exactly a title, the prompt and the way back", () => {
    const board = boardOf(entries, "brainstorm", "u1");
    const p = toBuilder(S, sessionPrefill(S, board, false), "abc12345def", T0);
    expect(Object.keys(p.handoff)).toEqual(["v", "id", "at", "from", "title", "prefill", "back"]);
    expect(p.handoff.prefill).toBe('Make an app from the session "Offsite ideas".\n\nDecided:\n- Book the room\n\nIdeas:\n- Lunch out?\n- Walk and talk');
    expect(JSON.stringify(p)).not.toMatch(/Rico|Nova|u1|u2/);
    expect(p.handoff.back).toEqual(S);
  });

  it("names the one card in the way back, as a link to a card does, and none that Builder would not take", () => {
    const back = toBuilder(S, "Words", "abc12345def", T0, "c1").handoff.back;
    expect(back).toEqual({ ...S, card: "c1" });
    expect(cardAsked(back)).toBe("c1");
    expect(toBuilder(S, "Words", "abc12345def", T0, "no card").handoff.back).toEqual(S);
  });

  it("puts what was decided first, and keeps the written order while votes are hidden", () => {
    const board = veil(boardOf(entries, "brainstorm", "u1"));
    expect(sessionPrefill(S, board, true)).toBe('Make an app from the session "Offsite ideas".\n\nDecided:\n- Book the room\n\nIdeas:\n- Walk and talk\n- Lunch out?');
    const review = boardOf([card("g", { lane: "good" }), card("h", { lane: "change", text: "Bigger buttons" })], "review", "u1");
    expect(sessionPrefill({ ...S, kind: "review" }, review, false)).toBe('Make an app from the session "Offsite ideas".\n\nTo change:\n- Bigger buttons\n\nWorks well:\n- Card g');
  });

  it("makes one card's prompt from its words and its label, and keeps to the prompt box's length", () => {
    const c = must(must(boardOf(entries, "brainstorm", "u1").lanes[0]).cards.find((v) => v.id === "a"));
    expect(cardPrefill(S, c)).toBe('Make an app for this idea (idea) from the session "Offsite ideas":\nWalk and talk');
    const long = must(must(boardOf([card("l", { text: "y".repeat(500) })], "brainstorm", "u1").lanes[0]).cards[0]);
    expect(cardPrefill(S, long).length).toBeLessThanOrEqual(SEND_LIMITS.prefill);
  });
});

describe("Start a session, as Creative reads it", () => {
  const NOW = T0 + 1000;
  const sent = (h: Record<string, unknown>) => ({ handoff: { v: 1, id: "abc12345def", at: T0, from: "canvas", title: "Trip planner", kind: "brainstorm", cards: ["Pick dates", "Budget"], ...h } });

  it("leaves a session link and other params to the rest of Creative", () => {
    expect(readSessionArrival({ session: "s1", title: "x", kind: "brainstorm" }, NOW)).toBeNull();
    expect(readSessionArrival(undefined, NOW)).toBeNull();
  });

  it("reads the title, the kind, the starting cards and the way back", () => {
    expect(readSessionArrival(sent({ back: { go: "f1:2", board: "b1" } }), NOW)).toEqual({ ok: true, value: {
      id: "abc12345def", from: "canvas", title: "Trip planner", kind: "brainstorm", cards: ["Pick dates", "Budget"], back: { app: "canvas", params: { go: "f1:2", board: "b1" } },
    } });
    const b = readSessionArrival(sent({ from: "builder", kind: "review", title: "Review: Trip planner", cards: [], back: { project: "1b9d6bcd-bbfd-4b2d" } }), NOW);
    expect(b).toEqual({ ok: true, value: { id: "abc12345def", from: "builder", title: "Review: Trip planner", kind: "review", cards: [], back: { app: "builder", params: { project: "1b9d6bcd-bbfd-4b2d" } } } });
  });

  it("a Builder hand-off with the app's screen (Trail, Labs) still reads as before; the screen is read on its own, strictly", () => {
    const screen = [{ k: "heading", t: "Trip planner" }, { k: "button", t: "Add a day" }, { k: "field", t: "Budget" }];
    const base = { from: "builder", kind: "review", title: "Review: Trip planner", cards: [], back: { project: "1b9d6bcd-bbfd-4b2d" } };
    const plain = readSessionArrival(sent(base), NOW);
    const withScreen = readSessionArrival(sent({ ...base, screen, outline: { title: "Trip planner", groups: [] } }), NOW);
    expect(withScreen).toEqual(plain);
    // The session's value never carries the screen: it is kept in the session's room, not in the list of sessions.
    expect(withScreen?.ok && "screen" in withScreen.value).toBe(false);
    expect(arrivalScreen(sent({ ...base, screen }))).toEqual(screen);
    expect(arrivalScreen(sent({ ...base, kind: "meeting", screen }))).toBeNull();
    expect(arrivalScreen(sent({ ...base, from: "canvas", screen }))).toBeNull();
    expect(arrivalScreen(sent({ ...base, screen: [{ k: "heading", t: "Trip planner", id: "h1" }] }))).toBeNull();
  });

  it("starts a brainstorm when the kind is unknown, and drops a way back it cannot use", () => {
    const r = readSessionArrival(sent({ kind: "party", back: { go: "f1:x" } }), NOW);
    expect(r).toEqual({ ok: true, value: { id: "abc12345def", from: "canvas", title: "Trip planner", kind: "brainstorm", cards: ["Pick dates", "Budget"] } });
  });

  it("refuses, in words, what it cannot read, an old send, or too many cards", () => {
    const why = (p: unknown) => { const r = readSessionArrival(p, NOW); return r && !r.ok ? r.reason : r; };
    expect(why({ handoff: 1 })).toBe("Creative could not read what was sent. Try again from the other app.");
    expect(why(sent({ from: "creative" }))).toBe("Creative could not read what was sent. Try again from the other app.");
    expect(why(sent({ title: "" }))).toBe("Creative could not read what was sent. Try again from Canvas.");
    expect(why(sent({ at: NOW - HANDOFF_MAX_AGE_MS - 1 }))).toBe("That was sent a while ago, so Creative did not offer it. Try again from Canvas.");
    expect(why(sent({ cards: Array(TAKE_LIMITS.cards + 1).fill("x") }))).toBe(`Creative takes at most ${TAKE_LIMITS.cards} starting cards. Try again from Canvas.`);
    expect(why(sent({ cards: [1] }))).toBe(`Creative takes at most ${TAKE_LIMITS.cards} starting cards. Try again from Canvas.`);
  });

  it("cuts long cards and titles to Creative's own limits", () => {
    const r = readSessionArrival(sent({ title: "t".repeat(400), cards: ["c".repeat(900), "   "] }), NOW);
    if (!r?.ok) throw new Error("refused");
    expect(r.value.title.length).toBe(TAKE_LIMITS.title);
    expect(r.value.cards).toEqual([`${"c".repeat(TAKE_LIMITS.card - 1)}…`]);
  });
});

describe("opening the other app from Creative", () => {
  it("asks which apps are here first, and says so when the other one is missing or off", async () => {
    const h = { request: vi.fn(async () => [{ id: "dev.mini.canvas", enabled: true }]), openView: vi.fn() };
    expect(await sendTo("canvas", { handoff: 1 }, h)).toEqual({ ok: true });
    expect(h.request).toHaveBeenCalledWith("GET", APPS_PATH);
    expect(h.openView).toHaveBeenCalledWith({ app: "dev.mini.canvas", view: "main", params: { handoff: 1 } });
    expect(await sendTo("builder", {}, h)).toEqual({ ok: false, message: "Builder is not installed here. Install it from the Library, then try again." });
    expect(await sendTo("canvas", {}, { ...h, request: vi.fn(async () => [{ id: "dev.mini.canvas", enabled: false }]) })).toEqual({ ok: false, message: "Canvas is turned off. Turn it on in the Library, then try again." });
  });
});
