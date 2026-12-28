import { describe, expect, it, vi } from "vitest";
import { readSessionCards, sendToSession, sessionCardsHere, sessionCardsParams, SESSION_CARDS_LIMITS, type SessionCardsSend } from "../src/sessionCards";

const NOW = 1_798_000_000_000;
const send: SessionCardsSend = {
  from: "board", title: " In\nreview ", kind: "meeting",
  cards: [{ text: "Fix login", back: { view: "main", params: { task: "t1" } } }, { text: "  " }, { text: "Read this", from: { kind: "page", url: "https://a.example/x?token=s&q=1#top" } }],
  back: { view: "main", params: {} },
};

describe("cards another app puts into a session", () => {
  it("reads back what was sent, each card with its own way back and no empty one", () => {
    const got = readSessionCards(sessionCardsParams(send, NOW), NOW + 1000);
    expect(got).toMatchObject({ ok: true, value: { from: "board", title: "In review", kind: "meeting", back: { view: "main", params: {} } } });
    expect(got?.ok && got.value.cards).toEqual([
      { text: "Fix login", back: { view: "main", params: { task: "t1" } } },
      { text: "Read this", from: { kind: "page", url: "https://a.example/x?q=1" } },
    ]);
  });

  it("leaves a hand-off that is not one of these to the rest of Creative", () => {
    for (const p of [null, {}, { session: "a" }, { handoff: { v: 1, from: "canvas" } }, { handoff: { v: 1, from: "toString" } }]) expect(readSessionCards(p, NOW)).toBeNull();
  });

  it("refuses in words what is old, malformed, empty or too much, and names the app to try again from", () => {
    const { handoff } = sessionCardsParams(send, NOW);
    const why = (over: Record<string, unknown>, now = NOW) => { const r = readSessionCards({ handoff: { ...handoff, ...over } }, now); return r && !r.ok ? r.reason : r; };
    expect(why({}, NOW + SESSION_CARDS_LIMITS.maxAgeMs + 1)).toMatch(/a while ago.*Try again from Board\.$/);
    expect(why({ v: 2 })).toMatch(/could not read/);
    expect(why({ id: "../x" })).toMatch(/could not read/);
    expect(why({ cards: "no" })).toMatch(/could not read/);
    expect(why({ cards: [{ text: 4 }, null] })).toMatch(/nothing to put on a card/);
    expect(why({ cards: Array(41).fill("x") })).toMatch(/at most 40/);
  });

  it("drops a way back it cannot read and keeps the card, cut to a card's length without splitting an emoji", () => {
    const { handoff } = sessionCardsParams({ from: "notes", title: "T", cards: [{ text: `${"a".repeat(498)}😀 and more` }] }, NOW);
    const got = readSessionCards({ handoff: { ...handoff, cards: [...(handoff.cards as unknown[]), { text: "b", from: { kind: "page", url: "javascript:1" }, back: { view: "", params: {} } }] } }, NOW);
    expect(got?.ok && got.value.cards[0]?.text).toBe(`${"a".repeat(498)}…`);
    expect(got?.ok && got.value.cards[1]).toEqual({ text: "b" });
  });

  it("opens Creative only when it is here and on, and says why not in words", async () => {
    const host = (apps: unknown) => ({ request: vi.fn(async () => { if (apps instanceof Error) throw apps; return apps; }), ui: { openView: vi.fn() } });
    const on = host([{ id: "dev.mini.creative", enabled: true }]);
    expect(await sendToSession(on, send)).toEqual({ ok: true });
    expect(on.ui.openView).toHaveBeenCalledWith({ app: "dev.mini.creative", view: "main", params: { handoff: expect.objectContaining({ from: "board" }) } });
    const off = host([{ id: "dev.mini.creative", enabled: false }]);
    expect(await sendToSession(off, send)).toMatchObject({ ok: false, message: expect.stringMatching(/turned off/) });
    expect(off.ui.openView).not.toHaveBeenCalled();
    expect(await sendToSession(host([]), send)).toMatchObject({ ok: false, message: expect.stringMatching(/not installed/) });
    expect(await sendToSession(host(new Error("x")), send)).toEqual({ ok: true });
    expect(await sendToSession(on, { ...send, cards: [] })).toMatchObject({ ok: false });
    expect(await sessionCardsHere(host({}))).toBeNull();
  });

  it("is not for somebody who may only look at this place: they may join a session, not add to it", async () => {
    const host = { request: vi.fn(async () => [{ id: "dev.mini.creative", enabled: true }]), ui: { openView: vi.fn() }, collab: { teamScope: () => ({ capabilities: { canWrite: false } }) } };
    expect(await sessionCardsHere(host)).toBe("view only");
    expect(await sendToSession(host, send)).toMatchObject({ ok: false, message: expect.stringMatching(/not add to them/) });
    expect(host.ui.openView).not.toHaveBeenCalled();
  });
});
