// The ready-made recipes of src/ready/work.ts: each is a sound recipe of real actions with inputs they take, runs with nothing
// but its steps, is quiet when there is nothing, and does without an app it may do without.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { type Recipe, type RunOutput, BUILTIN, OWN_ACTIONS, resolveInputs, validateRecipe } from "../src/core";
import { practise } from "../src/practice";
import { previewLine } from "../src/previewWords";
import { WORK } from "../src/ready/work";
import { pathProblem, pathsIn } from "../src/stepWords";
import { doesWithout } from "../src/stepFail";
import { planSteps } from "../src/barPreview";
import { parseRecipeNote, recipeNoteText } from "@mini/sdk/runs";
import { answersToKeep } from "../src/lastAnswers";
import { makeRecipeFile, readRecipeFile } from "../src/recipeFile";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

interface Listed { id: string; appId: string; sideEffect: "none" | "local" | "external" | "destructive"; input: { properties?: Record<string, { type?: unknown; enum?: unknown[] }>; required?: string[] } }
const APPS = join(__dirname, "../..");
const ALL: Listed[] = readdirSync(APPS).flatMap((d) => {
  const f = join(APPS, d, "manifest.json");
  if (!existsSync(f)) return [];
  const m = JSON.parse(readFileSync(f, "utf8")) as { id: string; actions?: Omit<Listed, "appId">[] };
  return (m.actions ?? []).map((a) => ({ ...a, appId: m.id }));
});
const find = (id: string) => ALL.find((a) => a.id === id);
const must = <T>(v: T | undefined | null): T => { if (v === undefined || v === null) throw new Error("missing"); return v; };
const by = (id: string): Recipe => must(BUILTIN.find((r) => r.id === id));
const MINE = [...WORK, by("watch-page")];

/** What each app answers on a week with something in it, and on one with nothing. */
const FULL: Record<string, unknown> = {
  "schedule.events.list.v1": { events: [{ title: "Design review", start: "2020-01-01T10:00", end: "2020-01-01T11:00" }], count: 1, text: "x" },
  "focus.session.digest.v1": { totals: { completed: 2, focusedMinutes: 75 }, days: [], text: "1 h 15 min of focus in the last 7 days, in 2 blocks." },
  "notes.todos.ticked.v1": { todos: [{ text: "Pay rent", note: "Home" }], more: false },
  "notes.todos.dated.v1": { todos: [{ text: "Call Sam", note: "Home", due: "2026-12-24" }], more: false },
  "teamboard.report.v1": { done: [{ title: "Ship it" }], overdue: [{ title: "Old one", due: "2026-12-20" }], soon: [], stuck: [], counts: { open: 1 }, count: 2, text: "Done in the last 7 days\n- Ship it" },
  "browser.tabs.export.v1": { count: 1, text: "- [A](https://a.example)" },
  "browser.bookmarks.list.v1": { count: 1, text: "- [B](https://b.example)", bookmarks: [] },
  "browser.history.search.v1": { count: 1, text: "- [C](https://c.example)", entries: [] },
  "platform.git.log.v1": { count: 1, text: "Thu 24 Dec\n- Fix it", commits: [] },
  "browser.navigate.v1": { tabId: "t1" },
  "browser.page.compare.v1": { baseline: false, changed: true, said: "a.example changed since the last check." },
  "browser.open.v1": { opened: true, tabId: "t" },
};
const NONE: Record<string, unknown> = {
  "schedule.events.list.v1": { events: [], count: 0, text: "Nothing on your schedule." },
  "focus.session.digest.v1": { totals: { completed: 0 }, days: [], text: "No focus blocks finished in the last 7 days." },
  "notes.todos.ticked.v1": { todos: [], more: false }, "notes.todos.dated.v1": { todos: [], more: false },
  "teamboard.report.v1": { done: [], overdue: [], soon: [], stuck: [], counts: { open: 0 }, count: 0, text: "Nothing finished." },
  "browser.tabs.export.v1": { count: 0, text: "" }, "browser.bookmarks.list.v1": { count: 0, text: "" }, "browser.history.search.v1": { count: 0, text: "" },
  "platform.git.log.v1": { count: 0, text: "No commits found." }, "browser.navigate.v1": { tabId: "t1" }, "browser.page.compare.v1": { baseline: false, changed: false, said: "a.example has not changed." },
};
const INPUTS: Record<string, Record<string, string>> = {
  "open-my-pages": { pages: "a.example\nnot one\nhttps://b.example/x" }, "focus-and-log": { what: "Write the report", minutes: "50" }, "watch-page": { url: "https://a.example" }, "what-i-committed": { author: "Sam" },
};
const run = async (id: string, answers: Record<string, unknown>, o: { gone?: string[]; actions?: Listed[]; inputs?: Record<string, string> } = {}) => {
  const c = fakeCtx({ actions: (o.actions ?? ALL).filter((a) => !(o.gone ?? []).includes(a.appId)), invoke: (a) => { const v = answers[a]; if (v instanceof Error) throw v; return v ?? { id: "n1" }; } });
  const out = (await worker["recipes.run.v1"]({ id, inputs: o.inputs ?? INPUTS[id] ?? {} }, c.ctx)) as RunOutput;
  return { out, sent: c.invoked, note: c.invoked.find((i) => /^notes\.(create|append)/.test(i.action))?.input.text as string | undefined };
};

describe.each(MINE.map((r) => [r.id, r] as const))("%s", (_, r) => {
  it("is a sound recipe with no AI prompt, a plain title and one short description", () => {
    const { builtin: _b, suggested: _s, ...kept } = r;
    expect(validateRecipe(r, (a) => find(a)?.sideEffect)).toMatchObject({ ...kept, inputs: r.inputs.map((i) => ({ ...i, required: i.required === true })) });
    expect(r.prompt).toBe("");
    expect(r.description.length).toBeLessThanOrEqual(130);
    expect(`${r.title} ${r.description} ${r.inputs.map((i) => `${i.label} ${i.placeholder ?? ""}`)} ${r.steps.map((s) => s.label)}`).not.toMatch(/[!–—]|\bID\b|baseline|\bAI\b/);
    for (const s of r.steps) expect(s.label).toBeTruthy();
    expect([...new Set(r.steps.map((s) => s.action))].sort()).toEqual([...r.actions].sort());
  });

  it("uses actions that are there, with inputs they take and what the recipe has", () => {
    for (const [n, s] of r.steps.entries()) {
      const a = must(find(s.action));
      const props = must(a.input.properties);
      for (const k of Object.keys(s.input ?? {})) expect(Object.keys(props), `${s.action} ${k}`).toContain(k);
      for (const k of a.input.required ?? []) expect(Object.keys(s.input ?? {}), s.action).toContain(k);
      for (const p of pathsIn([s.input, s.each, s.when?.value])) expect(pathProblem(p, n, { inputs: r.inputs, steps: r.steps.map((x) => x.label ?? "") }), p).toBeNull();
      // Nothing it reads needs a mode it does not have, and it asks for no more than its steps do.
      if (a.sideEffect === "external" || a.sideEffect === "destructive") expect(r.mode).toBe("full");
    }
    expect(planSteps(r, [], ALL).map((s) => s.fate)).toEqual(r.steps.map(() => "runs"));
  });

  it("does its work, and a week with nothing leaves nothing behind", async () => {
    const full = await run(r.id, FULL);
    expect(full.out.status, full.out.summary).toBe("ok");
    expect(full.sent.map((s) => s.action)).toEqual(expect.arrayContaining(r.actions.filter((a) => !OWN_ACTIONS.some((o) => o.id === a))));
    if (["open-my-pages", "focus-and-log"].includes(r.id)) return;
    const none = await run(r.id, NONE);
    expect(none.out.status).toBe("ok");
    if (r.id === "watch-page") expect(none.out.summary).toBe("Page unchanged.");
    else expect(none.out.summary).toMatch(/^Nothing to do: /);
    expect(none.sent.some((s) => /^(?:notes\.(?:create|append)|platform\.notify)/.test(s.action))).toBe(false);
  });

  it("its preview reads as the run would, and changes nothing", async () => {
    const called: string[] = [];
    const p = await practise(r, resolveInputs(r, INPUTS[r.id] ?? {}), { now: Date.now(), tz: 0, signal: new AbortController().signal, explain: String, list: async () => ALL,
      call: async (a, input) => { called.push(a); const own = OWN_ACTIONS.some((o) => o.id === a); return own ? (worker as unknown as Record<string, (i: unknown, c: unknown) => unknown>)[a]?.(input, fakeCtx().ctx) : FULL[a]; } });
    for (const a of called) expect(must(find(a)).sideEffect, a).toBe("none");
    expect(previewLine(p.steps, p.agent, p.stopped, ALL)).toBe(({
      "open-my-pages": "Would open 2 pages and show 1 message. Nothing has changed yet.",
      "focus-and-log": "Would start 1 focus block and add to 1 note. Nothing has changed yet.",
      "watch-page": "Would open 1 page, change 1 more thing in Mini and show 1 message. Nothing has changed yet.",
    } as Record<string, string>)[r.id] ?? "Would write 1 note. Nothing has changed yet.");
  });
});

describe("what they write", () => {
  it("the week has only the parts with something in them", async () => {
    expect((await run("weekly-wrap-up", FULL)).note).toMatch(/^My week, up to \d{1,2} [A-Z][a-z]+ \d{4}\n\n## Focus time\n\n1 h 15 min .*\n\n## To-dos done\n\n- Pay rent \(in Home\)\n\n## Board tasks done\n\n- Ship it$/);
    const when = new Date(Date.now() - 2 * 86_400_000).toISOString().slice(0, 11);
    const events = [{ title: "Mine", start: `${when}10:00`, end: `${when}11:00`, yours: true }, { title: "Not mine", start: `${when}10:00`, end: `${when}11:00`, yours: false }, { title: "Later", start: "2099-01-01T10:00", end: "2099-01-01T11:00" }];
    const { note, sent } = await run("weekly-wrap-up", { ...NONE, "schedule.events.list.v1": { events } });
    expect(note).toMatch(/\n\n## Meetings\n\n- .*10:00: Mine$/);
    expect(sent.find((s) => s.action === "teamboard.report.v1")?.input).toEqual({ days: 7, assignee: "me" });
  });

  it("goes on without an app that is missing, refused or broken, and Run stays open to it", async () => {
    const gone = await run("weekly-wrap-up", FULL, { gone: ["dev.mini.teamboard", "dev.mini.focus"] });
    expect(gone.out).toMatchObject({ status: "ok" });
    expect(gone.note).toMatch(/## To-dos done\n\n- Pay rent \(in Home\)$/);
    const no = Object.assign(new Error("Blocked by a rule"), { code: "denied_by_rule" });
    const refused = await run("weekly-wrap-up", { ...FULL, "teamboard.report.v1": no, "schedule.events.list.v1": new Error("Down") });
    expect(refused.out).toMatchObject({ status: "partial" });
    expect(refused.note).toContain("## Focus time");
    expect(refused.note).not.toContain("Board");
    const r = by("weekly-wrap-up");
    expect([doesWithout(r, "dev.mini.teamboard"), doesWithout(r, "dev.mini.focus"), doesWithout(r, "dev.mini.notes"), doesWithout(by("board-update"), "dev.mini.teamboard")]).toEqual([true, true, false, false]);
    expect(planSteps(r, [], ALL.filter((a) => a.appId !== "dev.mini.teamboard")).map((s) => s.fate)).toEqual(["runs", "runs", "runs", "without", "runs", "runs"]);
  });

  it("opens each page once, at most 15, and says what it left out", async () => {
    const { sent, out } = await run("open-my-pages", FULL);
    expect(sent.map((s) => [s.action, s.input.url ?? s.input.text])).toEqual([["browser.open.v1", "https://a.example"], ["browser.open.v1", "https://b.example/x"], ["platform.notify.v1", "Left out “not one”: not a web address."]]);
    expect(out.status).toBe("ok");
    const many = await run("open-my-pages", FULL, { inputs: { pages: Array.from({ length: 40 }, (_, i) => `p${i}.example/${"x".repeat(200)}`).join("\n") } });
    expect(many.sent.filter((s) => s.action === "browser.open.v1")).toHaveLength(15);
    expect(many.sent.at(-1)?.input.text).toBe("Left out 25 more: only the first 15 are taken.");
  });

  it("days and minutes reach the apps as numbers, and an empty name is left as it is", async () => {
    expect((await run("board-update", FULL, { inputs: { days: "30" } })).sent[0]?.input).toEqual({ days: 30 });
    expect((await run("what-i-committed", FULL, { inputs: {} })).sent[0]?.input).toEqual({ days: 7, author: "" });
    const log = await run("focus-and-log", FULL);
    expect(log.sent[0]?.input).toEqual({ title: "Write the report", minutes: 50 });
    expect(log.note).toMatch(/^- \d\d:\d\d Focus, 50 minutes: Write the report$/);
  });
});

describe("watching a page", () => {
  const DAY = { kind: "daily", at: "09:00" };
  const routine = (inputs: Record<string, string>, allow: string[] = []) => ({ id: "rt", recipeId: "watch-page", label: "Watch", inputs, schedule: DAY, tzOffsetMinutes: 0, notify: "toast", allow, enabled: true, createdAt: 1, updatedAt: 1 });
  const fire = async (inputs: Record<string, string>, allow: string[], answers = FULL) => {
    const c = fakeCtx({ actions: ALL, invoke: (a) => answers[a] ?? {} });
    c.store.set("routine:rt", routine(inputs, allow));
    const rec = await worker["recipes.routine.fire.v1"]({ routineId: "rt" }, c.ctx);
    return { rec, sent: c.invoked, toasts: c.caps.filter((x) => x.capability === "notify" && x.op === "toast") };
  };
  it("goes by the address, and tells once, only when the page changed", async () => {
    const now = await fire({ url: "https://a.example" }, []);
    expect(now.sent[1]?.input).toEqual({ url: "https://a.example", tabId: "t1" });
    expect(now.sent[2]).toEqual({ action: "platform.notify.v1", input: { text: "a.example changed since the last check." } });
    expect(now.rec.summary).toBe("a.example changed since the last check.");
    expect(now.toasts).toHaveLength(0);
    const same = await fire({ url: "https://a.example" }, [], NONE);
    expect([same.rec.summary, same.sent.length, same.toasts.length]).toEqual(["Page unchanged.", 2, 0]);
  });
  it("a routine saved before keeps the watch ID it was made with, and its own list of steps", async () => {
    const old = await fire({ url: "https://a.example", watchId: "news" }, ["browser.navigate.v1", "browser.page.compare.v1"]);
    expect(old.sent[1]?.input).toEqual({ url: "https://a.example", tabId: "t1", watchId: "news" });
    expect(old.sent).toHaveLength(2);
    expect(old.rec).toMatchObject({ status: "ok", summary: "a.example changed since the last check." });
    expect(old.toasts).toHaveLength(1);
  });
});

it("a list of lines and going on without a step survive a recipe file and a recipe note", () => {
  for (const id of ["open-my-pages", "weekly-wrap-up"]) {
    const r = by(id);
    const file = readRecipeFile(makeRecipeFile(r, { defaults: true }).text).recipe;
    const note = parseRecipeNote(recipeNoteText({ ...r, inputs: r.inputs.map((i) => (i.multiline ? { ...i, default: "a.example\nb.example" } : i)) }));
    expect(note.problems).toEqual([]);
    for (const back of [file, note.recipe]) {
      expect(back.steps.map((s) => s.onFail)).toEqual(r.steps.map((s) => s.onFail));
      expect(back.steps.map((s) => s.input ?? {})).toEqual(r.steps.map((s) => s.input ?? {}));
      expect(back.inputs.map((i) => i.multiline)).toEqual(r.inputs.map((i) => i.multiline));
    }
    if (r.inputs.length) expect(note.recipe.inputs[0]?.default).toBe("a.example\nb.example");
  }
});

it("a list of pages is offered again next time, also when an address in it holds a long id", () => {
  const r = by("open-my-pages");
  const pages = "https://docs.example.com/d/1AbCdEf2345678901234567890GhIjKl/edit\nexample.com";
  expect(answersToKeep(r, { pages })?.values).toEqual({ pages });
  expect(answersToKeep(r, { pages: `${pages}\nhttps://a.example/?token=abcdef` })).toBeNull();
});
