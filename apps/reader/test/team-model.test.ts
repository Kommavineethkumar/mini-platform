// What goes into the team's shared space, what is taken out of it, and what a device still has to send.
import { describe, expect, it } from "vitest";
import { shownName } from "../src/live/people";
import { answerOp } from "../src/looks/model";
import { addExcerpt, type Excerpt } from "../src/study/model";
import {
  LIMITS, count, fits, freshOf, freshWords, keptKey, leftovers, markId, markValue, names, news, plan, readKept, readTeam, remember, replyId, replyValue, seenIds, shareId, sharedWords, shareValue, stopOps, toShare, wordsOf,
  type Entry, type Op,
} from "../src/team/model";

const DOC = "a".repeat(64), OTHER = "b".repeat(64);
const xid = (n: number) => `x${String(n).padStart(10, "0")}`;
const ex = (n: number, over: Partial<Excerpt> = {}): Excerpt => ({ id: xid(n), page: 1, quote: `Passage ${n}`, rects: [{ x: 0.1, y: n / 1000, w: 0.5, h: 0.02 }], rot: 0, note: "", parent: null, chapter: "One", hue: "amber", at: n, ...over });
const entry = (by: string, id: string, value: unknown, at = 1): Entry => ({ by, id, value, at });
const share = (by: string, doc = DOC, name = by) => entry(by, shareId(by, doc), shareValue(doc, 10, "Plan", name));
const mark = (by: string, n: number, doc = DOC, over: Partial<Excerpt> = {}) => entry(by, markId(by, xid(n)), markValue(doc, ex(n, over)));
const apply = (entries: Entry[], me: string, ops: Op[]): Entry[] => ops.reduce((all, o) => [...all.filter((e) => e.id !== o.id), ...(o.op === "set" ? [entry(me, o.id, JSON.parse(JSON.stringify(o.value)))] : [])], entries);

describe("reading the space", () => {
  it("shows a teammate's highlights only while their share is there, down the page, and never mine among them", () => {
    const all = [mark("asha", 2, DOC, { page: 2 }), mark("asha", 1), share("asha", DOC, "Asha"), mark("ben", 3), mark("me", 4), share("me"), mark("asha", 5, OTHER)];
    const t = readTeam(all, DOC, "me", 3);
    expect(t.marks.map((m) => [m.name, m.excerpt.quote])).toEqual([["Asha", "Passage 1"], ["Asha", "Passage 2"]]);
    expect(t.marks[0]?.excerpt.id).toBe(`team:asha:${xid(1)}`);
    expect([t.mine, [...t.own]]).toEqual([true, [markId("me", xid(4))]]);
    expect(readTeam(all, null, "me", 3).marks).toEqual([]);
    expect(readTeam(all, "c".repeat(64), "me", 3).marks).toEqual([]);
  });
  it("counts an entry only when its recorded writer is the person it names", () => {
    const forged = [{ ...share("asha"), by: "mal" }, { ...mark("asha", 1), by: "mal" }];
    expect(readTeam(forged, DOC, "me", 3).sharers).toEqual([]);
    expect(readTeam([share("asha"), { ...mark("asha", 1), by: "mal" }], DOC, "me", 3).marks).toEqual([]);
    expect(readTeam([share("asha"), mark("asha", 1), { ...entry("ben", replyId("ben", "r"), replyValue(markId("asha", xid(1)), "Hi", "Ben")), by: "mal" }], DOC, "me", 3).replies.size).toBe(0);
  });
  it("passes over what is not a highlight, and cuts what is too long", () => {
    const bad = [null, 5, "x", [], {}, { doc: DOC }, { ...markValue(DOC, ex(1)), page: 99 }, { ...markValue(DOC, ex(1)), page: "1" }, { ...markValue(DOC, ex(1)), quote: "" }, { ...markValue(DOC, ex(1)), quote: { a: 1 } }];
    const t = readTeam([share("asha"), ...bad.map((v, i) => entry("asha", markId("asha", xid(i)), v)), entry("asha", "mark:asha:__proto__", markValue(DOC, ex(1)))], DOC, "me", 3);
    expect(t.marks).toEqual([]);
    const long = readTeam([share("asha", DOC, "A\u202E".repeat(500)), entry("asha", markId("asha", xid(1)), { ...markValue(DOC, ex(1)), quote: "word ".repeat(9999), note: "n".repeat(99999), rects: [{ x: -5, y: 2, w: 9, h: "4" }] })], DOC, "me", 3).marks[0];
    expect(long && [long.excerpt.quote.length <= LIMITS.quote, long.excerpt.note.length <= 2000, long.name.length <= 60, long.name.includes("\u202E")]).toEqual([true, true, true, false]);
  });
  it("keeps the newest replies in order, with an end", () => {
    const to = markId("asha", xid(1));
    const many = Array.from({ length: 60 }, (_, i) => entry("ben", replyId("ben", `r${i}`), replyValue(to, `Reply ${i}`, "Ben"), 100 - i));
    const got = readTeam([share("asha"), mark("asha", 1), ...many], DOC, "me", 3).replies.get(to) ?? [];
    expect([got.length, got.at(-1)?.text]).toEqual([LIMITS.replies, "Reply 0"]);
  });
});

describe("what this device sends", () => {
  it("never sends half of a letter, which reaches teammates as a broken one", () => {
    const half = /\\ud[89a-f]/i;
    // A formula in mathematical letters, two units each, over the place where the words are cut; a word that ends right before one.
    for (const quote of [`f${"𝑥".repeat(400)}`, `${"w".repeat(497)} 😀 and on`, "from the PDF \ud835 itself"]) {
      const study = addExcerpt({ excerpts: [] }, { page: 1, quote, rects: [{ x: 0.1, y: 0.1, w: 0.5, h: 0.02 }], rot: 0, chapter: "", note: `${"n".repeat(1998)}😀😀` }, xid(1), 1);
      const e = study.excerpts[0] as Excerpt, value = markValue(DOC, e);
      expect(JSON.stringify([value, e, replyValue("x", quote, quote), shareValue(DOC, 1, quote, quote)])).not.toMatch(half);
      if (quote.length > LIMITS.quote) expect(quote.startsWith(wordsOf(value.quote)) && !wordsOf(value.quote).endsWith("…")).toBe(true);
    }
    expect(JSON.stringify([shownName(`f${"𝑥".repeat(60)}`), answerOp([], { id: "me", name: "Me" }, "r1", 1, { hash: DOC, says: "changes", line: `f${"𝑥".repeat(400)}` })])).not.toMatch(half);
  });
  it("sends the ones made since, then only what changed, and is done when the answer has its keys in another order", () => {
    const share0 = { since: 2, sent: [] as string[] }, list = [ex(1), ex(2), ex(3, { from: "Asha" })];
    const first = plan([share("me")], "me", DOC, list, share0);
    expect(first.ops.map((o) => o.id)).toEqual([markId("me", xid(2))]); // 1 is older, 3 is a teammate's
    const there = apply([share("me")], "me", first.ops).map((e) => ({ ...e, value: Object.fromEntries(Object.entries(e.value as object).reverse()) }));
    expect(plan(there, "me", DOC, list, { since: 2, sent: first.sent })).toMatchObject({ ops: [], sent: [xid(2)] });
    const noted = plan(there, "me", DOC, [ex(1), ex(2, { note: "Why?" })], { since: 2, sent: first.sent });
    expect(noted.ops).toMatchObject([{ op: "set", value: { note: "Why?" } }]);
  });
  it("takes away what it sent itself, never what another computer of mine sent", () => {
    const all = [share("me"), mark("me", 1), mark("me", 2)];
    expect(plan(all, "me", DOC, [], { since: 0, sent: [xid(1)] }).ops).toEqual([{ op: "del", id: markId("me", xid(1)) }]);
  });
  it("puts back a highlight of mine that somebody else wrote over", () => {
    const all = [share("me"), { ...mark("me", 1), by: "mal", value: { quote: "Not mine" } }];
    expect(plan(all, "me", DOC, [ex(1)], { since: 0, sent: [xid(1)] }).ops).toMatchObject([{ op: "set", id: markId("me", xid(1)), value: { quote: "Passage 1" } }]);
  });
  it("stops well before the space is full, and says how many are left out", () => {
    const full = Array.from({ length: LIMITS.entries - 1 }, (_, i) => mark("asha", i));
    const p = plan(full, "me", DOC, [ex(1), ex(2), ex(3)], { since: 0, sent: [] });
    expect([p.ops.length, p.left]).toEqual([1, 2]);
    expect(fits(full, p.ops)).toBe(true);
    expect(fits([...full, share("me")], p.ops)).toBe(false);
  });
  it("sends at most 500 characters of a passage", () => {
    expect(markValue(DOC, ex(1, { quote: "a".repeat(1200) })).quote.length).toBeLessThanOrEqual(LIMITS.quote);
  });
  it("stops one document and leaves the rest, then clears replies to what is gone", () => {
    const reply = entry("ben", replyId("ben", "r"), replyValue(markId("me", xid(1)), "Hi", "Ben"));
    const all = [share("me"), mark("me", 1), share("me", OTHER), mark("me", 2, OTHER), share("asha"), reply];
    const ops = stopOps(all, "me", DOC);
    expect(ops[0]).toEqual({ op: "del", id: shareId("me", DOC) });
    const after = apply(all, "me", ops);
    expect(after.map((e) => e.id)).toEqual([shareId("me", OTHER), markId("me", xid(2)), shareId("asha", DOC), reply.id]);
    expect([leftovers(after, "me"), leftovers(after, "ben")]).toEqual([[], [{ op: "del", id: reply.id }]]);
    expect(leftovers([mark("me", 1)], "me")).toHaveLength(1);
  });
  it("reads back what it keeps, and nothing else", () => {
    expect(readKept({ v: 1, share: { since: 5, sent: [xid(1), "nope", 4] }, view: "mine" })).toEqual({ share: { since: 5, sent: [xid(1)] }, view: "mine" });
    for (const v of [null, 4, {}, { share: true, view: "all" }, { share: { since: "1", sent: [] } }]) expect(readKept(v)).toEqual({});
    expect(keptKey("a/b", DOC)).not.toBe(keptKey("a", DOC));
    expect(toShare([ex(1), ex(2, { from: "Asha" })], 0)).toHaveLength(1);
  });
});

it("says who and how many", () => {
  expect([names([]), names(["A"]), names(["A", "B"]), names(["A", "B", "C", "D"])]).toEqual(["", "A", "A and B", "A, B and 2 others"]);
  expect([count(1), count(4)]).toEqual(["1 highlight", "4 highlights"]);
  const was = readTeam([share("asha", DOC, "Asha"), mark("asha", 1), share("me"), mark("me", 5)], DOC, "me", 3);
  expect(sharedWords(was.marks)).toBe("Asha shared 1 highlight in this document");
  const mine = markId("me", xid(5));
  const now = readTeam([share("asha", DOC, "Asha"), mark("asha", 1), mark("asha", 2), share("me"), mark("me", 5), entry("asha", replyId("asha", "r"), replyValue(mine, "Yes", "Asha"))], DOC, "me", 3);
  expect(news(seenIds(was), now, "me", () => 4)).toEqual({ marks: "Asha added a highlight on page 1.", replies: "Asha replied to your highlight on page 4." });
  expect(news(seenIds(now), now, "me", () => 4)).toEqual({ marks: "", replies: "" });
});

describe("new since the person looked", () => {
  const all = [share("me"), mark("me", 1), share("ben", DOC, "Ben"), mark("ben", 2), share("sara", DOC, "Sara"), mark("sara", 3),
    entry("ben", replyId("ben", "r1"), replyValue(markId("me", xid(1)), "Hi", "Ben"), 5), entry("me", replyId("me", "r2"), replyValue(markId("ben", xid(2)), "Yes", "Me"), 6)];
  const team = readTeam(all, DOC, "me", 3), mineHere = new Set([markId("me", xid(1))]);
  it("counts teammates' highlights and the replies a card shows here, never mine", () => {
    const fresh = freshOf(team, new Set(), "me", mineHere);
    expect(fresh.map((f) => f.id)).toEqual([markId("ben", xid(2)), markId("sara", xid(3)), replyId("ben", "r1")]);
    expect(freshWords(fresh)).toBe("3 new from Ben and Sara");
    expect(freshWords([])).toBe("");
    // My highlight has no card on this computer: a reply to it cannot be shown, so it is not called new.
    expect(freshOf(team, new Set(), "me", new Set()).map((f) => f.id)).not.toContain(replyId("ben", "r1"));
    expect(freshOf(team, new Set(all.map((e) => e.id)), "me", mineHere)).toEqual([]);
  });
  it("remembers what was seen, and past an end only what is still there", () => {
    expect(remember(["a"], ["a", "b"], new Set())).toEqual(["a", "b"]);
    const many = Array.from({ length: 2500 }, (_, i) => `e${i}`);
    expect(remember(many, ["new"], new Set(["e1", "new"]))).toEqual(["e1", "new"]);
    expect(readKept({ seen: ["a", 5, null, "x".repeat(300)] })).toEqual({ seen: ["a"] });
    expect(readKept({ seen: "a" })).toEqual({});
  });
  it("looks for the words that were kept, without the mark where a long passage was cut", () => {
    expect(wordsOf("To be continued…")).toBe("To be continued…");
    const cut = readTeam([share("ben"), mark("ben", 1, DOC, { quote: "word ".repeat(9999) })], DOC, "me", 3).marks[0]?.excerpt.quote ?? "";
    expect(cut.endsWith("…")).toBe(true);
    expect("word ".repeat(9999).startsWith(wordsOf(cut))).toBe(true);
  });
});
