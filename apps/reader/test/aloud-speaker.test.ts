import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NO_TEXT, NO_VOICE, NO_WORDS, type VoiceLike } from "../src/aloud/engine";
import { AloudSpeaker, longest, VOICES_MS, type SpeakerOptions } from "../src/aloud/speaker";
import type { ModelPage, ReadingModel } from "../src/reading/model";
import { FakeSynth, FakeUtterance, LOCAL, ONLINE, voice } from "./aloud-kit";
import { modelOf, must } from "./labs-kit";

const DOC = () => modelOf(["One is here. Two is here."], ["Three is on the next page."]);
const open: AloudSpeaker[] = [];
function reading(synth: FakeSynth, o: Partial<SpeakerOptions> & { model?: Pick<ReadingModel, "pages"> | null } = {}) {
  const model = o.model === undefined ? DOC() : o.model;
  const sp = new AloudSpeaker({ engine: synth.engine(), source: () => ({ model, pages: model?.pages.length ?? 3, textless: false }), from: { page: 1 }, person: "en-US", ...o });
  open.push(sp);
  sp.start();
  return sp;
}
/** Long enough that an utterance counts as spoken. */
const speakFor = (synth: FakeSynth, ms = 1500) => { vi.advanceTimersByTime(ms); synth.end(); };

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { for (const s of open.splice(0)) s.dispose(); vi.useRealTimers(); });

describe("the PDF's words stay on this device", () => {
  it("a device with only online voices never speaks a word, and says why", () => {
    const synth = new FakeSynth([ONLINE, voice("Cloud", "en-GB", false)]);
    const sp = reading(synth);
    expect(sp.state).toMatchObject({ phase: "stuck", problem: NO_VOICE });
    sp.play(); sp.move(1); sp.setRate(2); sp.setVoice(ONLINE.voiceURI); sp.play();
    vi.advanceTimersByTime(60_000);
    expect(synth.handed).toEqual([]);
    expect(sp.voices()).toEqual([]);
  });

  it("with both kinds, every passage goes to the local one, set on the utterance itself", () => {
    const synth = new FakeSynth([ONLINE, LOCAL]);
    const sp = reading(synth);
    speakFor(synth); speakFor(synth); speakFor(synth);
    expect(sp.state.phase).toBe("ended");
    expect(synth.said).toEqual(["One is here.", "Two is here.", "Three is on the next page."]);
    expect(synth.handed.every((h) => h.voice === LOCAL && h.lang === "en-US")).toBe(true);
    expect(synth.leaked).toEqual([]);
  });

  it("asking for an online voice, by a press or from what was kept, does not get it", () => {
    const synth = new FakeSynth([ONLINE, LOCAL]);
    const sp = reading(synth, { kept: () => ONLINE.voiceURI });
    sp.setVoice(ONLINE.voiceURI);
    speakFor(synth);
    expect(synth.handed.length).toBeGreaterThan(2);
    expect(synth.leaked).toEqual([]);
    expect(sp.state.voice).toBe(LOCAL.voiceURI);
  });

  it("the check is made again for every passage: a voice that goes, or turns out to be online, reads no further", () => {
    const synth = new FakeSynth([ONLINE, LOCAL]);
    const sp = reading(synth);
    synth.voices = [ONLINE];
    speakFor(synth);
    expect(sp.state).toMatchObject({ phase: "stuck", problem: NO_VOICE });
    expect(synth.said).toEqual(["One is here."]);

    const turned = { ...LOCAL } as VoiceLike, other = new FakeSynth([turned]);
    const sp2 = reading(other);
    turned.localService = false;
    speakFor(other);
    expect(sp2.state.phase).toBe("stuck");
    expect(other.said).toEqual(["One is here."]);
  });

  it("an engine that does not keep the voice it is given, or swaps it, is given no words", () => {
    for (const held of [null, ONLINE]) {
      const synth = new FakeSynth([LOCAL]);
      const deaf = { synth, utterance: (t: string) => { const u = new FakeUtterance(t); Object.defineProperty(u, "voice", { get: () => held, set: () => {} }); return u; } };
      const sp = reading(synth, { engine: deaf });
      expect(sp.state).toMatchObject({ phase: "stuck", problem: NO_VOICE });
      expect(synth.handed).toEqual([]);
    }
  });

  it("a list that changes between the choice and the words is seen: nothing goes to a voice that is no longer local", () => {
    const synth = new FakeSynth([LOCAL]);
    let asked = 0;
    // The voice is there when it is chosen; by the time the words would go, an online one has taken its name.
    synth.getVoices = () => (++asked > 2 ? [LOCAL, { ...LOCAL, localService: false }] : [LOCAL]);
    expect(reading(synth).state).toMatchObject({ phase: "stuck", problem: NO_VOICE });
    expect(synth.handed).toEqual([]);
  });

  it("a voice that goes while the engine has the words has them taken back at once", () => {
    const gb = voice("Daniel", "en-GB"), synth = new FakeSynth([ONLINE, LOCAL, gb]), sp = reading(synth);
    synth.arrive([ONLINE, LOCAL, gb, voice("New", "en-US", false)]);
    expect(synth.handed).toHaveLength(1);
    synth.arrive([ONLINE, gb]);
    expect(synth.cancels).toBe(1);
    expect(synth.handed.at(-1)).toMatchObject({ text: "One is here.", voice: gb });
    synth.arrive([ONLINE]);
    expect(synth.speaking).toBe(false);
    expect(sp.state).toMatchObject({ phase: "stuck", problem: NO_VOICE });
    expect(synth.handed).toHaveLength(2);
    expect(synth.watched).toBe(0);
  });

  it("with no speech at all in the window it says so", () => {
    expect(reading(new FakeSynth([]), { engine: null }).state).toMatchObject({ phase: "stuck", problem: NO_VOICE });
  });
});

describe("voices", () => {
  it("that arrive late are waited for", () => {
    const synth = new FakeSynth([]);
    const sp = reading(synth);
    expect(sp.state.phase).toBe("waiting");
    synth.arrive([ONLINE, LOCAL]);
    expect(sp.state.phase).toBe("speaking");
    // The wait is over; what is left is the watch over the voice that has the words, and it goes with them.
    expect(synth.watched).toBe(1);
    sp.pause();
    expect(synth.watched).toBe(0);
    expect(synth.leaked).toEqual([]);
  });
  it("that arrive with no word from the engine are found, and none at all is given up on", () => {
    const quiet = new FakeSynth([]), sp = reading(quiet);
    quiet.voices = [LOCAL];
    vi.advanceTimersByTime(300);
    expect(sp.state.phase).toBe("speaking");
    const none = new FakeSynth([]), sp2 = reading(none);
    vi.advanceTimersByTime(VOICES_MS + 300);
    expect(sp2.state).toMatchObject({ phase: "stuck", problem: NO_VOICE });
    expect(none.watched).toBe(0);
    // Pressed again after one was added, it reads.
    none.voices = [LOCAL];
    sp2.play();
    expect(none.said).toEqual(["One is here."]);
  });
  it("one that goes away mid-way hands over to another on this device, and it is said", () => {
    const gb = voice("Daniel", "en-GB"), synth = new FakeSynth([ONLINE, LOCAL, gb]);
    const sp = reading(synth);
    synth.voices = [ONLINE, gb];
    synth.fail("voice-unavailable");
    expect(synth.handed.at(-1)).toMatchObject({ text: "One is here.", voice: gb });
    expect(sp.state).toMatchObject({ phase: "speaking", voice: gb.voiceURI, note: "The voice is no longer on this computer, so another one reads on." });
  });
  it("when none can say the PDF's letters, it says which language is missing", () => {
    const synth = new FakeSynth([LOCAL]);
    expect(reading(synth, { model: modelOf(["契約は五月に始まる。"]) }).state).toMatchObject({ phase: "stuck", problem: expect.stringContaining("reads Japanese") });
    expect(synth.handed).toEqual([]);
  });
  it("one that is chosen reads the passage again, and the speed does too", () => {
    const gb = voice("Daniel", "en-GB"), synth = new FakeSynth([LOCAL, gb]), sp = reading(synth);
    sp.setVoice(gb.voiceURI);
    expect(synth.handed.at(-1)).toMatchObject({ text: "One is here.", voice: gb });
    expect(sp.state.note).toBe("");
    sp.setRate(1.5);
    expect(synth.handed.at(-1)).toMatchObject({ text: "One is here.", rate: 1.5 });
    sp.setRate(40);
    expect(sp.state.rate).toBe(1);
  });
});

describe("an engine that does not say how it goes", () => {
  it("never reports the end: the next passage comes once it is quiet", () => {
    const synth = new FakeSynth([LOCAL]), sp = reading(synth);
    vi.advanceTimersByTime(1500);
    synth.hush();
    vi.advanceTimersByTime(900);
    expect(synth.said).toEqual(["One is here.", "Two is here."]);
    expect(sp.state.phase).toBe("speaking");
  });
  it("claims to be speaking for ever: the next passage comes in the end, and the first is taken back", () => {
    const synth = new FakeSynth([LOCAL]);
    reading(synth);
    vi.advanceTimersByTime(longest("One is here.", 1) + 500);
    expect(synth.said).toEqual(["One is here.", "Two is here."]);
    expect(synth.cancels).toBe(1);
  });
  it("takes the words and does nothing: tried once more, then it says so and waits for Play", () => {
    const synth = new FakeSynth([LOCAL]);
    synth.mode = "deaf";
    const sp = reading(synth);
    vi.advanceTimersByTime(10_000);
    expect(synth.said).toEqual(["One is here.", "One is here."]);
    expect(sp.state).toMatchObject({ phase: "stuck", problem: "The voice did not start. Press Play to try again." });
    synth.mode = "speaks";
    sp.play();
    expect(sp.state).toMatchObject({ phase: "speaking", problem: "" });
  });
  it("throws, or fails twice, is stopped with the place kept", () => {
    const bad = new FakeSynth([LOCAL]);
    bad.mode = "throws";
    expect(reading(bad).state.phase).toBe("stuck");
    const synth = new FakeSynth([LOCAL]), sp = reading(synth);
    speakFor(synth);
    synth.fail(); synth.fail();
    expect(sp.state).toMatchObject({ phase: "stuck", problem: "The voice stopped. Press Play to try again.", at: { say: "Two is here." } });
    sp.play();
    expect(synth.said.at(-1)).toBe("Two is here.");
  });
  it("ends everything at once without a sound: it does not race through the PDF", () => {
    const synth = new FakeSynth([LOCAL]), sp = reading(synth, { model: modelOf(Array.from({ length: 30 }, (_, i) => `Sentence number ${i} is here.`)) });
    for (let i = 0; i < 30 && sp.state.phase === "speaking"; i++) synth.end();
    expect(sp.state).toMatchObject({ phase: "stuck", problem: expect.stringContaining("not making any sound") });
    expect(synth.said.length).toBe(4);
  });
  it("is late with an answer about a passage that is over: nothing moves", () => {
    const synth = new FakeSynth([LOCAL]), sp = reading(synth), old = must(synth.live);
    speakFor(synth);
    old.onend?.({}); old.onerror?.({ error: "interrupted" });
    expect(sp.state.at?.say).toBe("Two is here.");
    expect(synth.said).toHaveLength(2);
  });
});

describe("the person's presses", () => {
  it("pause goes silent at once, resume says the passage again, and nothing moves in between", () => {
    const synth = new FakeSynth([LOCAL]), sp = reading(synth);
    vi.advanceTimersByTime(500);
    sp.pause();
    expect(synth).toMatchObject({ speaking: false, cancels: 1 });
    vi.advanceTimersByTime(120_000);
    expect(sp.state).toMatchObject({ phase: "paused", at: { say: "One is here." } });
    expect(synth.said).toHaveLength(1);
    synth.paused = true;
    sp.play();
    expect(synth.paused).toBe(false);
    expect(synth.said).toEqual(["One is here.", "One is here."]);
  });
  it("back and forward go one passage, over pages, and stay paused when paused", () => {
    const synth = new FakeSynth([LOCAL]), sp = reading(synth);
    sp.move(1); sp.move(1);
    expect(sp.state.at).toMatchObject({ page: 2, say: "Three is on the next page." });
    sp.move(-1);
    expect(sp.state).toMatchObject({ phase: "speaking", at: { page: 1, say: "Two is here." } });
    sp.pause();
    const said = synth.said.length;
    sp.move(-1);
    expect(sp.state).toMatchObject({ phase: "paused", at: { say: "One is here." } });
    sp.move(-1);
    expect(sp.state).toMatchObject({ phase: "paused", at: { say: "One is here." } });
    expect(synth.said.length).toBe(said);
    sp.play();
    expect(synth.said.at(-1)).toBe("One is here.");
  });
  it("back at the first words says them again; forward at the last ends it, silent", () => {
    const synth = new FakeSynth([LOCAL]), sp = reading(synth);
    sp.move(-1);
    expect(synth.said).toEqual(["One is here.", "One is here."]);
    sp.move(1); sp.move(1); sp.move(1);
    expect(sp.state.phase).toBe("ended");
    expect(synth.speaking).toBe(false);
  });
  it("paused while it is still getting ready, it does not start by itself", () => {
    const synth = new FakeSynth([]), sp = reading(synth);
    sp.pause();
    synth.arrive([LOCAL]);
    expect(sp.state).toMatchObject({ phase: "paused", at: { say: "One is here." } });
    expect(synth.handed).toEqual([]);
    sp.play();
    expect(synth.said).toEqual(["One is here."]);
  });
  it("after it is disposed there is not a word, whatever the engine still says and whoever still calls", () => {
    const synth = new FakeSynth([LOCAL]), sp = reading(synth), u = must(synth.live), heard = vi.fn();
    sp.subscribe(heard);
    sp.dispose();
    expect(synth.speaking).toBe(false);
    u.onend?.({}); sp.play(); sp.move(1); sp.setRate(2); sp.poke();
    synth.arrive([LOCAL]);
    vi.advanceTimersByTime(60_000);
    expect(synth.said).toHaveLength(1);
    expect(heard).not.toHaveBeenCalled();
    // And while voices were being waited for.
    const late = new FakeSynth([]), sp2 = reading(late);
    sp2.dispose();
    late.arrive([LOCAL]);
    vi.advanceTimersByTime(10_000);
    expect(late.handed).toEqual([]);
    expect(late.watched).toBe(0);
  });
});

describe("the words", () => {
  it("start at the selection", () => {
    const synth = new FakeSynth([LOCAL]);
    reading(synth, { from: { page: 1, spot: { page: 1, words: "is here", before: 1 } } });
    expect(synth.said).toEqual(["Two is here."]);
  });
  it("a scan says it has none; text that could not be read says that", () => {
    const synth = new FakeSynth([LOCAL]);
    expect(reading(synth, { source: () => ({ model: null, pages: 9, textless: true }) }).state).toMatchObject({ phase: "stuck", problem: NO_WORDS });
    expect(reading(synth, { source: () => ({ model: null, pages: 9, textless: true, failed: true }) }).state).toMatchObject({ phase: "stuck", problem: NO_TEXT });
    expect(synth.handed).toEqual([]);
  });
  it("a page asked for with no words says so and stops; Play goes on from the next page", () => {
    const synth = new FakeSynth([LOCAL]), sp = reading(synth, { model: modelOf([], [], ["Words again."]) });
    expect(sp.state).toMatchObject({ phase: "stuck", problem: "Page 1 has no words to read. It may be a picture. Press Play to go on from the next page." });
    expect(synth.handed).toEqual([]);
    sp.play();
    expect(sp.state).toMatchObject({ phase: "speaking", at: { page: 3 }, note: "Pages 1 to 2 have no words, so they were skipped." });
  });
  it("a page with no words on the way is passed over and named", () => {
    const synth = new FakeSynth([LOCAL]), sp = reading(synth, { model: modelOf(["First words."], [], ["Last words. Really last."]) });
    speakFor(synth);
    expect(sp.state).toMatchObject({ at: { page: 3 }, note: "Page 2 has no words, so it was skipped." });
    speakFor(synth); speakFor(synth);
    expect(sp.state.phase).toBe("ended");
  });
  it("still being read out of the file are waited for, and it goes on where it was when the whole text is in", () => {
    const whole = DOC(), synth = new FakeSynth([LOCAL]);
    const pending = (n: number): ModelPage => ({ pageNumber: n, label: String(n), hasImages: false, blocks: [], text: "", pending: true });
    let model: Pick<ReadingModel, "pages"> | null = null;
    const sp = reading(synth, { source: () => ({ model, pages: 2, textless: false }) });
    expect(sp.state.phase).toBe("waiting");
    model = { pages: [must(whole.pages[0]), pending(2)] };
    sp.poke();
    expect(synth.said).toEqual(["One is here."]);
    speakFor(synth); speakFor(synth);
    expect(sp.state).toMatchObject({ phase: "waiting", at: { say: "Two is here." } });
    sp.poke();
    expect(sp.state.phase).toBe("waiting");
    // In the whole text the same words can stand in another block.
    model = modelOf(["A line that was not there before.", "One is here. Two is here."], ["Three is on the next page."]);
    sp.poke();
    expect(synth.said.at(-1)).toBe("Three is on the next page.");
  });
  it("found again in the whole text keep their place while they are spoken", () => {
    const synth = new FakeSynth([LOCAL]);
    let model: Pick<ReadingModel, "pages"> = DOC();
    const sp = reading(synth, { source: () => ({ model, pages: 2, textless: false }) });
    model = modelOf(["A line that was not there before.", "One is here. Two is here."], ["Three is on the next page."]);
    sp.poke();
    expect(sp.state.at).toMatchObject({ say: "One is here.", blockId: must(must(model.pages[0]).blocks[1]).id });
    expect(synth.said).toHaveLength(1);
    speakFor(synth);
    expect(synth.said.at(-1)).toBe("Two is here.");
  });
  it("of a page that failed to be read do not hold it up for ever", () => {
    const whole = DOC(), synth = new FakeSynth([LOCAL]);
    const sp = reading(synth, { source: () => ({ model: { pages: [must(whole.pages[0]), { ...must(whole.pages[1]), blocks: [], pending: true }] }, pages: 2, textless: true, failed: true }) });
    speakFor(synth); speakFor(synth);
    expect(sp.state.phase).toBe("ended");
  });
  it("of a long PDF are cut one page at a time, as they are reached", () => {
    const touched = new Set<number>();
    const pages = Array.from({ length: 900 }, (_, i) => { const real = must(modelOf(["Words here."]).pages[0]); return new Proxy({ ...real, pageNumber: i + 1, blocks: real.blocks.map((b) => ({ ...b, page: i + 1 })) }, { get: (t, k) => { if (k === "blocks") touched.add(i + 1); return Reflect.get(t, k); } }); });
    const synth = new FakeSynth([LOCAL]);
    reading(synth, { model: { pages }, from: { page: 400 } });
    speakFor(synth);
    expect([...touched]).toEqual([400, 401]);
  });
});
