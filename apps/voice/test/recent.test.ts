// @vitest-environment happy-dom
// WG-VOICE1: Voice keeps the last 5 final transcripts in `voice.recent` (text up to 200 characters, when, which bot) while "Keep my
// last 5 transcripts" is on, so a widget can show them. Off writes nothing and deletes what was kept. A failed write never breaks voice.
import { describe, expect, it } from "vitest";
import type { Mini } from "@mini/sdk";
import { VoiceController, type Platform } from "../src/controller";
import { addRecent, firstChars, forgetRecent, readRecent, RECENT_KEY, RECENT_MAX, RECENT_TEXT_MAX, rememberTranscript, type RecentStore } from "../src/core/recent";
import { speechProviders } from "../src/core/providers";
import { DEFAULTS, readSettings } from "../src/core/settings";
import type { VoiceSettings } from "../src/core/types";
import { createHost } from "../src/platform/host";
import type { Clip, Recording } from "../src/platform/recorder";
import manifest from "../manifest.json";

const flush = async (n = 40) => { for (let i = 0; i < n; i++) await Promise.resolve(); };
const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function memoryStore(o: { failGet?: boolean; failSet?: boolean; failDelete?: boolean } = {}) {
  const data = new Map<string, unknown>();
  const log = { sets: 0, deletes: 0 };
  const store: RecentStore = {
    async get<T>(key: string) { if (o.failGet) throw new Error("read failed"); return data.get(key) as T | undefined; },
    async set(key, value) { if (o.failSet) throw new Error("write failed"); log.sets++; data.set(key, JSON.parse(JSON.stringify(value))); },
    async delete(key) { if (o.failDelete) throw new Error("delete failed"); log.deletes++; data.delete(key); },
  };
  return { store, data, log };
}

describe("what is kept (core/recent.ts)", () => {
  it("keeps at most 5, newest first", () => {
    let list: unknown = null;
    for (let i = 1; i <= 8; i++) list = addRecent(list, { text: `request ${i}`, at: i * 1000, botId: i % 2 ? "bot_a" : "" });
    const kept = readRecent(list);
    expect(RECENT_MAX).toBe(5);
    expect(kept.map((e) => e.text)).toEqual(["request 8", "request 7", "request 6", "request 5", "request 4"]);
    expect(kept[0]).toEqual({ text: "request 8", at: 8000, botId: "" });
    expect(kept[1]?.botId).toBe("bot_a");
  });

  it("keeps the first 200 characters of what was said, never half a character", () => {
    expect(RECENT_TEXT_MAX).toBe(200);
    const long = "a".repeat(500);
    expect(addRecent([], { text: long, at: 1, botId: "" })[0]?.text).toBe("a".repeat(200));
    const emoji = `${"x".repeat(199)}🎙️ and more`;
    const cut = firstChars(emoji);
    expect(Array.from(cut)).toHaveLength(200);
    expect(cut.endsWith("🎙")).toBe(true);
    expect(firstChars("short")).toBe("short");
  });

  it("reads anything stored with care: junk, empty words and odd fields drop out", () => {
    expect(readRecent(undefined)).toEqual([]);
    expect(readRecent("not a list")).toEqual([]);
    expect(readRecent([null, 7, { text: "  ", at: 1, botId: "" }, { text: "ok", at: Number.NaN }, { text: "fine", at: 5, botId: 9 }])).toEqual([{ text: "fine", at: 5, botId: "" }]);
    expect(readRecent([{ text: "a", at: 1, botId: "x".repeat(300) }])).toEqual([{ text: "a", at: 1, botId: "" }]);
    expect(addRecent([{ text: "kept", at: 1, botId: "" }], { text: "   ", at: 2, botId: "" })).toEqual([{ text: "kept", at: 1, botId: "" }]);
  });

  it("writes `voice.recent` and deletes it", async () => {
    const m = memoryStore();
    await rememberTranscript(m.store, { text: "Book the room", at: 10, botId: "bot_1" });
    await rememberTranscript(m.store, { text: "Call Sam", at: 20, botId: "" });
    expect(m.data.get(RECENT_KEY)).toEqual([{ text: "Call Sam", at: 20, botId: "" }, { text: "Book the room", at: 10, botId: "bot_1" }]);
    await forgetRecent(m.store);
    expect(m.data.has(RECENT_KEY)).toBe(false);
  });

  it("is best effort: a failed read, write or delete never throws", async () => {
    await expect(rememberTranscript(memoryStore({ failSet: true }).store, { text: "a", at: 1, botId: "" })).resolves.toBeUndefined();
    const unreadable = memoryStore({ failGet: true });
    await rememberTranscript(unreadable.store, { text: "a", at: 1, botId: "" });
    expect(unreadable.data.get(RECENT_KEY)).toEqual([{ text: "a", at: 1, botId: "" }]);
    await expect(forgetRecent(memoryStore({ failDelete: true }).store)).resolves.toBeUndefined();
  });

  it("is a setting that is on by default, and the key is declared as transcripts for the retention sweep", () => {
    expect(DEFAULTS.keepRecent).toBe(true);
    expect([DEFAULTS.keepCount, readSettings({ keepCount: "20" }).keepCount, readSettings({ keepCount: "all" }).keepCount]).toEqual([5, 20, 5]);
    expect(manifest.settings.find((x) => x.key === "keepCount")).toMatchObject({ options: ["5", "20", "50"], default: "5" });
    expect(readSettings({ keepRecent: false }).keepRecent).toBe(false);
    expect(readSettings({ keepRecent: "no" }).keepRecent).toBe(true);
    const s = manifest.settings.find((x) => x.key === "keepRecent");
    expect(s).toMatchObject({ type: "boolean", title: "Keep my last 5 transcripts", default: true });
    expect(s?.description).toMatch(/no recording is kept/);
    expect(s?.description).toMatch(/deletes them/);
    expect(manifest.retention).toContainEqual({ prefix: RECENT_KEY, class: "transcripts" });
    expect(manifest.capabilities.find((c) => c.id === "storage.kv")?.reason).toMatch(/last 5 requests/);
  });
});

/** A session whose words go to the Agent headless (a bot) or to the Agent panel, with the keep hook recorded. */
function rig(o: { settings?: Partial<VoiceSettings>; transcript?: string; headless?: boolean; target?: string; throwOnKeep?: boolean } = {}) {
  let now = 50_000;
  const kept: { text: string; at: number; botId: string }[] = [];
  const settings: VoiceSettings = { ...DEFAULTS, speakReplies: false, ...o.settings };
  const rec: Recording = { stop: async () => ({ mime: "audio/webm", audio: async () => "eA==", durationMs: 1500, peak: 0.3 }) as Clip, cancel() {} };
  let launches = 0;
  const p: Platform = {
    settings: () => settings, now: () => now, sleep: async () => { now += 400; },
    after: (ms, fn) => { if (ms > 1500) return () => {}; const t = setTimeout(() => { now += ms; fn(); }, 0); return () => clearTimeout(t); },
    navigatorLanguage: () => "en-US",
    speechProviders: async () => speechProviders([{ provider: "oa", kind: "openai", id: "gpt-5" }] as never),
    webSpeech: null, canRecord: () => true,
    startRecording: async () => rec, startMeter: async () => null, startWebSpeech: () => { throw new Error("no"); },
    transcribe: async () => o.transcript ?? "Rerun the failing shard on CI",
    listRuns: async () => (launches ? [{ id: "r1", status: "running" }] : []),
    handOff: () => { launches++; }, notify: () => {}, tts: null,
    remember: (e) => { if (o.throwOnKeep) throw new Error("storage is gone"); kept.push(e); },
    ...(o.headless ? {
      bots: async () => [{ id: "bot_helper", title: "Helper" }], target: async () => o.target ?? "",
      getRun: async () => ({ status: "done", text: "Done." }),
      ask: async () => ({ status: "done", text: "Done." }),
    } : {}),
  };
  const ctl = new VoiceController(p);
  const talk = async () => {
    await ctl.start("button");
    await flush();
    void ctl.stop();
    for (let i = 0; i < 100 && ctl.s.phase !== "answering" && ctl.s.phase !== "off" && ctl.s.phase !== "error" && ctl.s.phase !== "ready"; i++) { await flush(); await tick(); }
    await flush();
  };
  return { ctl, kept, talk, settings, launches: () => launches };
}

describe("the session keeps final transcripts only (controller)", () => {
  it("keeps what went to the chosen bot, with its id and when it was said", async () => {
    const r = rig({ headless: true, target: "bot_helper" });
    await r.talk();
    expect(r.kept).toHaveLength(1);
    expect(r.kept[0]).toMatchObject({ text: "Rerun the failing shard on CI", botId: "bot_helper" });
    expect(r.kept[0]?.at).toBeGreaterThan(0);
  });

  it("keeps what went to the main agent with no bot id, headless or through the panel", async () => {
    const headless = rig({ headless: true });
    await headless.talk();
    expect(headless.kept.map((e) => e.botId)).toEqual([""]);
    const panel = rig();
    await panel.talk();
    expect(panel.launches()).toBe(1);
    expect(panel.kept).toEqual([{ text: "Rerun the failing shard on CI", at: expect.any(Number), botId: "" }]);
  });

  it("keeps nothing with the setting off", async () => {
    const r = rig({ headless: true, settings: { keepRecent: false } });
    await r.talk();
    expect(r.ctl.s.heard).toBe("Rerun the failing shard on CI");
    expect(r.kept).toEqual([]);
  });

  it("keeps nothing when no words were heard, or when the words stay in the command bar (Say it, see it)", async () => {
    const silent = rig({ transcript: "" });
    await silent.talk();
    expect(silent.kept).toEqual([]);
    const bar = rig();
    bar.ctl.setSayIt(true);
    await bar.talk();
    expect(bar.ctl.s.heard).toBe("Rerun the failing shard on CI");
    expect(bar.kept).toEqual([]);
  });

  it("a failing keep never breaks voice: the words still go to the Agent", async () => {
    const r = rig({ throwOnKeep: true });
    await r.talk();
    expect(r.launches()).toBe(1);
    expect(r.ctl.s.error).toBeNull();
  });
});

describe("the host writes in order and deletes after any write on its way (platform/host.ts)", () => {
  function hostRig(settings: VoiceSettings) {
    const m = memoryStore();
    const current = { settings };
    const host = createHost({ kv: m.store } as unknown as Mini, () => current.settings);
    return { m, host, current };
  }

  it("writes `voice.recent` while on, and nothing while off", async () => {
    const on = hostRig({ ...DEFAULTS });
    on.host.platform.remember?.({ text: "One", at: 1, botId: "" });
    on.host.platform.remember?.({ text: "Two", at: 2, botId: "bot_1" });
    await flush();
    expect(on.m.data.get(RECENT_KEY)).toEqual([{ text: "Two", at: 2, botId: "bot_1" }, { text: "One", at: 1, botId: "" }]);
    const off = hostRig({ ...DEFAULTS, keepRecent: false });
    off.host.platform.remember?.({ text: "One", at: 1, botId: "" });
    await flush();
    expect(off.m.log.sets).toBe(0);
  });

  it("turning it off while a write is on its way: the delete waits for it, so nothing is left", async () => {
    const r = hostRig({ ...DEFAULTS });
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const set = r.m.store.set.bind(r.m.store);
    r.m.store.set = async (key, value) => { await gate; return set(key, value); };
    r.host.platform.remember?.({ text: "One", at: 1, botId: "" });
    await flush(); // the write has started and waits
    r.current.settings = { ...DEFAULTS, keepRecent: false };
    const forgetting = r.host.forgetRecent();
    r.host.platform.remember?.({ text: "Two", at: 2, botId: "" }); // the setting is read again when its turn comes: not written
    release();
    await forgetting;
    await flush();
    expect(r.m.log.sets).toBe(1);
    expect(r.m.log.deletes).toBe(1);
    expect(r.m.data.has(RECENT_KEY)).toBe(false);
  });
});
