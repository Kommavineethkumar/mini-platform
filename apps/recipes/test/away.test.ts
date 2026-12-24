// What ran by itself since the person last looked (src/away.ts) and when a routine tells them about a run (src/tellWhen.ts).
import { describe, expect, it } from "vitest";
import { checkWidgetData } from "@mini/sdk";
import { type AwayRow, awayOpen, awaySince, awayTimes, awayTitle, awayWords, changedWords, endOf, todayWords } from "../src/away";
import { KEY, MAX_HISTORY, type RunRecord } from "../src/core";
import { didOf } from "../src/runDid";
import { CHAT_BUSY, WHEN_NEEDED, tellAsked, tellAtFirst, tellChoices, tells } from "../src/tellWhen";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

const NOW = Date.UTC(2026, 11, 24, 18, 0), MIN = 60_000;
const made = (name: string, id = name) => ({ action: "notes.create.v1", label: "Save a note", status: "ok" as const, ms: 1, made: { name, open: { app: "dev.mini.notes", params: { noteId: id } } } });
let n = 0;
const run = (ago: number, o: Partial<RunRecord> = {}): RunRecord => ({ id: `run_${++n}`, recipeId: "r", at: NOW - ago * MIN, durationMs: 1000, via: "schedule", status: "ok", summary: "1/1 steps done", steps: [], ...o });
const bad = (ago: number, o: Partial<RunRecord> = {}) => run(ago, { status: "error", summary: "Failed: Folder not found", steps: [{ action: "files.list.v1", label: "Look", status: "error", error: "Folder not found: ~/Gone", ms: 1 }], ...o });
const routine = (label: string, history: RunRecord[], o = {}) => ({ id: label, label, enabled: true, history, ...o });
const ACTIONS = [
  { id: "notes.create.v1", appId: "dev.mini.notes", title: "Create a note", sideEffect: "local" as const },
  { id: "files.move.v1", appId: "dev.mini.files", title: "Move a file", sideEffect: "local" as const },
];
const did = (r: RunRecord) => didOf(r, ACTIONS, NOW);
const words = (row: AwayRow | undefined) => (row ? awayWords(row, did) : "");
const since = (rows: ReturnType<typeof routine>[], minutes = 60) => awaySince(rows, NOW - minutes * MIN);

describe("what ran by itself since", () => {
  it("is nothing on a quiet day: runs by hand, skipped ones and what was seen are no news", () => {
    expect(since([])).toBeNull();
    expect(since([routine("a", [run(5, { via: "manual" }), run(6, { status: "skipped" }), run(7, { status: "waiting" }), run(90)])])).toBeNull();
  });

  it("counts the scheduled runs and the ones something started, what needs a look first", () => {
    const a = since([routine("Log", [run(5), run(20)]), routine("Bookmarks", [run(2, { via: "manual", event: "browser.bookmarked" })]), routine("Tidy", [bad(30), run(40)])]);
    expect(a?.rows.map((r) => r.routine.label)).toEqual(["Tidy", "Bookmarks", "Log"]);
    expect(a && awayTitle(a, false)).toBe("Since you last looked: 5 runs, 1 needs a look");
    expect(a && awayTitle(a, true)).toBe("In the last day: 5 runs, 1 needs a look");
    expect(a?.upTo).toBe(NOW - 2 * MIN + 1000);
  });

  it("tells a run that was going on while the person looked, and only once", () => {
    const long = run(61, { durationMs: 5 * MIN });
    expect(since([routine("a", [long])])?.runs).toBe(1);
    expect(awaySince([routine("a", [long])], endOf(long))).toBeNull();
  });

  it("needs no look once a later run worked, by itself or by hand", () => {
    const own = since([routine("a", [run(5), bad(10)])]), hand = since([routine("a", [run(5, { via: "manual" }), bad(10)])]);
    expect([own?.look, hand?.look]).toEqual([0, 0]);
    expect(words(own?.rows[0])).toContain("One run did not finish, a later one did.");
  });

  it("says “at least” when every kept run is one of them", () => {
    const a = since([routine("a", Array.from({ length: MAX_HISTORY }, (_, i) => run(i + 1)))]);
    expect(a && awayTitle(a, false)).toBe(`Since you last looked: at least ${MAX_HISTORY} runs`);
    expect(a?.rows[0] && awayTimes(a.rows[0], "1 min ago")).toBe(`Ran at least ${MAX_HISTORY} times, last 1 min ago`);
  });
});

describe("a routine's line", () => {
  it("says what it did by name, a name once", () => {
    const a = since([routine("a", [run(1, { steps: [made("Standup")] }), run(2, { steps: [made("Standup")] }), run(3, { steps: [made("Plan")] })])]);
    expect(words(a?.rows[0])).toBe("Save a note: “Standup” and “Plan”.");
    const files = did(run(1, { steps: ["a.pdf", "b.pdf", "c.pdf", "d.pdf", "e.pdf"].map((x) => ({ ...made(x), action: "files.move.v1", label: "Move files" })) }))?.changed ?? [];
    expect(changedWords(files)).toBe("Move files: “a.pdf”, “b.pdf” and 3 more.");
  });

  it("says why it stopped in plain words, and that it is paused", () => {
    const a = since([routine("a", [bad(1)]), routine("b", [bad(2, { steps: [], error: "No installed app provides notes.append.v1." })], { enabled: false })]);
    expect(words(a?.rows[0])).toBe("Folder not found: ~/Gone.");
    expect(words(a?.rows[1])).toBe("Notes is turned off or not installed. It is paused now.");
  });

  it("says it plainly when nothing changed, or when it was taken back", () => {
    const one = (r: RunRecord) => words(since([routine("a", [r])])?.rows[0]);
    expect(one(run(1))).toBe("It worked. It changed nothing.");
    expect(one(run(1, { summary: "Nothing to do: the folder is empty" }))).toBe("Nothing to do: the folder is empty.");
    expect(one(run(1, { text: "Three things\nare due" }))).toBe("Three things are due.");
    expect(one(run(1, { steps: [made("Standup")], undone: { at: NOW, steps: [0] } }))).toBe("What it did was undone.");
    const row = since([routine("a", [run(1)])])?.rows[0];
    expect(row && awayWords(row, () => null)).toBe("It worked."); // the host's list is not known: nothing is claimed
  });

  it("opens the one thing there is, and nothing when there are two", () => {
    const changed = (...names: string[]) => did(run(1, { steps: names.map((x) => made(x)) }))?.changed ?? [];
    expect(awayOpen(changed("Standup", "Standup"))).toEqual({ name: "Standup", app: "dev.mini.notes", params: { noteId: "Standup" } });
    expect(awayOpen(changed("Standup", "Plan"))).toBeNull();
  });
});

describe("the widget's foot", () => {
  it("counts today's runs in the routine's own time, and is empty on a quiet day", () => {
    expect(todayWords([{ tzOffsetMinutes: 0, history: [run(5), run(60 * 20)] }], NOW)).toBe("1 run by itself today");
    expect(todayWords([{ tzOffsetMinutes: 330, history: [run(5), run(6), run(5, { via: "manual" })] }], NOW)).toBe("2 runs by themselves today");
    expect(todayWords([{ tzOffsetMinutes: 0 }], NOW)).toBe("");
  });
  it("reaches the widget, which stays one the host takes", async () => {
    const f = fakeCtx();
    f.store.set(`${KEY.routine}rt`, { id: "rt", recipeId: "daily-standup", label: "Morning", inputs: {}, schedule: { kind: "daily", at: "09:00" }, tzOffsetMinutes: 0, notify: "toast", allow: [], enabled: true, createdAt: 1, updatedAt: 1 });
    expect((await worker["recipes.widget.next.v1"]({}, f.ctx)).footer?.text).toBe("Open Recipes");
    f.store.set(`${KEY.history}rt`, [{ ...run(0), at: Date.now() }]);
    const w = await worker["recipes.widget.next.v1"]({}, f.ctx);
    expect(w.footer?.text).toBe("1 run by itself today");
    expect(checkWidgetData(w)).toBeNull();
  });
});

describe("when a routine tells the person", () => {
  it("a new one for an event speaks only when needed, unless the setting was changed", () => {
    expect([tellAtFirst(undefined, false), tellAtFirst("toast", false), tellAtFirst("toast", true), tellAtFirst("island", true), tellAtFirst("none", true)]).toEqual(["toast", "toast", WHEN_NEEDED, "island", "none"]);
    expect([tellAsked("toast", undefined, true), tellAsked("loud", undefined, true)]).toEqual(["toast", WHEN_NEEDED]);
  });
  it("offers the history alone only where it was chosen", () => {
    expect(tellChoices("toast", "toast").map((c) => c.value)).toEqual([WHEN_NEEDED, "toast", "island"]);
    expect(tellChoices("none", "toast").some((c) => c.value === "none")).toBe(true);
  });
  it("“only when it needs me” leaves out what finished, never what failed", () => {
    expect(tells(WHEN_NEEDED, run(1), true)).toBe(false);
    expect(tells(WHEN_NEEDED, bad(1), false)).toBe(true);
    expect(tells(WHEN_NEEDED, run(1), true, true)).toBe(true); // a watched page changed
    expect(tells(WHEN_NEEDED, run(1, { status: "skipped", summary: CHAT_BUSY }), false)).toBe(false);
    expect(tells(WHEN_NEEDED, run(1, { status: "skipped", summary: "It waits for your Start" }), false)).toBe(true);
    expect(tells("toast", run(1), true)).toBe(true);
    // Kept in the history: a failure is told all the same, by the host when it was on a schedule.
    expect([tells("none", run(1), true), tells("none", bad(1), false), tells("none", bad(1, { via: "manual", event: "browser.bookmarked" }), false)]).toEqual([false, false, true]);
  });

  it("the worker keeps quiet about a run that worked and tells one that failed", async () => {
    let fail = false;
    const f = fakeCtx({ actions: ACTIONS, invoke: () => { if (fail) throw new Error("The disk is full."); return { note: { id: "n1", title: "Log" } }; } });
    await worker["recipes.save.v1"]({ recipe: { id: "log", title: "Log", description: "", icon: "note", category: "notes", inputs: [], prompt: "", steps: [{ action: "notes.create.v1", label: "Save a note", input: { title: "Log" } }], actions: ["notes.create.v1"], apps: [], mode: "ask" } }, f.ctx);
    const { routine: r } = await worker["recipes.routine.create.v1"]({ recipeId: "log", triggerOnEvent: "focus.session.ended" }, f.ctx);
    expect(r.notify).toBe(WHEN_NEEDED);
    expect((await worker["recipes.routine.create.v1"]({ recipeId: "log", daily: "09:00" }, f.ctx)).routine.notify).toBe("toast");
    const toasts = () => f.caps.filter((c) => c.capability === "notify" && c.op === "toast").map((c) => c.args.text);
    expect((await worker["recipes.routine.fire.v1"]({ routineId: r.id }, f.ctx)).status).toBe("ok");
    expect(toasts()).toEqual([]);
    fail = true;
    await Promise.resolve(worker["recipes.routine.fire.v1"]({ routineId: r.id }, f.ctx)).catch(() => undefined);
    expect(toasts()).toEqual(["Log did not finish: The disk is full."]);
  });
});
