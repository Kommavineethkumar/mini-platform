// AGT-02 (ask and watch a run): the step a live run's sidebar row names, and the footer line under a finished run.
import { describe, expect, it } from "vitest";
import type { FileRecord, Run, Step } from "../src/core/types";
import { LIVE_STEP_MAX, WORKING, changesLine, liveRowTitle, liveStepTitle, retryWords, runChanges, runEnd, runSummaryLine, stepCount } from "../src/ui/run/summary";
import { dur as realDur } from "../src/ui/common";
import { chatEntries, publishSidebar } from "../src/ui/sidebar";

let n = 0;
const step = (p: Partial<Step>): Step => ({ id: `s${++n}`, kind: "tool", title: "A step", status: "ok", startedAt: 0, ...p });
const run = (p: Partial<Run> = {}): Run => ({
  id: "r1", conversationId: "c1", title: "Q3 invoices", prompt: "Compare", status: "running", startedAt: 1000, mode: "ask", research: false, maxSteps: 25,
  steps: [], segments: [], tokens: { inputTokens: 0, outputTokens: 0 }, grantsUsed: [], sources: [], origin: "ui", ...p,
}) as Run;
const file = (p: Partial<FileRecord>): FileRecord => ({ action: "notes.create.v1", app: "dev.mini.notes", existed: false, at: 0, ...p });
const dur = (ms: number) => `${(ms / 1000).toFixed(1)}s`;

describe("the live row's step", () => {
  it("names the step a running run is on, with an ellipsis", () => {
    const r = run({ steps: [step({ title: "Read invoices" }), step({ title: "Comparing 212 rows", status: "running" })] });
    expect(liveStepTitle(r)).toBe("Comparing 212 rows…");
    expect(liveRowTitle(r)).toBe("Comparing 212 rows…");
  });

  it("shortens a long title to fit, with one ellipsis", () => {
    const long = "Comparing every one of the 212 invoice rows with nine vendor budgets";
    const t = liveStepTitle(run({ steps: [step({ title: long, status: "running" })] })) ?? "";
    expect(t.length).toBe(LIVE_STEP_MAX);
    expect(t.endsWith("…")).toBe(true);
    expect(t.endsWith("……")).toBe(false);
    expect(long.startsWith(t.slice(0, -1).trimEnd())).toBe(true);
  });

  it("keeps the title to one line of plain words", () => {
    expect(liveStepTitle(run({ steps: [step({ title: "Read\n“Vendor‮budgets”", status: "running" })] }))).toBe("Read “Vendor budgets”…");
  });

  it("says Working… when no step is known: between steps, before the first, or a model turn", () => {
    expect(liveRowTitle(run())).toBe(WORKING);
    expect(liveRowTitle(run({ steps: [step({ title: "Read invoices" })] }))).toBe(WORKING);
    expect(liveRowTitle(run({ steps: [step({ kind: "model", title: "claude", status: "running" })] }))).toBe(WORKING);
    expect(liveRowTitle(run({ steps: [step({ title: "   ", status: "running" })] }))).toBe(WORKING);
    expect(liveRowTitle(undefined)).toBe(WORKING);
    expect(liveRowTitle(run({ status: "done", steps: [step({ title: "Comparing", status: "running" })] }))).toBe(WORKING);
  });

  it("names the step only for a run the person started, that may share what it does", () => {
    const steps = [step({ title: "Comparing 212 rows", status: "running" })];
    expect(liveRowTitle(run({ steps, origin: "worker" }))).toBe(WORKING);
    expect(liveRowTitle(run({ steps, triggerSource: "trigger:t1" }))).toBe(WORKING);
    expect(liveRowTitle(run({ steps, parentRunId: "p" }))).toBe(WORKING);
    expect(liveRowTitle(run({ steps, context: { incognito: true } }))).toBe(WORKING);
    expect(liveRowTitle(run({ steps: [step({ title: "Read page", status: "ok", output: { private: true } }), ...steps] }))).toBe(WORKING);
  });

  it("is the sidebar run row's title, from the latest copy of the run", () => {
    const convs = [{ id: "c1", title: "Q3 invoices", updatedAt: 2, lastRunId: "r1", lastStatus: "running" }] as never;
    const live = run({ steps: [step({ title: "Comparing 212 rows", status: "running" })] });
    const row = (runs?: Record<string, Run>) => chatEntries(convs, undefined, undefined, undefined, runs).find((e) => e.kind === "run");
    expect(row({ r1: live })?.title).toBe("Comparing 212 rows…");
    expect(row()?.title).toBe("Working…");
    expect(row({ other: live })?.title).toBe("Working…");
    // Waiting and interrupted rows keep their own words.
    const waiting = [{ id: "c1", title: "Q3", updatedAt: 2, lastRunId: "r1", lastStatus: "waiting" }] as never;
    expect(chatEntries(waiting, undefined, undefined, undefined, { r1: live }).find((e) => e.kind === "run")?.title).toBe("Needs your approval");
    const cut = [{ id: "c1", title: "Q3", updatedAt: 2, lastRunId: "r1", lastStatus: "interrupted" }] as never;
    expect(chatEntries(cut, undefined, undefined, undefined, { r1: live }).find((e) => e.kind === "run")?.title).toBe("Interrupted");
  });

  it("goes to the sidebar on the Agent's own sidebar channel, and follows the run's next step", async () => {
    const sets: { id: string; title: string }[][] = [];
    const mini = { sidebar: { set: async (e: never) => { sets.push(e); }, on: () => () => {} } };
    let listener = () => {};
    const state = { convs: [{ id: "c1", title: "Q3", updatedAt: 2, lastRunId: "r1", lastStatus: "running" }], runs: { r1: run({ steps: [step({ title: "Reading “Vendor budgets”", status: "running" })] }) } };
    const c = { state, runningConversations: () => new Set(["c1"]), subscribe: (f: () => void) => { listener = f; return () => {}; } };
    const stop = publishSidebar(mini as never, c as never);
    expect(sets.at(-1)?.find((e) => e.id === "run:r1")?.title).toBe("Reading “Vendor budgets”…");
    state.runs = { r1: run({ steps: [step({ title: "Reading “Vendor budgets”" }), step({ title: "Comparing 212 rows", status: "running" })] }) };
    listener();
    await new Promise((r) => setTimeout(r, 300));
    expect(sets.at(-1)?.find((e) => e.id === "run:r1")?.title).toBe("Comparing 212 rows…");
    stop();
  });
});

describe("what a run changed", () => {
  it("says nothing changed for a run that only read", () => {
    const r = run({ status: "done", steps: [step({ action: "files.read.v1", risk: "read" }), step({ kind: "model", action: "m" }), step({ action: "browser.navigate.v1", risk: "write_external" }), step({ action: "browser.read.v1", risk: "read" })] });
    expect(runChanges(r)).toEqual({ files: 0, notes: 0, items: 0, tabs: 0, messages: 0, pageActions: 0, memories: 0, other: 0, unsure: false });
    expect(changesLine(runChanges(r))).toBe("Nothing changed on your computer");
  });

  it("counts files and notes written once each, tabs opened, messages sent, page actions, memories and other writes", () => {
    const r = run({
      status: "done",
      files: [file({ id: "n1", title: "Note" }), file({ id: "n1", title: "Note" }), file({ action: "editor.write.v1", app: "dev.mini.editor", path: "/a/b.md", existed: true })],
      memory: { used: 2, saved: 1, proposed: 3 },
      steps: [
        step({ action: "notes.create.v1", risk: "write_local" }),
        step({ action: "notes.create.v1", risk: "write_local" }),
        step({ action: "editor.write.v1", risk: "write_local" }),
        step({ action: "browser.open.v1", risk: "write_local" }),
        step({ action: "browser.tab.new.v1", risk: "write_local" }),
        step({ action: "mail.send.v1", risk: "send_publish" }),
        step({ action: "browser.click.v1", risk: "write_external" }),
        step({ action: "browser.type.v1", risk: "write_external" }),
        step({ action: "calendar.create.v1", risk: "write_external" }),
      ],
    });
    expect(runChanges(r)).toEqual({ files: 1, notes: 1, items: 0, tabs: 2, messages: 1, pageActions: 2, memories: 1, other: 1, unsure: false });
    expect(changesLine(runChanges(r))).toBe("1 file and 1 note written, 2 tabs opened, 1 message sent, 2 actions on pages, 1 memory saved, 1 other change");
  });

  it("leaves out what did not happen: simulated, refused, failed and blocked steps", () => {
    const r = run({
      status: "done", dryRun: true,
      steps: [
        step({ action: "mail.send.v1", risk: "send_publish", simulated: true }),
        step({ action: "notes.delete.v1", risk: "destructive", status: "denied" }),
        step({ action: "calendar.create.v1", risk: "write_external", status: "error" }),
        step({ action: "browser.click.v1", risk: "write_external", blocked: true }),
      ],
    });
    expect(changesLine(runChanges(r))).toBe("Nothing changed on your computer");
  });

  it("never says nothing changed when the record is not complete", () => {
    expect(changesLine(runChanges(run({ status: "done", steps: [step({ kind: "agent", action: "local_agent.edit", risk: "write_local" })] })))).toBe("Some changes may not be listed");
    expect(changesLine(runChanges(run({ status: "done", steps: [step({ kind: "agent", action: "local_agent.read", risk: "read" })] })))).toBe("Nothing changed on your computer");
    expect(runChanges(run({ status: "done", steps: [step({ action: "calendar.create.v1", risk: "write_external", unsettled: true })] }))).toMatchObject({ other: 0, unsure: true });
    expect(changesLine(runChanges(run({ status: "interrupted", steps: [step({ action: "mail.send.v1", risk: "send_publish", status: "running" })] })))).toBe("Some changes may not be listed");
    expect(changesLine(runChanges(run({ status: "stopped", steps: [step({ action: "mail.send.v1", risk: "send_publish", status: "stopped" })] })))).toBe("Some changes may not be listed");
    // A sub-task whose record is not here.
    const parent = run({ status: "done", steps: [step({ virtual: "delegate", subRunId: "sub1" }), step({ action: "browser.open.v1", risk: "write_local" })] });
    expect(changesLine(runChanges(parent))).toBe("1 tab opened, some may not be listed");
  });

  it("names what was written by kind: files, notes and other items, singular and plural", () => {
    const of = (files: FileRecord[]) => changesLine(runChanges(run({ status: "done", files })));
    expect(of([file({ id: "n1" })])).toBe("1 note written");
    expect(of([file({ id: "n1" }), file({ id: "n2" })])).toBe("2 notes written");
    const path = (p: string) => file({ action: "editor.write.v1", app: "dev.mini.editor", path: p, existed: true });
    expect(of([path("/a.md")])).toBe("1 file written");
    expect(of([path("/a.md"), path("/b.md")])).toBe("2 files written");
    expect(of([path("/a.md"), file({ id: "n1" })])).toBe("1 file and 1 note written");
    expect(of([path("/a.md"), path("/b.md"), file({ id: "n1" }), file({ action: "todo.create.v1", app: "dev.x.todo", id: "t1" })])).toBe("2 files, 1 note and 1 item written");
  });

  it("does not claim nothing changed when a local agent tool never reported its outcome", () => {
    const unfinished = step({ kind: "agent", action: "local_agent.edit", status: "stopped" });
    const read = step({ kind: "agent", action: "local_agent.read", status: "stopped", risk: "read" });
    expect(changesLine(runChanges(run({ status: "stopped", steps: [unfinished, read] })))).toBe("Some changes may not be listed");
    expect(changesLine(runChanges(run({ status: "stopped", steps: [read] })))).toBe("Nothing changed on your computer");
  });

  it("does not claim an unconfirmed send or tab opening definitely happened", () => {
    const send = step({ action: "mail.send.v1", risk: "send_publish", unsettled: true });
    const tab = step({ action: "browser.open.v1", risk: "write_local", unsettled: true });
    expect(runChanges(run({ status: "done", steps: [send, tab] }))).toMatchObject({ messages: 0, tabs: 0, unsure: true });
    const confirmed = step({ action: "mail.send.v1", risk: "send_publish" });
    expect(changesLine(runChanges(run({ status: "done", steps: [confirmed, send, tab] })))).toBe("1 message sent, some may not be listed");
  });

  it("counts what the sub-agent runs it started changed", () => {
    const sub = run({ id: "sub1", status: "done", files: [file({ id: "n9" })], steps: [step({ action: "notes.create.v1", risk: "write_local" })] });
    const kid = run({ id: "sub2", status: "done", steps: [step({ action: "mail.send.v1", risk: "send_publish" })] });
    const parent = run({ status: "done", steps: [step({ virtual: "delegate", subRunId: "sub1" }), step({ virtual: "delegate", virtualKind: "fanout", children: [{ id: "k", subRunId: "sub2", task: "t", status: "done", startedAt: 0 }] })] });
    expect(changesLine(runChanges(parent, { sub1: sub, sub2: kid }))).toBe("1 note written, 1 message sent");
    // A sub-run listed twice counts once.
    const twice = run({ status: "done", steps: [step({ virtual: "delegate", subRunId: "sub2" }), step({ virtual: "delegate", subRunId: "sub2" })] });
    expect(runChanges(twice, { sub2: kid }).messages).toBe(1);
  });
});

describe("the footer line", () => {
  it("reads the time and what changed, with no step count (that waits in the tooltip)", () => {
    const steps = [step({ action: "files.read.v1", risk: "read" }), step({ action: "notes.read.v1", risk: "read" }), step({ action: "notes.read.v1", risk: "read" }), step({ action: "compute.v1", risk: "read" }), step({ kind: "model", action: "m" })];
    const r = run({ status: "done", steps, endedAt: 4300 });
    expect(stepCount(r)).toBe(4);
    expect(runSummaryLine(r, {}, dur)).toBe("3.3s · Nothing changed on your computer");
  });

  it("leaves out a time it does not have", () => {
    expect(runSummaryLine(run({ status: "done", steps: [step({ action: "notes.create.v1", risk: "write_local" })], files: [file({ id: "n" })], endedAt: 1500 }), undefined, dur)).toBe("0.5s · 1 note written");
    expect(runSummaryLine(run({ status: "done", endedAt: 2000 }), undefined, dur)).toBe("1.0s · Nothing changed on your computer");
    expect(runSummaryLine(run({ status: "interrupted" }), undefined, dur)).toBe("Nothing changed on your computer");
  });

  it("times an interrupted run from start to its recorded end, else to when it was last seen, never as none", () => {
    const reads = [step({ action: "notes.read.v1", risk: "read", startedAt: 1000, endedAt: 3000 }), step({ action: "notes.create.v1", risk: "write_local", status: "waiting", startedAt: 4000, request: "req_1" })];
    expect(runSummaryLine(run({ status: "interrupted", startedAt: 0, endedAt: 42_000, steps: reads }), undefined, realDur)).toMatch(/^42s · /);
    // An older record with no end: its owner's last heartbeat, or its latest step.
    expect(runSummaryLine(run({ status: "interrupted", startedAt: 0, steps: reads, resume: { heartbeatAt: 65_000 } as Run["resume"] }), undefined, realDur)).toMatch(/^1m 05s · /);
    // Its latest step is one it never left: that it began says nothing about how long it waited there, so no time.
    expect(runEnd({ startedAt: 0, steps: reads })).toBeUndefined();
    expect(runSummaryLine(run({ status: "interrupted", startedAt: 0, steps: reads }), undefined, realDur)).toMatch(/^(?!\d)/);
    expect(runEnd({ startedAt: 0, steps: reads.slice(0, 1) })).toBe(3000);
    // Nothing known after the start: no time at all, not "0s".
    const line = runSummaryLine(run({ status: "interrupted", startedAt: 5000, steps: [step({ startedAt: 5000 })] }), undefined, realDur);
    expect(line).not.toMatch(/\b0s\b/);
    expect(line.split(" · ")).toHaveLength(1);
    expect(runEnd({ startedAt: 5000 })).toBeUndefined();
  });

  it("says no time for a run interrupted while it waited, whose recorded end is only when the wait began", () => {
    // handoff-4: the run waited about 9s on a request, then lost its owner before a heartbeat fell inside the wait, so
    // recovery recorded its end as its last sign of life, the moment the wait began ("Interrupted after under 1s").
    const waited = [step({ action: "notes.read.v1", risk: "read", startedAt: 100, endedAt: 300 }), step({ action: "notes.create.v1", risk: "write_local", status: "waiting", startedAt: 400, request: "req_1" })];
    expect(runEnd({ status: "interrupted", startedAt: 0, endedAt: 450, steps: waited })).toBeUndefined();
    expect(runSummaryLine(run({ status: "interrupted", startedAt: 0, endedAt: 450, steps: waited }), undefined, realDur)).not.toMatch(/under 1s|\d+s\b/);
    // A heartbeat well inside the wait proves it was still waiting then: that end stands.
    expect(runEnd({ status: "interrupted", startedAt: 0, endedAt: 12_000, steps: waited })).toBe(12_000);
    // A run that ended in another way keeps its recorded end, open step or not.
    expect(runEnd({ status: "stopped", startedAt: 0, endedAt: 450, steps: waited })).toBe(450);
    expect(runEnd({ status: "interrupted", startedAt: 0, endedAt: 450, steps: waited.slice(0, 1) })).toBe(450);
  });
});

describe("retryWords", () => {
  const first = { attempt: 1, startedAt: 0, endedAt: 10, error: "upstream", errorClass: "transient" as const };
  it("says a model call is tried again, only while nothing has come back", () => {
    const thinking = { id: "m", kind: "model" as const, title: "Model", status: "running" as const, startedAt: 0 };
    expect(retryWords({ steps: [thinking], attempts: [first, { attempt: 2, startedAt: 10 }] })).toBe("The model did not answer. Trying again…");
    expect(retryWords({ steps: [thinking], attempts: [{ ...first, errorClass: "rate_limit" }, { attempt: 2, startedAt: 10 }] })).toBe("The model is busy. Trying again…");
    expect(retryWords({ steps: [thinking], attempts: [first, { attempt: 2, startedAt: 10, fallback: true }] })).toBe("The model did not answer. Trying another one…");
    expect(retryWords({ steps: [{ ...thinking, endedAt: 12 }], attempts: [first, { attempt: 2, startedAt: 10 }] })).toBeUndefined();
    expect(retryWords({ steps: [thinking] })).toBeUndefined();
    expect(retryWords({ steps: [thinking], attempts: [first, { attempt: 7, startedAt: 10, waits: 4 }] })).toBe("Still no answer from the model. Mini keeps trying…");
    expect(retryWords({ steps: [thinking], attempts: [{ ...first, errorClass: "rate_limit" }, { attempt: 7, startedAt: 10, waits: 4 }] })).toBe("The model is still busy. Mini keeps trying…");
  });
});
