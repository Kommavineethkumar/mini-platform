import { describe, expect, it } from "vitest";
import { type Answer, answered, ANSWERS, cleanPlan, comesBack, EASE_MAX, EASE_MIN, isReady, MAX_DAYS, MINUTE, NEW_PLAN, type Plan, wobble } from "../src/schedule";

const day = 20_000, ms = 1_750_000_000_000;
const now = { ms, day };
const known = (p: Partial<Plan>): Plan => ({ k: "review", step: 0, due: day, ivl: 10, ease: 2.5, reps: 4, lapses: 0, ...p });
const learning = (p: Partial<Plan>): Plan => ({ k: "learn", step: 0, due: ms, ivl: 0, ease: 2.5, reps: 1, lapses: 0, ...p });
const words = (p: Plan, id = "1-1") => ANSWERS.map((a) => comesBack(answered(p, a, id, now), now));
/** Repeatable numbers from 0 to 1. */
const random = (seed: number) => () => { seed = Math.imul(seed ^ (seed >>> 15), 0x2c1b3c6d) + 0x6d2b79f5; return ((seed ^ (seed >>> 13)) >>> 0) / 2 ** 32; };
/** When a card is back, on one scale. */
const wait = (p: Plan) => (p.k === "learn" ? (p.due - ms) / 86_400_000 : p.due - day);

describe("the first answers", () => {
  it("a new card goes through 1 and 10 minutes, or is known at once", () => {
    const w = words(NEW_PLAN);
    expect(w.slice(0, 3)).toEqual(["in 1 min", "in 6 min", "in 10 min"]);
    expect(["in 3 days", "in 4 days", "in 5 days"]).toContain(w[3]);
  });
  it("on the 10 minute step Good brings it back tomorrow", () => {
    expect(words(learning({ step: 1 })).slice(0, 3)).toEqual(["in 1 min", "in 10 min", "tomorrow"]);
  });
  it("Again on the 10 minute step starts over", () => {
    const p = answered(learning({ step: 1 }), "again", "1-1", now);
    expect([p.k, p.step]).toEqual(["learn", 0]);
    expect(answered(p, "good", "1-1", now)).toMatchObject({ k: "learn", step: 1 });
  });
});

describe("a card in review", () => {
  it("waits longer each time it is known", () => {
    let p = known({ ivl: 1, due: day });
    const waits: number[] = [];
    let today = day;
    for (let i = 0; i < 8; i++) { p = answered(p, "good", "1-7", { ms, day: today }); waits.push(p.ivl); today = p.due; }
    expect(waits[0]).toBeLessThanOrEqual(4);
    for (let i = 1; i < waits.length; i++) expect(waits[i]).toBeGreaterThan(waits[i - 1] ?? 0);
  });
  it("that was forgotten is learned again in this sitting, and then comes back within a week", () => {
    for (const ivl of [1, 4, 20, 400, MAX_DAYS]) {
      const p = answered(known({ ivl }), "again", "1-1", now);
      expect(p).toMatchObject({ k: "learn", step: 1, due: ms + 10 * MINUTE, lapses: 1, ease: 2.3 });
      const after = answered(p, "good", "1-1", now);
      expect(after.k).toBe("review");
      expect(after.ivl).toBeGreaterThanOrEqual(1);
      expect(after.ivl).toBeLessThanOrEqual(Math.min(7, Math.max(1, Math.round(ivl * 0.2))));
    }
  });
  it("after a month away: known moves on once, by more than on time but not wildly; forgotten starts again; nothing is due in the past", () => {
    const late = known({ ivl: 5, due: day - 30 });
    const good = answered(late, "good", "1-1", now), onTime = answered(known({ ivl: 5 }), "good", "1-1", now);
    expect(good.due).toBeGreaterThan(day);
    expect(good.ivl).toBeGreaterThan(onTime.ivl);
    expect(good.ivl).toBeLessThanOrEqual(Math.ceil((5 + 30) * 2.5 * 1.06));
    expect(answered(late, "hard", "1-1", now).ivl).toBeLessThanOrEqual(8);
    expect(answered(late, "again", "1-1", now)).toMatchObject({ k: "learn", ivl: 1 });
  });
});

describe("whatever the card and however it was answered", () => {
  const next = random(7);
  const cards = Array.from({ length: 4000 }, (_, i): [Plan, string] => {
    const kind = next();
    const base = { ease: Math.round((EASE_MIN + next() * (EASE_MAX - EASE_MIN)) * 100) / 100, reps: Math.floor(next() * 40), lapses: Math.floor(next() * 5) };
    if (kind < 0.1) return [{ ...NEW_PLAN }, `1-${i}`];
    if (kind < 0.3) return [learning({ ...base, step: next() < 0.5 ? 0 : 1, ivl: next() < 0.5 ? 0 : Math.ceil(next() * 7) }), `2-${i}`];
    return [known({ ...base, ivl: Math.ceil(next() ** 3 * MAX_DAYS), due: day - Math.floor(next() ** 4 * 900) }), `3-${i}`];
  });
  const after = cards.map(([p, id]) => ({ p, id, to: Object.fromEntries(ANSWERS.map((a) => [a, answered(p, a, id, now)])) as Record<Answer, Plan> }));

  it("Again is never later than Hard, Hard than Good, Good than Easy", () => {
    for (const { to } of after) {
      expect(wait(to.again)).toBeLessThanOrEqual(wait(to.hard));
      expect(wait(to.hard)).toBeLessThanOrEqual(wait(to.good));
      expect(wait(to.good)).toBeLessThanOrEqual(wait(to.easy));
      if (to.good.k === "review" && to.good.ivl < MAX_DAYS) expect(to.easy.ivl).toBeGreaterThan(to.good.ivl);
    }
  });
  it("in review Hard is never sooner than the last wait, Good and Easy always later", () => {
    for (const { p, to } of after) {
      if (p.k !== "review") continue;
      expect(to.hard.ivl).toBeGreaterThanOrEqual(p.ivl);
      if (p.ivl < MAX_DAYS) { expect(to.good.ivl).toBeGreaterThan(p.ivl); expect(to.easy.ivl).toBeGreaterThan(p.ivl); }
    }
  });
  it("every number stays a number within its limits", () => {
    // One expect for all of them: thousands of cards with ten each take seconds on a busy computer.
    const sane = (p: Plan, q: Plan) => [q.due, q.ivl, q.ease, q.reps, q.lapses].every(Number.isFinite) && Number.isInteger(q.ivl) && Number.isInteger(q.due)
      && q.ease >= EASE_MIN && q.ease <= EASE_MAX && q.ivl <= MAX_DAYS && q.reps === p.reps + 1 && wait(q) > 0
      && (q.k !== "review" || q.due === day + q.ivl) && JSON.stringify(cleanPlan(JSON.parse(JSON.stringify(q)))) === JSON.stringify(q);
    expect(after.flatMap(({ p, to }) => Object.values(to).filter((q) => !sane(p, q)).map((q) => ({ p, q })))).toEqual([]);
  });
  it("the same card gives the same day, so the button can say it before it is pressed", () => {
    for (const { p, id, to } of after.slice(0, 200)) expect(answered(p, "good", id, now)).toEqual(to.good);
  });
  it("long runs of any answers stay sane", () => {
    const pick = random(99);
    for (let run = 0; run < 60; run++) {
      let p: Plan = { ...NEW_PLAN }, at = { ...now };
      for (let i = 0; i < 80; i++) {
        p = answered(p, ANSWERS[Math.floor(pick() ** 0.6 * 4)] ?? "good", `9-${run}`, at);
        expect(p.ivl).toBeLessThanOrEqual(MAX_DAYS);
        at = p.k === "review" ? { ms: at.ms, day: p.due + Math.floor(pick() * 3) } : { ...at, ms: p.due };
        expect(isReady(p, at)).toBe(true);
      }
    }
  });
});

describe("spreading", () => {
  it("cards learned together come back on different days, close to the day meant", () => {
    const days = Array.from({ length: 200 }, (_, i) => answered(known({ ivl: 20 }), "good", `1-${i}`, now).ivl);
    expect(new Set(days).size).toBeGreaterThan(3);
    for (const d of days) expect(Math.abs(d - 50)).toBeLessThanOrEqual(3);
  });
  it("leans evenly to both sides", () => {
    const all = Array.from({ length: 5000 }, (_, i) => wobble(`3-${i}:2`));
    expect(Math.min(...all)).toBeGreaterThanOrEqual(-1);
    expect(Math.max(...all)).toBeLessThanOrEqual(1.0000001);
    expect(Math.abs(all.reduce((a, b) => a + b, 0) / all.length)).toBeLessThan(0.05);
  });
});

describe("reading what is stored", () => {
  it.each([null, undefined, 3, "x", [], {}, { k: "odd" }, { k: "new", due: 5 }])("%j is a new card", (v) => { expect(cleanPlan(v)).toEqual(NEW_PLAN); });
  it("mends numbers that are not", () => {
    expect(cleanPlan({ k: "review", due: Number.NaN, ivl: -4, ease: 99, reps: "2", lapses: Infinity })).toEqual({ k: "review", step: 0, due: 0, ivl: 1, ease: EASE_MAX, reps: 0, lapses: 0 });
  });
  it("a learning card is not lost when the clock is set back", () => {
    expect(isReady(learning({ due: ms + 3 * 3_600_000 }), now)).toBe(true);
    expect(isReady(learning({ due: ms + 9 * MINUTE }), now)).toBe(false);
  });
});
