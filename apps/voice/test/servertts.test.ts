import { describe, expect, it, vi } from "vitest";
import { CONTEXT_STUCK_MS, createPlayer, createRoutedTts, SPEAK_CHUNK, type Clip, type Play } from "../src/platform/servertts";
import type { DoneReason, SpeakOptions, Tts } from "../src/platform/tts";

const opts = (provider?: string): SpeakOptions => ({ voice: "Samantha", rate: 1.2, provider });
const tick = () => new Promise((r) => setTimeout(r, 0));

function rig({ browser = true, player = true, fail = () => false }: { browser?: boolean; player?: boolean; fail?: () => boolean } = {}) {
  const log = { asked: [] as { text: string; provider: string; speed: number }[], played: [] as string[], browser: [] as { text: string; o: SpeakOptions }[], stopped: 0, browserCancels: 0, notes: [] as string[], done: [] as DoneReason[] };
  let finishClip: (() => void) | null = null;
  let browserDone: ((r: DoneReason) => void) | null = null;
  const play: Play = async (clip: Clip) => {
    log.played.push(clip.audio);
    return { done: new Promise<void>((r) => { finishClip = r; }), stop: () => { log.stopped++; } };
  };
  const native: Tts = {
    speak(text, o, done) { log.browser.push({ text, o }); browserDone = done; },
    cancel() { log.browserCancels++; const f = browserDone; browserDone = null; f?.("cancel"); },
    voices: () => [{ name: "Samantha", lang: "en-US", default: true }],
    onVoices: () => () => {},
  };
  const tts = createRoutedTts({
    browser: browser ? native : null,
    play: player ? play : null,
    fetchClip: async (text, o) => {
      log.asked.push({ text, ...o });
      if (fail()) throw new Error("model not loaded");
      return { audio: `clip:${text.slice(0, 8)}`, mime: "audio/mpeg" };
    },
    spareProvider: () => "spare",
    onFail: (m) => log.notes.push(m),
  });
  if (!tts) throw new Error("nothing can speak");
  return { tts, log, done: (r: DoneReason) => log.done.push(r), endClip: async () => { finishClip?.(); await tick(); }, endBrowser: (r: DoneReason = "end") => browserDone?.(r) };
}

const long = `${"First sentence here. ".repeat(40)}`.trim(); // 839 characters: two pieces

describe("routed speech", () => {
  it("uses the browser's voice when no provider is asked for", () => {
    const { tts, log, done, endBrowser } = rig();
    tts.speak("Hello.", opts(), done);
    expect(log.browser.map((b) => b.text)).toEqual(["Hello."]);
    expect(log.asked).toEqual([]);
    endBrowser();
    expect(log.done).toEqual(["end"]);
  });

  it("asks the provider piece by piece, plays them in order and reports the end once", async () => {
    const { tts, log, done, endClip } = rig();
    tts.speak(long, opts("ko"), done);
    await tick();
    expect(log.asked.length).toBe(2); // the second piece is fetched while the first plays
    expect(log.asked[0]).toMatchObject({ provider: "ko", speed: 1.2 });
    expect(log.asked.every((a) => a.text.length <= SPEAK_CHUNK)).toBe(true);
    expect(log.asked.map((a) => a.text).join(" ")).toBe(long);
    expect(log.played.length).toBe(1);
    expect(log.done).toEqual([]);
    await endClip();
    expect(log.played.length).toBe(2);
    await endClip();
    expect(log.done).toEqual(["end"]);
    expect(log.browser).toEqual([]);
  });

  it("stops the clip and drops the rest on cancel", async () => {
    const { tts, log, done, endClip } = rig();
    tts.speak(long, opts("ko"), done);
    await tick();
    tts.cancel();
    expect(log.stopped).toBe(1);
    expect(log.done).toEqual(["cancel"]);
    await endClip();
    expect(log.played.length).toBe(1);
    expect(log.done).toEqual(["cancel"]);
  });

  it("a new reply replaces the one being spoken", async () => {
    const { tts, log, done, endClip } = rig();
    tts.speak("One.", opts("ko"), done);
    await tick();
    tts.speak("Two.", opts("ko"), done);
    await tick();
    expect(log.done).toEqual(["cancel"]);
    expect(log.played).toEqual(["clip:One.", "clip:Two."]);
    await endClip();
    expect(log.done).toEqual(["cancel", "end"]);
  });

  it("finishes the reply in the browser's voice when the provider fails part-way", async () => {
    let asked = 0;
    const { tts, log, done, endClip, endBrowser } = rig({ fail: () => asked++ > 0 });
    tts.speak(long, opts("ko"), done);
    await tick();
    await endClip(); // first piece played; the second could not be fetched
    expect(log.notes).toEqual(["model not loaded"]);
    expect(log.browser.length).toBe(1);
    expect(long.endsWith(log.browser[0]?.text ?? "?")).toBe(true);
    expect(log.browser[0]?.text.length ?? long.length).toBeLessThan(long.length);
    expect(log.browser[0]?.o.provider).toBeUndefined();
    expect(log.done).toEqual([]);
    endBrowser();
    expect(log.done).toEqual(["end"]);
  });

  it("reports an error when the provider fails and there is no browser voice", async () => {
    const { tts, log, done } = rig({ browser: false, fail: () => true });
    tts.speak("Hello.", opts(), done); // nothing picked, no browser voice: the spare provider
    await tick();
    expect(log.asked[0]?.provider).toBe("spare");
    expect(log.done).toEqual(["error"]);
    expect(log.notes.length).toBe(1);
  });

  it("falls back to the browser when audio cannot be played here, and is null when nothing can speak", () => {
    const { tts, log, done } = rig({ player: false });
    tts.speak("Hello.", opts("ko"), done);
    expect(log.browser.length).toBe(1);
    expect(log.asked).toEqual([]);
    expect(createRoutedTts({ browser: null, play: null, fetchClip: async () => ({ audio: "", mime: "" }) })).toBeNull();
  });

  it("uses the piece asked for ahead, and asks again when it was for something else", async () => {
    const { tts, log, done, endClip } = rig();
    let started = 0;
    tts.speak("One.", { ...opts("ko"), onStart: () => started++ }, done);
    await tick();
    expect(started).toBe(1);
    tts.prepare?.("Two.", opts("ko")); tts.prepare?.("Two.", opts("ko"));
    expect(log.asked.map((a) => a.text)).toEqual(["One.", "Two."]);
    await endClip();
    tts.speak("Two.", opts("ko"), done);
    await tick();
    expect(log.asked).toHaveLength(2);
    expect(log.played.at(-1)).toBe("clip:Two.");
    tts.prepare?.("Three.", opts("ko"));
    tts.speak("Three.", { ...opts("ko"), rate: 2 }, done);
    await tick();
    expect(log.asked.at(-1)).toEqual({ text: "Three.", provider: "ko", speed: 2 });
    tts.prepare?.("Four.", opts()); // this computer's own voice has nothing to get
    expect(log.asked).toHaveLength(4);
  });

  it("leaves a failure to a caller that wants it: no other voice, no notice", async () => {
    const { tts, log, done } = rig({ fail: () => true });
    const why: string[] = [];
    tts.speak("Hello.", { ...opts("ko"), onError: (m) => why.push(m) }, done);
    await tick();
    expect([why, log.done, log.browser, log.notes]).toEqual([["model not loaded"], ["error"], [], []]);
  });
});

describe("the player", () => {
  it("gives up an audio context that stopped answering for a new one, and says so when that does not answer either", async () => {
    vi.useFakeTimers();
    try {
      const never = new Promise<never>(() => {}), made: { closed: boolean; stuck: boolean }[] = [];
      let stuck = [true, false];
      class Ctx {
        state = "running"; closed = false; stuck = stuck[made.length] ?? true;
        constructor() { made.push(this); }
        async close() { this.closed = true; }
        decodeAudioData(b: ArrayBuffer) { return this.stuck ? never : Promise.resolve({ duration: b.byteLength }); }
        createBufferSource() { return { connect() {}, start() {}, stop() {}, onended: null }; }
      }
      const win = { AudioContext: Ctx, atob, setTimeout, clearTimeout } as unknown as Window;
      const play = createPlayer(win);
      const first = play?.({ audio: btoa("abc"), mime: "audio/wav" });
      await vi.advanceTimersByTimeAsync(CONTEXT_STUCK_MS);
      expect(await first).toBeTruthy();
      expect(made.map((c) => c.closed)).toEqual([true, false]);
      await play?.({ audio: btoa("abc"), mime: "audio/wav" });
      expect(made).toHaveLength(2);
      stuck = []; made.length = 0;
      const gone = expect(createPlayer(win)?.({ audio: btoa("abc"), mime: "audio/wav" })).rejects.toThrow("could not be played on this device");
      await vi.advanceTimersByTimeAsync(CONTEXT_STUCK_MS * 2);
      await gone;
    } finally { vi.useRealTimers(); }
  });
});
