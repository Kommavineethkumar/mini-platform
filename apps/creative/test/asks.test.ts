// Open asks (Labs), the pure part: what an ask entry may hold, how the list is ordered, the words each person sees and what
// starting an ask writes.
import { describe, expect, it } from "vitest";
import {
  agoText, ASK_MAX, ASK_MS, askEntryProblem, askLane, asksLab, asksOf, HELP_KIND, inId, inText, LIVE_MS, namesText, newAsk, newAskId, standText,
  startPlan, startText, type Ask,
} from "../src/asks";
import { validItem } from "../src/model";

const NOW = 1_800_000_000_000;
const ana = { id: "ana", name: "Ana" };
const ravi = { id: "ravi", name: "Ravi" };
const lena = { id: "lena", name: "Lena" };
const A = newAskId("11111111-aaaa");
const B = newAskId("22222222-bbbb");
const ask = (over: Partial<Ask> = {}): Ask => ({ t: "ask", text: "Look over the onboarding checklist?", help: "look", by: ana, at: NOW - 60_000, ...over });
const first = <T,>(xs: readonly T[]): T => { const x = xs[0]; if (x === undefined) throw new Error("no ask"); return x; };
const helper = (a: string, by: { id: string; name: string }, at = NOW - 30_000) => ({ id: inId(a, by.id), value: { t: "in", ask: a, by, at } });

describe("ask entries", () => {
  it("takes a good ask and a good helper", () => {
    expect(askEntryProblem(A, ask())).toBeNull();
    expect(askEntryProblem(inId(A, "ravi"), { t: "in", ask: A, by: ravi, at: NOW })).toBeNull();
  });
  it("refuses unknown keys, bad kinds, long text and a helper kept under someone else", () => {
    expect(askEntryProblem(A, { ...ask(), extra: 1 })).not.toBeNull();
    expect(askEntryProblem(A, ask({ help: "money" as never }))).not.toBeNull();
    expect(askEntryProblem(A, ask({ text: "x".repeat(ASK_MAX + 1) }))).not.toBeNull();
    expect(askEntryProblem(A, ask({ text: "   " }))).not.toBeNull();
    expect(askEntryProblem("x:1", ask())).not.toBeNull();
    expect(askEntryProblem(A, ask({ session: "Not An Id!" }))).not.toBeNull();
    expect(askEntryProblem(inId(A, "lena"), { t: "in", ask: A, by: ravi, at: NOW })).not.toBeNull();
    expect(askEntryProblem(A, { t: "card", text: "hi" })).not.toBeNull();
  });
  it("is off unless the Labs switch is on", () => {
    expect(asksLab({})).toBe(false);
    expect(asksLab({ labsAsks: "yes" })).toBe(false);
    expect(asksLab({ labsAsks: true })).toBe(true);
  });
});

describe("the list", () => {
  it("puts live asks first, then ready, then open, newest first; leaves out the asker as a helper", () => {
    const C = newAskId("33333333-cccc");
    const entries = [
      { id: A, value: ask({ at: NOW - 5_000 }) },
      { id: B, value: ask({ help: "build", at: NOW - 50_000 }) },
      helper(B, ravi),
      { id: C, value: ask({ at: NOW - 90_000, session: "s-1", title: "Look over", started: NOW - 10_000 }) },
      helper(A, ana),
      { id: "junk", value: { t: "ask" } },
    ];
    const views = asksOf(entries, ravi, NOW);
    expect(views.map((v) => [v.id, v.state])).toEqual([[C, "live"], [B, "ready"], [A, "open"]]);
    expect(views[2]?.helpers).toEqual([]);
    expect(views[1]?.imIn).toBe(true);
  });
  it("lets go of sorted asks, old ones and live ones that are long over", () => {
    const entries = [
      { id: A, value: ask({ sorted: NOW - 1 }) },
      { id: B, value: ask({ at: NOW - ASK_MS - 1 }) },
      { id: newAskId("33333333-cccc"), value: ask({ session: "s-1", started: NOW - LIVE_MS - 1 }) },
    ];
    expect(asksOf(entries, ravi, NOW)).toEqual([]);
  });
});

describe("words", () => {
  it("counts hands toward what the ask wants", () => {
    expect(inText({ helpers: [], want: 1 })).toBe("Waiting for someone");
    expect(inText({ helpers: [], want: 3 })).toBe("Waiting for people");
    expect(inText({ helpers: [ravi], want: 3 })).toBe("1 of 3 in");
    expect(inText({ helpers: [ravi, lena], want: 2 })).toBe("Ready: 2 in");
    expect(inText({ helpers: [ravi, lena, ana], want: 2 })).toBe("3 in");
  });
  it("says where an ask stands for the asker, a helper and anyone else", () => {
    const entries = [{ id: A, value: ask() }, helper(A, ravi), helper(A, lena, NOW - 10_000)];
    expect(standText(first(asksOf(entries, ana, NOW)))).toBe("Ravi and Lena are in");
    expect(standText(first(asksOf(entries, ravi, NOW)))).toBe("You're in with 1 more");
    const live = [{ id: A, value: ask({ session: "s-1", started: NOW }) }, helper(A, ravi)];
    expect(standText(first(asksOf(live, ravi, NOW)))).toBe("Ana started it with you");
    expect(standText(first(asksOf(live, lena, NOW)))).toBe("Ana started it");
    expect(standText(first(asksOf(live, ana, NOW)))).toBe("Started with Ravi");
  });
  it("names people and times plainly", () => {
    expect(namesText([ravi, lena, ana])).toBe("Ravi, Lena and Ana");
    expect(agoText(NOW - 5 * 60_000, NOW)).toBe("5 min ago");
    expect(agoText(NOW - 26 * 60 * 60_000, NOW)).toBe("Yesterday");
    expect(startText({ helpers: [] })).toBe("Start now");
    expect(startText({ helpers: [ravi] })).toBe("Start with Ravi");
    expect(startText({ helpers: [ravi, lena] })).toBe("Start with 2");
  });
});

describe("posting and starting", () => {
  it("makes a one-line ask, or nothing from blank words", () => {
    expect(newAsk("  Help me\n name   this  ", "ideas", ana, NOW)).toEqual({ t: "ask", text: "Help me name this", help: "ideas", by: ana, at: NOW });
    expect(newAsk("   ", "ideas", ana, NOW)).toBeNull();
  });
  it("starts a session of the ask's kind with the ask as its first question", () => {
    const plan = startPlan(ask(), ana, NOW, 0.5);
    expect(plan.info).toEqual({ title: "Look over the onboarding checklist?", kind: HELP_KIND.look, by: ana, at: NOW });
    expect(plan.card).toMatchObject({ t: "card", lane: "question", label: "question", by: ana, text: ask().text });
    expect(validItem("c1", plan.card)).toBeNull();
    expect(plan.ask).toMatchObject({ session: plan.session, started: NOW, sorted: null });
    expect(askEntryProblem(A, plan.ask)).toBeNull();
    expect(askLane("brainstorm")).toBe("ideas");
  });
});
