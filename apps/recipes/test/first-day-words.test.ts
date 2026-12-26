// What a person reads after a run (tools/e2e/ready-recipes.e2e.mjs runs every ready-made recipe on the real host): days in words,
// whole-day events, links that work, headings under the note's own, the app that is missing, and a day told without upkeep.
import { describe, expect, it } from "vitest";
import { APP_INFO, BUILTIN, dateVars, digestActivity, summarizeRun, templateVars, type Recipe, type StepResult } from "../src/core";
import { namedSteps, resultLine } from "../src/resultWords";
import { textList } from "../src/textList";
import { textJoin } from "../src/textParts";
import { didWithout, notHere, plainWhy } from "../src/whyFailed";

const IST = 330, NOW = Date.UTC(2026, 11, 24, 18, 45); // 25 December, 00:15 in Kolkata; the 24th still in Los Angeles
const at = { tz: IST, now: NOW };

describe("days", () => {
  it("are written as people write them, by the day where the person is", () => {
    expect(dateVars(NOW, IST)).toMatchObject({ date: "25 December 2026", tomorrowDate: "26 December 2026", today: "2026-12-25", time: "00:15", monthAgo: "2026-11-25" });
    expect(dateVars(NOW, -480)).toMatchObject({ date: "24 December 2026", tomorrowDate: "25 December 2026" });
    // A person's own input called like one of them keeps its place.
    expect(templateVars({ date: "my day" }, NOW, IST).date).toBe("my day");
  });
  it("no ready-made recipe writes a computer's date into a note", () => {
    for (const r of BUILTIN) for (const s of r.steps) if (s.action.startsWith("notes.")) for (const [k, v] of Object.entries(s.input ?? {})) if (typeof v === "string" && !["from", "to", "today"].includes(k)) expect(v, `${r.id} ${k}`).not.toMatch(/\{\{(?:today|tomorrow|yesterday|now)\}\}/);
  });
  it("an event of whole days is told by its days, and one with a time by its start", () => {
    const events = [{ title: "Dentist", start: "2026-12-25T09:00", end: "2026-12-25T10:00" }, { title: "Holiday", start: "2026-12-25T00:00", end: "2026-12-26T00:00" }, { title: "Fair", start: "2026-12-28T00:00", end: "2026-12-30T00:00" }, { title: "Trip", start: "2026-12-30T00:00", end: "2027-01-03T00:00" }, { title: "Late", start: "2026-12-25T00:00", end: "2026-12-25T01:00" }];
    expect(textList({ items: events, line: "- {{item.start}}: {{item.title}}", dateFields: ["start"] }, at).text.split("\n")).toEqual(["- 25 Dec 09:00: Dentist", "- 25 Dec: Holiday", "- 28 to 29 Dec: Fair", "- 30 Dec to 2 Jan 2027: Trip", "- 25 Dec 00:00: Late"]);
  });
});

describe("lists", () => {
  it("a link to a note stands only where it can work", () => {
    const notes = [{ title: "Plan" }, { title: 'Plan "A" [draft] [[Budget]]' }, { title: "A very long tit…" }, {}];
    expect(textList({ items: notes, line: "- [[{{item.title}}]]" }, at).text).toBe('- [[Plan]]\n- Plan "A" [draft] [[Budget]]\n- A very long tit…\n-');
  });
  it("parts can stand under a heading of the note they go in", () => {
    const parts = [{ heading: "Due now", text: "- Bins" }];
    expect(textJoin({ parts }, at).text).toBe("## Due now\n\n- Bins");
    expect(textJoin({ parts, level: 3 }, at).text).toBe("### Due now\n\n- Bins");
    expect(() => textJoin({ parts, level: 7 as 3 }, at)).toThrow('"level" must be 2 or 3.');
  });
});

describe("what a run says", () => {
  const step = (o: Partial<StepResult>): StepResult => ({ action: "notes.create.v1", label: "Write the note", status: "ok", ms: 1, ...o });
  const recipe = { title: "R" } as Recipe;
  it("names the app that is missing, never its action", () => {
    const gone = step({ status: "error", error: "No installed app provides notes.create.v1." });
    expect(summarizeRun("partial", [step({ label: "Look" }), gone], recipe)).toBe("Write the note failed: Notes is turned off or not installed (1/2 steps done)");
    expect(plainWhy(summarizeRun("error", [gone], recipe))).toBe("Failed: Notes is turned off or not installed.");
    // Any other failure reads as before.
    expect(summarizeRun("partial", [step({}), step({ status: "error", error: "Down" })], recipe)).toBe("Write the note failed (1/2 steps done)");
  });
  it("says what a recipe that can do without an app did without", () => {
    const left = (action: string) => step({ action, status: "skipped", quiet: true, error: notHere(action) });
    const steps = [left("schedule.events.list.v1"), left("bills.list.v1"), left("bills.upcoming.v1"), step({})];
    expect(didWithout(steps)).toEqual(["Schedule", "Bills"]);
    const summary = summarizeRun("ok", steps, recipe);
    expect(summary).toBe("1/1 step done, without Schedule and Bills");
    expect(resultLine({ summary, steps })).toBe("Every step worked, without Schedule and Bills");
  });
  it("names the step that found nothing, and does not blame the one that only puts things together", () => {
    const steps = [{ action: "bills.upcoming.v1", label: "Look at your bills" }, { action: "recipes.text.join.v1", label: "Put it together" }, { action: "x.y.v1" }];
    expect(namedSteps("Nothing to do: step 1 found nothing", steps)).toBe("Nothing to do: “Look at your bills” found nothing");
    expect(namedSteps("Nothing to do: step 2 found nothing", steps)).toBe("Nothing to do: nothing was found");
    expect(namedSteps("Nothing to do: step 3 found nothing", steps)).toBe("Nothing to do: step 3 found nothing");
  });
  it("knows the name of every app a ready-made recipe uses", () => {
    for (const r of BUILTIN) for (const s of r.steps) expect(APP_INFO, s.action).toHaveProperty([`dev.mini.${s.action.split(".")[0]}`]);
  });
});

it("a day is told by what was done: no upkeep, no looking, no version, and one place for Mini", () => {
  const row = (o: object) => ({ at: NOW - 60_000, appId: "dev.mini.notes", kind: "action.invoke", action: "notes.create.v1", summary: "You: Create a note", result: "ok", ...o });
  const rows = [row({}), row({ action: "notes.get.v1", summary: "You: Read a note" }), row({ kind: "worker.log", summary: "Notes worker logged 1 line" }), row({ kind: "app.installed", action: undefined, summary: "Installed Keep in touch 0.7.0 (user)", appId: "dev.mini.keepintouch" }),
    row({ kind: "retention.sweep", action: undefined, appId: undefined, summary: "Retention sweep" }), row({ action: "platform.reminder.set.v1", appId: "dev.mini.platform", summary: "You: Set a reminder failed", result: "error" })];
  const d = digestActivity(rows, NOW - 3_600_000, NOW, IST, (a) => a === "notes.get.v1");
  expect(d.text).toBe("- Notes: 1 event\n  - 00:14 Create a note\n- Keep in touch: 1 event\n  - 00:14 Installed Keep in touch\n- Mini: 1 event\n  - 00:14 Set a reminder failed");
});
