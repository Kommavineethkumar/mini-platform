// What a bot is doing right now, as one of the six states its avatar draws, and the one place a bot's record is turned
// into what its avatar is drawn from.
import { describe, expect, it } from "vitest";
import { BOT_AVATAR_STATES } from "@mini/kit";
import { convSummary } from "../src/core/store";
import type { BotTrigger, Conversation, DeadLetterEntry, Run, Step } from "../src/core/types";
import { botActivity, botAvatarOf } from "../src/ui/bot";

type View = Parameters<typeof botActivity>[0];
type Bot = Parameters<typeof botAvatarOf>[1];

const view = (sessions: Record<string, unknown> = {}, runs: Record<string, Partial<Run>> = {}, deadLetters: Partial<DeadLetterEntry>[] = []): View =>
  ({ sessions, runs, deadLetters }) as unknown as View;
const step = (kind: Step["kind"], status: Step["status"]): Step => ({ id: `${kind}-${status}`, kind, title: kind, status, startedAt: 1 });
const here = (run: Partial<Run>, session: Record<string, unknown> = {}) => view({ b: { running: true, runId: "r", queue: [], ...session } }, { r: run });
const bot = (extra: Partial<Bot> = {}): Bot => ({ id: "b", lastStatus: "done", ...extra });
const trigger = (enabled: boolean): BotTrigger => ({ id: `t${enabled}`, kind: "schedule", label: "Daily", enabled });
const letter = (status: DeadLetterEntry["status"], conversationId = "b"): Partial<DeadLetterEntry> => ({ id: `d-${status}`, conversationId, status });

describe("botActivity", () => {
  it("only ever says one of the six states the avatar draws", () => {
    const seen = [
      botActivity(view(), bot()),
      botActivity(here({ status: "running", steps: [step("model", "running")] }), bot()),
      botActivity(here({ status: "running", steps: [step("tool", "running")] }), bot()),
      botActivity(here({ status: "waiting", steps: [] }), bot()),
      botActivity(view(), bot({ lastStatus: "error" })),
      botActivity(view(), bot({ archived: true })),
    ];
    expect(seen).toEqual([...BOT_AVATAR_STATES]);
  });

  it("is idle when nothing runs and nothing is wrong", () => {
    expect(botActivity(view(), bot())).toBe("idle");
    expect(botActivity(view(), bot({ lastStatus: "stopped" }))).toBe("idle");
    expect(botActivity(view(), { id: "b" })).toBe("idle");
  });

  it("is thinking while a run here waits on the model", () => {
    expect(botActivity(here({ status: "running", steps: [step("tool", "ok"), step("model", "running")] }), bot())).toBe("thinking");
    // between steps, and before the first one: the next thing a run does is ask the model
    expect(botActivity(here({ status: "running", steps: [step("model", "ok"), step("tool", "ok")] }), bot())).toBe("thinking");
    expect(botActivity(here({ status: "running", steps: [] }), bot())).toBe("thinking");
    expect(botActivity(view({ b: { running: true, runId: "r", queue: [] } }), bot())).toBe("thinking");
  });

  it("is working while a run here runs a tool or a step", () => {
    expect(botActivity(here({ status: "running", steps: [step("model", "ok"), step("tool", "running")] }), bot())).toBe("working");
    // a tool that asked the model for something of its own is still that tool at work
    expect(botActivity(here({ status: "running", steps: [step("tool", "running"), step("model", "running")] }), bot())).toBe("working");
  });

  it("is working while a run somewhere else is going, and says what that run is doing when it is known", () => {
    expect(botActivity(view(), bot({ lastStatus: "running" }))).toBe("working");
    expect(botActivity(view({}, { r9: { status: "running", steps: [step("model", "running")] } }), bot({ lastStatus: "running", lastRunId: "r9" }))).toBe("thinking");
    expect(botActivity(view({}, { r9: { status: "running", steps: [step("tool", "running")] } }), bot({ lastStatus: "running", lastRunId: "r9" }))).toBe("working");
  });

  it("needs you while a run waits on an approval, a question or a budget", () => {
    expect(botActivity(here({ status: "waiting", steps: [step("tool", "waiting")] }), bot())).toBe("needs-you");
    expect(botActivity(here({ status: "running", steps: [], pause: { kind: "budget", used: 9, limit: 9 } }), bot())).toBe("needs-you");
    expect(botActivity(view(), bot({ lastStatus: "waiting" }))).toBe("needs-you");
    expect(botActivity(view({}, { r9: { status: "waiting", steps: [] } }), bot({ lastStatus: "running", lastRunId: "r9" }))).toBe("needs-you");
    // held by the person at a checkpoint: it goes on only when they say so
    expect(botActivity(here({ status: "running", paused: true, steps: [step("tool", "running")] }), bot({ lastStatus: "running" }))).toBe("needs-you");
  });

  it("is in trouble when the last run failed, the circuit is open, or failed runs wait for a retry", () => {
    const health = { consecutiveFailures: 3, totalRuns: 3, successRuns: 0, failedRuns: 3 };
    expect(botActivity(view(), bot({ lastStatus: "error" }))).toBe("trouble");
    expect(botActivity(view(), bot({ botHealth: { ...health, circuitOpen: true } }))).toBe("trouble");
    expect(botActivity(view({}, {}, [letter("pending")]), bot())).toBe("trouble");
    expect(botActivity(view({}, {}, [letter("retrying")]), bot())).toBe("trouble");
    // failures that are settled, or another bot's, are not this bot's trouble
    expect(botActivity(view({}, {}, [letter("resolved"), letter("discarded"), letter("pending", "other")]), bot())).toBe("idle");
    expect(botActivity(view(), bot({ botHealth: health }))).toBe("idle");
  });

  it("is paused when the bot is switched off: put away, or every trigger it has turned off", () => {
    expect(botActivity(view(), bot({ archived: true }))).toBe("paused");
    expect(botActivity(view(), bot({ botTriggersOff: true }))).toBe("paused");
    expect(botActivity(view(), bot({ botTriggers: [trigger(false), trigger(false)] }))).toBe("paused");
    // one trigger on, or none at all (a bot you only talk to), is not switched off
    expect(botActivity(view(), bot({ botTriggers: [trigger(false), trigger(true)] }))).toBe("idle");
    expect(botActivity(view(), bot({ botTriggers: [] }))).toBe("idle");
  });

  it("says what is happening now before what happened last", () => {
    const broken = bot({ lastStatus: "error", archived: true, botHealth: { consecutiveFailures: 5, circuitOpen: true, totalRuns: 5, successRuns: 0, failedRuns: 5 } });
    expect(botActivity(here({ status: "running", steps: [step("tool", "running")] }), broken)).toBe("working");
    expect(botActivity(here({ status: "waiting", steps: [] }), broken)).toBe("needs-you");
    // trouble outranks switched off: a bot stopped by its failures is not one somebody turned off
    expect(botActivity(view(), broken)).toBe("trouble");
  });

  it("does not call a run that is queued for a free slot working", () => {
    // waiting for a free slot: its chat already says running, and nothing has started
    expect(botActivity(here({ status: "running", steps: [] }, { waiting: true }), bot({ lastStatus: "running" }))).toBe("idle");
    // and what was wrong before still shows behind it
    expect(botActivity(here({ status: "running", steps: [] }, { waiting: true }), bot({ lastStatus: "running", archived: true }))).toBe("paused");
    expect(botActivity(view({ b: { running: true, waiting: true, queue: [] } }, {}, [letter("pending")]), bot({ lastStatus: "running" }))).toBe("trouble");
  });

  it("works without the list of failed runs", () => {
    expect(botActivity({ sessions: {}, runs: {} }, bot())).toBe("idle");
  });
});

describe("the chat list's row for a bot", () => {
  const conv = (triggers: BotTrigger[] | undefined): Conversation =>
    ({ id: "b", title: "Scout", bot: true, createdAt: 1, updatedAt: 1, items: [], history: [], ...(triggers ? { botTriggers: triggers } : {}) }) as Conversation;

  it("says when every trigger the bot has is turned off, and only then", () => {
    expect(convSummary(conv([trigger(false), trigger(false)])).botTriggersOff).toBe(true);
    expect("botTriggersOff" in convSummary(conv([trigger(false), trigger(true)]))).toBe(false);
    expect("botTriggersOff" in convSummary(conv([]))).toBe(false);
    expect("botTriggersOff" in convSummary(conv(undefined))).toBe(false);
  });

  it("draws a switched-off bot as paused from that row alone", () => {
    expect(botActivity(view(), convSummary(conv([trigger(false)])))).toBe("paused");
    expect(botActivity(view(), convSummary(conv([trigger(true)])))).toBe("idle");
  });
});

describe("botAvatarOf", () => {
  it("draws a bot with no identity from its id, so it has a face of its own", () => {
    expect(botAvatarOf(view(), bot())).toEqual({ seed: "b", state: "idle" });
  });

  it("takes the seed, hue and glyph the bot was given", () => {
    expect(botAvatarOf(view(), bot({ botIdentity: { tagline: "Reads pull requests", look: { seed: "s1", hue: 210, glyph: "R" } } }))).toEqual({ seed: "s1", hue: 210, glyph: "R", icon: "reviewer", state: "idle" });
    expect(botAvatarOf(view(), bot({ botIdentity: { look: { hue: 12 } } }))).toEqual({ seed: "b", hue: 12, state: "idle" });
    expect(botAvatarOf(view(), bot({ botIdentity: { tagline: "Only words" } }))).toEqual({ seed: "b", state: "idle" });
  });

  it("carries the state the bot is in", () => {
    expect(botAvatarOf(here({ status: "running", steps: [step("tool", "running")] }), bot()).state).toBe("working");
    expect(botAvatarOf(view(), bot({ lastStatus: "error" })).state).toBe("trouble");
  });

  it("gives the same face from the list's row and from the bot's own record", () => {
    const record = { id: "b", title: "Scout", bot: true, createdAt: 1, updatedAt: 1, items: [], history: [], botIdentity: { tagline: "T", about: "A", look: { seed: "s1", hue: 40, glyph: "S" } } } as Conversation;
    expect(botAvatarOf(view(), convSummary(record))).toEqual(botAvatarOf(view(), record));
  });
});
