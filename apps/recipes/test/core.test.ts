import { describe, expect, it } from "vitest";
import {
  BUILTIN,
  allowed,
  composePrompt,
  dateVars,
  dayRange,
  describeSchedule,
  digestActivity,
  appInfo,
  formatWhen,
  midLine,
  handoffFor,
  mayRun,
  nextRuns,
  render,
  renderDeep,
  resolveInputs,
  scheduleArgs,
  setAllowedAction,
  validateRecipe,
  validateSchedule,
} from "../src/core";

// 2026-11-02 00:00 UTC, a Monday.
const MON = Date.UTC(2026, 10, 2);

describe("built-in recipes", () => {
  it("are valid, unique and use their own actions only", () => {
    expect(BUILTIN.length).toBeGreaterThanOrEqual(4);
    expect(new Set(BUILTIN.map((b) => b.id)).size).toBe(BUILTIN.length);
    for (const b of BUILTIN) {
      const v = validateRecipe(b);
      expect(v.id).toBe(b.id);
      for (const s of b.steps) expect(allowed(b.actions, s.action)).toBe(true);
    }
  });
  it("include a weekly reading digest that reads history, saves a note and is suggested for Sunday evening", () => {
    const r = BUILTIN.find((b) => b.id === "weekly-reading-digest");
    expect(r?.mode).toBe("ask");
    expect(r?.actions).toEqual(["browser.history.search.v1", "notes.create.v1"]);
    expect(r?.apps).toEqual(["dev.mini.browser", "dev.mini.notes"]);
    expect(r?.suggested).toEqual({ kind: "days", days: [0], at: "18:00" });
    // Every action the prompt names is one the recipe may use, and the note title carries the date.
    for (const id of r?.prompt.match(/\b[a-z]+(?:\.[a-z]+)+\.v\d+\b/g) ?? []) expect(r?.actions).toContain(id);
    expect(r?.prompt).toContain("{{today}}");
    // The window start reaches the model as a ready time in milliseconds, so it never has to work it out.
    const asked = render(r?.prompt ?? "", dateVars(MON, 0));
    expect(asked).toContain(`since ${MON - 7 * 86_400_000}`);
    expect(asked).toContain("2026-11-02 00:00");
  });
  it("cover Notes, Browser, Terminal, Editor and the Board", () => {
    const apps = new Set(BUILTIN.flatMap((b) => b.apps));
    for (const a of ["dev.mini.notes", "dev.mini.browser", "dev.mini.terminal", "dev.mini.editor", "dev.mini.teamboard"]) expect(apps.has(a)).toBe(true);
  });
});

describe("validateRecipe", () => {
  const ok = { title: "Quick capture", inputs: [{ name: "text", label: "Text", type: "text", required: true }], steps: [{ action: "notes.create.v1", input: { text: "{{text}}" } }], actions: ["notes.create.v1"] };
  it("derives an id and fills defaults", () => {
    const r = validateRecipe(ok);
    expect(r.id).toBe("quick-capture");
    expect(r.mode).toBe("ask");
    expect(r.category).toBe("other");
  });
  it("refuses what would be unsafe or unclear", () => {
    expect(() => validateRecipe({ ...ok, title: "" })).toThrow(/title/);
    expect(() => validateRecipe({ ...ok, steps: [{ action: "notes.delete.v1" }] })).toThrow(/not in the recipe's list/);
    expect(() => validateRecipe({ ...ok, inputs: [{ name: "1bad", type: "text" }] })).toThrow(/Input name/);
    expect(() => validateRecipe({ ...ok, inputs: [{ name: "a", type: "choice" }] })).toThrow(/options/);
    expect(() => validateRecipe({ ...ok, inputs: [{ name: "a" }, { name: "a" }] })).toThrow(/Two inputs/);
    expect(() => validateRecipe({ ...ok, actions: ["rm -rf"] })).toThrow(/not an action id/);
    expect(() => validateRecipe({ title: "Empty" })).toThrow(/prompt.*steps/);
    expect(() => validateRecipe({ ...ok, id: "Bad Id" })).toThrow(/id/);
  });
  it("deselects actions covered by wildcards without re-enabling them", () => {
    const known = ["notes.read.v1", "notes.create.v1", "notes.delete.v1"];
    const result = setAllowedAction(["notes.*", "browser.*"], "notes.delete.v1", false, known);
    expect(allowed(result, "notes.delete.v1")).toBe(false);
    expect(allowed(result, "notes.read.v1")).toBe(true);
    expect(allowed(result, "browser.open.v1")).toBe(true);
    expect(setAllowedAction(["-"], "notes.read.v1", true, known)).toEqual(["notes.read.v1"]);
  });
  it("accepts patterns", () => {
    expect(validateRecipe({ title: "t", prompt: "p", actions: ["teamboard.*"] }).actions).toEqual(["teamboard.*"]);
    expect(allowed(["teamboard.*"], "teamboard.post.v1")).toBe(true);
    expect(allowed(["teamboard.*"], "notes.create.v1")).toBe(false);
  });
});

describe("inputs and templates", () => {
  const r = validateRecipe({ title: "T", prompt: "Read {{url}} for {{who}}", actions: [], inputs: [
    { name: "url", label: "Page", type: "url", required: true },
    { name: "who", label: "Who", type: "choice", options: ["me", "team"], default: "me" },
    { name: "path", label: "File", type: "path" },
  ] });
  it("checks types and fills defaults", () => {
    expect(resolveInputs(r, { url: "https://example.com" })).toEqual({ url: "https://example.com", who: "me", path: "" });
    expect(() => resolveInputs(r, {})).toThrow(/Page is required/);
    expect(() => resolveInputs(r, { url: "javascript:alert(1)" })).toThrow(/web address/);
    expect(() => resolveInputs(r, { url: "https://x.y", who: "boss" })).toThrow(/one of/);
    expect(() => resolveInputs(r, { url: "https://x.y", path: "../etc/passwd" })).toThrow(/inside the workspace/);
  });
  it("renders names, paths into step outputs and dates", () => {
    const vars = { url: "u", steps: [{ output: { text: "hello", n: 2, list: ["a", "b"] } }], ...dateVars(MON + 3_600_000, 330) };
    expect(render("{{url}} {{ steps.0.output.text }} {{steps.0.output.n}} {{missing}}", vars)).toBe("u hello 2 ");
    expect(render("{{steps.0.output.list}}", vars)).toBe("a\nb");
    expect(render("{{today}} {{weekday}}", vars)).toBe("2026-11-02 Monday");
    expect(render("{{nowMs}} {{weekAgoMs}}", vars)).toBe(`${MON + 3_600_000} ${MON + 3_600_000 - 7 * 86_400_000}`);
    expect(renderDeep({ a: ["{{url}}", 3], b: { c: "{{yesterday}}" } }, vars)).toEqual({ a: ["u", 3], b: { c: "2026-11-01" } });
  });
  it("composes the agent prompt with the recipe's limits", () => {
    const p = composePrompt(r, "Do it", ["- step: ok"]);
    expect(p).toMatch(/^Do it/);
    expect(p).toMatch(/Results of the recipe's steps/);
    expect(p).toMatch(/Mode: Make changes in Mini/);
  });
  it("hands off to the Agent panel with attachments", () => {
    const h = handoffFor("go", r, [{ action: "recipes.activity.v1", label: "Collect", status: "ok", output: { text: "x" }, ms: 1 }, { action: "b", status: "error", ms: 1 }]);
    expect(h.app).toBe("dev.mini.agent");
    expect(h.view).toBe("panel");
    expect(h.params).toMatchObject({ prompt: "go", send: true, source: "recipes" });
    expect((h.params.attachments as unknown[]).length).toBe(1);
  });
});

describe("modes", () => {
  it("read < ask < full", () => {
    expect([mayRun("read", "none"), mayRun("read", "local")]).toEqual([true, false]);
    expect([mayRun("ask", "local"), mayRun("ask", "external"), mayRun("ask", undefined)]).toEqual([true, false, false]);
    expect(mayRun("full", "destructive")).toBe(true);
  });
});

describe("activity digest", () => {
  it("keeps one day, groups by app and drops its own and scheduler rows", () => {
    const [from, to] = dayRange("yesterday", MON + 10 * 3_600_000, 0);
    expect([from, to]).toEqual([MON - 86_400_000, MON]);
    const rows = [
      { at: from + 3_600_000, appId: "dev.mini.notes", kind: "action.invoke", summary: "Created a note", result: "ok" },
      { at: from + 3_700_000, appId: "dev.mini.notes", kind: "action.invoke", summary: "Created a note", result: "ok" },
      { at: from + 7_200_000, appId: "dev.mini.browser", kind: "action.invoke", summary: "Opened example.com", result: "denied" },
      { at: from + 7_300_000, appId: "dev.mini.recipes", kind: "schedule.run", summary: "x", result: "ok" },
      { at: to + 1, appId: "dev.mini.notes", kind: "action.invoke", summary: "today", result: "ok" },
    ];
    const d = digestActivity(rows, from, to, 0);
    expect(d.count).toBe(3);
    expect(d.text.split("\n")[0]).toBe("- Notes: 2 events");
    expect(d.text).toContain("01:00 Created a note");
    expect(d.text).toContain("(denied)");
    expect(d.text).not.toContain("today");
    expect(digestActivity([], from, to, 0).text).toMatch(/Nothing/);
  });
});

describe("schedules", () => {
  it("maps forms to host arguments", () => {
    expect(scheduleArgs({ kind: "minutes", every: 1 })).toEqual({ every: 1 });
    expect(scheduleArgs({ kind: "hours", every: 2 })).toEqual({ every: "2h" });
    expect(scheduleArgs({ kind: "weekdays", at: "08:30" })).toEqual({ daily: "08:30", days: [1, 2, 3, 4, 5] });
    expect(scheduleArgs({ kind: "days", at: "17:00", days: [5, 5, 1] })).toEqual({ daily: "17:00", days: [1, 5] });
    expect(scheduleArgs({ kind: "cron", cron: " 0 9 * * 1-5 " })).toEqual({ cron: "0 9 * * 1-5" });
  });
  it("validates and describes", () => {
    expect(validateSchedule({ kind: "minutes", every: 0 })).toBeTruthy();
    expect(validateSchedule({ kind: "daily", at: "25:00" })).toBeTruthy();
    expect(validateSchedule({ kind: "days", at: "08:00", days: [] })).toBeTruthy();
    expect(validateSchedule({ kind: "cron", cron: "* * *" })).toBeTruthy();
    expect(validateSchedule({ kind: "weekdays", at: "8:30" })).toBeNull();
    expect(describeSchedule({ kind: "minutes", every: 1 })).toBe("Every minute");
    expect(describeSchedule({ kind: "days", at: "17:00", days: [5] })).toBe("Fridays 17:00");
    expect(describeSchedule({ kind: "weekdays", at: "08:30" })).toBe("Weekdays 08:30");
  });
  it("has no capital in the middle of a line, except for a day's own name", () => {
    expect(["Today 08:30", "Tomorrow 17:00", "Fri 17:00", "Sun 4 Jan 09:00"].map(midLine)).toEqual(["today 08:30", "tomorrow 17:00", "Fri 17:00", "Sun 4 Jan 09:00"]);
  });
  it("calls the everyday apps what Mini calls them", () => {
    expect(["dev.mini.files", "dev.mini.checkin", "dev.mini.sysmon"].map((id) => appInfo(id).name)).toEqual(["Files", "Check-ins", "System Monitor"]);
  });
  it("previews the next runs like the host computes them", () => {
    expect(nextRuns({ kind: "minutes", every: 5 }, 0, MON + 30_000)).toEqual([MON + 300_000, MON + 600_000, MON + 900_000]);
    // Weekdays 08:30 in India (+5:30) = 03:00 UTC; from Friday noon the next is Monday.
    const fri = MON + 4 * 86_400_000 + 12 * 3_600_000;
    expect(nextRuns({ kind: "weekdays", at: "08:30" }, 330, fri, 2)).toEqual([MON + 7 * 86_400_000 + 3 * 3_600_000, MON + 8 * 86_400_000 + 3 * 3_600_000]);
    expect(formatWhen(MON + 3 * 3_600_000, 330, MON)).toBe("Today 08:30");
    expect(formatWhen(MON + 86_400_000, 0, MON)).toBe("Tomorrow 00:00");
  });

  it("tells weekly runs apart: a day a week or more ahead carries its date", () => {
    // Weekly on Sunday 18:00 (UTC), asked on Monday 2 Nov: three Sundays that must not read alike.
    const runs = nextRuns({ kind: "days", days: [0], at: "18:00" }, 0, MON, 3);
    const labels = runs.map((r) => formatWhen(r, 0, MON));
    expect(labels).toEqual(["Sun 18:00", "Sun 15 Nov 18:00", "Sun 22 Nov 18:00"]);
    expect(new Set(labels).size).toBe(3);
  });

  it("calls the next calendar day Tomorrow on the 25-hour day the clocks go back", () => {
    // New York, Sunday 1 November 2026: 00:30 EDT now, and a run on Monday at 09:00 EST.
    const now = Date.UTC(2026, 10, 1, 4, 30);
    expect(formatWhen(Date.UTC(2026, 10, 2, 14, 0), -240, now, "America/New_York")).toBe("Tomorrow 09:00");
    expect(formatWhen(Date.UTC(2026, 10, 1, 14, 0), -240, now, "America/New_York")).toBe("Today 09:00");
  });
});
