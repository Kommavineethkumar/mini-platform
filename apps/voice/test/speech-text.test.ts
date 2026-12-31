// What a voice is handed, and how long it is given to say it (src/core/speechText.ts, src/platform/tts.ts).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { chunkSpeech, READ_OUT_MAX, toSpeakable } from "../src/core/speechText";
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

describe("an answer written without spaces", () => {
  it("is read on behind an address", () => {
    expect(toSpeakable("请看https://example.com/a，然后打电话给小王。")).toBe("请看 link ，然后打电话给小王。");
  });
  it("is cut at the end of a sentence, and not back at the only space in it", () => {
    const long = `Mini 找到了答案。${"我们昨天谈好了价格，明天给商店打电话。".repeat(60)}`, out = toSpeakable(long, READ_OUT_MAX);
    expect(out.length).toBeGreaterThan(READ_OUT_MAX / 2);
    expect(out.length).toBeLessThanOrEqual(READ_OUT_MAX + 1);
    expect(out.endsWith("打电话…")).toBe(true);
    const one = `Mini ${"价".repeat(1000)}`;
    expect(toSpeakable(one, READ_OUT_MAX).length).toBe(READ_OUT_MAX + 1);
    expect(toSpeakable(`यह ${"लंबा वाक्य है। ".repeat(80)}`, READ_OUT_MAX).endsWith("है…")).toBe(true);
  });
});
