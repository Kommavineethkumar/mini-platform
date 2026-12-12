// The bar knows the pane, the Agent's dry runs (CONTRACT § 5, "A dry run in the pane"): what stopping, pausing, resuming or
// steering a run, starting a new chat or forking one would do, worked out only from what the view holds.
import { describe, expect, it } from "vitest";
import { checkActionPreview } from "@mini/types";
import manifest from "../manifest.json";
import { agentDryContext, agentDryRun, type AgentDryContext, type AgentDryState, type KnownRun } from "../src/ui/barPreview";

const T0 = Date.UTC(2026, 11, 11, 10, 0, 0);
const run = (over: Partial<KnownRun> = {}): KnownRun => ({ id: "run-a", title: "Fix the build", chatId: "c1", status: "running", startedAt: T0, steps: 3, headless: false, paused: false, pausing: false, sub: false, subsGoing: [], ...over });
const chat = (over: Record<string, unknown> = {}) => ({
  id: "c1", title: "Ring buffers", createdAt: T0, updatedAt: T0,
  history: [
    { role: "user", content: [{ type: "text", text: "Look at the queue" }] }, { role: "assistant", content: [{ type: "text", text: "Done." }] },
    { role: "user", content: [{ type: "text", text: "Now fix the build" }] }, { role: "assistant", content: [{ type: "text", text: "Fixed." }] },
  ],
  items: [
    { id: "u1", kind: "user", text: "Look at the queue" },
    { id: "r1", kind: "run", runId: "run-old" },
    { id: "u2", kind: "user", text: "Now fix the build" },
    { id: "r2", kind: "run", runId: "run-a" },
  ],
  ...over,
}) as unknown as NonNullable<AgentDryContext["open"]>;
const ctx = (over: Partial<AgentDryContext> = {}): AgentDryContext => ({ open: chat(), chats: [{ id: "c1", title: "Ring buffers" }, { id: "c2", title: "Pricing" }], runs: [run()], listed: true, runningChats: 1, ...over });
const ask = (action: string, input: Record<string, string | number | boolean> = {}, c = ctx()) => agentDryRun({ action: `agent.${action}.v1`, input }, c);
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("missing"); return v; };
const NAMES = /Fix the build|Ring buffers|Pricing|tests pass|Look at/;

describe("stop", () => {
  it("names the newest run going, in its chat, and says it stops in a couple of seconds", () => {
    const r = must(ask("run.cancel", {}, ctx({ runs: [run({ id: "old", title: "Older", startedAt: T0 - 60_000 }), run()] })));
    expect(r.run).toMatchObject({ kind: "stop", refused: false, caption: "Would stop “Fix the build”" });
    expect(r.run.detail).toEqual(["“Fix the build” in “Ring buffers”, 3 steps so far.", "It stops within a couple of seconds. Its steps so far stay in the chat."]);
    expect(r.label).toBe("Would stop the newest run going, 3 steps in");
  });

  it("says a run with no view stops at its next step", () => {
    expect(ask("run.cancel", {}, ctx({ runs: [run({ headless: true })] }))?.run.detail[1]).toBe("It has no view, so it stops at its next step. Its steps so far stay in the chat.");
  });

  it("warns that with no run named a sub-agent's task is the one that stops", () => {
    const r = must(ask("run.cancel", {}, ctx({ runs: [run({ subsGoing: ["Read the logs"] })] })));
    expect(r.run.caption).toBe("Would stop a sub-task of “Fix the build”, not the run itself");
    expect(r.run.detail[0]).toBe("With no run named, the Agent takes the newest run going: the sub-agent working on “Read the logs”.");
    expect(r.label).toBe("Would stop the newest run going, a sub-agent's task");
  });

  it("names the run asked for, even when it is not the newest", () => {
    const c = ctx({ runs: [run({ id: "old", title: "Older", startedAt: T0 - 1 }), run({ subsGoing: ["Read the logs"] })] });
    const r = must(ask("run.cancel", { task: "old" }, c));
    expect(r.run.caption).toBe("Would stop “Older”");
    expect(r.label).toBe("Would stop the named run, 3 steps in");
  });

  it("refuses a run that has finished and when nothing is going, and is unsure when the list was not read", () => {
    expect(ask("run.cancel", { task: "run-a" }, ctx({ runs: [run({ status: "done" })] }))?.run).toMatchObject({ refused: true, caption: "Nothing would stop: that run has finished" });
    expect(ask("run.cancel", {}, ctx({ runs: [] }))?.run).toMatchObject({ refused: true, caption: "Nothing would stop: no run is going" });
    const unsure = must(ask("run.cancel", {}, ctx({ runs: [], listed: false })));
    expect(unsure.run.refused).toBe(false);
    expect(unsure.run.detail[1]).toMatch(/started elsewhere/);
    expect(ask("run.cancel", {}, ctx({ listed: false }))?.run.detail).toContain("A run started elsewhere since this view last looked (a routine, the CLI) could be newer, and that one would be taken instead.");
  });

  it("does not guess about a run it never loaded", () => {
    const r = must(ask("run.cancel", { task: "run-zz" }));
    expect(r.run).toMatchObject({ refused: false, caption: "Would stop that run, if it is still going" });
    expect(r.run.detail[0]).toBe("This view hasn't loaded the run “run-zz”, so it can't say what it is.");
  });
});

describe("pause and resume", () => {
  it("holds a running run at its next step, and says a headless one stops after a few minutes", () => {
    expect(ask("run.pause")?.run).toMatchObject({ kind: "pause", caption: "“Fix the build” would hold at its next step" });
    expect(ask("run.pause", {}, ctx({ runs: [run({ headless: true })] }))?.run.detail[1]).toBe("It has no view, so it can stay paused a few minutes at most, then it stops.");
  });

  it("changes nothing for a run already paused or pausing", () => {
    expect(ask("run.pause", {}, ctx({ runs: [run({ paused: true })] }))?.run).toMatchObject({ refused: true, caption: "Nothing would change: “Fix the build” is already paused" });
    expect(ask("run.pause", {}, ctx({ runs: [run({ pausing: true })] }))?.label).toBe("Nothing would change: that run is already pausing");
  });

  it("resumes only a paused run", () => {
    expect(ask("run.pause", { resume: true }, ctx({ runs: [run({ paused: true })] }))?.run).toMatchObject({ kind: "resume", refused: false, caption: "“Fix the build” would carry on from where it stopped" });
    expect(ask("run.pause", { resume: true })?.run).toMatchObject({ kind: "resume", refused: true, caption: "Nothing would change: “Fix the build” is not paused" });
  });

  it("warns about a sub-agent's task too", () => {
    expect(ask("run.pause", {}, ctx({ runs: [run({ subsGoing: ["Read the logs"] })] }))?.run.caption).toBe("Would pause a sub-task of “Fix the build”, not the run itself");
  });
});

describe("steer", () => {
  it("shows the message and the run that takes it, never the message in the bar's sentence", () => {
    const r = must(ask("run.steer", { task: "run-a", text: "Make sure the tests pass" }));
    expect(r.run).toMatchObject({ kind: "steer", refused: false, caption: "“Fix the build” would take this at its next step", quote: "Make sure the tests pass" });
    expect(r.label).toBe("The run would take the message at its next step (24 characters)");
    expect(ask("run.steer", { task: "run-a", text: "x" }, ctx({ runs: [run({ paused: true })] }))?.run.detail[1]).toBe("It is paused, so it reads the message once it carries on.");
  });

  it("refuses what the worker refuses: no run, an empty message, a finished run", () => {
    expect(ask("run.steer", { text: "hi" })?.run).toMatchObject({ refused: true, caption: "The Agent would refuse this: no run is named" });
    expect(ask("run.steer", { task: "run-a", text: "  " })?.run.caption).toBe("The Agent would refuse this: the message is empty");
    expect(ask("run.steer", { task: "run-a", text: "hi" }, ctx({ runs: [run({ status: "stopped" })] }))?.run).toMatchObject({ refused: true, caption: "Nothing would be sent: that run was stopped" });
  });
});

describe("new chat", () => {
  it("keeps the open chat and the running ones", () => {
    const r = must(ask("chat.new"));
    expect(r.run).toMatchObject({ kind: "new", refused: false, caption: "Would open a new, empty chat here" });
    expect(r.run.detail).toEqual(["“Ring buffers” stays in your chats.", "1 chat that is running keeps going."]);
    expect(r.label).toBe("Would open a new, empty chat; 1 running chat keeps going");
    expect(ask("chat.new", {}, ctx({ open: null }))?.run.refused).toBe(true);
  });
});

describe("fork", () => {
  it("counts what the copy starts with, whole or up to an item, and names the new chat", () => {
    const whole = must(ask("chat.fork", { conversationId: "c1" }));
    expect(whole.run.caption).toBe("Would make “Ring buffers (fork)”, a copy of “Ring buffers”");
    expect(whole.run.detail).toEqual(["It starts with 2 messages of yours and 2 answers.", "“Ring buffers” is left as it is."]);
    expect(whole.label).toBe("Would copy this chat into a new one: 2 messages, 2 answers");
    const part = must(ask("chat.fork", { conversationId: "c1", itemId: "u1", title: "Queue only" }));
    expect(part.run.caption).toBe("Would make “Queue only”, a copy of “Ring buffers”");
    expect(part.run.detail[0]).toBe("It starts with 1 message of yours and 1 answer, up to the item named.");
  });

  it("refuses an item the open chat does not have, and is unsure about a chat it does not list", () => {
    expect(ask("chat.fork", { conversationId: "c1", itemId: "nope" })?.run).toMatchObject({ refused: true, caption: "The Agent would refuse this: that chat has no such item" });
    expect(ask("chat.fork", {})?.run.refused).toBe(true);
    expect(ask("chat.fork", { conversationId: "c9" })?.run).toMatchObject({ refused: false, caption: "Would copy that chat into a new one, if it exists" });
    expect(ask("chat.fork", { conversationId: "c2" })?.run.detail[0]).toBe("It copies the whole chat.");
  });
});

describe("what goes to the shell", () => {
  it("draws nothing for other actions", () => {
    expect(ask("memory.remember", { text: "x" })).toBeNull();
    expect(agentDryRun({ action: "notes.create.v1", input: {} }, ctx())).toBeNull();
  });

  it("never names a chat, a run or the message in the bar's sentence, and keeps it short", () => {
    const c = ctx({ runs: [run({ subsGoing: ["Read the logs"] }), run({ id: "p", paused: true, startedAt: T0 - 5 })] });
    const asks: [string, Record<string, string | number | boolean>][] = [
      ["run.cancel", {}], ["run.cancel", { task: "p" }], ["run.pause", {}], ["run.pause", { task: "p", resume: true }],
      ["run.steer", { task: "run-a", text: "Make sure the tests pass" }], ["chat.new", {}], ["chat.fork", { conversationId: "c1" }], ["chat.fork", { conversationId: "c2", title: "Pricing again" }],
    ];
    for (const [a, input] of asks) {
      const r = must(ask(a, input, c));
      expect(r.label).not.toMatch(NAMES);
      expect(r.label.length).toBeLessThanOrEqual(120);
      expect(r.run.detail.length).toBeLessThanOrEqual(3);
    }
  });

  it("declares valid previews on exactly the actions it draws", () => {
    const drawn = ["agent.run.cancel.v1", "agent.run.pause.v1", "agent.run.steer.v1", "agent.chat.new.v1", "agent.chat.fork.v1"];
    const actions = (manifest as { actions: { id: string; sideEffect: string; preview?: unknown; input?: unknown }[] }).actions;
    for (const id of drawn) {
      const a = must(actions.find((x) => x.id === id));
      expect(checkActionPreview(a.preview, a.input).ok).toBe(true);
      expect(a.sideEffect).toBe("local");
    }
    expect(actions.filter((a) => a.preview).map((a) => a.id).sort()).toEqual([...drawn].sort());
  });
});

describe("the context", () => {
  const state = (over: Partial<AgentDryState> = {}): AgentDryState => ({
    conv: null, convs: [], sessions: {}, session: { running: false },
    tasks: { loaded: true, runs: [{ id: "row", title: "From the CLI", conversationId: "c3", status: "running", startedAt: T0 - 10, steps: 5, origin: "worker" }], pausing: ["row"] },
    runs: {
      "run-a": { id: "run-a", title: "Fix the build", conversationId: "c1", status: "running", startedAt: T0, origin: "ui", steps: [
        { kind: "model", status: "ok", title: "Think", startedAt: T0 },
        { kind: "tool", status: "ok", title: "Read", startedAt: T0 + 1 },
        { kind: "tool", status: "running", virtual: "delegate", subRunId: "sub-1", title: "Read the logs", startedAt: T0 + 2 },
        { kind: "tool", status: "running", title: "Fan out", startedAt: T0 + 3, children: [{ task: "Check the docs", status: "running" }, { task: "Done one", status: "done" }] },
      ] },
    },
    ...over,
  });

  it("joins the runs the view loaded with the Tasks list, counting tool steps and sub-agents going", () => {
    const c = agentDryContext(state({ sessions: { c1: { running: true, runId: "run-a" }, c2: { running: false } } }));
    expect(c.listed).toBe(true);
    expect(c.runningChats).toBe(1);
    expect(c.runs.find((r) => r.id === "row")).toMatchObject({ headless: true, pausing: true, steps: 5 });
    expect(c.runs.find((r) => r.id === "run-a")).toMatchObject({ steps: 3, subsGoing: ["Check the docs", "Read the logs"], headless: false });
  });

  it("counts a pause the open chat asked for, and an unread list as not listed", () => {
    const c = agentDryContext(state({ session: { running: true, runId: "run-a", pauseRequested: true }, tasks: { loaded: false, runs: [], pausing: [] } }));
    expect(c.listed).toBe(false);
    expect(c.runs.find((r) => r.id === "run-a")?.pausing).toBe(true);
  });
});
