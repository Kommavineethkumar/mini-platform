import { describe, expect, it } from "vitest";
import { fitTogetherState, parseTogetherState } from "@mini/sdk";
import {
  claimLine, claimsLine, creditFor, CREDITS_KEPT, cutShort, projectForSession, projectForTurn, PUBLISH_GAP_MS, publishGate, readTogether, readTogetherCredits, SESSIONS_KEPT, STILL_MS,
  togetherAsk, togetherOn, togetherPhase, togetherState, withBeat, withCredit, withEnd, withProject, withTurn, type TogetherRun,
} from "../src/core/together";
import { readSteps } from "../src/core/planSteps";
import type { Tracked } from "../src/core/watchWork";

const TURN = "abcDEF2345ghjk67";
const PLAN = '@@STEPS {"name":"Packing list","steps":["Lay out the list","Add a checkbox per item","Save between visits"]}';
const claim = (over: Partial<Tracked> & Pick<Tracked, "hints">): Tracked => ({ id: "1.0", search: "", state: "writing", left: false, ...over });
const part = (texts: string[], search = "") => claim({ search, hints: { scope: "part", ids: [], selectors: [], texts } });

describe("togetherOn", () => {
  it("is on only for true", () => {
    expect(togetherOn({ labsTogether: true })).toBe(true);
    expect(togetherOn({ labsTogether: "true" })).toBe(false);
    expect(togetherOn({})).toBe(false);
    expect(togetherOn(null)).toBe(false);
  });
});

describe("claimLine", () => {
  it("names a part by its kind and words, from the edit's own markup", () => {
    expect(claimLine(part(["Habits"], "<h1>Habits</h1>"))).toBe("Changing the heading “Habits”");
    expect(claimLine(part(["Add"], '<button id="add">Add</button>'))).toBe("Changing the button “Add”");
    expect(claimLine(part(["Habits"], "Habits"))).toBe("Changing “Habits”");
  });
  it("says the look, how it works and a full rewrite in plain words", () => {
    expect(claimLine(claim({ hints: { scope: "look", ids: [], selectors: [], texts: [] } }))).toBe("Changing the look of the whole app");
    expect(claimLine(claim({ hints: { scope: "how", ids: [], selectors: [], texts: [] } }))).toBe("Changing how it works");
    expect(claimLine(claim({ hints: { scope: "all", ids: [], selectors: [], texts: [] } }))).toBe("Writing the app again");
  });
  it("never says ids or selectors, and says nothing of an edit the person left", () => {
    expect(claimLine(claim({ search: ".row {", hints: { scope: "part", ids: ["list"], selectors: [".row"], texts: [] } }))).toBeUndefined();
    expect(claimLine({ ...part(["Add"], "<button>Add</button>"), left: true })).toBeUndefined();
  });
  it("takes the edit still being written, else the newest with words", () => {
    const a = { ...part(["Old"], "<h2>Old</h2>"), id: "1.0", state: "written" as const };
    const b = { ...part(["New"], "<h2>New</h2>"), id: "1.1", state: "writing" as const };
    const c = { ...part([], ".x{"), id: "1.2", state: "written" as const };
    expect(claimsLine([a, b, c])).toBe("Changing the heading “New”");
    expect(claimsLine([a, c])).toBe("Changing the heading “Old”");
    expect(claimsLine([])).toBeUndefined();
  });
});

describe("togetherPhase", () => {
  it("writes until the engine tries the result, then checks; an end is the phase", () => {
    expect(togetherPhase({})).toBe("writing");
    expect(togetherPhase({ step: "reading" })).toBe("writing");
    expect(togetherPhase({ step: "writing" })).toBe("writing");
    expect(togetherPhase({ step: "checking" })).toBe("checking");
    expect(togetherPhase({ step: "fixing" })).toBe("checking");
    expect(togetherPhase({ step: "checking", end: "done" })).toBe("done");
    expect(togetherPhase({ end: "stopped" })).toBe("stopped");
  });
});

describe("togetherState", () => {
  const run = (over: Partial<TogetherRun> = {}): TogetherRun => ({ turn: TURN, fresh: true, ...over });

  it("is idle with no session turn, or with another app on screen", () => {
    expect(togetherState(null, true, 5)).toEqual({ phase: "idle", at: 5 });
    expect(togetherState(run({ app: "Packing list", screen: [{ k: "heading", t: "Packing list" }] }), false, 5)).toEqual({ phase: "idle", at: 5 });
  });

  it("shows the three steps a build has always shown until the plan comes", () => {
    expect(togetherState(run({ step: "reading" }), true, 1)).toEqual({
      phase: "writing", turn: TURN, at: 1, steps: ["Read your request", "Write the app", "Try it out"], step: 0, doing: "Reading the ask",
    });
    expect(togetherState(run({ step: "writing" }), true, 1)).toMatchObject({ step: 1, doing: "Writing the app" });
    expect(togetherState(run({ step: "writing", fresh: false }), true, 1)).toMatchObject({ doing: "Writing the change" });
  });

  it("follows the model's own plan and markers: -1 before the first, then the marked step", () => {
    const before = togetherState(run({ step: "writing", read: readSteps(`${PLAN}\n`) }), true, 1);
    expect(before).toMatchObject({ steps: ["Lay out the list", "Add a checkbox per item", "Save between visits"], step: -1, doing: "Writing the app" });
    const second = togetherState(run({ step: "writing", read: readSteps(`${PLAN}\n@@STEP 1\n<h1>x</h1>\n@@STEP 2\n`) }), true, 1);
    expect(second).toMatchObject({ step: 1, doing: "Add a checkbox per item" });
  });

  it("prefers what the edit is changing over the step's name", () => {
    const s = togetherState(run({ step: "writing", fresh: false, read: readSteps(`${PLAN}\n@@STEP 1\n`), claims: [part(["Habits"], "<h1>Habits</h1>")] }), true, 1);
    expect(s.doing).toBe("Changing the heading “Habits”");
  });

  it("counts every planned step written once Builder tries it out, and when done", () => {
    const read = readSteps(`${PLAN}\n@@STEP 1\n`);
    expect(togetherState(run({ step: "checking", read }), true, 1)).toMatchObject({ phase: "checking", step: 2, doing: "Trying it out" });
    expect(togetherState(run({ step: "fixing", read }), true, 1)).toMatchObject({ phase: "checking", doing: "Fixing a problem it found" });
    const done = togetherState(run({ step: "checking", read, end: "done", app: "Packing list" }), true, 1);
    expect(done).toMatchObject({ phase: "done", step: 2, app: "Packing list" });
    expect(done.doing).toBeUndefined();
    expect(togetherState(run({ step: "checking", end: "done" }), true, 1)).toMatchObject({ steps: ["Read your request", "Write the app", "Try it out"], step: 2 });
  });

  it("keeps where a stopped or failed turn was, with no line of what it is doing", () => {
    const s = togetherState(run({ step: "writing", read: readSteps(`${PLAN}\n@@STEP 2\n`), end: "stopped" }), true, 1);
    expect(s).toMatchObject({ phase: "stopped", step: 1 });
    expect(s.doing).toBeUndefined();
  });

  it("sends the screen and the name, and nothing else, which the link reads back as it was", () => {
    const screen = [{ k: "heading" as const, t: "Packing list" }, { k: "button" as const, t: "Add item" }];
    const s = togetherState(run({ step: "checking", app: "Packing list", screen, claims: [part(["x"], "<p>x</p>")] }), true, 9);
    expect(Object.keys(s).sort()).toEqual(["app", "at", "doing", "phase", "screen", "step", "steps", "turn"]);
    const fitted = fitTogetherState(s);
    expect(parseTogetherState(fitted)).toEqual(fitted);
    expect(fitted.screen).toEqual(screen);
  });
});

describe("togetherAsk", () => {
  it("says where the ask came from on its own line", () => {
    expect(togetherAsk({ ask: "A packing list", session: "Spring launch", by: "Ana" })).toBe("From Spring launch · Ana\n\nA packing list");
    expect(togetherAsk({ ask: "A packing list", session: "", by: "Ana" })).toBe("From Ana\n\nA packing list");
    expect(togetherAsk({ ask: "A packing list", session: " ", by: "" })).toBe("From a session in Creative\n\nA packing list");
  });
});

describe("publishGate", () => {
  function clock() {
    let t = 1000;
    const timers: { at: number; f: () => void; id: number }[] = [];
    let n = 0;
    return {
      now: () => t,
      later: (f: () => void, ms: number) => { const id = ++n; timers.push({ at: t + ms, f, id }); return id; },
      cancel: (h: unknown) => { const i = timers.findIndex((x) => x.id === h); if (i >= 0) timers.splice(i, 1); },
      tick(ms: number) {
        t += ms;
        for (const x of timers.filter((x) => x.at <= t)) { timers.splice(timers.indexOf(x), 1); x.f(); }
      },
      pending: () => timers.length,
    };
  }
  const st = (phase: "writing" | "checking" | "done", doing?: string) => ({ phase, turn: TURN, at: 0, ...(doing ? { doing } : {}) });

  it("sends a new phase at once and at most one state per gap within a phase, the newest", () => {
    const c = clock();
    const sent: unknown[] = [];
    const g = publishGate((s) => sent.push(s), c);
    g.push(st("writing", "a"));
    g.push(st("writing", "b"));
    g.push(st("writing", "c"));
    expect(sent).toEqual([st("writing", "a")]);
    c.tick(PUBLISH_GAP_MS);
    expect(sent).toEqual([st("writing", "a"), st("writing", "c")]);
    g.push(st("writing", "d"));
    g.push(st("checking"));
    expect(sent.at(-1)).toEqual(st("checking"));
    expect(c.pending()).toBe(0);
    g.push(st("done"));
    expect(sent.at(-1)).toEqual(st("done"));
    expect(sent).toHaveLength(4);
  });

  it("does not send a state that says the same as the last one, and drops what waits on close", () => {
    const c = clock();
    const sent: unknown[] = [];
    const g = publishGate((s) => sent.push(s), c);
    g.push(st("writing", "a"));
    c.tick(PUBLISH_GAP_MS * 2);
    g.push({ ...st("writing", "a"), at: 99 });
    expect(sent).toHaveLength(1);
    g.push(st("writing", "b"));
    expect(sent).toHaveLength(2);
    g.push(st("writing", "c"));
    g.close();
    c.tick(PUBLISH_GAP_MS);
    expect(sent).toHaveLength(2);
  });
});

describe("which app each session builds", () => {
  const T1 = "turnAAAA2222bbbb", T2 = "turnCCCC3333dddd";
  const empty = readTogether(null);
  const built = (session: string, turn: string, project: string, at: number, k = empty) => withEnd(withProject(withTurn(k, { session, turn, at }), turn, project), turn, "done");
  const two = built("Autumn", T2, "p_two", 20, built("Spring", T1, "p_one", 10));

  it("keeps each session's own app, and never hands one session's app to another", () => {
    expect(projectForSession(two, " Spring ")).toBe("p_one");
    expect(projectForSession(two, "Autumn")).toBe("p_two");
    expect(projectForSession(two, "Winter")).toBeNull();
    expect(projectForSession(empty, "Spring")).toBeNull();
  });

  it("credits the app of the turn that is named, also after a later turn was stopped", () => {
    const later = withEnd(withTurn(two, { session: "Spring", turn: "turnEEEE4444ffff", project: "p_one", at: 30 }), "turnEEEE4444ffff", "stopped");
    expect(projectForTurn(later, T1)).toBe("p_one");
    expect(projectForTurn(later, T2)).toBe("p_two");
    expect(projectForTurn(later, "turnZZZZ9999zzzz")).toBeNull();
  });

  it("reads what an older Builder kept, and leaves it what it reads", () => {
    const old = readTogether({ v: 1, project: "p_abc123" });
    expect(projectForSession(old, "Any")).toBe("p_abc123");
    expect(projectForTurn(old, T1)).toBe("p_abc123");
    expect(two).toMatchObject({ v: 1, project: "p_two" });
  });

  it("leaves out what can't be trusted, and the oldest past the limit", () => {
    for (const bad of [{ v: 2, project: "p" }, { v: 1, project: "../x" }, { v: 1, project: 3 }, ["p"], "p", { v: 1, sessions: [{ session: "A", turn: "no", at: 1 }, null, 3] }]) expect(readTogether(bad)).toEqual({ v: 1, sessions: [] });
    const many = Array.from({ length: 20 }, (_, i) => i).reduce((k, i) => withTurn(k, { session: `S${i}`, turn: T1, at: i }), empty);
    expect(readTogether(JSON.parse(JSON.stringify(many))).sessions.map((s) => s.session)).toEqual(Array.from({ length: SESSIONS_KEPT }, (_, i) => `S${19 - i}`));
  });

  it("finds the turn that was going when Builder went away, once nobody says it is still going", () => {
    const going = withTurn(two, { session: "Spring", turn: "turnEEEE4444ffff", project: "p_one", at: 1_000 });
    expect(cutShort(going, 2_000)).toEqual({ waitMs: STILL_MS - 1_000 });
    expect(cutShort(withBeat(going, "turnEEEE4444ffff", 9_000), 1_000 + STILL_MS)).toEqual({ waitMs: 8_000 });
    expect(cutShort(going, 1_000 + STILL_MS)).toEqual({ turn: "turnEEEE4444ffff" });
    expect(cutShort(two, 1e9)).toEqual({});
    expect(cutShort(empty, 1)).toEqual({});
  });
});

describe("a turn that waits for a yes", () => {
  it("says so instead of a step that does not move", () => {
    const r: TogetherRun = { turn: "turnAAAA2222bbbb", fresh: false, step: "writing", waiting: true };
    expect(togetherState(r, true, 1).doing).toBe("Waiting for a yes in Builder");
    expect(togetherState({ ...r, waiting: false }, true, 1).doing).toBe("Writing the change");
    expect(togetherState({ ...r, end: "done" }, true, 1).doing).toBeUndefined();
  });
});

describe("made together: the kept credits", () => {
  const credit = { turn: TURN, names: ["Ana", "Kenji", "Jun"] };
  it("keeps each app's credit, a later one replacing the earlier, and reads it back", () => {
    let kept = withCredit(null, "p_one", credit, 10);
    expect(kept).toEqual({ v: 1, apps: { p_one: { turn: TURN, names: ["Ana", "Kenji", "Jun"], at: 10 } } });
    kept = withCredit(kept, "p_two", { turn: TURN, names: ["Mia"] }, 20);
    kept = withCredit(kept, "p_one", { turn: TURN, names: ["Ana", "Leo"] }, 30);
    expect(creditFor(kept, "p_one")).toEqual(["Ana", "Leo"]);
    expect(creditFor(kept, "p_two")).toEqual(["Mia"]);
    expect(creditFor(kept, "p_three")).toBeNull();
    expect(creditFor(kept, null)).toBeNull();
  });
  it("leaves out what cannot be trusted, and keeps at most 40 apps, the newest", () => {
    const stored = { v: 1, apps: {
      p_ok: { ...credit, at: 1 }, "../x": { ...credit, at: 1 }, p_extra: { ...credit, at: 1, code: "<b>" }, p_names: { turn: TURN, names: ["x".repeat(61)], at: 1 },
      p_at: { ...credit, at: -1 }, p_turn: { turn: "no", names: ["Ana"], at: 1 },
    } };
    expect(Object.keys(readTogetherCredits(stored))).toEqual(["p_ok"]);
    expect(readTogetherCredits({ v: 2, apps: { p_ok: { ...credit, at: 1 } } })).toEqual({});
    expect(readTogetherCredits("x")).toEqual({});
    let kept: unknown = null;
    for (let i = 0; i < 45; i++) kept = withCredit(kept, `p_${i}`, credit, i);
    const apps = readTogetherCredits(kept);
    expect(Object.keys(apps)).toHaveLength(CREDITS_KEPT);
    expect(apps.p_0).toBeUndefined();
    expect(apps.p_44).toBeDefined();
  });
});
