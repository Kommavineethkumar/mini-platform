// The Voice flow: press to talk → record (or Web Speech) → transcribe → hand to the Agent → confirm out loud.
// Everything the browser or the host provides comes in through `Platform`, so the whole flow runs under vitest with fakes.
import { explainMic, explainSend, explainTranscribe, NO_SPEECH, SETUP, TOO_SHORT } from "./core/errors";
import { agentLaunch, cleanTranscript, findNewRun, SAY, toAgentStatus, type AgentLaunch, type RunInfo } from "./core/handoff";
import { MAX_RECORD_MS, MIN_SPEECH_MS, SILENCE_RMS } from "./core/level";
import { initial, reduce, type Event } from "./core/machine";
import { chooseEngine, type Choice, type SpeechProvider } from "./core/providers";
import { effectiveLanguage } from "./core/settings";
import { toSpeakable } from "./core/speechText";
import type { AgentStatus, Snapshot, VoiceError, VoiceSettings } from "./core/types";
import type { Clip, Meter, Recording } from "./platform/recorder";
import type { DoneReason, Tts } from "./platform/tts";
import type { RecognitionCtor, WebSession } from "./platform/webspeech";

export interface Platform {
  settings(): VoiceSettings;
  now(): number;
  sleep(ms: number): Promise<void>;
  navigatorLanguage(): string;
  /** Providers that can transcribe, from `model/models`. */
  speechProviders(): Promise<SpeechProvider[]>;
  webSpeech: RecognitionCtor | null;
  canRecord(): boolean;
  startRecording(o: { deviceId: string; onLevel: (v: number) => void; maxMs: number; onAutoStop: () => void }): Promise<Recording>;
  startMeter(deviceId: string, onLevel: (v: number) => void): Promise<Meter | null>;
  startWebSpeech(ctor: RecognitionCtor, o: { lang: string; onInterim: (t: string) => void }): WebSession;
  transcribe(clip: Clip, o: { language?: string; provider?: string }): Promise<string>;
  /** The Agent's recent runs (`agent.runs.list.v1`). Throws when that is not available. */
  listRuns(): Promise<RunInfo[]>;
  /** Open the Agent panel with the message (`openView`). */
  handOff(launch: AgentLaunch): void;
  tts: Tts | null;
}

/** A press shorter than this is a tap (toggle); longer is push-to-talk. */
export const TAP_MS = 350;
const SENDING_MIN_MS = 600;
const RUN_POLL_MS = 1500;
const RUN_WAIT_MS = 8000;
const RUN_WATCH_MS = 10 * 60_000;

class Failure extends Error {
  constructor(readonly error: VoiceError) { super(error.message); }
}

export class VoiceController {
  snap: Snapshot = initial();
  choice: Choice = { engine: "none", label: "Checking…" };
  private listeners = new Set<() => void>();
  private session = 0;
  private speakToken = 0;
  private starting = false;
  private pressedAt = 0;
  private releasedWhileStarting = false;
  private rec: Recording | undefined;
  private web: WebSession | undefined;
  private meter: Meter | null = null;
  private nextId = 1;
  private disposed = false;
  private watching = 0;

  constructor(private p: Platform) {}

  // ---- store
  subscribe(fn: () => void) { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; }
  private dispatch(e: Event) {
    const next = reduce(this.snap, e);
    if (next === this.snap) return;
    this.snap = next;
    for (const l of [...this.listeners]) l();
  }
  get state() { return this.snap.state; }

  /** Which engine would be used right now (for the "Using …" line and the set-up state). */
  async refreshChoice(): Promise<Choice> {
    const providers = await this.p.speechProviders().catch(() => []);
    this.choice = chooseEngine(this.p.settings(), providers, !!this.p.webSpeech);
    for (const l of [...this.listeners]) l();
    return this.choice;
  }

  // ---- input: press / release / click
  /** Pointer or key down. Starts listening; while a tap-started recording runs, it ends it. */
  press() {
    const s = this.snap;
    if (s.state === "listening") { if (s.mode === "toggle") void this.stop(); return; }
    if (this.starting) return;
    this.pressedAt = this.p.now();
    void this.begin("hold");
  }

  /** Pointer or key up: a quick press leaves the microphone on (tap to talk), a long one sends (push to talk). */
  release() {
    if (this.starting) { this.releasedWhileStarting = true; return; }
    this.applyRelease();
  }
  private applyRelease() {
    const s = this.snap;
    if (s.state !== "listening" || s.mode !== "hold") return;
    if (this.p.now() - this.pressedAt < TAP_MS) this.dispatch({ type: "toggle" });
    else void this.stop();
  }

  /** Keyboard activation of the button (Enter): plain toggle. */
  toggleClick() {
    if (this.snap.state === "listening") void this.stop();
    else if (!this.starting) { this.pressedAt = this.p.now(); void this.begin("toggle"); }
  }

  // ---- listening
  private async begin(mode: "hold" | "toggle") {
    const st = this.snap.state;
    if (st === "listening" || st === "transcribing" || st === "sending" || this.starting) return;
    this.starting = true;
    this.releasedWhileStarting = false;
    const mine = ++this.session;
    const p = this.p;
    try {
      const providers = await p.speechProviders().catch(() => []);
      if (mine !== this.session) return;
      const settings = p.settings();
      this.choice = chooseEngine(settings, providers, !!p.webSpeech);
      if (this.choice.engine === "none") { this.fail(SETUP); return; }
      this.stopSpeechOutput();
      const onLevel = (v: number) => this.dispatch({ type: "level", value: v });
      if (this.choice.engine === "server") {
        if (!p.canRecord()) throw Object.assign(new Error("recording unsupported"), { name: "unsupported" });
        const rec = await p.startRecording({ deviceId: settings.inputDevice, onLevel, maxMs: MAX_RECORD_MS, onAutoStop: () => { if (mine === this.session) void this.stop(); } });
        if (mine !== this.session) { rec.cancel(); return; }
        this.rec = rec;
      } else {
        this.meter = await p.startMeter(settings.inputDevice, onLevel);
        if (mine !== this.session) { this.meter?.stop(); this.meter = null; return; }
        const web = p.startWebSpeech(p.webSpeech!, { lang: effectiveLanguage(settings, p.navigatorLanguage()), onInterim: (t) => { if (mine === this.session) this.dispatch({ type: "interim", text: t }); } });
        this.web = web;
        void web.done.then((r) => this.onWebDone(mine, r));
      }
      this.dispatch({ type: "start", engine: this.choice.engine, mode });
      if (this.releasedWhileStarting) this.applyRelease();
    } catch (e) {
      if (mine === this.session) this.fail(explainMic(e));
    } finally {
      this.starting = false;
    }
  }

  /** Stop recording and carry on to transcription (button, key release, auto-stop). */
  async stop() {
    const s = this.snap;
    if (s.state !== "listening") return;
    const mine = this.session;
    this.dispatch({ type: "stop" });
    this.stopMeter();
    try {
      if (s.engine === "browser") { this.web?.stop(); return; } // the words arrive through onWebDone
      const rec = this.rec;
      this.rec = undefined;
      if (!rec) return;
      const clip = await rec.stop();
      if (mine !== this.session) return;
      if (clip.durationMs < MIN_SPEECH_MS) throw new Failure(TOO_SHORT);
      if (clip.peak < SILENCE_RMS) throw new Failure(NO_SPEECH);
      const text = await this.p.transcribe(clip, { language: this.p.settings().language || undefined, provider: this.choice.provider });
      if (mine !== this.session) return;
      await this.deliver(text, mine);
    } catch (e) {
      if (mine === this.session) this.fail(e instanceof Failure ? e.error : explainTranscribe(e));
    }
  }

  private async onWebDone(mine: number, r: { text: string; error?: VoiceError }) {
    if (mine !== this.session || this.web === undefined) return;
    this.web = undefined;
    if (this.snap.state === "listening") { this.dispatch({ type: "stop" }); this.stopMeter(); } // it ended by itself
    if (this.snap.state !== "transcribing") return;
    if (!r.text && r.error) return this.fail(r.error);
    await this.deliver(r.text, mine);
  }

  // ---- hand-off to the Agent
  private async deliver(raw: string, mine: number) {
    const text = cleanTranscript(raw);
    if (!text) return this.fail(NO_SPEECH);
    this.dispatch({ type: "transcript", text });
    const id = this.nextId++;
    this.dispatch({ type: "history-add", item: { id, text, at: this.p.now(), agent: "starting" } });
    let before: Set<string> | null = null;
    try { before = new Set((await this.p.listRuns()).map((r) => r.id)); } catch { before = null; }
    try { this.p.handOff(agentLaunch(text)); } catch (e) { return this.fail(explainSend(e)); }
    // "Sending" lasts until the Agent has started a run (or a moment, when the Agent's runs cannot be listed).
    const [run] = await Promise.all([before ? this.waitForRun(before, mine) : Promise.resolve(undefined), this.p.sleep(SENDING_MIN_MS)]);
    if (mine !== this.session) return;
    // Runs could be listed but none started: the Agent did not take the message (for example its panel was already open and the
    // shell did not pass the new params on, CR AF1). Say so rather than claim success.
    const unconfirmed = before !== null && !run;
    this.dispatch({ type: "history", id, agent: run ? toAgentStatus(run.status) : unconfirmed ? "unconfirmed" : "unknown" });
    this.dispatch({ type: "sent" });
    this.say(unconfirmed ? SAY.unconfirmed : SAY.sent, "confirm");
    if (before && run) void this.watchRun(id, run, before);
  }

  private async waitForRun(before: Set<string>, mine: number): Promise<RunInfo | undefined> {
    for (let waited = 0; waited < RUN_WAIT_MS && mine === this.session; waited += 400) {
      try { const run = findNewRun(before, await this.p.listRuns()); if (run) return run; } catch { return undefined; }
      await this.p.sleep(400);
    }
    return undefined;
  }

  /** Follow the run until it ends, so Voice can say so. Only one run is watched at a time. */
  private async watchRun(id: number, first: RunInfo | undefined, before: Set<string>) {
    const mine = ++this.watching;
    let last: AgentStatus = first ? toAgentStatus(first.status) : "unknown";
    let toldWaiting = false;
    const end = (status: AgentStatus) => {
      this.dispatch({ type: "history", id, agent: status });
      if (status === "done") this.say(SAY.done, "confirm");
      else if (status === "error") this.say(SAY.error, "confirm");
    };
    if (last === "done" || last === "error" || last === "stopped") return end(last);
    for (let waited = 0; waited < RUN_WATCH_MS && mine === this.watching && !this.disposed; waited += RUN_POLL_MS) {
      await this.p.sleep(RUN_POLL_MS);
      if (mine !== this.watching || this.disposed) return;
      let run: RunInfo | undefined;
      try { run = findNewRun(before, await this.p.listRuns()); } catch { return; }
      if (!run) continue;
      const status = toAgentStatus(run.status);
      if (status !== last) { last = status; this.dispatch({ type: "history", id, agent: status }); }
      if (status === "waiting" && !toldWaiting) { toldWaiting = true; this.say(SAY.waiting, "confirm"); }
      if (status === "done" || status === "error" || status === "stopped") return end(status);
    }
  }

  // ---- speaking
  /** Say something. Respects "Speak replies", never talks over a recording, and reports why it did not speak. */
  say(text: string, kind: "confirm" | "reply"): { spoken: boolean; reason?: string } {
    const st = this.snap.state;
    const tts = this.p.tts;
    const settings = this.p.settings();
    if (!tts) return { spoken: false, reason: "unsupported" };
    if (!settings.speakReplies) return { spoken: false, reason: "replies_off" };
    if (st === "listening" || st === "transcribing" || this.starting) return { spoken: false, reason: "busy" };
    const say = toSpeakable(text);
    if (!say) return { spoken: false, reason: "empty" };
    const token = ++this.speakToken;
    this.dispatch({ type: "speak", text: say, kind });
    tts.speak(say, { voice: settings.voice, rate: settings.rate, lang: settings.language || undefined }, (reason: DoneReason) => {
      if (token === this.speakToken && !this.disposed) this.dispatch({ type: "spoken" });
      void reason;
    });
    return { spoken: true };
  }

  /** Hear the chosen voice (the Settings button). Ignores "Speak replies" because the person asked for it. */
  test(text: string) {
    const tts = this.p.tts;
    if (!tts) return;
    const settings = this.p.settings();
    const token = ++this.speakToken;
    this.dispatch({ type: "speak", text, kind: "confirm" });
    tts.speak(text, { voice: settings.voice, rate: settings.rate, lang: settings.language || undefined }, () => { if (token === this.speakToken) this.dispatch({ type: "spoken" }); });
  }

  stopSpeaking() {
    this.stopSpeechOutput();
    this.dispatch({ type: "spoken" });
  }
  private stopSpeechOutput() {
    this.speakToken++;
    this.p.tts?.cancel();
  }

  // ---- ending
  /** Cancel whatever is going on (Escape, the Cancel button, `voice.stop.v1`). Returns whether anything was stopped. */
  cancel(): boolean {
    const was = this.snap.state;
    this.session++;
    this.watching++;
    this.starting = false;
    this.rec?.cancel(); this.rec = undefined;
    this.web?.abort(); this.web = undefined;
    this.stopMeter();
    this.stopSpeechOutput();
    this.dispatch({ type: "cancel" });
    return was !== "idle";
  }

  /** Leave the error state and listen again. */
  retry() {
    this.dispatch({ type: "reset" });
    this.pressedAt = this.p.now();
    void this.begin("toggle");
  }
  dismissError() { this.dispatch({ type: "reset" }); }

  private stopMeter() { this.meter?.stop(); this.meter = null; }
  private fail(error: VoiceError) {
    this.rec?.cancel(); this.rec = undefined;
    this.web?.abort(); this.web = undefined;
    this.stopMeter();
    this.dispatch({ type: "fail", error });
  }

  dispose() {
    this.disposed = true;
    this.cancel();
    this.listeners.clear();
  }
}
