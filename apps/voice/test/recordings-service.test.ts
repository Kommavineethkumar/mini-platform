import { expect, it, vi } from "vitest";
import { keyOf, kindKey, readInfo, readMine, readWords } from "../src/recordings/model";
import { RecordingService, type ServiceDeps } from "../src/recordings/service";
import type { PartsOptions } from "../src/platform/shellmic";
import { DEFAULTS } from "../src/core/settings";

const LOUD = 0.3;
async function setup(o: Partial<ServiceDeps> = {}) {
  const store = new Map<string, unknown>(), writes: string[][] = [];
  let now = 1_798_000_000_000, mic: PartsOptions | null = null, talking = false;
  const kv = {
    get: async (k: string) => structuredClone(store.get(k)), list: async (p: string) => [...store.keys()].filter((k) => k.startsWith(p)),
    getPrefix: async (p: string) => [...store].filter(([k]) => k.startsWith(p)).map(([key, value]) => ({ key, value: structuredClone(value) })),
    setMany: vi.fn(async (e: Record<string, unknown>) => { writes.push(Object.keys(e)); for (const k in e) store.set(k, structuredClone(e[k])); }),
    deleteMany: async (ks: string[]) => { for (const k of ks) store.delete(k); },
  };
  const hear = vi.fn(async (_: { audio: string; mime: string }) => ({ text: "ask soy now" }));
  const opened = vi.fn(async (p: PartsOptions) => { mic = p; return { stop: () => { queueMicrotask(() => p.onEnd("stop")); } }; });
  const d: ServiceDeps = {
    kv, who: () => "", workspace: () => "local:default", now: () => now, after: () => () => {}, mic: opened as unknown as ServiceDeps["mic"], settings: () => DEFAULTS,
    providers: async () => [{ id: "oa", name: "OpenAI", kind: "openai", model: "whisper-1", auto: true }],
    hear: hear as unknown as ServiceDeps["hear"], fix: async (t) => t.replace("soy", "Zoë"), talking: () => talking, stopReading: () => {}, onState: () => {}, onLevel: () => {}, ...o,
  };
  const s = new RecordingService(d);
  const say = (ms = 15_000, peak = LOUD) => { mic?.onRaw?.(peak); now += ms; mic?.onPart({ audio: btoa(`sound ${now}`), mime: "audio/webm", durationMs: ms, peak } as never); };
  const settle = () => new Promise((r) => setTimeout(r, 15));
  return { s, store, writes, kv, hear, opened, say, settle, talk: (v: boolean) => { talking = v; }, tick: (ms: number) => { now += ms; }, info: () => readInfo(store.get([...store.keys()].find((k) => k.startsWith(kindKey("info", ""))) ?? "")) };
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
