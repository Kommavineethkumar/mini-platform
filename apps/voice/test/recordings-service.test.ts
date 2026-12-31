import { expect, it, vi } from "vitest";
import { Library } from "../src/recordings/library";
import { ADD_MS, addMore, keyOf, kindKey, MAX_BYTES, MAX_MS, readInfo, readMine, readWords } from "../src/recordings/model";
import { RecordingService, type ServiceDeps } from "../src/recordings/service";
import type { PartClip, PartsOptions } from "../src/platform/shellmic";
import { DEFAULTS } from "../src/core/settings";

const LOUD = 0.3;
async function setup(o: Partial<ServiceDeps> = {}, store = new Map<string, unknown>()) {
  const writes: string[][] = [];
  let now = 1_798_000_000_000, mic: PartsOptions | null = null, talking = false, end: PartClip | null = null, broken: Error | null = null;
  const kv = {
    get: async (k: string) => structuredClone(store.get(k)), list: async (p: string) => [...store.keys()].filter((k) => k.startsWith(p)),
    getPrefix: async (p: string) => [...store].filter(([k]) => k.startsWith(p)).map(([key, value]) => ({ key, value: structuredClone(value) })),
    setMany: vi.fn(async (e: Record<string, unknown>) => { writes.push(Object.keys(e)); for (const k in e) store.set(k, structuredClone(e[k])); }),
    deleteMany: async (ks: string[]) => { for (const k of ks) store.delete(k); },
  };
  const hear = vi.fn(async (_: { audio: string; mime: string }) => ({ text: "ask soy now" }));
  const opened = vi.fn(async (p: PartsOptions) => { mic = p; return { stop: () => { queueMicrotask(() => { if (end) p.onPart(end); if (broken) p.onEnd("error", broken); else p.onEnd("stop"); }); } }; });
  const d: ServiceDeps = {
    kv, who: () => "", workspace: () => "local:default", now: () => now, after: () => () => {}, mic: opened as unknown as ServiceDeps["mic"], settings: () => DEFAULTS,
    providers: async () => [{ id: "oa", name: "OpenAI", kind: "openai", model: "whisper-1", auto: true }],
    hear: hear as unknown as ServiceDeps["hear"], fix: async (t) => t.replace("soy", "Zoë"), talking: () => talking, stopReading: () => {}, onState: () => {}, onLevel: () => {}, ...o,
  };
  const s = new RecordingService(d);
  const say = (ms = 15_000, peak = LOUD) => { mic?.onRaw?.(peak); now += ms; mic?.onPart({ audio: btoa(`sound ${now}`), mime: "audio/webm", durationMs: ms, peak } as never); };
  const settle = () => new Promise((r) => setTimeout(r, 15));
  /** The part that comes once the microphone is told to stop, and the microphone breaking just then. */
  const last = (ms: number) => { end = { audio: btoa("the end"), mime: "audio/webm", durationMs: ms, peak: LOUD }; }, fail = (e: Error) => { broken = e; };
  return { s, store, writes, kv, hear, opened, say, last, fail, settle, talk: (v: boolean) => { talking = v; }, tick: (ms: number) => { now += ms; }, info: () => readInfo(store.get([...store.keys()].find((k) => k.startsWith(kindKey("info", ""))) ?? "")) };
}

it("keeps every part the moment it has it, sound and list in one write, and writes it down with the person's spelling", async () => {
  const t = await setup();
  await t.s.call({ op: "start" });
  expect(t.s.state.phase).toBe("recording");
  t.say();
  await t.settle();
  // Still recording: a Mini that closes now loses only what came after.
  expect(t.writes[0]?.map((k) => k.split(":")[0])).toEqual(["voice.rec.sound", "voice.rec.info"]);
  expect(t.info()).toMatchObject({ live: true, parts: [{ ms: 15_000, text: "done" }] });
  const id = t.s.state.id;
  expect(readWords(t.store.get(keyOf("words", "", id, 0)))?.words.map((w) => w[0])).toEqual(["ask", "Zoë", "now"]);
  await t.s.call({ op: "stop" });
  expect([t.s.state.phase, t.info()?.live, t.info()?.cut]).toEqual(["off", false, false]);
});

it("does not send a part with nobody speaking anywhere", async () => {
  const t = await setup();
  await t.s.call({ op: "start" });
  t.say(15_000, 0.0001);
  await t.settle();
  expect(t.hear).not.toHaveBeenCalled();
  expect(t.info()?.parts[0]?.text).toBe("done");
});

it("keeps the sound when it cannot be written down, stops asking after two failures, and Try again writes the rest", async () => {
  const t = await setup();
  t.hear.mockRejectedValue(Object.assign(new Error("down"), { code: "upstream_error" }));
  await t.s.call({ op: "start" });
  t.say(); t.say(); t.say(); t.say();
  await t.settle();
  await t.s.call({ op: "stop" });
  await t.settle();
  const info = t.info(), id = info?.id ?? "";
  expect(info?.parts.map((p) => p.text)).toEqual(["failed", "failed", "failed", "failed"]);
  expect(info?.problem).not.toBe("");
  expect(t.hear).toHaveBeenCalledTimes(2);
  expect((await t.kv.list(kindKey("sound", ""))).length).toBe(4);
  t.hear.mockResolvedValue({ text: "fine" });
  await t.s.call({ op: "write", id });
  await t.settle();
  expect(t.info()).toMatchObject({ problem: "", parts: [{ text: "done" }, { text: "done" }, { text: "done" }, { text: "done" }] });
});

it("gives the microphone up when the person talks to Mini, and goes on only when they press", async () => {
  const t = await setup();
  await t.s.call({ op: "start" });
  t.say();
  await t.s.pause("talking");
  expect(t.s.state).toMatchObject({ phase: "paused", why: "talking" });
  t.talk(true);
  await t.s.call({ op: "resume" });
  expect([t.s.state.phase, t.opened.mock.calls.length]).toEqual(["paused", 1]);
  t.talk(false);
  await t.s.call({ op: "resume" });
  expect([t.s.state.phase, t.opened.mock.calls.length]).toEqual(["recording", 2]);
});

it("does not start over a voice session, nor when nobody knows whose it is", async () => {
  const t = await setup();
  t.talk(true);
  await t.s.call({ op: "start" });
  expect([t.s.state.phase, t.opened.mock.calls.length]).toEqual(["off", 0]);
  const team = await setup({ who: () => null });
  await team.s.call({ op: "start" });
  expect([team.s.state.phase, team.opened.mock.calls.length]).toEqual(["off", 0]);
});

it("stops and says so when a part cannot be kept, with the parts before it still there", async () => {
  const t = await setup();
  await t.s.call({ op: "start" });
  t.say();
  await t.settle();
  t.kv.setMany.mockRejectedValueOnce(new Error("The disk is full"));
  t.say();
  await t.settle();
  expect(t.s.state.phase).toBe("paused");
  expect(t.s.state.problem).toContain("could not keep the last part");
  expect(t.info()?.parts.length).toBe(1);
});

it("says so when the end of a recording could not be kept as it was finished, with what was there before", async () => {
  const t = await setup();
  await t.s.call({ op: "start" });
  t.say();
  await t.settle();
  // The end comes with Finish: the last part, and only then that it is over.
  t.kv.setMany.mockRejectedValueOnce(new Error("The disk is full"));
  t.last(4000);
  await t.s.call({ op: "stop" });
  await t.settle();
  expect(t.s.state).toMatchObject({ phase: "off", why: "store" });
  expect(t.s.state.problem).toBe("Mini could not keep the end of this recording. What came before is kept. The disk is full");
  expect(t.info()).toMatchObject({ live: false, parts: [{ ms: 15_000 }] });
  // The next one starts clean.
  await t.s.call({ op: "start" });
  expect(t.s.state).toMatchObject({ phase: "recording", why: "", problem: "" });
});

it("says so when a short recording could not be kept at all, and leaves no empty one behind", async () => {
  const t = await setup();
  await t.s.call({ op: "start" });
  t.kv.setMany.mockRejectedValueOnce(new Error("The disk is full"));
  t.last(4000);
  await t.s.call({ op: "stop" });
  await t.settle();
  expect(t.s.state).toMatchObject({ phase: "off", why: "store", problem: "Mini could not keep this recording. The disk is full" });
  expect([...t.store.keys()]).toEqual([]);
});

it("says so when the last seconds do not come back from the microphone", async () => {
  const t = await setup();
  await t.s.call({ op: "start" });
  t.say();
  await t.settle();
  t.fail(new Error("The last seconds did not come back from Mini."));
  await t.s.call({ op: "stop" });
  expect(t.s.state).toMatchObject({ phase: "off", why: "mic", problem: "The last seconds did not come back from Mini. What came before is kept." });
  expect(t.info()?.parts.length).toBe(1);
});

it("pauses when the microphone is unplugged, says so, and goes on with the next one", async () => {
  const t = await setup();
  await t.s.call({ op: "start" });
  t.say(6000);
  t.opened.mock.calls[0]?.[0].onEnd("lost");
  await t.settle();
  expect(t.s.state).toMatchObject({ phase: "paused", why: "mic", ms: 6000 });
  expect(t.s.state.problem).toContain("unplugged");
  expect(t.info()?.parts.length).toBe(1);
  await t.s.call({ op: "resume" });
  expect(t.s.state).toMatchObject({ phase: "recording", ms: 6000, why: "", problem: "" });
});

it("does not count the time the computer slept, so a recording left on overnight is still there", async () => {
  const t = await setup();
  await t.s.call({ op: "start" });
  t.say();
  await t.settle();
  // Six seconds, the lid closed for nine hours, four seconds more. The microphone goes by the clock on the wall.
  const mic = t.opened.mock.calls[0]?.[0];
  mic?.onRaw(LOUD); t.tick(6000); mic?.onRaw(LOUD); t.tick(9 * 3_600_000); mic?.onRaw(LOUD); t.tick(4000); mic?.onRaw(LOUD);
  expect(t.s.state.ms).toBe(25_000);
  mic?.onPart({ audio: btoa("sound"), mime: "audio/webm", durationMs: 9 * 3_600_000 + 10_000, peak: LOUD });
  t.say();
  await t.settle();
  await t.s.call({ op: "stop" });
  const [r] = (await shelf(t)).list;
  expect(r?.parts.map((p) => [p.ms, p.levels.length])).toEqual([[15_000, 120], [10_000, 80], [15_000, 120]]);
});

it("names the question of the computer when nobody answered it, and not another app", async () => {
  const t = await setup({ mic: async () => { throw Object.assign(new Error("The microphone did not answer in time."), { name: "AbortError" }); } });
  await t.s.call({ op: "start" });
  expect(t.s.state).toMatchObject({ phase: "off", why: "mic", problem: "The microphone did not open. If your computer asks whether Mini may use it, allow it, then try again." });
});

it("opens one microphone when Record is pressed, finished and pressed again while the recordings are still being read", async () => {
  const t = await setup(), read = t.kv.getPrefix;
  let go!: () => void;
  const slow = new Promise<void>((ok) => { go = ok; });
  t.kv.getPrefix = async (p) => { await slow; return read(p); };
  // The microphone takes a moment to open.
  t.opened.mockImplementation(async (p: PartsOptions) => { await t.settle(); return { stop: () => queueMicrotask(() => p.onEnd("stop")) }; });
  const first = t.s.call({ op: "start" });
  await t.s.call({ op: "stop" });
  const second = t.s.call({ op: "start" });
  go();
  await Promise.all([first, second]);
  expect([t.s.state.phase, t.opened.mock.calls.length]).toEqual(["recording", 1]);
});

it("at the next start closes one that was cut off, and takes the deleted and the expired away whole", async () => {
  const t = await setup(), part = { ms: 1000, mime: "audio/webm", size: 3, levels: "z", text: "done" }, rec = (id: string, live = false) => ({ id, at: 5, live, cut: false, parts: [part], problem: "" });
  for (const id of ["cutoff1", "deleted1", "expired1"]) { t.store.set(keyOf("info", "", id), rec(id, id === "cutoff1")); t.store.set(keyOf("words", "", id, 0), { words: [["a", 0, 1]], exact: true }); if (id !== "expired1") t.store.set(keyOf("sound", "", id, 0), { mime: "audio/webm", audio: "eA==" }); }
  t.store.set(keyOf("mine", "", "deleted1"), { title: "", marks: [], gone: 9 });
  t.store.set(keyOf("mine", "", "expired1"), { title: "Old", marks: [], gone: 0 });
  await t.s.tidy();
  expect(readInfo(t.store.get(keyOf("info", "", "cutoff1")))).toMatchObject({ live: false, cut: true });
  expect([...t.store.keys()].filter((k) => !k.includes("cutoff1"))).toEqual([]);
  expect(readMine(undefined).gone).toBe(0);
});

it("keeps the sound of the parts after one that could not be kept under their own place in the list", async () => {
  const t = await setup();
  await t.s.call({ op: "start" });
  t.say();
  await t.settle();
  let no!: (e: Error) => void;
  t.kv.setMany.mockImplementationOnce(() => new Promise((_, reject) => { no = reject; }));
  t.say(); t.say(3000); // the store takes its time over the first of these, and then refuses it
  await t.settle();
  no(new Error("The disk is busy"));
  await t.settle();
  const info = t.info(), id = info?.id ?? "";
  expect(info?.parts.map((p) => [p.ms, p.text])).toEqual([[15_000, "done"], [3000, "done"]]);
  expect(await t.kv.list(kindKey("sound", ""))).toEqual([keyOf("sound", "", id, 0), keyOf("sound", "", id, 1)]);
  expect(t.s.state).toMatchObject({ phase: "paused", why: "store" });
});

// ---------------------------------------------------------------- more of a recording that is there
/** One that was recorded, finished and written down: two parts, with a name and a highlight. */
async function finished() {
  const t = await setup();
  await t.s.call({ op: "start" });
  t.say(); t.say(5000);
  await t.settle();
  await t.s.call({ op: "stop" });
  const id = t.info()?.id ?? "";
  t.store.set(keyOf("mine", "", id), { title: "Standup", marks: [{ id: "mark001", start: 0, end: 900, color: "blue", note: "", text: "ask" }], gone: 0 });
  return { ...t, id };
}
type Rig = Awaited<ReturnType<typeof setup>>;
const shelf = (t: Rig) => new Library(t.kv as unknown as ServiceDeps["kv"], "").read();

it("records more of one: the clock, the words and the times go on, and what was there stays as it was", async () => {
  const t = await finished(), { id } = t, was = (await shelf(t)).transcripts.get(id)?.words ?? [];
  expect(was.length).toBe(6);
  t.tick(60_000);
  await t.s.call({ op: "start", id });
  expect(t.s.state).toMatchObject({ phase: "recording", id, ms: 20_000, more: true });
  // Only so long as one recording may be, with what it has already.
  expect(t.opened.mock.calls[1]?.[0].maxMs).toBe(MAX_MS - 20_000);
  t.hear.mockResolvedValue({ text: "and one more thing" });
  t.say(8000);
  await t.settle();
  await t.s.call({ op: "stop" });
  await t.settle();
  const { list, transcripts } = await shelf(t), r = list[0], words = transcripts.get(id)?.words ?? [];
  expect([list.length, r?.title, r?.ms, r?.live, r?.cut, r?.marks.length]).toEqual([1, "Standup", 28_000, false, false, 1]);
  expect(r?.parts.map((p) => p.text)).toEqual(["done", "done", "done"]);
  // The first words, their times and the highlight on them are the same ones, and nothing of them was sent again.
  expect(words.slice(0, 6)).toEqual(was);
  expect(t.hear).toHaveBeenCalledTimes(3);
  expect(words.slice(6).map((w) => w.text).join(" ")).toBe("and one more thing");
  expect(words[6]?.start).toBeGreaterThanOrEqual(20_000);
  expect(words.at(-1)?.end).toBeLessThanOrEqual(28_000);
  expect((await t.kv.list(`${keyOf("sound", "", id)}:`)).length).toBe(3);
});

it("keeps the words of the first part that come while the second one begins, and does not ask for them twice", async () => {
  const t = await setup();
  let words!: (h: { text: string }) => void;
  t.hear.mockImplementationOnce(() => new Promise((ok) => { words = ok; }));
  await t.s.call({ op: "start" });
  t.say();
  await t.settle();
  await t.s.call({ op: "stop" });
  const id = t.info()?.id ?? "", read = t.kv.getPrefix;
  // The list is read, and takes a moment to arrive.
  t.kv.getPrefix = async (p: string) => { const v = await read(p); await new Promise((r) => setTimeout(r, 5)); return v; };
  const started = t.s.call({ op: "start", id });
  words({ text: "the first words" });
  await started;
  t.say();
  await t.settle();
  await t.s.call({ op: "stop" });
  await t.settle();
  expect(t.info()?.parts.map((p) => p.text)).toEqual(["done", "done"]);
  await t.s.call({ op: "write", id });
  await t.settle();
  expect(t.hear).toHaveBeenCalledTimes(2);
});

it("when Mini closes in the middle of the second part, all that was kept is there at the next start, and can be gone on with", async () => {
  const t = await finished(), { id } = t;
  await t.s.call({ op: "start", id });
  t.say();
  await t.settle();
  t.say(4000); // no finish: Mini is gone
  await t.settle();
  const next = await setup({}, t.store);
  next.tick(120_000);
  await next.s.tidy();
  expect(next.info()).toMatchObject({ id, live: false, cut: true });
  expect((await shelf(next)).list[0]).toMatchObject({ title: "Standup", ms: 39_000 });
  // Opened and finished with nothing said: it is still the one that was cut off.
  await next.s.call({ op: "start", id });
  await next.s.call({ op: "stop" });
  expect(next.info()).toMatchObject({ live: false, cut: true, parts: { length: 4 } });
  await next.s.call({ op: "start", id });
  next.say(1000);
  await next.settle();
  await next.s.call({ op: "stop" });
  expect(next.info()).toMatchObject({ live: false, cut: false, parts: { length: 5 } });
});

it("leaves the recording as it was when more of it cannot begin", async () => {
  const t = await finished(), { id } = t, was = t.info();
  t.talk(true);
  await t.s.call({ op: "start", id });
  expect(t.s.state).toMatchObject({ phase: "off", why: "talking" });
  t.talk(false);
  t.opened.mockRejectedValueOnce(new Error("no microphone"));
  await t.s.call({ op: "start", id });
  expect([t.s.state.phase, t.s.state.problem !== "", t.info()]).toEqual(["off", true, was]);
  // Finish, pressed before it was known what to record into.
  const started = t.s.call({ op: "start", id });
  await t.s.call({ op: "stop" });
  await started;
  await t.settle();
  expect([t.s.state.phase, t.opened.mock.calls.length, t.info()]).toEqual(["off", 2, was]);
});

it("adds nothing past the size and the length one may have, and says which it is", async () => {
  const t = await finished(), { id } = t, key = keyOf("info", "", id), was = readInfo(t.store.get(key)), part = was?.parts[0];
  if (!was || !part) throw new Error("not recorded");
  t.store.set(key, { ...was, parts: [{ ...part, ms: MAX_MS - 500 }, { ...part, ms: 0 }] });
  await t.s.call({ op: "start", id });
  expect(t.s.state).toMatchObject({ phase: "off", why: "long" });
  t.store.set(key, was);
  t.store.set(keyOf("info", "", "another1"), { ...was, id: "another1", parts: [{ ...part, size: MAX_BYTES }] });
  t.store.set(keyOf("sound", "", "another1", 0), { mime: "audio/webm", audio: "eA==" });
  await t.s.call({ op: "start", id });
  expect(t.s.state).toMatchObject({ phase: "off", why: "full" });
  expect(t.opened).toHaveBeenCalledTimes(1);
});

it("adds to no recording that is deleted, going on elsewhere, older than a day, or without some of its sound", async () => {
  const t = await finished(), { id } = t, key = keyOf("info", "", id), was = t.store.get(key) as object, mine = keyOf("mine", "", id), name = t.store.get(mine), said: string[] = [];
  const refused = async (at: string) => { await t.s.call({ op: "start", id: at }); expect(t.s.state.phase).toBe("off"); said.push(t.s.state.problem); };
  await refused("nothere1");
  t.store.set(mine, { title: "", marks: [], gone: 5 }); await refused(id); t.store.set(mine, name);
  t.store.set(key, { ...was, live: true }); await refused(id); t.store.set(key, was);
  const sound = t.store.get(keyOf("sound", "", id, 0));
  t.store.delete(keyOf("sound", "", id, 0)); await refused(id); t.store.set(keyOf("sound", "", id, 0), sound);
  t.tick(ADD_MS); await refused(id);
  expect(said.map((s) => /no longer kept|another window|deleted already|for a day/.exec(s)?.[0])).toEqual(["no longer kept", "no longer kept", "another window", "deleted already", "for a day"]);
  // None of them began a new recording in its place.
  expect([t.opened.mock.calls.length, (await t.kv.list(kindKey("info", ""))).length]).toEqual([1, 1]);
});

it("a recording goes whole once its beginning was deleted by age, also while Mini runs, and one that only lost its end stays", async () => {
  const t = await finished(), { id } = t;
  t.store.delete(keyOf("sound", "", id, 1));
  await t.s.call({ op: "look" });
  await t.settle();
  expect(t.info()?.id).toBe(id);
  t.store.delete(keyOf("sound", "", id, 0)); t.store.set(keyOf("sound", "", id, 1), { mime: "audio/webm", audio: "eA==" });
  t.store.delete(keyOf("words", "", id, 0));
  await t.s.call({ op: "look" });
  await t.settle();
  expect([...t.store.keys()]).toEqual([]);
});

it("offers more for a day, and says why it has to wait", () => {
  const r = { at: 1000, live: false, ms: 5000 };
  expect(addMore(r, false, 1000 + ADD_MS - 1)).toEqual({ why: "" });
  expect([addMore(r, false, 1000 + ADD_MS), addMore({ ...r, live: true }, false, 2000)]).toEqual([null, null]);
  expect(addMore(r, true, 2000)?.why).toContain("going on");
  expect(addMore({ ...r, ms: MAX_MS }, false, 2000)?.why).toContain("two hours");
});
