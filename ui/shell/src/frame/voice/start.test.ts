// Voice loads after the first screen (afterPage.ts). A press before that loads it at once and is not lost, nor answered with
// the Voice app's own view, which is only for a session frame that never comes up.
import { signal } from "@preact/signals";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const s = vi.hoisted(() => ({ later: [] as (() => void)[], frame: undefined as { ready: boolean } | undefined, sent: [] as string[], openView: vi.fn() }));
vi.mock("../../state/firstScreen", () => ({ afterFirstScreen: (job: () => void) => s.later.push(job) }));
vi.mock("../../state/store", () => ({ apps: signal([]), launchable: signal([{ id: "dev.mini.voice" }]), openView: s.openView, toast: vi.fn() }));
vi.mock("../../state/island", () => ({ voiceSessionApp: () => ({}), voiceCommandApp: () => ({}) }));
vi.mock("../bridge", () => ({
  frameById: () => s.frame,
  post: (_: unknown, m: { name: string }) => s.sent.push(m.name),
  waitReady: async (c: { ready: boolean }) => (c.ready = true),
}));
import { bringVoiceFramesAfterFirstScreen, resetVoiceFramesForTest, voiceFramesDue } from "./afterPage";
import { startVoice } from "./start";

beforeEach(() => { vi.useFakeTimers(); s.later = []; s.frame = undefined; s.sent = []; s.openView.mockReset(); resetVoiceFramesForTest(); });
afterEach(() => vi.useRealTimers());

it("loads Voice once the first screen is up", () => {
  bringVoiceFramesAfterFirstScreen();
  expect(voiceFramesDue.value).toBe(false);
  s.later[0]!();
  expect(voiceFramesDue.value).toBe(true);
});

it("a press before that loads Voice now, and starts the session when it is there", async () => {
  startVoice("button");
  expect(voiceFramesDue.value).toBe(true);
  await vi.advanceTimersByTimeAsync(200);
  expect(s.sent).toEqual([]);
  s.frame = { ready: false };
  await vi.advanceTimersByTimeAsync(100);
  expect(s.sent).toEqual(["voice.start"]);
  expect(s.openView).not.toHaveBeenCalled();
});

it("opens Voice's own view when the session never comes up", async () => {
  startVoice("button");
  await vi.advanceTimersByTimeAsync(2000);
  expect(s.openView).toHaveBeenCalledWith({ appId: "dev.mini.voice" });
});
