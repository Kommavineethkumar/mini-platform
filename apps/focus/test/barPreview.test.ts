// The bar knows the pane, Focus's dry runs (CONTRACT § 5, "A dry run in the pane"): what starting, pausing, resuming,
// finishing or cancelling a block would do, worked out only from the timer the view holds.
import { describe, expect, it } from "vitest";
import { checkActionPreview } from "@mini/types";
import manifest from "../manifest.json";
import { dryCaption, dryDetail, focusDryRun, focusedMinutes, leftWords, type FocusDryContext } from "../src/barPreview";

function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

const NOW = Date.UTC(2026, 11, 11, 10, 0, 0);
const timeOf = (ms: number) => { const d = new Date(ms); return `${d.getUTCHours()}:${String(d.getUTCMinutes()).padStart(2, "0")}`; };
const presets = [{ title: "Deep block", minutes: 25 }, { title: "Maker hour", minutes: 50 }];
const idle = (over: Partial<FocusDryContext> = {}): FocusDryContext => ({ status: "idle", title: "", durationMin: null, remainingSeconds: 0, todayCount: 2, presets, workspace: "local:one", now: NOW, timeOf, ...over });
const running = (over: Partial<FocusDryContext> = {}) => idle({ status: "active", title: "Pricing copy", durationMin: 25, remainingSeconds: 15 * 60 + 20, ...over });
const ask = (action: string, input: Record<string, string | number | boolean> = {}, ctx = idle()) => focusDryRun({ action: `focus.session.${action}.v1`, input }, ctx);

describe("start", () => {
  it("says what would start, for how long and when it ends, naming a matching preset", () => {
    const r = ask("start", { title: "Pricing copy", minutes: 50 });
    expect(r?.label).toBe("Would start “Pricing copy” for 50 minutes, ending at 10:50");
    expect(r?.run).toMatchObject({ kind: "start", minutes: 50, preset: "Maker hour", known: true });
    expect(dryDetail(must(r).run, timeOf)).toBe("50 minutes, ending at 10:50. That is your Maker hour preset.");
    expect(dryCaption(must(r).run)).toBe("“Pricing copy” would start");
  });

  it("takes 25 minutes when none are given, as the worker does", () => {
    expect(ask("start")?.label).toBe("Would start a focus block for 25 minutes, ending at 10:25");
  });

  it("refuses what the worker refuses: a length out of range, a block already running, another workspace", () => {
    expect(ask("start", { minutes: 10 })?.run).toMatchObject({ kind: "refused", problem: "Minutes must be between 15 and 180." });
    expect(ask("start", { minutes: 200 })?.label).toBe("Focus would refuse this: a block is 15 to 180 minutes");
    const busy = ask("start", { minutes: 25 }, running());
    expect(busy?.label).toBe("Focus would refuse this: “Pricing copy” is already running");
    expect(busy?.run).toMatchObject({ kind: "refused", problem: "“Pricing copy” is already running (16 minutes left). Finish or cancel it first." });
    expect(ask("start", { expectedWorkspace: "local:two" })?.run).toMatchObject({ kind: "refused" });
    expect(ask("start", { expectedWorkspace: "local:one" })?.run.kind).toBe("start");
  });

  it("before the timer is read, says it would start only if none is running", () => {
    const r = ask("start", { minutes: 30 }, idle({ status: null }));
    expect(r?.label).toBe("Would start a focus block for 30 minutes, if no block is running");
    expect(r?.run).toMatchObject({ known: false });
  });

  it("starts again after a block that has just run out, as the worker settles it first", () => {
    expect(ask("start", {}, running({ remainingSeconds: 0 }))?.run.kind).toBe("start");
  });
});

describe("changing a running block", () => {
  it("pauses with the time left, and refuses a block already paused", () => {
    expect(ask("pause", {}, running())?.label).toBe("“Pricing copy” would pause with 16 minutes left");
    expect(ask("pause", {}, running({ status: "paused" }))?.run).toMatchObject({ kind: "refused", problem: "The block is already paused." });
  });

  it("resumes with the new end time, and refuses one that is not paused", () => {
    const r = ask("resume", {}, running({ status: "paused", remainingSeconds: 600 }));
    expect(r?.label).toBe("“Pricing copy” would go on with 10 minutes left, ending at 10:10");
    expect(ask("resume", {}, running())?.run.kind).toBe("refused");
  });

  it("finishing keeps the minutes focused, counted as the worker records them", () => {
    const r = ask("complete", {}, running());
    expect(r?.label).toBe("“Pricing copy” would end now and keep 10 minutes focused");
    expect(dryDetail(must(r).run, timeOf)).toBe("10 of 25 minutes would go in your recent focus, as block 3 today.");
  });

  it("cancelling says nothing is recorded and that finishing early would keep them", () => {
    const r = ask("cancel", {}, running());
    expect(r?.label).toBe("“Pricing copy” would end now and record nothing: 10 minutes focused would not count");
    expect(dryCaption(must(r).run)).toBe("“Pricing copy” would end, not kept");
    expect(dryDetail(must(r).run, timeOf)).toBe("The 10 minutes focused so far would not be recorded. Finishing early keeps them instead.");
    expect(ask("cancel", {}, running({ title: "", remainingSeconds: 25 * 60 }))?.label).toBe("The focus block would end now and record nothing");
  });

  it("says there is nothing to change with no block, a block that ran out, or before the timer is read", () => {
    for (const op of ["pause", "resume", "complete", "cancel"]) {
      expect(ask(op)?.label).toBe("No focus block is running, so this would do nothing");
      expect(ask(op, {}, running({ remainingSeconds: 0 }))?.run.kind).toBe("refused");
      expect(ask(op, {}, idle({ status: null }))?.run).toMatchObject({ kind: op, known: false });
    }
  });

  it("keeps every label to one short line, even for a long or odd intention", () => {
    const odd = running({ title: `Ship ${"the pricing page ".repeat(10)}‮` });
    for (const op of ["pause", "resume", "complete", "cancel"]) {
      const r = ask(op, {}, odd);
      expect(r?.label.length).toBeLessThanOrEqual(120);
      expect(r?.label).not.toMatch(/[\p{Cc}\p{Cf}]/u);
    }
  });
});

it("draws nothing for its reads, the alarm, presets and other apps' actions", () => {
  for (const id of ["focus.session.status.v1", "focus.session.alarm.v1", "focus.presets.save.v1", "focus.widget.active.v1", "notes.create.v1"]) {
    expect(focusDryRun({ action: id, input: {} }, running())).toBeNull();
  }
});

it("counts focused minutes and time left the way the worker and the dial do", () => {
  expect(focusedMinutes(25, 25 * 60)).toBe(0);
  expect(focusedMinutes(25, 0)).toBe(25);
  expect(focusedMinutes(25, 14 * 60 + 31)).toBe(10);
  expect(leftWords(59)).toBe("under a minute");
  expect(leftWords(61)).toBe("2 minutes");
});

it("declares a valid preview on exactly the actions it dry-runs, so the shell asks for those alone", () => {
  const declared = manifest.actions.filter((a) => "preview" in a);
  expect(declared.map((a) => a.id).sort()).toEqual(["focus.session.cancel.v1", "focus.session.complete.v1", "focus.session.pause.v1", "focus.session.resume.v1", "focus.session.start.v1"]);
  for (const a of declared) {
    expect(checkActionPreview((a as { preview: unknown }).preview, a.input).ok).toBe(true);
    expect(a.sideEffect).toBe("local");
  }
});
