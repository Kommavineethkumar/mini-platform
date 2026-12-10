// Which settled runs toast when the Agent view is out of sight.
import { describe, expect, it } from "vitest";
import { DONE_TOAST_MIN_MS, settledToast } from "../src/ui/attention";
import type { Run } from "../src/core/types";

const run = (o: Partial<Run>) => ({ id: "r1", title: "Book a table", status: "done", startedAt: 1000, endedAt: 1000 + DONE_TOAST_MIN_MS, ...o }) as unknown as Run;
const away = { was: "running" as const, visible: false, bot: false };

describe("settledToast", () => {
  it("says a failed run failed, as an error", () => {
    expect(settledToast(run({ status: "error" }), away)).toEqual({ text: "Book a table failed. Open the chat to see why.", error: true });
  });
  it("says a stopped run stopped, however short it was", () => {
    expect(settledToast(run({ status: "stopped", endedAt: 1500 }), away)).toEqual({ text: "Book a table stopped.", error: false });
  });
  it("says a run that took 30 seconds or more is done, and stays quiet for a shorter one", () => {
    expect(settledToast(run({}), away)).toEqual({ text: "Book a table is done.", error: false });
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
