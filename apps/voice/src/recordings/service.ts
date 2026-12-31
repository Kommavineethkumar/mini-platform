// Records for the library, in the session view: the one that stays while Voice's own view is closed or shows something else. It keeps each
// part the moment it has it (model.ts), and turns it into text with the speech model the person chose for Voice.
//
// It records only while the person asked it to: `start` and `resume` are presses in Voice's own view, and nothing here starts by itself.
// A talk with Mini takes the microphone: the recording pauses, says why, and waits for the person to go on.
import { explainMic, explainTranscribe, isMicTaken, said, SETUP } from "../core/errors";
import { SILENCE_RMS } from "../core/level";
import { isNonSpeech } from "../core/narration";
import { chooseEngine, type SpeechProvider } from "../core/providers";
import type { VoiceSettings } from "../core/types";
import type { PartClip, PartsEnd, PartsOptions, PartsRecording } from "../platform/shellmic";
import { ADD_MS, type Info, isId, keyOf, kindKey, lengthOf, levelDigit, LEVELS_PER_S, MAX_BYTES, MAX_MS, newId, type Part, PART_MS, readInfo, readMine, sizeOf } from "./model";
import { type Heard, retime, timeWords, tokensOf } from "./timing";

export type Phase = "off" | "starting" | "recording" | "paused" | "saving";
const PHASES: readonly Phase[] = ["off", "starting", "recording", "paused", "saving"];
/** Why it is not recording when the person did not stop it. */
export type Why = "" | "talking" | "hidden" | "taken" | "mic" | "long" | "full" | "store";
export interface RecState { id: string; phase: Phase; ms: number; /** It goes on with a recording that was finished. */ more: boolean; why: Why; /** In plain words, when there is more to say. */ problem: string; /** The recordings being turned into text now. */ writing: readonly string[] }
export const IDLE: RecState = { id: "", phase: "off", ms: 0, more: false, why: "", problem: "", writing: [] };

/** Level, seconds and phase as the numbers of a link signal, for a meter and a clock that move without a message each. */
export const signalOf = (s: RecState, level: number): number[] => [level, Math.floor(s.ms / 1000), PHASES.indexOf(s.phase), s.writing.length];
export const readSignal = (v: readonly number[] | undefined): { level: number; ms: number; phase: Phase } | null => (v && v.length >= 3 ? { level: v[0] ?? 0, ms: (v[1] ?? 0) * 1000, phase: PHASES[v[2] ?? 0] ?? "off" } : null);

export interface Kv {
  get(key: string): Promise<unknown>;
  getPrefix(prefix: string): Promise<{ key: string; value: unknown }[]>;
  list(prefix: string): Promise<string[]>;
  setMany(entries: Record<string, unknown>, workspace?: string): Promise<unknown>;
  deleteMany(keys: string[]): Promise<unknown>;
}
export interface ServiceDeps {
  kv: Kv;
  /** Whose recordings: "" in a person's own workspace, null while that is not known. */
  who(): string | null;
  workspace(): string | undefined;
  now(): number;
  after(ms: number, fn: () => void): () => void;
  mic(o: PartsOptions): Promise<PartsRecording>;
  settings(): Pick<VoiceSettings, "provider" | "language" | "inputDevice">;
  providers(): Promise<SpeechProvider[]>;
  /** Turns one part into text (`model/transcribe` with `timings`). */
  hear(clip: { audio: string; mime: string }, o: { wav: boolean; language?: string; provider?: string }): Promise<Heard>;
  /** The person's words, spelled as they taught Voice, and their team's. */
  fix(text: string): Promise<string>;
  /** Mini is listening or talking with the person. */
  talking(): boolean;
  stopReading(): void;
  onState(s: RecState): void;
  onLevel(s: RecState, level: number): void;
}

/** After this many failures in a row the rest waits for Try again, so a service that is down is not asked for two hours. */
const GIVE_UP = 2;
/** The microphone says how loud it is many times a second. When it says nothing for this long, the computer slept, and nothing was recorded. */
const ASLEEP_MS = 30_000;
const FULL = "Your recordings fill the room Voice has for them. Delete one you no longer need, then go on.";

export class RecordingService {
  state: RecState = IDLE;
  private mic: PartsRecording | null = null;
  private who = "";
  /** How often Record was pressed. One that was finished while it was still looking what is kept, and pressed again since, goes no further. */
  private begun = 0;
  private workspace: string | undefined;
  private info: Info | null = null;
  /** The bytes of the other recordings. */
  private others = 0;
  private since = 0;
  private before = 0;
  private levels: { at: number; v: number }[] = [];
  /** When the microphone was last heard of, and how long the computer slept: since the microphone opened, and in this part. */
  private awake = 0;
  private slept = 0;
  private sleptInPart = 0;
  private stopFor: "stop" | Why = "stop";
  private idle: Promise<void> = Promise.resolve();
  private freed: () => void = () => {};
  /** Writes to one recording's `info`, one at a time and in order. */
  private chain: Promise<unknown> = Promise.resolve();
  /** What waits to be turned into text. */
  private queue: { who: string; id: string; n: number }[] = [];
  private writing = false;
  private failures = 0;
  private deleted = new Set<string>();
  /** What went wrong with the end of the recording after Finish was pressed. */
  private lost: Lost | null = null;

  constructor(private d: ServiceDeps) {}

  get live() { return this.state.phase === "recording" || this.state.phase === "starting"; }
  private set(p: Partial<RecState>) { this.state = { ...this.state, ...p, writing: this.state.writing }; this.d.onState(this.state); }
  private setWriting(current?: string) {
    const writing = [...new Set([...(current ? [current] : []), ...this.queue.map((q) => q.id)])];
    if (writing.join() === this.state.writing.join()) return;
    this.state = { ...this.state, writing };
    this.d.onState(this.state);
  }

  /** What Voice's own view asks for. */
  async call(args: unknown): Promise<unknown> {
    const { op, id } = (args ?? {}) as { op?: unknown; id?: unknown };
    switch (op) {
      case "state": return this.state;
      case "look": void this.inTurn(() => this.expire()).catch(() => { /* the view shows it all the same */ }); return this.state;
      case "start": await this.start(isId(id) ? id : undefined); return this.state;
      case "pause": await this.pause(""); return this.state;
      case "resume": if (this.state.phase === "paused") await this.listen(); return this.state;
      case "stop": await this.stop(); return this.state;
      case "write": if (isId(id)) await this.write(id); return { ok: true };
      case "purge": await this.purge(); return { ok: true };
      default: throw Object.assign(new Error("Voice does not know that."), { code: "invalid_input" });
    }
  }

  /** A new recording, or more of the one with that id. */
  private async start(id?: string): Promise<void> {
    if (this.state.phase !== "off") return;
    const who = this.d.who();
    if (who === null) { this.set({ ...IDLE, why: "store", problem: "Voice does not know yet whose recording this would be. Try again in a moment." }); return; }
    this.who = who; this.workspace = this.d.workspace();
    this.set({ ...IDLE, phase: "starting" });
    const mine = ++this.begun;
    // In turn: the words of its first part may be on their way, and the list that is held from here on has to say that they came.
    try { await this.inTurn(async () => { if (mine === this.begun) await this.take(who, id); }); } catch (e) { if (mine !== this.begun) return; this.info = null; this.set({ ...IDLE, why: e instanceof Refused ? e.why : "store", problem: said(e) }); return; }
    if (mine !== this.begun) return;
    // Stopped, or the person began to talk to Mini, before it was known what to record into.
    const { phase } = this.state as RecState;
    if (phase !== "starting") { this.info = null; if (phase === "paused") this.set({ ...IDLE, why: this.state.why }); return; }
    await this.listen(true);
  }
  /** Hold a new recording, or the one with that id, and see that there is room in it. */
  private async take(who: string, id?: string): Promise<void> {
    const all = (await this.d.kv.getPrefix(kindKey("info", who))).flatMap((e) => readInfo(e.value) ?? []), now = this.d.now();
    const more = id ? all.find((r) => r.id === id) : undefined;
    if (id) await this.mayAdd(who, more, now);
    this.others = all.reduce((a, r) => a + (r.id === more?.id ? 0 : sizeOf(r.parts)), 0);
    // One that is there stays as it is until the first new part is kept.
    this.info = more ?? { id: newId(now), at: now, live: true, cut: false, parts: [], problem: "" };
    this.before = lengthOf(this.info.parts);
    this.state = { ...this.state, id: this.info.id, ms: this.before, more: !!more };
    if (this.others + sizeOf(this.info.parts) >= MAX_BYTES) throw new Refused("full", FULL);
    if (this.before >= MAX_MS - 1000) throw new Refused("long", "This recording is as long as one may be. Start a new one.");
  }
  private async mayAdd(who: string, r: Info | undefined, now: number): Promise<void> {
    if (!r || this.deleted.has(r.id) || readMine(await this.d.kv.get(keyOf("mine", who, r.id))).gone) throw new Refused("", "That recording is no longer kept in Voice.");
    if (r.live) throw new Refused("", "That recording is still going on in another window of Mini. Finish it there first.");
    if (now - r.at >= ADD_MS) throw new Refused("", "You can add to a recording for a day. Start a new one.");
    const kept = new Set(await this.d.kv.list(`${keyOf("sound", who, r.id)}:`));
    if (!r.parts.every((_, n) => kept.has(keyOf("sound", who, r.id, n)))) throw new Refused("", "Some of the sound of that recording is deleted already. Start a new one.");
  }

  /** `first`: nothing of this was recorded yet, so when it cannot begin there is nothing to go on with. */
  private async listen(first = false): Promise<void> {
    const info = this.info;
    if (!info) return;
    if (this.d.talking()) { this.failStart(first, "talking", "Voice is in the middle of something. Record when it has finished."); return; }
    this.d.stopReading();
    this.set({ phase: "starting", why: "", problem: "" });
    this.stopFor = "stop"; this.levels = [];
    this.idle = new Promise((ok) => { this.freed = ok; });
    try {
      const mic = await this.d.mic({ deviceId: this.d.settings().inputDevice, partMs: PART_MS, maxMs: Math.max(1000, MAX_MS - this.before), onRaw: (v) => this.heard(v), onPart: (p) => this.part(p), onEnd: (why, e) => this.ended(why, e) });
      this.mic = mic;
      this.since = this.awake = this.d.now();
      this.slept = this.sleptInPart = 0;
      if (this.levels.length) this.levels = [];
      // Asked to stop while the microphone was opening.
      if (this.stopFor !== "stop" || this.state.phase !== "starting") { mic.stop(); return; }
      this.set({ phase: "recording" });
    } catch (e) {
      this.freed();
      this.failStart(first, isMicTaken(e) ? "taken" : "mic", explainMic(e).message);
    }
  }
  private failStart(first: boolean, why: Why, problem: string) {
    if (!first && this.info?.parts.length) { this.set({ phase: "paused", why, problem }); return; }
    this.info = null;
    this.set({ ...IDLE, why, problem });
  }

  /** The time without that in which the computer slept. */
  private clock(): number {
    const now = this.d.now(), gap = now - this.awake;
    if (this.awake && gap > ASLEEP_MS) { this.slept += gap; this.sleptInPart += gap; }
    this.awake = now;
    return now - this.slept;
  }
  private heard(v: number) {
    const now = this.clock();
    this.levels.push({ at: now, v });
    if (this.state.phase !== "recording") return;
    this.state = { ...this.state, ms: this.before + now - this.since };
    this.d.onLevel(this.state, v);
  }

  /** The levels of a part that is `ms` long, and what was heard since taken into the next. */
  private takeLevels(ms: number): string {
    const [first] = this.levels, step = 1000 / LEVELS_PER_S;
    if (!first) return "";
    const out = new Array<number>(Math.max(1, Math.round(ms / step))).fill(0);
    let k = 0;
    for (; k < this.levels.length; k++) {
      const l = this.levels[k], at = l ? l.at - first.at : 0;
      if (!l || at >= ms) break;
      const i = Math.min(out.length - 1, Math.floor(at / step));
      out[i] = Math.max(out[i] ?? 0, l.v);
    }
    this.levels = this.levels.slice(k);
    return out.map(levelDigit).join("");
  }

  private part(clip: PartClip) {
    this.clock();
    // How long a part is goes by the clock on the wall. With a night in it, it would be longer than a recording may be, and not be read again.
    const p = this.sleptInPart ? { ...clip, durationMs: Math.max(0, clip.durationMs - this.sleptInPart) } : clip;
    this.sleptInPart = 0;
    const info = this.info, who = this.who, ws = this.workspace, size = Math.floor((p.audio.length * 3) / 4), levels = this.takeLevels(p.durationMs);
    // Nothing in it: a stop pressed right after a part went.
    if (!info || !p.audio || p.durationMs < 150) return;
    const part: Part = { ms: Math.round(p.durationMs), mime: p.mime, size, levels, text: "todo" };
    info.parts = [...info.parts, part];
    // The sound and the list that names it are kept in one write, so neither is ever there without the other.
    void this.inTurn(async () => {
      // Its number once those before it are settled: one that could not be kept has left the list.
      const n = info.parts.findIndex((x) => x === part);
      try {
        await this.d.kv.setMany({ [keyOf("sound", who, info.id, n)]: { mime: p.mime, audio: p.audio }, [keyOf("info", who, info.id)]: { ...info, live: true, cut: false } }, ws);
        info.live = true; info.cut = false;
      } catch (e) {
        if (this.info !== info) return;
        info.parts = info.parts.filter((x) => x !== part);
        if (this.state.phase === "saving") { this.lost = { why: "store", problem: `Mini could not keep ${info.parts.length ? "the end of this recording. What came before is kept." : "this recording."} ${said(e)}` }; return; }
        void this.halt("store", `Mini could not keep the last part, so the recording stopped: ${said(e)}`);
        return;
      }
      // No voice in it: it is not sent anywhere, as a speech model makes words up for silence.
      if (p.peak < SILENCE_RMS) await this.setText(who, info.id, n, "done"); else this.enqueue({ who, id: info.id, n });
    });
    if (this.others + sizeOf(info.parts) >= MAX_BYTES) void this.halt("full", FULL);
  }

  private ended(why: PartsEnd, e?: Error) {
    this.mic = null;
    this.before = this.info ? lengthOf(this.info.parts) : 0;
    const asked = this.stopFor;
    this.freed();
    if (this.state.phase === "saving") {
      if (why === "error") this.lost = isMicTaken(e) ? { why: "taken", problem: "" } : { why: "mic", problem: `${said(e)}${this.info?.parts.length ? " What came before is kept." : ""}` };
      return;
    }
    const by: Why = asked !== "stop" ? asked : why === "hidden" ? "hidden" : why === "max" ? "long" : why === "error" ? (isMicTaken(e) ? "taken" : "mic") : why === "lost" ? "mic" : "";
    // The person pressed "Mic in use" in the bar: that is Pause, as they may only want the microphone back.
    const problem = why === "error" ? (isMicTaken(e) ? "" : said(e)) : why === "lost" ? "It was unplugged or turned off. Connect it, or another one, then go on." : "";
    if (!this.info?.parts.length) { this.info = null; this.set({ ...IDLE, why: by || "mic", problem: problem || "Nothing was recorded." }); return; }
    this.set({ phase: "paused", ms: this.before, why: by, problem: this.state.problem || problem });
  }

  /** Let go of the microphone and keep the recording open. Resolves once the microphone is free. */
  async pause(why: Why): Promise<void> {
    if (!this.live) return;
    this.stopFor = why;
    if (this.state.phase === "starting") this.set({ phase: "paused", why });
    this.mic?.stop();
    await this.idle;
    if (this.state.phase !== "off") this.set({ phase: "paused", why });
  }
  private async halt(why: Why, problem: string) {
    this.set({ problem });
    await this.pause(why);
    this.set({ why, problem });
  }

  private async stop(): Promise<void> {
    if (this.state.phase === "off" || this.state.phase === "saving") return;
    const wasLive = this.live;
    this.lost = null;
    this.set({ phase: "saving" });
    if (wasLive) { this.mic?.stop(); await this.idle; }
    const info = this.info, who = this.who, ws = this.workspace;
    if (info?.parts.length) {
      // Its turn comes after the last part's, which is out of the list again when it could not be kept.
      await this.inTurn(async () => { if (!info.parts.length) return; info.live = false; await this.d.kv.setMany({ [keyOf("info", who, info.id)]: info }, ws); }).catch(() => { /* the parts are kept; the next start of Mini closes it */ });
      this.info = null;
      this.set({ ...IDLE, ...(this.lost as Lost | null) });
    } else { this.info = null; this.set({ ...IDLE, ...(this.lost as Lost | null) ?? { why: "mic", problem: "Nothing was recorded. Check that the right microphone is selected, then try again." } }); }
  }

  private inTurn<T>(fn: () => Promise<T>): Promise<T> {
    const turn = this.chain.then(fn);
    this.chain = turn.then(() => undefined, () => undefined);
    return turn;
  }

  /** Change what is kept of one recording. The one being recorded is changed where it is held, as every part writes it again. */
  private async change(who: string, id: string, fn: (i: Info) => void): Promise<void> {
    const key = keyOf("info", who, id), held = this.info?.id === id ? this.info : null, info = held ?? readInfo(await this.d.kv.get(key));
    if (!info || this.deleted.has(id)) return;
    fn(info);
    await this.d.kv.setMany({ [key]: { ...info } }, this.d.workspace());
  }
  private setText(who: string, id: string, n: number, text: Part["text"], problem = "") {
    return this.change(who, id, (i) => { i.parts = i.parts.map((p, k) => (k === n ? { ...p, text } : p)); if (text !== "todo") i.problem = problem; });
  }

  // ---------------------------------------------------------------- into text
  private enqueue(x: { who: string; id: string; n: number }) {
    if (this.queue.some((q) => q.id === x.id && q.n === x.n)) return;
    this.queue.push(x);
    void this.work();
  }
  /** Write down what is not written yet: the person pressed Try again, or Write it down. */
  private async write(id: string): Promise<void> {
    const who = this.d.who();
    if (who === null) return;
    const info = this.info?.id === id ? this.info : readInfo(await this.d.kv.get(keyOf("info", who, id)));
    this.failures = 0;
    info?.parts.forEach((p, n) => { if (p.text !== "done") this.enqueue({ who, id, n }); });
  }
  private async work(): Promise<void> {
    if (this.writing) return;
    this.writing = true;
    try {
      for (let x = this.queue.shift(); x; x = this.queue.shift()) {
        const { who, id, n } = x;
        this.setWriting(id);
        if (this.deleted.has(id)) continue;
        let problem = "";
        try { await this.writeOne(who, id, n); this.failures = 0; } catch (e) { problem = e instanceof NoEngine ? SETUP.message : explainTranscribe(e).message; if (e instanceof NoEngine) this.failures = GIVE_UP; else this.failures++; }
        if (!problem) continue;
        await this.inTurn(() => this.setText(who, id, n, "failed", problem)).catch(() => { /* it stays "todo", which offers the same */ });
        if (this.failures >= GIVE_UP) {
          const rest = this.queue; this.queue = [];
          for (const r of rest) await this.inTurn(() => this.setText(r.who, r.id, r.n, "failed", problem)).catch(() => {});
        }
      }
    } finally { this.writing = false; this.setWriting(); }
  }
  private async writeOne(who: string, id: string, n: number): Promise<void> {
    const info = this.info?.id === id ? this.info : readInfo(await this.d.kv.get(keyOf("info", who, id))), part = info?.parts[n];
    if (!part || part.text === "done") return;
    const kept = (await this.d.kv.get(keyOf("sound", who, id, n))) as { audio?: unknown; mime?: unknown } | null | undefined;
    if (typeof kept?.audio !== "string") throw new Error("The sound of this part is not here any more.");
    const settings = this.d.settings(), engine = chooseEngine(settings, await this.d.providers(), false);
    if (engine.engine !== "server") throw new NoEngine();
    const heard = await this.d.hear({ audio: kept.audio, mime: part.mime }, { wav: !!engine.wav, ...(settings.language ? { language: settings.language } : {}), ...(engine.provider ? { provider: engine.provider } : {}) });
    const text = isNonSpeech(heard.text) ? "" : heard.text.trim(), timed = timeWords({ ...heard, text }, part);
    // The one place where a recording's words are spelled as the person taught Voice. The words keep their times.
    const fixed = text ? await this.d.fix(text) : "", words = fixed === text ? timed.words : retime(tokensOf(fixed), timed.words);
    if (this.deleted.has(id)) return;
    await this.inTurn(async () => {
      await this.d.kv.setMany({ [keyOf("words", who, id, n)]: { words, exact: timed.exact } }, this.d.workspace());
      await this.setText(who, id, n, "done");
    });
  }

  // ---------------------------------------------------------------- tidying
  /** Mini has just started: what was being recorded when it closed is a recording like any other, and what was deleted goes for good. */
  async tidy(): Promise<void> {
    const who = this.d.who();
    if (who === null) return;
    await this.inTurn(async () => {
      await this.expire();
      const known = new Set<string>();
      for (const e of await this.d.kv.getPrefix(kindKey("info", who))) {
        const info = readInfo(e.value);
        if (info) known.add(info.id);
        if (info?.live && info.id !== this.info?.id) await this.d.kv.setMany({ [e.key]: { ...info, live: false, cut: true } });
      }
      const alone = (await this.d.kv.list(kindKey("mine", who))).filter((k) => !known.has(k.slice(kindKey("mine", who).length)) && k !== keyOf("mine", who, this.info?.id ?? ""));
      if (alone.length) await this.d.kv.deleteMany(alone);
    }).catch(() => { /* the view shows it all the same */ });
    await this.purge();
  }
  /**
   * Mini deletes by age, key by key and the oldest first. A recording goes whole with its first piece: not as a name that cannot be
   * played, nor as the part that was added later, without its beginning.
   */
  private async expire(): Promise<void> {
    const who = this.d.who();
    if (who === null) return;
    const at = kindKey("sound", who), kept = new Map<string, Set<string>>();
    // The recordings first: one that begins in between has its sound by the time the sounds are listed.
    const infos = (await this.d.kv.getPrefix(kindKey("info", who))).flatMap((e) => readInfo(e.value) ?? []);
    for (const k of await this.d.kv.list(at)) { const [id = "", n = ""] = k.slice(at.length).split(":"); kept.set(id, (kept.get(id) ?? new Set()).add(n)); }
    for (const { id, parts } of infos) {
      const sound = kept.get(id);
      if (id !== this.info?.id && (!sound || (!sound.has("0") && sound.size < parts.length))) await this.drop(who, id);
    }
  }
  /** Its name goes last: were this cut short, the next start of Mini would find it here and finish. */
  private async drop(who: string, id: string): Promise<void> {
    const parts = [...(await this.d.kv.list(`${keyOf("sound", who, id)}:`)), ...(await this.d.kv.list(`${keyOf("words", who, id)}:`))];
    for (let i = 0; i < parts.length; i += 200) await this.d.kv.deleteMany(parts.slice(i, i + 200));
    await this.d.kv.deleteMany([keyOf("info", who, id), keyOf("mine", who, id)]);
  }
  /** Take away the pieces of the recordings the person deleted. */
  private async purge(): Promise<void> {
    const who = this.d.who();
    if (who === null) return;
    for (const e of await this.d.kv.getPrefix(kindKey("mine", who)).catch(() => [])) {
      const id = e.key.slice(kindKey("mine", who).length);
      if (!isId(id) || !readMine(e.value).gone || id === this.info?.id) continue;
      this.deleted.add(id);
      this.queue = this.queue.filter((q) => q.id !== id);
      await this.inTurn(() => this.drop(who, id)).catch(() => { this.deleted.delete(id); });
    }
  }
}
interface Lost { why: Why; problem: string }
class NoEngine extends Error {}
/** Nothing is recorded, for a reason the person is told. */
class Refused extends Error { constructor(readonly why: Why, message: string) { super(message); } }
