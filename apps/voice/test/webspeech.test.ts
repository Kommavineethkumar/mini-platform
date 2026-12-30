// Listening with the browser's own recogniser (src/platform/webspeech.ts), when no voice model is set up.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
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
