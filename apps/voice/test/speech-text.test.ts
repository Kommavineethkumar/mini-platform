// What a voice is handed, and how long it is given to say it (src/core/speechText.ts, src/platform/tts.ts).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { chunkSpeech, toSpeakable } from "../src/core/speechText";
import { createTts } from "../src/platform/tts";

const HALF = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;

it("never cuts a character in two, in a long text without spaces either", () => {
  const smiles = `a${"😀".repeat(1000)}`;
  const parts = chunkSpeech(smiles);
  expect(parts.join("")).toBe(smiles);
  expect(parts.filter((p) => HALF.test(p) || p.length > 200)).toEqual([]);
  expect(toSpeakable(smiles)).not.toMatch(HALF);
});
it("cuts a text without spaces at its own sentence ends", () => {
  expect(chunkSpeech("今天的会议在下午三点开始。".repeat(8))).toEqual(["今天的会议在下午三点开始。".repeat(3), "今天的会议在下午三点开始。".repeat(3), "今天的会议在下午三点开始。".repeat(2)]);
});

describe("with a voice that takes its time", () => {
  beforeEach(() => { vi.useFakeTimers(); vi.stubGlobal("window", globalThis); });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
  /** Speech that needs `ms` for each letter; with none it never says that it is over. */
  function speech(ms?: number) {
    const said: string[] = [];
    let t: ReturnType<typeof setTimeout> | undefined;
    const win = {
      speechSynthesis: { getVoices: () => [], resume() {}, cancel: () => clearTimeout(t), speak(u: { text: string; onend?: () => void }) { if (ms) t = setTimeout(() => { said.push(u.text); u.onend?.(); }, u.text.length * ms); } },
      SpeechSynthesisUtterance: class { constructor(public text: string) {} },
    };
    return { tts: createTts(win as never), said };
  }
  it.each([["Chinese", "今天的会议在下午三点开始。".repeat(20), 260, ""], ["a slow English one", "The meeting begins at three. ".repeat(24).trim(), 85, " "]])("a long answer is said to its end: %s", async (_, text, ms, space) => {
    const s = speech(ms), done = vi.fn();
    s.tts?.speak(text, { voice: "", rate: 1 }, done);
    await vi.advanceTimersByTimeAsync(text.length * ms + 1000);
    expect(s.said.join(space)).toBe(text);
    expect(done).toHaveBeenCalledExactlyOnceWith("end");
  });
  it("an engine that never says that it is over is not waited for, for ever", async () => {
    const s = speech(), done = vi.fn();
    s.tts?.speak("Sent to the Agent.", { voice: "", rate: 1 }, done);
    await vi.advanceTimersByTimeAsync(6000);
    expect(done).toHaveBeenCalledExactlyOnceWith("end");
  });
});
