// The rules of a poll: whose it is, which answers count, when it ends, and what goes when somebody asks the next one.
import { describe, expect, it } from "vitest";
import type { CoreEntry } from "@mini/types/coreRoom";
import { KEEP_MS, POLLS_KEPT, countPoll, lateWith, madeKey, madeValue, parsePoll, pollKey, pollPickId, pollPickValue, pollValue, pollsOf, tidyPolls, type Poll } from "@mini/types/teamPolls";
import { OPEN_MS, parsePickSlot, winnerOf } from "@mini/types/itemQuestion";

const T = 1_800_000_000_000, HOUR = 3_600_000;
let seq = 0;
const entry = (id: string, by: string, value: unknown, at = T): CoreEntry => ({ id, by, value, at, seq: ++seq });
const words = { text: "Which day for the review?", answers: ["Tuesday", "Thursday"], several: false };
const asked = (id: string, by = "u_priya", more: object = {}, at = T): CoreEntry => entry(pollKey(id, by), by, pollValue({ question: words, byName: "Priya", asked: at, ...more }), at);
const of = (e: CoreEntry): Poll => { const p = parsePoll(e); if (!p) throw new Error("no poll"); return p; };
const pick = (p: Poll, by: string, picks: number[], at = T + 1): CoreEntry => entry(pollPickId(p, by), by, pollPickValue(p, picks), at);

describe("whose it is", () => {
  it("reads a poll only from the person its id names", () => {
    const e = asked("a");
    expect(of(e)).toMatchObject({ id: "a", by: "u_priya", byName: "Priya", question: words });
    expect(parsePoll({ ...e, by: "u_leo" })).toBeNull();
    expect(parsePoll({ ...e, id: "poll:a" })).toBeNull();
    expect(parsePoll({ ...e, id: "look:a:u_priya" })).toBeNull();
  });
  it("reads nothing from words that make no question", () => {
    for (const v of [null, 1, {}, { v: 2 }, { v: 1, text: "", answers: ["a", "b"] }, { v: 1, text: "x", answers: ["a"] }, { v: 1, text: "x", answers: ["a", "A "] }, { v: 1, text: "x", answers: ["a", 2] }, { v: 1, text: "x", answers: ["1", "2", "3", "4", "5", "6"] }])
      expect(parsePoll(entry(pollKey("a", "u_priya"), "u_priya", v))).toBeNull();
  });
  it("counts a pick only for the person who wrote it, once", () => {
    const p = of(asked("a")), good = pick(p, "u_leo", [1]), forged = { ...pick(p, "u_ana", [0]), by: "u_leo" };
    const { tally } = countPoll(p, [good, forged].map(parsePickSlot), T + HOUR);
    expect(tally.picked).toEqual([[], ["u_leo"]]);
    expect(tally.people).toBe(1);
  });
  it("does not carry an answer over to other words", () => {
    const e = asked("a"), p = of(e), given = parsePickSlot(pick(p, "u_leo", [1]));
    const turned = of({ ...e, value: { ...(e.value as object), answers: ["Thursday", "Tuesday"] } });
    expect(countPoll(turned, [given], T + HOUR).tally.people).toBe(0);
    // Opened again or given another end, it is the same question.
    expect(countPoll(of({ ...e, seq: 99, value: { ...(e.value as object), until: T + 2 * HOUR } }), [given], T + HOUR).tally.people).toBe(1);
  });
});

describe("when it ends", () => {
  it("closes by itself, and what came later does not count", () => {
    const e = asked("a", "u_priya", { until: T + HOUR }), p = of(e), all = [e, pick(p, "u_leo", [1]), pick(p, "u_ana", [0], T + 2 * HOUR)];
    expect(pollsOf(all, T + HOUR - 1).open).toHaveLength(1);
    const { open, over } = pollsOf(all, T + 3 * HOUR);
    expect(open).toEqual([]);
    expect(over[0]).toMatchObject({ ended: T + HOUR, tally: { people: 1, lost: false } });
    expect(winnerOf(over[0].tally)).toBe(1);
    expect(lateWith(p, all, T + 3 * HOUR)).toEqual([{ op: "del", id: "pick:a:u_ana", ifSeq: all[2].seq }]);
    // One that was taken back, or is no answer of this poll, would not count then either.
    expect(lateWith(p, [e, pick(p, "u_leo", []), pick(p, "u_ana", [4], T + 2 * HOUR)], T + 3 * HOUR)).toEqual([]);
  });
  it("closed by hand, it ended when that was written", () => {
    const p = of(asked("a")), one = pick(p, "u_leo", [0]), closed = asked("a", "u_priya", { closed: { people: 1 }, asked: T }, T + 5 * HOUR), after = pick(p, "u_ana", [1], T + 6 * HOUR);
    const [c] = pollsOf([closed, one, after], T + 7 * HOUR).over;
    expect(c.ended).toBe(T + 5 * HOUR);
    expect(c.tally.picked).toEqual([["u_leo"], []]);
  });
  it("never says it was asked later than the Portal took it", () => { expect(of(asked("a", "u_priya", { asked: T + 9 * HOUR })).asked).toBe(T); });
});

describe("tasks made of it", () => {
  const made = (poll: string, by: string, id: string, title: string, at = T) => entry(madeKey(poll, by, id), by, madeValue({ task: `t-${id}`, title }), at);
  it("stand with their poll, the first one first, and count only in the name of whoever wrote them", () => {
    const all = [asked("a"), asked("b", "u_leo"), made("a", "u_leo", "2", "Second", T + 2), made("a", "u_ana", "1", "First", T + 1), { ...made("a", "u_ana", "3", "Forged"), by: "u_leo" }, made("gone", "u_ana", "4", "Left", T + HOUR - OPEN_MS), made("a", "u_ana", "5", " ")];
    const { open } = pollsOf(all, T + HOUR);
    expect(Object.fromEntries(open.map((c) => [c.poll.id, c.made?.map((m) => [m.task, m.title])]))).toEqual({ a: [["t-1", "First"], ["t-2", "Second"]], b: undefined });
    expect(tidyPolls(all, T + HOUR, "u_priya").map((o) => o.id)).toEqual(["made:gone:u_ana:4"]);
  });
});

describe("what goes", () => {
  it("keeps the last thirty closed ones, so that the room never fills up", () => {
    const all = Array.from({ length: 32 }, (_, i) => asked(`p${i}`, "u_priya", { closed: { people: 0 } }, T + i * HOUR));
    expect(pollsOf(all, T + 40 * HOUR).over).toHaveLength(POLLS_KEPT);
    expect(tidyPolls(all, T + 40 * HOUR, "u_priya").map((o) => o.id)).toEqual(["poll:p0:u_priya", "poll:p1:u_priya"]);
    // Those of others wait until they are old.
    expect(tidyPolls(all, T + 40 * HOUR, "u_leo")).toEqual([]);
    expect(tidyPolls(all, T + KEEP_MS, "u_leo").map((o) => o.id)).toEqual(["poll:p0:u_priya"]);
  });
  it("takes out what nobody reads any more, and leaves the rest of the room alone", () => {
    const old = asked("old", "u_priya", { closed: { people: 1 } }), oldPick = pick(of(old), "u_leo", [0]), now = T + KEEP_MS + HOUR;
    const fresh = asked("new", "u_leo", {}, now), freshPick = pick(of(fresh), "u_ana", [0], now), other = entry("look:x:u_priya", "u_priya", { v: 1 }), left = entry("pick:none:u_leo", "u_leo", {}), junk = entry("poll:junk:u_leo", "u_leo", 3);
    expect(tidyPolls([old, oldPick, fresh, freshPick, other, left, junk], now, "u_priya").map((o) => o.id)).toEqual([old.id, oldPick.id, left.id, junk.id]);
  });
  it("leaves the answers of a poll that was just taken out, so that it can be put back", () => {
    const out = pick(of(asked("out")), "u_leo", [0]), other = asked("new", "u_leo");
    expect(tidyPolls([out, other], T + HOUR, "u_priya")).toEqual([]);
    expect(tidyPolls([out, other], T + OPEN_MS + 1, "u_priya").map((o) => o.id)).toEqual([out.id]);
  });
});
