// Listening with the browser's own recogniser (src/platform/webspeech.ts), when no voice model is set up.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type Platform, VoiceController } from "../src/controller";
import { DEFAULTS } from "../src/core/settings";
import { type RecognitionCtor, startWebSpeech } from "../src/platform/webspeech";

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

it("words are not lost, and nobody waits for ever, when the listening engine never says that it stopped", async () => {
  let r: Record<string, (e?: unknown) => void> = {};
  class Gone { constructor() { r = this as never; } start() {} stop() {} abort() {} }
  const w = startWebSpeech(Gone as unknown as RecognitionCtor, { lang: "en", onInterim: () => {} }), got = vi.fn();
  void w.done.then(got);
  r.onresult?.({ resultIndex: 0, results: [{ isFinal: true, 0: { transcript: "Open the inventory" } }] });
  w.stop();
  await vi.advanceTimersByTimeAsync(7000);
  expect(got).toHaveBeenCalledExactlyOnceWith({ text: "Open the inventory" });
});

describe("a computer without a microphone", () => {
  // A recogniser that never says anything, as Chromium's is where it has nothing to hear with.
  const rig = (noMicrophone: () => Promise<boolean>) => {
    const abort = vi.fn();
    const ctl = new VoiceController({
      settings: () => ({ ...DEFAULTS, provider: "browser" }), now: () => 10_000, sleep: async () => {}, after: () => () => {}, navigatorLanguage: () => "en-US",
      speechProviders: async () => [], webSpeech: (function Silent() {}) as unknown as RecognitionCtor, canRecord: () => true, noMicrophone,
      startRecording: async () => { throw new Error("no"); }, startMeter: async () => null, startWebSpeech: () => ({ stop() {}, abort, done: new Promise(() => {}) }),
      transcribe: async () => "", listRuns: async () => [], handOff: () => {}, notify: () => {}, tts: null,
    } as Platform);
    return { ctl, abort };
  };
  it("says so with what to check, and does not go on listening", async () => {
    const { ctl, abort } = rig(async () => true);
    ctl.start("api");
    await vi.waitFor(() => expect(ctl.s.error).toMatchObject({ kind: "mic_missing", steps: expect.arrayContaining(["Plug in a microphone or headset."]) }));
    expect(ctl.s.phase).not.toBe("listening");
    expect(abort).toHaveBeenCalledOnce();
  });
  it("goes on listening where there is one, or where nobody can say", async () => {
    const { ctl } = rig(async () => false);
    ctl.start("api");
    await vi.waitFor(() => expect(ctl.s.phase).toBe("listening"));
    await vi.advanceTimersByTimeAsync(100);
    expect([ctl.s.phase, ctl.s.error]).toEqual(["listening", null]);
  });
});
