// The words a bot's chat uses about the bot: the line under its name (its state, and why), the text beside its avatar
// while it works, and who started a run.
import { describe, expect, it } from "vitest";
import type { BotTrigger, DeadLetterEntry, Run, Step } from "../src/core/types";
import { botActivity, botStanding, botStateLine, runStartedBy } from "../src/ui/bot";

type View = Parameters<typeof botStanding>[0];
type Bot = Parameters<typeof botStanding>[1];

const view = (sessions: Record<string, unknown> = {}, runs: Record<string, Partial<Run>> = {}, deadLetters: Partial<DeadLetterEntry>[] = []): View =>
  ({ sessions, runs, deadLetters }) as unknown as View;
const step = (kind: Step["kind"], status: Step["status"], extra: Partial<Step> = {}): Step => ({ id: `${kind}-${status}`, kind, title: kind, status, startedAt: 1, ...extra });
const here = (run: Partial<Run>) => view({ b: { running: true, runId: "r", queue: [] } }, { r: run });
const bot = (extra: Partial<Bot> = {}): Bot => ({ id: "b", lastStatus: "done", ...extra });
const trigger = (extra: Partial<BotTrigger> = {}): BotTrigger => ({ id: "t1", kind: "schedule", label: "Daily digest", enabled: true, ...extra });
const line = (v: View, b: Bot = bot()) => botStateLine(botStanding(v, b));

describe("botStanding", () => {
  it("gives the same state the avatar draws, for every case", () => {
    const health = { consecutiveFailures: 3, totalRuns: 3, successRuns: 0, failedRuns: 3, circuitOpen: true };
    const cases: [View, Bot][] = [
      [view(), bot()],
      [view(), bot({ lastStatus: undefined })],
      [here({ status: "running", steps: [step("model", "running")] }), bot()],
      [here({ status: "running", steps: [step("tool", "running")] }), bot()],
      [here({ status: "waiting", steps: [step("tool", "waiting")] }), bot()],
      [here({ status: "running", steps: [], pause: { kind: "budget", used: 9, limit: 9 } }), bot()],
      [here({ status: "running", steps: [], paused: true }), bot()],
      [view(), bot({ lastStatus: "running" })],
      [view(), bot({ lastStatus: "waiting" })],
      [view(), bot({ lastStatus: "error" })],
      [view(), bot({ botHealth: health })],
      [view({}, {}, [{ conversationId: "b", status: "pending" }]), bot()],
      [view(), bot({ archived: true })],
      [view(), bot({ botTriggersOff: true })],
    ];
    for (const [v, b] of cases) expect(botStanding(v, b).state).toBe(botActivity(v, b));
  });
});

describe("botStateLine", () => {
  it("says a resting bot is ready, and that a bot that never ran has no runs yet", () => {
    expect(line(view())).toBe("Ready");
    expect(line(view(), bot({ lastStatus: "stopped" }))).toBe("Ready");
    expect(line(view(), bot({ lastStatus: undefined }))).toBe("No runs yet");
    // Started fresh: the open chat has no run of its own, but the bot has run before (its earlier chat is filed).
    expect(line(view(), bot({ lastStatus: undefined, freshAt: 5 }))).toBe("Ready");
  });

  it("says what a going run is doing: thinking, or the step it is on", () => {
    expect(line(here({ status: "running", steps: [step("model", "running")] }))).toBe("Thinking");
    expect(line(here({ status: "running", steps: [step("model", "ok"), step("tool", "running", { title: "Create a note" })] }))).toBe("Working: Create a note");
    // a run going somewhere else, whose steps this view does not have
    expect(line(view(), bot({ lastStatus: "running" }))).toBe("Working");
  });

  it("says what the bot waits on the person for", () => {
    expect(line(here({ status: "waiting", steps: [step("tool", "waiting", { title: "Which folder?", virtual: "ask" })] }))).toBe("Needs your answer");
    expect(line(here({ status: "waiting", steps: [step("tool", "waiting", { title: "Send mail" })] }))).toBe("Needs your approval");
    expect(line(here({ status: "running", steps: [], pause: { kind: "budget", used: 9, limit: 9 } }))).toBe("Reached its budget");
    expect(line(here({ status: "running", steps: [], paused: true }))).toBe("Paused by you");
    // waiting somewhere else: this view does not know for what
    expect(line(view(), bot({ lastStatus: "waiting" }))).toBe("Needs you");
  });

  it("names the trouble: stopped by failures first, then failed runs waiting, then a failed last run", () => {
    const health = { consecutiveFailures: 3, totalRuns: 3, successRuns: 0, failedRuns: 3, circuitOpen: true };
    const waiting = [{ conversationId: "b", status: "pending" as const }];
    expect(line(view({}, {}, waiting), bot({ lastStatus: "error", botHealth: health }))).toBe("Stopped after repeated failures");
    expect(line(view({}, {}, waiting), bot({ lastStatus: "error" }))).toBe("1 failed run waits for a retry");
    expect(line(view({}, {}, [...waiting, { conversationId: "b", status: "retrying" }, { conversationId: "x", status: "pending" }]), bot())).toBe("2 failed runs wait for a retry");
    expect(line(view(), bot({ lastStatus: "error" }))).toBe("Last run failed");
  });

  it("says why a switched-off bot is off", () => {
    expect(line(view(), bot({ archived: true }))).toBe("Archived");
    expect(line(view(), bot({ botTriggersOff: true }))).toBe("Paused: its triggers are off");
    expect(line(view(), bot({ botTriggers: [trigger({ enabled: false })] }))).toBe("Paused: its triggers are off");
  });
});

describe("runStartedBy", () => {
  const run = (extra: Parameters<typeof runStartedBy>[0] = {}) => extra;
  const bots = [{ id: "helper", title: "Inbox Helper", bot: true }, { id: "plain", title: "A plain chat" }];

  it("is the person for a run they started in the chat", () => {
    expect(runStartedBy(run(), {})).toBe("Asked by you");
    expect(runStartedBy(run({ origin: "ui" }), {})).toBe("Asked by you");
  });

  it("is another app for a run that came through agent.ask with no trigger", () => {
    expect(runStartedBy(run({ origin: "worker" }), {})).toBe("Asked by another app");
  });

  it("names the trigger when the bot still has it, and its kind when it does not", () => {
    const triggers = [trigger(), trigger({ id: "t2", kind: "webhook", label: "New order" }), trigger({ id: "t3", kind: "mention", label: "" })];
    expect(runStartedBy(run({ origin: "worker", triggerSource: "trigger:t1" }), { triggers })).toBe("Started by its schedule “Daily digest”");
    expect(runStartedBy(run({ origin: "worker", triggerSource: "trigger:t2" }), { triggers })).toBe("Started by its webhook “New order”");
    expect(runStartedBy(run({ origin: "worker", triggerSource: "trigger:t3" }), { triggers })).toBe("Started by a mention");
    expect(runStartedBy(run({ origin: "worker", triggerSource: "trigger:gone" }), { triggers })).toBe("Started by a trigger");
    expect(runStartedBy(run({ origin: "worker", triggerSource: "schedule" }), {})).toBe("Started by a schedule");
    expect(runStartedBy(run({ origin: "worker", triggerSource: "schedule:abc" }), {})).toBe("Started by a schedule");
    expect(runStartedBy(run({ origin: "worker", triggerSource: "webhook" }), {})).toBe("Started by a webhook");
    expect(runStartedBy(run({ origin: "worker", triggerSource: "heartbeat" }), {})).toBe("Started by a check-in");
    expect(runStartedBy(run({ origin: "worker", triggerSource: "event:order.created" }), {})).toBe("Started by the event order.created");
    expect(runStartedBy(run({ origin: "worker", triggerSource: "trigger" }), {})).toBe("Started by a trigger");
  });

  it("names the bot that handed the work over", () => {
    expect(runStartedBy(run({ origin: "worker", triggerSource: "handoff:helper" }), { convs: bots })).toBe("Handed over by Inbox Helper");
    // a run id, a chat that is not a bot, or a bot this view does not list
    expect(runStartedBy(run({ triggerSource: "handoff:plain" }), { convs: bots })).toBe("Handed over by another chat");
    expect(runStartedBy(run({ triggerSource: "handoff:run_9" }), { convs: bots })).toBe("Handed over by another chat");
  });

  it("says what else started it: a task, mail, the queue, a retry, a replay, a try-out, a test", () => {
    expect(runStartedBy(run({ triggerSource: "task:t9" }), {})).toBe("Started by a task assigned to it");
    expect(runStartedBy(run({ triggerSource: "mail:m9" }), {})).toBe("Started by a message in its mail");
    expect(runStartedBy(run({ triggerSource: "queued:q9" }), {})).toBe("Started from the request queue");
    expect(runStartedBy(run({ triggerSource: "deadletter:d9" }), {})).toBe("Retry of a failed run");
    expect(runStartedBy(run({ triggerSource: "replay:f9" }), {})).toBe("Replay of an earlier trigger");
    expect(runStartedBy(run({ triggerSource: "playground" }), {})).toBe("Tried out in the bot's settings");
    expect(runStartedBy(run({ triggerSource: "test" }), {})).toBe("Run as a test");
  });

  it("shows a source it does not know as it is, rather than calling it the person's", () => {
    expect(runStartedBy(run({ origin: "worker", triggerSource: "something-new:1" }), {})).toBe("Started by something-new:1");
  });
});
