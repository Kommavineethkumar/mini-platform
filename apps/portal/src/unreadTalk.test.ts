import { describe, expect, it } from "vitest";
import type { Address, Conversation, OrgNotification } from "@mini/types";
import { moreWords, talkWords, unreadCount, unreadTalks, type TalkRow } from "./unreadTalk";
import { applyNeedFilter, needCounts, needFilters, whatNeedsMe } from "./whatNeedsMe";
import { offersAnswered, offersWaiting, seenKey, seenOf, withSeen, SEEN_CAP } from "./runOffers";
import type { RunHandoff } from "./runHandoffs";

const ME = "user:u1" as Address, PRIYA = "user:u2" as Address;
const conv = (id: string, unread: number, o: Partial<Conversation> = {}): Conversation => ({
  id, org: "o", kind: "dm", scope: { kind: "org", id: "o" }, members: [ME, PRIYA], createdBy: "u2", createdAt: 0, head: 10, lastAt: 1,
  mine: [{ address: ME, readSeq: 10 - unread, unread }], unread, ...o,
});
const NO = new Map<string, number>();

describe("unread messages", () => {
  it("lists direct messages with something unread, newest first, and leaves channels and mail out of the rows", () => {
    const list = [conv("a", 3, { lastAt: 5 }), conv("b", 1, { lastAt: 9 }), conv("read", 0), conv("ch", 7, { kind: "channel" }), conv("mail", 2, { kind: "mail" })];
    expect(unreadTalks(list, ME, NO)).toEqual([{ id: "b", with: PRIYA, count: 1, head: 10, at: 9 }, { id: "a", with: PRIYA, count: 3, head: 10, at: 5 }]);
    // The nav counts what was written to this person: direct messages and mail, never a channel's traffic.
    expect(unreadCount(list, ME, NO)).toBe(6);
  });
  it("does not count a conversation this person only sees through one of their bots", () => {
    const bots = conv("bot", 4, { members: [PRIYA, "bot:u1/scout" as Address], mine: [{ address: "bot:u1/scout" as Address, readSeq: 0, unread: 4 }] });
    expect([unreadTalks([bots], ME, NO), unreadCount([bots], ME, NO)]).toEqual([[], 0]);
  });
  it("lets a list that was on its way not bring back what was read here, and still counts what came after", () => {
    expect(unreadTalks([conv("a", 3)], ME, new Map([["a", 10]]))).toEqual([]);
    expect(unreadTalks([conv("a", 5, { head: 12, mine: [{ address: ME, readSeq: 7, unread: 5 }] })], ME, new Map([["a", 10]]))[0]).toMatchObject({ count: 2 });
    // An older mark kept here never hides what the list knows.
    expect(unreadCount([conv("a", 3)], ME, new Map([["a", 2]]))).toBe(3);
  });
  it("says it in words", () => {
    expect(talkWords({ count: 3, name: "Priya" })).toBe("3 unread from Priya");
    expect([moreWords(0), moreWords(2)]).toEqual(["", "and 2 more unread"]);
  });
});

const row = (id: string, o: Partial<TalkRow> = {}): TalkRow => ({ id, with: PRIYA, count: 3, head: 10, at: 50, name: "Priya", line: "Can you look?", ...o });
const mention = (id: string, conversationId: string, o: Partial<OrgNotification> = {}) =>
  ({ id, kind: "message", conversationId, messageId: `m-${id}`, body: "b", title: "", sender: "Priya", workspaceId: null, projectId: null, createdAt: 1, readAt: null, ...o }) as OrgNotification;
const offer = (id: string, o: Partial<RunHandoff> = {}): RunHandoff => ({
  id, orgId: "o", projectId: "p", from: { id: "u2", name: "Asha" }, to: { id: "u1", name: "Uma" }, version: 1, status: "offered", task: "Check prices", note: "", expiresAt: 1000,
  completedSteps: [], nextSteps: [], localOnlySteps: [], evidence: [], decision: { question: "?", options: [] }, createdAt: 40, decidedAt: null, ...o,
});
const needs = (o: Partial<Parameters<typeof whatNeedsMe>[0]>) => whatNeedsMe({ tasks: [], meId: "u1", today: "2026-12-11", notifications: [], ...o });

describe("in Needs you", () => {
  it("makes one row of a mention and the unread messages around it, and says how many more there are", () => {
    const r = needs({ notifications: [mention("n1", "a", { createdAt: 9 }), mention("n2", "a", { createdAt: 5 })], talks: [row("a"), row("b", { at: 2 })] });
    expect(r.items.map(i => i.key)).toEqual(["n:n1", "n:n2", "d:b"]);
    expect(r.items.map(i => (i.type === "notice" ? i.more : undefined))).toEqual([1, undefined, undefined]);
    expect(r.waiting).toBe(3);
  });
  it("keeps the conversation's own row when its mention was already read", () => {
    const r = needs({ notifications: [mention("n1", "a", { readAt: 3 })], talks: [row("a", { count: 1 })] });
    expect(r.items.map(i => i.key)).toEqual(["d:a", "n:n1"]);
    expect(r.waiting).toBe(1);
  });
  it("puts an offered run with what waits for a decision, an answer with the news, and each behind its chip", () => {
    const r = needs({ notifications: [mention("n1", "c", { createdAt: 60 })], talks: [row("a")],
      offers: { waiting: [offer("h1")], answered: [offer("h2", { status: "accepted", decidedAt: 70 })] } });
    expect(r.items.map(i => i.key)).toEqual(["h:h1", "h:h2", "n:n1", "d:a"]);
    expect(needFilters(r.items)).toEqual(["all", "mention", "handoff", "talk"]);
    expect(needCounts(r.items)).toMatchObject({ all: 4, mention: 1, handoff: 1, talk: 1 });
    expect(applyNeedFilter(r.items, "talk").map(i => i.key)).toEqual(["d:a"]);
  });
});

describe("offered runs", () => {
  const now = 100_000_000_000;
  it("waits only while the offer stands, the one that runs out first at the top", () => {
    const received = [offer("late", { expiresAt: now + 9 }), offer("soon", { expiresAt: now + 5 }), offer("gone", { expiresAt: now }), offer("done", { status: "accepted", expiresAt: now + 9 })];
    expect(offersWaiting({ received, sent: [] }, now).map(o => o.id)).toEqual(["soon", "late"]);
    expect(offersWaiting(undefined, now)).toEqual([]);
  });
  it("tells an answer until it was seen, and not one from long ago or one the sender took back", () => {
    const sent = [offer("yes", { status: "accepted", decidedAt: now - 5 }), offer("no", { status: "declined", decidedAt: now - 1 }), offer("seen", { status: "accepted", decidedAt: now }),
      offer("old", { status: "accepted", decidedAt: now - 15 * 86_400_000 }), offer("back", { status: "withdrawn", decidedAt: now }), offer("open")];
    expect(offersAnswered({ received: [], sent }, now, new Set(["seen"])).map(o => o.id)).toEqual(["no", "yes"]);
  });
  it("keeps what was seen for one person of one organisation, and never without end", () => {
    expect(seenKey({ account: "a", user: "a/u1", org: "a/o" })).toBe("portal.offers.seen.a/u1/o");
    expect(seenOf({ nope: 1 })).toEqual([]);
    expect(withSeen(["a", "b"], ["b", "c"])).toEqual(["a", "b", "c"]);
    expect(withSeen(Array.from({ length: SEEN_CAP }, (_, i) => `${i}`), ["new"]).at(-1)).toBe("new");
    expect(withSeen(Array.from({ length: SEEN_CAP }, (_, i) => `${i}`), ["new"])).toHaveLength(SEEN_CAP);
  });
});
