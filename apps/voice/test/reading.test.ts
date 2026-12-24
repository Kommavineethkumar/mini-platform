// @vitest-environment happy-dom
// The reading itself: one sentence at a time, and what Play, Pause, back, forward and speed do to it.
import { describe, expect, it } from "vitest";
import { readable } from "../src/core/readAloud";
import { Reading, RETRY_MS, START_MS, START_PROVIDER_MS } from "../src/core/reading";
import { createTts } from "../src/platform/tts";
import { fakeVoice } from "./fakeVoice";

function rig(text = "One. Two. Three. Four.", o: { at?: number; rate?: number; provider?: string; none?: boolean } = {}) {
  const voice = fakeVoice();
  let now = 0;
  const timers: { at: number; fn: () => void }[] = [];
  const r = new Reading(readable("", text).sentences, {
    tts: o.none ? null : voice.tts, voice: () => ({ voice: "Samantha", lang: "en-GB", ...(o.provider ? { provider: o.provider } : {}) }), now: () => now,
    after: (ms, fn) => { const t = { at: now + ms, fn }; timers.push(t); return () => { const i = timers.indexOf(t); if (i >= 0) timers.splice(i, 1); }; },
  }, o);
  const pass = (ms: number) => { now += ms; for (const t of timers.filter((x) => x.at <= now)) { timers.splice(timers.indexOf(t), 1); t.fn(); } };
  const end = async (silent = false) => { pass(500); await voice.end(silent); };
  return { r, voice, pass, end, timers, phases: (() => { const p: string[] = []; r.subscribe(() => p.push(`${r.state.phase}:${r.state.at}`)); return p; })() };
}

describe("reading a text", () => {
  it("says one sentence at a time to the end, with the person's voice, asking for the next one ahead", async () => {
    const { r, voice, end } = rig();
    r.play();
    expect(r.state.phase).toBe("starting");
    expect(voice.said).toEqual(["One."]);
    voice.start();
    expect(r.state).toMatchObject({ phase: "playing", at: 0 });
    expect(voice.ahead).toEqual(["Two."]);
    expect(voice.opts[0]).toMatchObject({ voice: "Samantha", lang: "en-GB", rate: 1 });
    await end(); await end(); await end();
    expect(voice.now).toBe("Four.");
    await end();
    expect(r.state).toMatchObject({ phase: "done", at: 3 });
    expect(voice.said).toEqual(["One.", "Two.", "Three.", "Four."]);
    r.play();
    expect(voice.now).toBe("One.");
  });

  it("stays playing from one sentence to the next, so the button does not flicker", async () => {
    const { r, end, phases } = rig("One. Two.");
    r.play();
    await end();
    expect(phases).toEqual(["starting:0", "playing:0", "playing:1"]);
  });

  it("pauses at once, and goes on from the start of that sentence", async () => {
    const { r, voice, end } = rig();
    r.play(); await end(); voice.start();
    r.pause("talking");
    expect(r.state).toMatchObject({ phase: "paused", at: 1, why: "talking" });
    expect(voice.now).toBe("");
    await end();
    expect(voice.said).toHaveLength(2);
    r.toggle();
    expect(voice.now).toBe("Two.");
    expect(r.state.why).toBe("");
  });

  it("moves back and forward while reading and while paused, and stops at both ends", async () => {
    const { r, voice } = rig("One. → Two. Three.");
    r.forward();
    expect(voice.said).toEqual([]);
    expect(r.state).toMatchObject({ phase: "ready", at: 1 });
    r.play(); r.forward();
    expect(voice.now).toBe("Three.");
    r.forward();
    expect(voice.now).toBe("Three.");
    r.back(); r.back(); r.back();
    expect(voice.now).toBe("One.");
    r.playFrom(2);
    expect(voice.now).toBe("Three.");
    r.playFrom(99);
    expect(voice.now).toBe("Three.");
  });

  it("starts where it was left, and says the sentence again at a new speed", () => {
    const { r, voice } = rig("One. Two. Three.", { at: 1, rate: 1.2 });
    r.play();
    expect(voice.now).toBe("Two.");
    r.setRate(1.5);
    expect(voice.said).toEqual(["Two.", "Two."]);
    expect(voice.opts.map((o) => o.rate)).toEqual([1.2, 1.5]);
    r.setRate(1.5);
    expect(voice.said).toHaveLength(2);
  });

  it("says so when there is no voice at all, when none answers, and when the engine ends without a sound", async () => {
    const none = rig("One.", { none: true });
    none.r.play();
    expect(none.r.state).toMatchObject({ phase: "failed", why: "no_voice" });

    const mute = rig();
    mute.r.play(); mute.pass(START_MS);
    expect(mute.r.state).toMatchObject({ phase: "failed", why: "no_voice", at: 0 });
    expect(mute.voice.now).toBe("");

    const fast = rig();
    fast.r.play(); await fast.voice.end(true);
    expect(fast.r.state).toMatchObject({ phase: "failed", why: "no_voice" });
    // It did not race through the text.
    expect(fast.voice.said).toEqual(["One."]);
    fast.r.play();
    expect(fast.r.state.phase).toBe("starting");
  });

  it("stops on a provider's error with its own words, and does not go on with another voice", () => {
    const { r, voice } = rig("One. Two.", { provider: "openai" });
    r.play();
    voice.fail("No credit left.");
    expect(r.state).toMatchObject({ phase: "failed", why: "voice", detail: "No credit left.", at: 0 });
    expect(voice.said).toEqual(["One."]);
  });

  it("asks again for a sentence that failed after the voice had read others, then goes on", async () => {
    const { r, voice, end, pass } = rig("One. Two. Three.", { provider: "openai" });
    r.play(); await end();
    voice.fail("Busy.");
    expect(r.state).toMatchObject({ phase: "starting", at: 1, again: true, detail: "" });
    expect(voice.said).toEqual(["One.", "Two."]);
    pass(RETRY_MS[0]);
    expect(voice.said).toEqual(["One.", "Two.", "Two."]);
    await end();
    expect(r.state).toMatchObject({ phase: "playing", at: 2 });
    expect(r.state.again).toBeUndefined();
    // The next sentence that fails gets its own tries.
    voice.fail(); pass(RETRY_MS[0]); voice.fail(); pass(RETRY_MS[1]);
    expect(voice.now).toBe("Three.");
    voice.fail("Busy.");
    expect(r.state).toMatchObject({ phase: "failed", why: "voice", detail: "Busy.", at: 2 });
    expect(r.state.again).toBeUndefined();
  });

  it("gives up on a sentence that starts and breaks every time, instead of saying its beginning for ever", async () => {
    const { r, voice, end, pass, timers } = rig("One. Two.", { provider: "openai" });
    r.play(); await end();
    for (const ms of RETRY_MS) { voice.start(); voice.fail(); pass(ms); }
    voice.start(); voice.fail();
    expect(r.state.phase).toBe("failed");
    expect(voice.said).toEqual(["One.", "Two.", "Two.", "Two."]);
    expect(timers).toHaveLength(0);
  });

  it("asks again after silence too, and drops it when the person pauses or goes elsewhere", async () => {
    const { r, voice, end, pass } = rig("One. Two. Three.", { provider: "openai" });
    r.play(); await end();
    pass(START_PROVIDER_MS);
    expect(r.state.again).toBe(true);
    r.pause(); pass(60_000);
    expect(r.state).toMatchObject({ phase: "paused", at: 1 });
    expect(voice.said).toEqual(["One.", "Two."]);
    r.play(); voice.start(); voice.fail();
    r.forward();
    expect(voice.now).toBe("Three.");
    expect(r.state.again).toBeUndefined();
    pass(RETRY_MS[0]);
    expect(voice.said.filter((s) => s === "Two.")).toHaveLength(2);
  });

  it("waits for the person when something else takes the voice", () => {
    const { r, voice } = rig();
    r.play(); voice.start();
    voice.tts.speak("This is how Mini will sound.", { voice: "", rate: 1 }, () => {});
    expect(r.state.phase).toBe("paused");
  });

  it("leaves nothing running after dispose", async () => {
    const { r, voice, timers, phases } = rig();
    r.play(); r.dispose();
    const n = phases.length;
    await voice.end();
    expect(voice.said).toEqual(["One."]);
    expect(timers).toHaveLength(0);
    expect(phases).toHaveLength(n);
  });

  it("gets through thousands of sentences without going deeper and deeper", async () => {
    const list = Array.from({ length: 4000 }, (_, i) => ({ text: `${i}`, say: `${i}` }));
    let said = 0, t = 0;
    const r = new Reading(list, { now: () => (t += 100), after: () => () => {}, voice: () => ({ voice: "" }), tts: { speak: (_s, o, done) => { said++; o.onStart?.(); done("end"); }, cancel: () => {}, voices: () => [], onVoices: () => () => {} } });
    const over = new Promise<void>((ok) => r.subscribe(() => { if (r.state.phase === "done") ok(); }));
    r.play();
    await over;
    expect(said).toBe(4000);
  });
});

describe("the system's voice", () => {
  class Utter { voice: unknown; lang = ""; rate = 1; onstart?: () => void; onend?: () => void; onerror?: (e: { error: string }) => void; constructor(public text: string) {} }
  const win = () => { const spoken: Utter[] = []; return { spoken, w: { SpeechSynthesisUtterance: Utter, speechSynthesis: { speak: (u: Utter) => spoken.push(u), cancel: () => {}, resume: () => {}, getVoices: () => [] } } as unknown as Window }; };
  it("tells when sound starts, once, and takes a cancel from outside as one", () => {
    const { spoken, w } = win();
    const tts = createTts(w);
    let started = 0; const done: string[] = [];
    tts?.speak(`${"Some words. ".repeat(40)}`, { voice: "", rate: 1, onStart: () => started++ }, (r) => done.push(r));
    spoken[0]?.onstart?.(); spoken[0]?.onend?.();
    spoken[1]?.onstart?.();
    expect(started).toBe(1);
    spoken[1]?.onerror?.({ error: "interrupted" });
    expect(done).toEqual(["cancel"]);
    // Our own cancel moves on first: the late event of the old words says nothing about the new ones.
    tts?.speak("One.", { voice: "", rate: 1 }, (r) => done.push(r));
    const old = spoken.at(-1);
    tts?.speak("Two.", { voice: "", rate: 1 }, (r) => done.push(r));
    old?.onerror?.({ error: "canceled" });
    expect(done).toEqual(["cancel", "cancel"]);
    tts?.cancel();
  });
});
