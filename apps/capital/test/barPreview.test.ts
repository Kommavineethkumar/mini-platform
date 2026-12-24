// The bar knows the pane, Capital's dry runs (src/barPreview.ts): what planning, closing or deleting an hour, changing the
// backlog or the Agent queue would do, worked out from what the view holds by the worker's own checks, with one sentence for
// the shell that names times and counts but never what a record is called, and whether Undo in the bar could take it back.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { checkActionPreview } from "@mini/types";
import { capitalDryRun, dayWords, dryCaption, dryDetail, dryTarget, dryUndo, type CapitalDryContext, type DryAsk } from "../src/barPreview";
import { CHANGED_SINCE } from "../src/undo";

const today = "2026-12-12";
const hour = { id: "h1", intention: "Write the Q3 summary", category: "Learning", workMode: "human", date: today, startTime: "14:00", status: "planned", createdAt: "2026-12-12T08:00:00.000Z", updatedAt: "2026-12-12T08:00:00.000Z" };
const item = { id: "b1", title: "Draft pricing page", category: "Learning", energy: "High", minutes: 30, expectedOutput: "", status: "open", createdAt: "2026-12-12T08:00:00.000Z", updatedAt: "2026-12-12T08:00:00.000Z" };
const task = { id: "t1", title: "Sort receipts", instructions: "", status: "inbox" };
const ctx = (over: Partial<CapitalDryContext> = {}): CapitalDryContext => ({ loaded: true, hours: [hour], backlog: [item], tasks: [task], hourLimit: 1000, workspace: "local:one", today, ...over });
const dry = (action: string, input: DryAsk["input"], c = ctx()) => capitalDryRun({ action: `capital.${action}.v1`, input }, c);
const plan = { intention: "Review the launch", category: "Learning", workMode: "human", date: today, startTime: "14:00" };

describe("Capital's dry runs", () => {
  it("plans an hour, counts the hours already at that time, and says Undo can take it off again", () => {
    const r = dry("hour.plan", plan);
    expect(r?.label).toBe("Would plan an hour at 14:00 today, beside 1 other hour at that time");
    expect(r?.label).not.toContain("Review");
    expect(r?.run.kind).toBe("plan");
    if (!r) return;
    expect(dryCaption(r.run)).toBe("“Review the launch” would go on the plan");
    expect(dryDetail(r.run, today)).toEqual(["At 14:00 today, Learning, human work, planned.", "1 other hour starts then too; Capital keeps both."]);
    expect(dryUndo(r.run)).toBe("For 10 minutes, Undo in the bar can take it off the plan again, unless it changes again first.");
    expect(dryTarget(r.run, today)).toEqual({ tab: "Today", id: null, ghost: true });
    expect(dry("hour.plan", { ...plan, date: "2026-12-13", startTime: "09:00" })?.label).toBe("Would plan an hour at 09:00 tomorrow");
  });

  it("says what is still missing, and refuses what the worker would refuse", () => {
    expect(dry("hour.plan", { intention: "Review" })?.label).toBe("Capital needs a category, a work mode, a date and a start time first");
    expect(dry("hour.plan", { ...plan, startTime: "25:00" })?.run).toMatchObject({ kind: "refused" });
    expect(dry("hour.plan", { ...plan, category: "Chores" })?.label).toBe("Capital would refuse this: that category is not one of Capital's six");
    expect(dry("hour.plan", { ...plan, expectedWorkspace: "local:two" })?.run).toMatchObject({ kind: "refused", problem: "That is for another workspace, not the one Capital shows." });
    expect(dry("backlog.add", { title: "x", category: "Learning", energy: "High", minutes: 0 })?.run).toMatchObject({ kind: "refused" });
  });

  it("closes an hour by its time, and says when a close-out would be replaced", () => {
    const close = { id: "h1", actualActivity: "Wrote it", score: 4, focus: 3, energy: "Medium", interruptions: 1 };
    const r = dry("hour.close", close);
    expect(r?.label).toBe("Would close the hour at 14:00 today, value 4 and focus 3 of 5");
    if (!r) return;
    expect(dryDetail(r.run, today)[0]).toBe("At 14:00 today: value 4 and focus 3 of 5, Medium energy, 1 interruption.");
    expect(dryUndo(r.run)).toBe("For 10 minutes, Undo in the bar can put the hour back as it was, unless it changes again first.");
    const again = dry("hour.close", close, ctx({ hours: [{ ...hour, status: "completed" }] }));
    expect(again?.label).toBe("Would replace the close-out of the hour at 14:00 today");
    expect(dry("hour.close", { ...close, score: 6 })?.label).toBe("Capital would refuse this: the value must be a whole number from 1 to 5");
    expect(dry("hour.close", { ...close, id: "nope" })?.label).toBe("Capital would refuse this: there is no such hour in Capital");
    expect(dry("hour.close", { ...close, id: "nope" }, ctx({ hourLimit: 1 }))?.run.kind).toBe("unknown");
    expect(dry("hour.close", close, ctx({ loaded: false }))?.label).toBe("Capital hasn't read its records yet, so it can't tell what this would change");
  });

  it("deletes an hour or an opportunity, and draws the bar's Undo of a plan or an add the same way", () => {
    const del = dry("hour.delete", { id: "h1" });
    expect(del?.label).toBe("Would delete the hour at 14:00 today");
    if (del) expect(dryUndo(del.run)).toBe("For 10 minutes, Undo in the bar can put it back on the plan.");
    const undoOfPlan = dry("hour.delete", { id: "h1", expectedUpdatedAt: hour.updatedAt, expectedWorkspace: "local:one" });
    expect(undoOfPlan?.run.kind).toBe("deleteHour");
    expect(dry("hour.delete", { id: "h1", expectedUpdatedAt: "2026-12-12T09:00:00.000Z" })?.run).toMatchObject({ kind: "refused", problem: CHANGED_SINCE });
    expect(dry("hour.delete", { id: "gone", expectedUpdatedAt: hour.updatedAt })?.label).toBe("That hour is already gone, so nothing would change");
    expect(dry("backlog.delete", { id: "b1" })?.label).toBe("Would delete a 30-minute opportunity from the backlog");
  });

  it("moves an hour or renames it, and refuses half a move", () => {
    const move = dry("hour.update", { id: "h1", date: "2026-12-13", startTime: "09:00" }, ctx({ hours: [hour, { ...hour, id: "h2", date: "2026-12-13", startTime: "09:00" }] }));
    expect(move?.label).toBe("Would move the hour at 14:00 today to 09:00 tomorrow");
    if (!move) return;
    expect(dryCaption(move.run)).toBe("“Write the Q3 summary” would move");
    expect(dryDetail(move.run, today)).toEqual(["From 14:00 today to 09:00 tomorrow.", "1 other hour starts then too; Capital keeps both."]);
    expect(dryUndo(move.run)).toBe("For 10 minutes, Undo in the bar can put the hour back as it was, unless it changes again first.");
    expect(dryTarget(move.run, today)).toEqual({ tab: "Today", id: "h1", ghost: false });
    const rename = dry("hour.update", { id: "h1", intention: "Write the Q4 summary" });
    expect(rename?.label).toBe("Would change the intention of the hour at 14:00 today");
    if (rename) expect(dryDetail(rename.run, today)).toEqual(["It would be called “Write the Q4 summary”."]);
    const same = dry("hour.update", { id: "h1", intention: hour.intention, date: today, startTime: "14:00" });
    expect(same?.label).toBe("The hour would stay as it is");
    if (same) expect(dryUndo(same.run)).toBeNull();
    expect(dry("hour.update", { id: "h1", startTime: "09:00" })?.run.kind).toBe("refused");
    expect(dry("hour.update", { id: "h1" })?.run.kind).toBe("refused");
  });

  it("changes the backlog and the Agent queue, and says the Agent is not told", () => {
    expect(dry("backlog.add", { title: "Draft", category: "Learning", energy: "Low", minutes: 15 })?.label).toBe("Would add a 15-minute opportunity to the backlog");
    const done = dry("backlog.complete", { id: "b1" });
    expect(done?.label).toBe("Would mark the opportunity completed and take it off the open backlog");
    const already = dry("backlog.complete", { id: "b1" }, ctx({ backlog: [{ ...item, status: "completed" }] }));
    if (already) expect(dryUndo(already.run)).toBeNull();
    expect(dry("backlog.update", { id: "b1", title: "Draft pricing page", minutes: 45, energy: "Low" })?.label).toBe("Would change the opportunity's energy and minutes");
    expect(dry("backlog.update", { id: "b1", title: "Draft pricing page" })?.label).toBe("The opportunity would stay as it is");
    const q = dry("task.queue", { title: "File taxes" });
    expect(q?.label).toBe("Would add a task to the Agent queue, without handing it to the Agent");
    if (q) expect(dryUndo(q.run)).toBe("Undo in the bar can't take this back: Capital keeps no way back for agent tasks.");
    expect(dry("task.update", { id: "t1", status: "running" })?.label).toBe("Would mark the agent task running; the Agent is not told");
    expect(dry("task.update", { id: "t1", status: "done" })?.run.kind).toBe("refused");
  });

  it("draws nothing for reads, widgets, the backup, Share to Board or putting a record back", () => {
    for (const a of ["hour.list", "backlog.list", "task.list", "analytics.weekly", "widget.next", "backup.export", "backup.import", "promote.teamboard", "hour.restore", "backlog.restore"]) {
      expect(dry(a, {})).toBeNull();
    }
  });

  it("words days plainly", () => {
    expect(dayWords(today, today)).toBe("today");
    expect(dayWords("2026-12-13", today)).toBe("tomorrow");
    expect(dayWords("2027-01-02", today)).toBe("on 2027-01-02");
  });

  it("declares a valid preview on each action it dry-runs, and on no read", () => {
    const manifest = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8")) as { actions: { id: string; sideEffect: string; preview?: unknown; input: unknown }[] };
    const drawn = manifest.actions.filter((a) => capitalDryRun({ action: a.id, input: {} }, ctx()) !== null);
    expect(drawn.map((a) => a.id).sort()).toEqual(manifest.actions.filter((a) => a.preview).map((a) => a.id).sort());
    for (const a of drawn) {
      expect(a.sideEffect).toBe("local");
      expect(checkActionPreview(a.preview, a.input).ok).toBe(true);
    }
  });

  it("says \"an\" before a number of minutes that starts with a vowel sound", () => {
    const add = (minutes: number) => dry("backlog.add", { title: "Draft", category: "Learning", energy: "Low", minutes })?.label;
    expect(add(8)).toBe("Would add an 8-minute opportunity to the backlog");
    expect(add(11)).toBe("Would add an 11-minute opportunity to the backlog");
    expect(add(18)).toBe("Would add an 18-minute opportunity to the backlog");
    expect(add(80)).toBe("Would add an 80-minute opportunity to the backlog");
    expect(add(10)).toBe("Would add a 10-minute opportunity to the backlog");
    expect(add(110)).toBe("Would add a 110-minute opportunity to the backlog");
    expect(dry("backlog.delete", { id: "b1" }, ctx({ backlog: [{ ...item, minutes: 8 }] }))?.label).toBe("Would delete an 8-minute opportunity from the backlog");
  });
});
