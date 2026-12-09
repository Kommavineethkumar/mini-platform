// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import {
  DAY_STARTS, DEFAULT_ANSWERS, LEASHES, cleanAnswers, keptChoices, leashFor, makeFirstRoom, neverWider, panesText, parsePending, planFifteen, quietSeason, quietSlot,
  roomSavedLayout, secondsText, stricterInteraction, stricterMode, type AgentModeValue, type InteractionValue, type PlanContext,
} from "./fifteen";
import { DAY_MIN, scheduledAt, slotText } from "./seasons";

const NAMES: Record<string, string> = { "dev.mini.editor": "Editor", "dev.mini.terminal": "Terminal", "dev.mini.notes": "Notes", "dev.mini.browser": "Browser", "dev.mini.teamboard": "Team Board", "dev.mini.dashboard": "Dashboard" };
const clock = (m: number) => `${Math.floor(m / 60) % 24}:${String(m % 60).padStart(2, "0")}`;
const ctxOf = (o: Partial<PlanContext["current"]> = {}, have: string[] = Object.keys(NAMES)): PlanContext => ({
  available: (id) => have.includes(id),
  appName: (id) => NAMES[id] ?? id,
  clock,
  current: { mode: "ask", interaction: "act", startPage: "app:dev.mini.dashboard", startLocked: false, seasonsOn: false, ...o },
});

describe("the starting leash is never looser than today", () => {
  const modes: AgentModeValue[] = ["ask", "full", "read"];
  const inters: InteractionValue[] = ["act", "plan", "review"];
  it("never gives full, and never a mode wider than the one set now, for any answer", () => {
    for (const ans of LEASHES.map((l) => l.value)) for (const mode of modes) for (const interaction of inters) {
      const p = leashFor(ans, { mode, interaction });
      expect(p.mode).not.toBe("full");
      expect(neverWider(p, { mode, interaction })).toBe(true);
    }
  });
  it("keeps Ask for 'ask me' (Mini's default) and tightens a wider mode to Ask", () => {
    expect(leashFor("ask", { mode: "ask", interaction: "act" })).toEqual({ mode: "ask", interaction: null });
    expect(leashFor("ask", { mode: "full", interaction: "act" })).toEqual({ mode: "ask", interaction: null });
  });
  it("keeps a stricter Read that is already set", () => {
    expect(leashFor("ask", { mode: "read", interaction: "act" }).mode).toBe("read");
    expect(leashFor("plan", { mode: "read", interaction: "act" }).mode).toBe("read");
  });
  it("starts the composer in Plan only when that is stricter than now", () => {
    expect(leashFor("plan", { mode: "ask", interaction: "act" })).toEqual({ mode: "ask", interaction: "plan" });
    expect(leashFor("plan", { mode: "ask", interaction: "review" })).toEqual({ mode: "ask", interaction: null });
    expect(leashFor("read", { mode: "ask", interaction: "act" })).toEqual({ mode: "read", interaction: null });
  });
  it("orders the modes from widest to strictest", () => {
    expect(stricterMode("full", "ask")).toBe("ask");
    expect(stricterMode("read", "ask")).toBe("read");
    expect(stricterInteraction("act", "plan")).toBe("plan");
    expect(stricterInteraction("review", "plan")).toBe("review");
  });
  it("the guard refuses anything wider", () => {
    expect(neverWider({ mode: "full", interaction: null }, { mode: "full", interaction: "act" })).toBe(false);
    expect(neverWider({ mode: "ask", interaction: null }, { mode: "read", interaction: "act" })).toBe(false);
    expect(neverWider({ mode: "ask", interaction: "act" }, { mode: "ask", interaction: "plan" })).toBe(false);
  });
});

describe("the first room", () => {
  it("puts Editor and Terminal side by side for shipping software, Editor wider, at the top of Rooms", () => {
    const r = makeFirstRoom("ship", ctxOf().available, { id: "rm_abcdefgh", now: 5 })!;
    expect(r).toMatchObject({ name: "Shipping", pinned: true, order: 0, focus: "c0", zoom: null, members: [] });
    expect(r.layout).toMatchObject({ kind: "bundle", mode: 2, panes: [{ col: 0, appId: "dev.mini.editor", viewId: "main" }, { col: 1, appId: "dev.mini.terminal", viewId: "main" }] });
    expect(r.layout.weights.reduce((a, b) => a + b, 0)).toBeCloseTo(2);
    expect(r.layout.weights[0]!).toBeGreaterThan(r.layout.weights[1]!);
  });
  it("leaves out an app that is not here, and makes no room when none of its apps are", () => {
    expect(makeFirstRoom("ship", (id) => id === "dev.mini.terminal", { id: "rm_x", now: 1 })!.layout.panes).toEqual([{ col: 0, appId: "dev.mini.terminal", viewId: "main" }]);
    expect(makeFirstRoom("ship", () => false, { id: "rm_x", now: 1 })).toBeNull();
  });
  it("says the arrangement in words", () => {
    const n = (id: string) => NAMES[id]!;
    expect(panesText([{ appId: "dev.mini.editor", weight: 2 }, { appId: "dev.mini.terminal", weight: 1 }], n)).toBe("Editor and Terminal side by side, Editor wider");
    expect(panesText([{ appId: "dev.mini.notes", weight: 1 }, { appId: "dev.mini.browser", weight: 1 }], n)).toBe("Notes and Browser side by side at equal width");
    expect(panesText([{ appId: "dev.mini.browser", weight: 1 }], n)).toBe("Browser alone");
  });
  it("normalises one pane to the whole width", () => {
    expect(roomSavedLayout("x", "X", [{ appId: "a", weight: 3 }], 0)).toMatchObject({ mode: 1, weights: [1] });
  });
});

describe("quiet hours", () => {
  it("run from thirteen hours after the day starts until it starts again, every day, past midnight", () => {
    expect(quietSlot(9 * 60)).toEqual({ days: [0, 1, 2, 3, 4, 5, 6], from: 22 * 60, to: 9 * 60 });
    expect(quietSlot(11 * 60)).toEqual({ days: [0, 1, 2, 3, 4, 5, 6], from: 0, to: 11 * 60 });
    expect(quietSlot(5 * 60).from).toBe(18 * 60);
  });
  it("are a season with Do Not Disturb and nothing else, which Seasons schedules", () => {
    const s = quietSeason(9 * 60, { id: "ss_quiet001", workspace: "local:ws_1" });
    expect(s).toMatchObject({ name: "Quiet hours", quiet: true, room: null, pins: null, start: null });
    expect(slotText(s.slots[0]!, clock)).toBe("every day 22:00 to 9:00");
    const night = new Date(2026, 11, 9, 23, 30).getTime(), morning = new Date(2026, 11, 10, 8, 59).getTime(), day = new Date(2026, 11, 10, 9, 0).getTime();
    expect(scheduledAt([s], night)?.season.id).toBe("ss_quiet001");
    expect(scheduledAt([s], morning)?.season.id).toBe("ss_quiet001");
    expect(scheduledAt([s], day)).toBeNull();
    expect(DAY_MIN).toBe(1440);
  });
});

describe("the plan", () => {
  it("turns the sentence into four plain choices, in order", () => {
    const plan = planFifteen({ purpose: "ship", leash: "plan", dayStart: 8 * 60 }, ctxOf());
    expect(plan.map((c) => c.id)).toEqual(["room", "start", "quiet", "leash"]);
    expect(plan[0]!.sentence).toBe("Your first room, Shipping: Editor and Terminal side by side, Editor wider. It sits at the top of Rooms.");
    expect(plan[1]!.sentence).toBe("Mini opens where you left off, so Shipping is there each time it starts.");
    expect(plan[2]!.sentence).toBe("Quiet hours: Do Not Disturb from 21:00 until your day starts at 8:00, every day. Mini asks before it turns it on. This turns on Seasons in Labs.");
    expect(plan[3]!.sentence).toContain("writes a plan for you to approve");
    expect(plan[3]!.sentence).toContain("Mini's default; nothing gets more room");
  });
  it("opens the Dashboard for running a team, and says when that is already so", () => {
    const plan = planFifteen({ ...DEFAULT_ANSWERS, purpose: "team" }, ctxOf());
    expect(plan.find((c) => c.id === "start")).toMatchObject({ value: "app:dev.mini.dashboard", sentence: "Mini opens your Dashboard when it starts, as it does now." });
  });
  it("leaves out the start page when the organisation fixed it, and the room when no app can open", () => {
    expect(planFifteen(DEFAULT_ANSWERS, ctxOf({ startLocked: true })).map((c) => c.id)).toEqual(["room", "quiet", "leash"]);
    expect(planFifteen({ ...DEFAULT_ANSWERS, purpose: "team" }, ctxOf({}, [])).map((c) => c.id)).toEqual(["quiet", "leash"]);
  });
  it("does not mention turning on Seasons when it is on", () => {
    expect(planFifteen(DEFAULT_ANSWERS, ctxOf({ seasonsOn: true })).find((c) => c.id === "quiet")!.sentence).not.toContain("Labs");
  });
  it("says so when a stricter mode set now is kept", () => {
    expect(planFifteen(DEFAULT_ANSWERS, ctxOf({ mode: "read" })).find((c) => c.id === "leash")!.sentence).toContain("stays read-only");
  });
  it("keeps only what was not undone", () => {
    const plan = planFifteen(DEFAULT_ANSWERS, ctxOf());
    expect(keptChoices(plan, new Set(["quiet", "room"])).map((c) => c.id)).toEqual(["start", "leash"]);
  });
});

describe("answers and the pending plan", () => {
  it("reads malformed answers as the defaults", () => {
    expect(cleanAnswers(null)).toEqual(DEFAULT_ANSWERS);
    expect(cleanAnswers({ purpose: "fly", leash: "full", dayStart: 61 })).toEqual(DEFAULT_ANSWERS);
    expect(cleanAnswers({ purpose: "write", leash: "read", dayStart: DAY_STARTS[0] })).toEqual({ purpose: "write", leash: "read", dayStart: 300 });
  });
  it("never reads a wider leash out of storage", () => {
    expect(parsePending(JSON.stringify({ v: 1, answers: { leash: "full" }, undone: [], startedAt: 1, savedAt: 2 }))!.answers.leash).toBe("ask");
  });
  it("drops what is malformed", () => {
    expect(parsePending("nope")).toBeNull();
    expect(parsePending({ v: 2, savedAt: 1 })).toBeNull();
    expect(parsePending({ v: 1, answers: {}, undone: ["room", "x", "room"], startedAt: 9, savedAt: 5 })).toEqual({ v: 1, answers: DEFAULT_ANSWERS, undone: ["room"], startedAt: 5, savedAt: 5 });
  });
  it("says the seconds", () => {
    expect(secondsText(400)).toBe("1 second");
    expect(secondsText(14_600)).toBe("15 seconds");
  });
});
