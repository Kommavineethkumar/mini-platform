// The bar knows the pane, Focus's dry runs (CONTRACT § 5, "A dry run in the pane"): what starting, pausing, resuming,
// finishing or cancelling a block would do, worked out only from the timer the view holds.
import { describe, expect, it } from "vitest";
import { checkActionPreview } from "@mini/types";
import manifest from "../manifest.json";
import { dryCaption, dryDetail, dryUndo, focusDryRun, focusedMinutes, leftWords, type FocusDryContext } from "../src/barPreview";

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
    expect(ask("start", { minutes: 9 })?.run).toMatchObject({ kind: "refused", problem: "Minutes must be between 10 and 180." });
    expect(ask("start", { minutes: 200 })?.label).toBe("Focus would refuse this: a block is 10 to 180 minutes");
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

describe("more time for a block", () => {
  it("says the new end, or the time left while paused, and that Undo takes it back", () => {
    const r = must(ask("extend", { minutes: 5 }, running({ remainingSeconds: 600 })));
    expect(r.label).toBe("“Pricing copy” would get 5 more minutes, ending at 10:15");
    expect(dryDetail(r.run, timeOf)).toBe("15 minutes left, ending at 10:15.");
    expect(dryUndo(r.run)).toBe("For 10 minutes, Undo in the bar can take the minutes back.");
    expect(must(ask("extend", {}, running({ status: "paused", remainingSeconds: 600 }))).label).toBe("“Pricing copy” would get 5 more minutes, with 15 minutes left");
  });

  it("says the end a running block would have instead, and refuses one that is too near or while paused", () => {
    const r = must(ask("extend", { endsAt: new Date(NOW + 8 * 60_000).toISOString() }, running({ remainingSeconds: 40 * 60, durationMin: 50 })));
    expect(r.label).toBe("“Pricing copy” would lose 32 minutes, ending at 10:08");
    expect(dryDetail(r.run, timeOf)).toBe("8 minutes left, ending at 10:08.");
    expect(ask("extend", { endsAt: new Date(NOW + 30_000).toISOString() }, running())?.run).toMatchObject({ kind: "refused" });
    expect(ask("extend", { endsAt: "soon" }, running())?.run).toMatchObject({ kind: "refused", problem: "Give the time the block should end." });
    expect(ask("extend", { endsAt: new Date(NOW + 8 * 60_000).toISOString() }, running({ status: "paused" }))?.run).toMatchObject({ kind: "refused" });
  });

  it("refuses with no block, past the longest block, and says so before the timer is read", () => {
    expect(ask("extend")?.run).toMatchObject({ kind: "refused", problem: "No focus block is running." });
    expect(ask("extend", { minutes: 10 }, running({ durationMin: 175 }))?.label).toBe("Focus would refuse this: a focus block can be at most 180 minutes long");
    expect(ask("extend", {}, idle({ status: null }))?.run).toMatchObject({ kind: "extend", known: false });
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
  expect(declared.map((a) => a.id).sort()).toEqual(["focus.session.cancel.v1", "focus.session.complete.v1", "focus.session.extend.v1", "focus.session.pause.v1", "focus.session.restore.v1", "focus.session.resume.v1", "focus.session.start.v1"]);
  for (const a of declared) {
    expect(checkActionPreview((a as { preview: unknown }).preview, a.input).ok).toBe(true);
    expect(a.sideEffect).toBe("local");
  }
});

describe("one undo: the strip says whether Undo in the bar can take it back", () => {
  it("says so for start, pause, resume and cancel, and that finishing can't be taken back", () => {
    expect(dryUndo(must(ask("start")).run)).toBe("For 10 minutes, Undo in the bar can cancel it again.");
    expect(dryUndo(must(ask("pause", {}, running())).run)).toBe("For 10 minutes, Undo in the bar can let it go on.");
    expect(dryUndo(must(ask("resume", {}, running({ status: "paused" }))).run)).toBe("For 10 minutes, Undo in the bar can pause it again.");
    expect(dryUndo(must(ask("cancel", {}, running())).run)).toBe("For 10 minutes, Undo in the bar can bring it back, if its time has not run out.");
    expect(dryUndo(must(ask("complete", {}, running())).run)).toMatch(/^Undo in the bar can't take this back/);
  });

  it("says nothing where Focus would refuse or can't tell yet", () => {
    expect(dryUndo(must(ask("pause")).run)).toBeNull();
    expect(dryUndo(must(ask("pause", {}, idle({ status: null }))).run)).toBeNull();
    expect(dryUndo(must(ask("start", { minutes: 5 })).run)).toBeNull();
  });
});

describe("bring back a cancelled block", () => {
  const cancelled = (over: Partial<NonNullable<FocusDryContext["cancelled"]>> = {}) =>
    idle({ title: "Pricing copy", cancelled: { title: "Pricing copy", endsAt: NOW + 12 * 60_000, cancelledAt: NOW - 2 * 60_000, ...over } });

  it("says a running block comes back with its time left and when it ends, and that Undo can cancel it again", () => {
    const r = must(ask("restore", {}, cancelled()));
    expect(r.label).toBe("“Pricing copy” would come back with 12 minutes left, ending at 10:12");
    expect(dryCaption(r.run)).toBe("“Pricing copy” would come back");
    expect(dryDetail(r.run, timeOf)).toBe("Its time kept running while it was cancelled: 12 minutes left, ending at 10:12.");
    expect(dryUndo(r.run)).toBe("For 10 minutes, Undo in the bar can cancel it again.");
  });

  it("brings a paused block back paused, by what the undo says or by the time it kept", () => {
    const kept = must(ask("restore", {}, cancelled({ remainingMs: 7 * 60_000 })));
    expect(kept.label).toBe("“Pricing copy” would come back paused, with 7 minutes left");
    expect(dryDetail(kept.run, timeOf)).toBe("Still paused, with 7 minutes left.");
    expect(must(ask("restore", { status: "paused" }, cancelled({ remainingMs: 60_000 }))).run).toMatchObject({ kind: "restore", paused: true });
  });

  it("refuses what the worker refuses: nothing cancelled, too long ago, a running block whose time ran out", () => {
    expect(must(ask("restore")).run).toMatchObject({ kind: "refused", problem: "There is no cancelled focus block to bring back." });
    expect(must(ask("restore", {}, running())).label).toBe("Focus would refuse this: another block is running");
    expect(must(ask("restore", {}, cancelled({ cancelledAt: NOW - 11 * 60_000 }))).run).toMatchObject({ kind: "refused", problem: "That block was cancelled more than 10 minutes ago, so it stays cancelled." });
    expect(must(ask("restore", {}, cancelled({ endsAt: NOW - 1 }))).label).toBe("Focus would refuse this: that block's time ran out after it was cancelled, so it stays cancelled");
    expect(must(ask("restore", {}, idle({ status: null }))).run).toMatchObject({ kind: "restore", known: false });
  });
});
