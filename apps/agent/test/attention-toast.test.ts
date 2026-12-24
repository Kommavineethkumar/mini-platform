// Which settled runs toast when the Agent view is out of sight.
import { describe, expect, it } from "vitest";
import { DONE_TOAST_MIN_MS, botOwned, settledToast } from "../src/ui/attention";
import type { Run } from "../src/core/types";

const run = (o: Partial<Run>) => ({ id: "r1", title: "Book a table", status: "done", startedAt: 1000, endedAt: 1000 + DONE_TOAST_MIN_MS, ...o }) as unknown as Run;
const away = { was: "running" as const, visible: false, bot: false };

describe("settledToast", () => {
  it("says a failed run failed, as an error", () => {
    expect(settledToast(run({ status: "error" }), away)).toEqual({ text: "Book a table failed. Open it to see why.", error: true, runId: "r1" });
  });
  it("says a stopped run stopped, however short it was", () => {
    expect(settledToast(run({ status: "stopped", endedAt: 1500 }), away)).toEqual({ text: "Book a table stopped.", error: false, runId: "r1" });
  });
  it("says a run that took 30 seconds or more is done, and stays quiet for a shorter one", () => {
    expect(settledToast(run({}), away)).toEqual({ text: "Book a table is done.", error: false, runId: "r1" });
    expect(settledToast(run({ endedAt: 1000 + DONE_TOAST_MIN_MS - 1 }), away)).toBeUndefined();
  });
  it("stays quiet while the view can be seen, for bots and for sub-agent runs", () => {
    expect(settledToast(run({ status: "error" }), { ...away, visible: true })).toBeUndefined();
    expect(settledToast(run({ status: "error" }), { ...away, bot: true })).toBeUndefined();
    expect(settledToast(run({ status: "error", parentRunId: "p" }), away)).toBeUndefined();
  });
  it("speaks once: only for a run that was going or waiting a moment ago", () => {
    expect(settledToast(run({ status: "error" }), { ...away, was: "error" })).toBeUndefined();
    expect(settledToast(run({ status: "error" }), { ...away, was: undefined })).toBeUndefined();
    expect(settledToast(run({ status: "stopped" }), { ...away, was: "waiting" })?.text).toBe("Book a table stopped.");
  });
});

describe("settledToast: needs you, and bot chats", () => {
  it("says a run that stopped to ask for approval needs you, once", () => {
    expect(settledToast(run({ status: "waiting" }), away)).toEqual({ text: "Book a table needs you.", error: false, runId: "r1" });
    expect(settledToast(run({ status: "waiting" }), { ...away, was: "waiting" })).toBeUndefined();
    // The shell raises a request itself, with the answer on it, so it is not told twice.
    expect(settledToast(run({ status: "waiting", steps: [{ id: "s", status: "waiting", request: "req_1" }] as never }), away)).toBeUndefined();
    expect(settledToast(run({ status: "waiting" }), { ...away, visible: true })).toBeUndefined();
  });
  it("counts a bot's mail and task chats as the bot's", () => {
    expect(botOwned({ bot: true })).toBe(true);
    expect(botOwned({ mailOf: "b1" })).toBe(true);
    expect(botOwned({ workOf: "b1" })).toBe(true);
    expect(botOwned({})).toBe(false);
    expect(botOwned(undefined)).toBe(false);
  });
});
