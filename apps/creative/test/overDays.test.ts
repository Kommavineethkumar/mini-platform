// Sessions over days (Labs): the plan's four parts on a clock, the visits that place everyone on the day arc, who is likely
// next, and the line for someone coming back. All pure: no room, no screen.
import { afterEach, describe, expect, it } from "vitest";
import {
  agoText, arcAt, awake, backText, daysRoomOf, facesOn, hourOf, movedOn, newPlan, nextOf, nextText, nextTurn, notesFor, overDaysLab,
  partAt, partOfDay, PARTS, planOf, planProblem, PLANS_KEY, progressOf, rememberedPlan, rememberPlan, sameGate, untilMorning, upcomingText, validDays,
  visitId, visitNow, visitProblem, visitsOf, voteGate, withNote,
  type Visit,
} from "../src/overDays";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const ana = { id: "ana", name: "Ana" };
const mei = { id: "mei", name: "Mei" };
const ravi = { id: "ravi", name: "Ravi" };
const me = { id: "me", name: "Me" };
// A Thursday at noon UTC, on a whole hour.
const T = Date.UTC(2026, 11, 17, 12, 0, 0);

const end = (p: { parts: { ends: number }[] }, i: number): number => p.parts[i]?.ends ?? Number.NaN;
const visit = (by: { id: string; name: string }, at: number, off: number, note?: string): Visit =>
  ({ t: "visit", by, at, off, ...(note ? { note: { text: note, at } } : {}) });

describe("the switch and the room", () => {
  it("is off unless the setting is true", () => {
    expect(overDaysLab(undefined)).toBe(false);
    expect(overDaysLab({})).toBe(false);
    expect(overDaysLab({ labsOverDays: "yes" })).toBe(false);
    expect(overDaysLab({ labsOverDays: true })).toBe(true);
  });
  it("keeps its own room beside the board's", () => {
    expect(daysRoomOf("abc")).toBe("d.abc");
  });
});

describe("a plan", () => {
  it("splits the days into four parts that each end on a whole hour, in order", () => {
    const p = newPlan(3, me, T + 17 * 60_000);
    expect(p.parts.map((x) => x.k)).toEqual([...PARTS]);
    let last = p.starts;
    for (const part of p.parts) {
      expect(part.ends % HOUR).toBe(0);
      expect(part.ends).toBeGreaterThan(last);
      last = part.ends;
    }
    expect(last - p.starts).toBeGreaterThanOrEqual(3 * DAY);
    expect(last - p.starts).toBeLessThan(3 * DAY + HOUR);
    expect(planProblem(p)).toBeNull();
  });

  it("refuses anything that is not a plan, extra keys and times out of order", () => {
    const p = newPlan(1, me, T);
    expect(planProblem({ ...p, extra: 1 })).not.toBeNull();
    expect(planProblem({ ...p, parts: p.parts.slice(1) })).not.toBeNull();
    expect(planProblem({ ...p, parts: [p.parts[1], p.parts[0], p.parts[2], p.parts[3]] })).not.toBeNull();
    expect(planProblem({ ...p, parts: p.parts.map((x) => ({ ...x, ends: p.starts })) })).not.toBeNull();
    expect(planProblem({ ...p, parts: p.parts.map((x, i) => (i === 3 ? { ...x, ends: p.starts + 40 * DAY } : x)) })).toBe("The session runs for too long.");
    expect(planProblem({ ...p, by: { id: "x", name: "X", role: "admin" } })).not.toBeNull();
  });

  it("knows which part is on, and that it is done after the last", () => {
    const p = newPlan(1, me, T);
    expect(partAt(p, T).index).toBe(0);
    expect(partAt(p, end(p, 0)).index).toBe(1);
    expect(partAt(p, end(p, 2) - 1).part.k).toBe("vote");
    const after = partAt(p, end(p, 3));
    expect(after.done).toBe(true);
    expect(nextTurn(p, T)).toBe(end(p, 0));
    expect(nextTurn(p, end(p, 3))).toBeNull();
  });

  it("moves on early: the part that is on ends now, later parts keep their times", () => {
    const p = newPlan(1, me, T);
    const now = T + HOUR;
    const q = movedOn(p, ana, now);
    expect(end(q, 0)).toBe(now);
    expect(q.parts.slice(1)).toEqual(p.parts.slice(1));
    expect(q.by).toEqual(ana);
    expect(partAt(q, now).part.k).toBe("sort");
    expect(planProblem(q)).toBeNull();
  });

  it("fills its line as the time passes", () => {
    const p = newPlan(1, me, T);
    expect(progressOf(p, T).done).toBe(0);
    expect(progressOf(p, end(p, 3) + DAY).done).toBe(1);
    const { marks } = progressOf(p, T);
    expect(marks).toHaveLength(4);
    expect(marks[0]).toBe(0);
    expect(marks[1]).toBeCloseTo(0.4, 1);
  });
});

describe("visits", () => {
  it("are stored under each person's own id only", () => {
    const v = visit(ana, T, 60);
    expect(visitProblem(v)).toBeNull();
    expect(validDays(visitId("ana"), v)).toBeNull();
    expect(validDays(visitId("mei"), v)).not.toBeNull();
    expect(validDays("plan", v)).not.toBeNull();
    expect(validDays("other", v)).not.toBeNull();
    expect(visitProblem({ ...v, off: 2000 })).not.toBeNull();
    expect(visitProblem({ ...v, note: { text: "x".repeat(141), at: T } })).not.toBeNull();
    expect(visitProblem({ ...v, place: "Lisbon" })).not.toBeNull();
  });

  it("keep a note when written again, and drop it when it is taken away", () => {
    const noted = withNote(null, ana, "  Look at the second lane  ", T, 60);
    expect(noted.note).toEqual({ text: "Look at the second lane", at: T });
    expect(visitNow(noted, ana, T + HOUR, 60).note).toEqual(noted.note);
    expect(withNote(noted, ana, "  ", T + HOUR, 60).note).toBeNull();
  });

  it("are read from the room's entries, newest first, with the plan apart", () => {
    const p = newPlan(1, me, T);
    const entries = [
      { id: "plan", value: p },
      { id: visitId("ana"), value: visit(ana, T + HOUR, 0) },
      { id: visitId("mei"), value: visit(mei, T + 2 * HOUR, 480) },
      { id: visitId("ravi"), value: { broken: true } },
    ];
    expect(planOf(entries)).toEqual(p);
    expect(visitsOf(entries).map((v) => v.by.id)).toEqual(["mei", "ana"]);
  });
});

describe("the day arc", () => {
  it("puts each person at their own hour of the day", () => {
    expect(hourOf(T, 0)).toBe(12);
    expect(hourOf(T, 330)).toBe(17.5); // India
    expect(hourOf(T, -480)).toBe(4); // California
    expect(hourOf(T, 780)).toBe(1); // New Zealand in summer, the next day
  });
  it("has noon at the top and midnight at both ends", () => {
    expect(arcAt(12)).toEqual({ x: 0.5, y: 1 });
    expect(arcAt(0).y).toBe(-1);
    expect(arcAt(6).y).toBeCloseTo(0);
  });
  it("says who is likely awake and the part of their day", () => {
    expect(awake(3)).toBe(false);
    expect(awake(8)).toBe(true);
    expect(partOfDay(9)).toBe("morning");
    expect(partOfDay(15)).toBe("afternoon");
    expect(partOfDay(19)).toBe("evening");
    expect(partOfDay(2)).toBe("night");
    expect(untilMorning(T, -480)).toBe(5 * HOUR);
  });
  it("marks me and whoever is here now", () => {
    const faces = facesOn([visit(ana, T, 0), visit(mei, T, -480), visit(me, T, 330)], new Set(["ana"]), "me", T);
    expect(faces.map((f) => [f.id, f.here, f.me, f.awake])).toEqual([["ana", true, false, true], ["mei", false, false, false], ["me", true, true, true]]);
  });
});

describe("who is next", () => {
  it("is someone whose day is under way, else the soonest morning", () => {
    const visits = [visit(mei, T - HOUR, -480), visit(ravi, T - 2 * HOUR, 120)];
    const n = nextOf(visits, new Set(), "me", T);
    expect(n).toMatchObject({ name: "Ravi", now: true, part: "afternoon" });
    expect(nextText(n, true)).toBe("It's Ravi's afternoon now. Your note will be waiting.");
    const asleep = nextOf([visit(mei, T - HOUR, -480)], new Set(), "me", T);
    expect(asleep).toMatchObject({ name: "Mei", now: false, in: 5 * HOUR });
    expect(nextText(asleep, false)).toBe("Mei's morning starts in about 5 hours.");
  });
  it("leaves out me and anyone here now", () => {
    expect(nextOf([visit(me, T, 0), visit(ana, T, 0)], new Set(["ana"]), "me", T)).toBeNull();
    expect(nextText(null, false)).toBe("Nobody else has been here yet.");
    // Everyone who came is still here: nobody is waited for, but the room is not empty either.
    expect(nextText(null, false, true)).toBe("Everyone who has been here is here now.");
  });
});

describe("coming back", () => {
  const p = newPlan(1, me, T);
  it("says who came by and the last part that opened", () => {
    const week = newPlan(3, me, T); // voting opens a little before T + 47 hours
    const since = T + 24 * HOUR;
    const visits = [visit(ana, T + 30 * HOUR, 0), visit(ravi, T + 28 * HOUR, 330), visit(mei, T + 2 * HOUR, 480), visit(me, since, 0)];
    const text = backText(week, visits, "me", since, since + 26 * HOUR);
    expect(text).toBe("Since you were here yesterday, Ana and Ravi came by and voting opened.");
  });
  it("says nothing when nothing happened", () => {
    expect(backText(p, [visit(me, T, 0)], "me", T + 60_000, T + 30 * 60_000)).toBeNull();
  });
  it("says it wrapped up rather than that wrapping up started", () => {
    const text = backText(p, [], "me", T + 60_000, end(p, 3) + HOUR);
    expect(text).toMatch(/it wrapped up\.$/);
    expect(text).not.toMatch(/wrapping up started/);
  });
  it("shows the newest notes others left since the plan began", () => {
    const visits = [visit(ana, T + 3 * HOUR, 0, "Second lane needs love"), visit(ravi, T - DAY, 0, "Old note"), visit(me, T + 4 * HOUR, 0, "Mine")];
    expect(notesFor(visits, "me", p).map((n) => n.text)).toEqual(["Second lane needs love"]);
  });
  it("writes time ago plainly", () => {
    expect(agoText(30_000)).toBe("just now");
    expect(agoText(3 * HOUR)).toBe("3 hours ago");
    expect(agoText(30 * HOUR)).toBe("yesterday");
  });
});

describe("the votes, held by the plan", () => {
  const p = newPlan(3, me, T);
  it("holds voting until the Vote part, and hides the counts until wrapping up", () => {
    const before = voteGate(p, T + HOUR);
    expect(before?.veil).toBe(true);
    expect(before?.hold).toMatch(/^Voting opens .+\.$/);
    expect(voteGate(p, end(p, 1))).toEqual({ veil: true });
    expect(voteGate(p, end(p, 2))).toBeNull();
    expect(voteGate(p, end(p, 3) + HOUR)).toBeNull();
    expect(voteGate(null, T)).toBeNull();
  });
  it("tells a change only when the gate says something else", () => {
    expect(sameGate({ veil: true }, { veil: true })).toBe(true);
    expect(sameGate({ veil: true, hold: "a" }, { veil: true, hold: "b" })).toBe(false);
    expect(sameGate(null, null)).toBe(true);
    expect(sameGate(null, { veil: true })).toBe(false);
  });
});

describe("the plan on the list of sessions", () => {
  const store = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage ??= {
    getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); }, removeItem: (k: string) => { store.delete(k); },
  };
  afterEach(() => { localStorage.removeItem(PLANS_KEY); });
  it("remembers a plan, forgets it when it stops, and rebuilds it for the list", () => {
    const p = newPlan(3, me, T);
    rememberPlan("s1", p);
    expect(rememberedPlan("s1")).toEqual({ starts: p.starts, parts: p.parts });
    rememberPlan("s1", null);
    expect(rememberedPlan("s1")).toBeNull();
  });
  it("keeps only the most recent ones and refuses what is not a plan", () => {
    for (let i = 0; i < 85; i++) rememberPlan(`s${i}`, newPlan(1, me, T + i));
    expect(rememberedPlan("s0")).toBeNull();
    expect(rememberedPlan("s84")).not.toBeNull();
    localStorage.setItem(PLANS_KEY, JSON.stringify({ bad: [1, 2] }));
    expect(rememberedPlan("bad")).toBeNull();
  });
  it("says the part that is on and what comes next", () => {
    const p = newPlan(3, me, T);
    expect(upcomingText(p, T + HOUR).now).toBe("Add cards");
    expect(upcomingText(p, T + HOUR).next).toMatch(/^Sorting opens /);
    expect(upcomingText(p, end(p, 2)).next).toMatch(/^Ends /);
    expect(upcomingText(p, end(p, 3))).toEqual({ now: "Wrapped up", next: "" });
  });
});
