// Try again does not ask the person to say it again: a recording that could not be turned into words is read once more, and words
// that could not be sent are sent once more. The recording waits in memory only, for a few minutes, and goes with the session.
import { describe, expect, it } from "vitest";
import { IDLE_STOP_MS, RECORDING_WAITS_MS, VoiceController, type Platform } from "../src/controller";
import { isStillHeard, MIC_TAKEN, stillHeard } from "../src/core/errors";
import { speechProviders } from "../src/core/providers";
import { addRecent } from "../src/core/recent";
import { DEFAULTS } from "../src/core/settings";
import type { Clip, Recording } from "../src/platform/recorder";

const flush = async (n = 60) => { for (let i = 0; i < n; i++) await Promise.resolve(); };
const upstream = () => Object.assign(new Error("The provider is having trouble."), { code: "upstream_error" });

function rig(o: { transcribe: (() => Promise<string>)[]; handOff?: (() => void)[]; leave?: (() => Promise<void>)[] }) {
  const log = { recorded: 0, read: [] as Clip[], sent: [] as string[], left: [] as string[], kept: [] as { text: string; at: number }[], notes: [] as string[], provider: [] as (string | undefined)[] };
  const timers: { ms: number; fn: () => void; live: boolean }[] = [];
  const settings = { ...DEFAULTS, speakReplies: false, provider: "oa" };
  const listed = speechProviders([{ provider: "oa", kind: "openai", id: "gpt-5" }, { provider: "other", kind: "openai", id: "gpt-5" }] as never);
  let now = 1_000;
  const p: Platform = {
    settings: () => settings, now: () => now, sleep: async () => { now += 400; },
    after: (ms, fn) => { const t = { ms, fn, live: true }; timers.push(t); return () => { t.live = false; }; },
    navigatorLanguage: () => "en-US",
    speechProviders: async () => listed,
    webSpeech: null, canRecord: () => true,
    startRecording: async () => { log.recorded++; const clip = { mime: "audio/webm", audio: async () => "eA==", durationMs: 90_000, peak: 0.3 } as Clip; return { stop: async () => clip, cancel() {} } as Recording; },
    startMeter: async () => null, startWebSpeech: () => { throw new Error("no"); },
    transcribe: async (clip, x) => { log.read.push(clip); log.provider.push(x.provider); return (o.transcribe.shift() ?? (async () => "Move the launch to Tuesday"))(); },
    listRuns: async () => (log.sent.length ? [{ id: "r1", status: "running" }] : []),
    handOff: (l) => { o.handOff?.shift()?.(); log.sent.push(l.params.prompt); },
    leave: async (_to, text) => { await o.leave?.shift()?.(); log.left.push(text); },
    remember: (e) => { log.kept.push(e); }, notify: (t) => { log.notes.push(t); }, tts: null,
  };
  const ctl = new VoiceController(p);
  const talk = async () => { await ctl.start("button"); await flush(); await ctl.stop(); await flush(); };
  return { ctl, log, talk, settings, waiting: () => timers.filter((t) => t.live), advance: (ms: number) => { now += ms; } };
}

describe("a recording that could not be turned into words", () => {
  it("is read again by Try again, without a new recording, and then goes to the Agent", async () => {
    const r = rig({ transcribe: [async () => { throw upstream(); }] });
    await r.talk();
    expect(r.ctl.s.phase).toBe("error");
    expect(r.ctl.s.error?.message).toMatch(/still has what you said, for 5 minutes/);
    r.ctl.retry();
    expect(r.ctl.s.phase).toBe("thinking");
    await flush();
    expect(r.log.recorded).toBe(1);
    expect(r.log.read).toHaveLength(2);
    expect(r.log.read[1]).toBe(r.log.read[0]);
    expect(r.log.sent).toEqual(["Move the launch to Tuesday"]);
  });

  it("is read by the model chosen meanwhile, and stays for another try when that fails too", async () => {
    const r = rig({ transcribe: [async () => { throw upstream(); }, async () => { throw upstream(); }] });
    await r.talk();
    r.settings.provider = "other";
    r.ctl.retry(); await flush();
    expect(r.log.provider).toEqual(["oa", "other"]);
    expect(isStillHeard(r.ctl.s.error ?? { message: "" })).toBe(true);
    r.ctl.retry(); await flush();
    expect(r.log.recorded).toBe(1);
    expect(r.log.sent).toEqual(["Move the launch to Tuesday"]);
  });

  it("is let go when the person says it again, dismisses the card, mutes, or starts afresh", async () => {
    for (const leave of [(c: VoiceController) => { c.orbClick(); }, (c: VoiceController) => { c.end(); void c.start("button"); }, (c: VoiceController) => { void c.start("button"); }]) {
      const r = rig({ transcribe: [async () => { throw upstream(); }] });
      await r.talk();
      leave(r.ctl); await flush();
      expect(r.ctl.s.phase).toBe("listening");
      expect(r.log.recorded).toBe(2);
      expect(r.log.read).toHaveLength(1);
    }
    const m = rig({ transcribe: [async () => { throw upstream(); }] });
    await m.talk();
    m.ctl.toggleMute(); m.ctl.toggleMute(); m.ctl.retry(); await flush();
    expect(m.log.read).toHaveLength(1); // it listens again instead
  });

  it("outlasts the 90 seconds of quiet, then goes after five minutes", async () => {
    const r = rig({ transcribe: [async () => { throw upstream(); }] });
    await r.talk();
    const wait = r.waiting().filter((t) => t.ms >= IDLE_STOP_MS / 2);
    expect(wait.map((t) => t.ms)).toEqual([RECORDING_WAITS_MS]);
    wait[0]?.fn();
    expect(r.ctl.open).toBe(false);
    expect(r.log.notes.at(-1)).toBe("Voice let go of the recording it could not turn into words.");
  });

  it("is thrown away when the microphone is taken away, and the card says so", async () => {
    const r = rig({ transcribe: [async () => { throw upstream(); }] });
    await r.talk();
    r.ctl.micTaken();
    expect(r.ctl.s.error).toBe(MIC_TAKEN);
    r.ctl.micBack();
    r.ctl.orbClick(); await flush();
    expect(r.log.read).toHaveLength(1);
  });

  it("is not offered when nothing was heard: there is nothing to read again", async () => {
    const r = rig({ transcribe: [async () => ""] });
    await r.talk();
    expect(r.ctl.s.error?.kind).toBe("no_speech");
    r.ctl.retry(); await flush();
    expect(r.log.recorded).toBe(2);
  });

  it("says so within what a presenter is sent, however long the provider's own message is", () => {
    const e = stillHeard({ kind: "transcribe", message: "x".repeat(900) });
    expect(e.message.length).toBeLessThanOrEqual(400);
    expect(isStillHeard(e)).toBe(true);
    expect(isStillHeard({ message: "The provider is having trouble." })).toBe(false);
  });
});

describe("words that could not be sent", () => {
  it("are sent again by Try again as they were heard, and kept once", async () => {
    const r = rig({ transcribe: [], handOff: [() => { throw new Error("The Agent app is not installed."); }] });
    await r.talk();
    expect(r.ctl.s.error?.kind).toBe("send");
    r.advance(5_000);
    r.ctl.retry(); await flush();
    expect(r.log.recorded).toBe(1);
    expect(r.log.read).toHaveLength(1);
    expect(r.log.sent).toEqual(["Move the launch to Tuesday"]);
    expect(r.log.kept).toHaveLength(1);
  });

  it("go to the voice message they were for, not to the Agent", async () => {
    const r = rig({ transcribe: [], leave: [async () => { throw new Error("Storage is busy."); }] });
    await r.ctl.leaveMessage({ id: "b1", title: "Scout", kind: "bot" }, "home"); await flush();
    await r.ctl.stop(); await flush();
    expect(r.ctl.s.error?.kind).toBe("send");
    r.ctl.retry(); await flush();
    expect(r.log.left).toEqual(["Move the launch to Tuesday"]);
    expect(r.log.sent).toEqual([]);
  });

  it("kept a second time stay one entry, while the same words said later are another", () => {
    const once = addRecent([], { text: "Call Sam", at: 10, botId: "" });
    expect(addRecent(once, { text: "Call Sam", at: 10, botId: "b1" })).toEqual([{ text: "Call Sam", at: 10, botId: "b1" }]);
    expect(addRecent(once, { text: "Call Sam", at: 20, botId: "" })).toHaveLength(2);
  });
});
