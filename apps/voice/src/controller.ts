// The voice session: shortcut / button → listen → transcribe → hand to the Agent → say so → close.
// Everything the browser or the host provides comes in through `Platform`, so the whole flow runs under vitest with fakes.
// What the person sees (the island's orb and words, or Voice's own view) is somebody else's job: this class only holds the session
// and says what changed (`subscribe`, `levelSink`); see session/provider.ts.
import { CHAT_GONE, explainKeep, explainMic, explainSend, explainTranscribe, isMicTaken, MIC_TAKEN, NO_SPEECH, SETUP, stillHeard, TOO_SHORT } from "./core/errors";
import { agentLaunch, cleanTranscript, findNewRun, matchBotTarget, SAY, type AgentLaunch, type BotTarget, type RunInfo } from "./core/handoff";
import { MAX_RECORD_MS, MIN_SPEECH_MS, SILENCE_RMS } from "./core/level";
import { chooseEngine, type Choice, type SpeechProvider } from "./core/providers";
import { face, initial, isOpen, reduce, type Event } from "./core/session";
import { effectiveLanguage, narratesSteps } from "./core/settings";
import { toSpeakable } from "./core/speechText";
import { NoiseGate } from "./core/gate";
import { CLOSING_WARN_MS } from "./core/liveBits";
import { acknowledgement, echoesSpoken, isNonSpeech, StepNarration, type Spoken } from "./core/narration";
import { CALL_ANSWER_MS, CALL_SAY, CALL_STILL_MS, hungUpNote, MAIN_AGENT, MISSES_BEFORE_TAP, pickUpLine, RING_MAX_MS, type CallWith } from "./core/call";
import type { AskResult, DictateResult } from "./core/ownCalls";
import type { WordFix } from "./core/wordFixes";
import { NOTHING, type Taught } from "./words/lexicon";
import { make, type Made } from "./words/made";
import type { Face, Session, VoiceError, VoiceSettings } from "./core/types";
import { talkPointMessage, type HeardSample, type TalkAgentTarget, type TalkMark, type TalkMarksMessage } from "@mini/types/talkPoint";
import type { Clip, Meter, Recording } from "./platform/recorder";
import type { Tts } from "./platform/tts";
import type { RecognitionCtor, WebSession } from "./platform/webspeech";

export interface Platform {
  settings(): VoiceSettings;
  now(): number;
  sleep(ms: number): Promise<void>;
  /** Run `fn` after `ms`; returns the cancel function. */
  after(ms: number, fn: () => void): () => void;
  navigatorLanguage(): string;
  speechProviders(): Promise<SpeechProvider[]>;
  webSpeech: RecognitionCtor | null;
  canRecord(): boolean;
  /** `onRaw` gets the unsmoothed RMS (0..1) of every reading, for the noise gate. */
  startRecording(o: { deviceId: string; onLevel: (v: number) => void; onRaw?: (v: number) => void; maxMs: number; onAutoStop: () => void }): Promise<Recording>;
  startMeter(deviceId: string, onLevel: (v: number) => void, onRaw?: (v: number) => void): Promise<Meter | null>;
  /** True when this computer is known to have no microphone. */
  noMicrophone?(): Promise<boolean>;
  startWebSpeech(ctor: RecognitionCtor, o: { lang: string; onInterim: (t: string) => void }): WebSession;
  transcribe(clip: Clip, o: { language?: string; provider?: string; wav?: boolean }): Promise<string>;
  /** The Agent's recent runs (`agent.runs.list.v1`). Throws when that is not available. */
  listRuns(): Promise<RunInfo[]>;
  bots?(): Promise<BotTarget[]>;
  /** The own pictures of the bots that have one, by bot id; `have` are the ones already read. Never rejects. */
  botPictures?(bots: BotTarget[], have?: Record<string, string>): Promise<Record<string, string>>;
  target?(): Promise<string>;
  ask?(prompt: string, conversationId: string, mustExist: boolean): Promise<{ status?: string; text?: string }>;
  /** The words the person said Voice gets wrong, with what to write instead (core/wordFixes.ts). */
  wordFixes?(): Promise<WordFix[]>;
  /** The ones a team shares and this person did not turn off (core/teamWords.ts). */
  teamWords?(): Promise<WordFix[]>;
  /** The terms, saved texts and writing styles they taught Voice (words/lexicon.ts). */
  taught?(): Promise<Taught>;
  /** One run. `card`: also its card (the plan's step titles and the current one), for per-step narration (VOI-04). */
  getRun?(id: string, o?: { card?: boolean }): Promise<{ status: string; text?: string; card?: unknown }>;
  /** Stop a headless run nobody waits for any more (`agent.run.cancel.v1`). */
  cancelRun?(runId: string): Promise<void>;
  /** Open the Agent panel with the message (`openView`). */
  handOff(launch: AgentLaunch): void;
  /** A short message to the person. */
  notify(text: string): void;
  /** Open where the person grants Voice the microphone (the Library). */
  allowMic?(): void;
  /**
   * Keep one final transcript for the widget (`voice.recent`, core/recent.ts): what was said, when, and the bot it went to ("" for the
   * main agent). Called only while "Keep my last 5 transcripts" is on, never for partial words. Best effort: it must never throw.
   */
  remember?(entry: { text: string; at: number; botId: string }): void;
  tts: Tts | null;
  /**
   * Keep words for a bot or a chat as a voice message (session/messenger.ts), which goes to it as soon as it can take one.
   * Resolves once it is kept. Set by the session view; without it Voice has no messages.
   */
  leave?(to: CallWith, text: string): Promise<void>;
  /** Read installed speech models into memory ahead of use (`speech/warm`). Best effort: it never rejects and answers when it is done. */
  warm?(): Promise<void>;
}

/** A press shorter than this is a tap (keep listening); longer is push-to-talk (letting go sends). */
export const TAP_MS = 350;
/** Send what was said after this much silence (when the person said something and "Send after I stop talking" is on). */
export const SILENCE_MS = 2000;
/** Send pressed this soon after Voice sent by itself is the same Send: it must not end the session and lose the words. */
export const SAME_SEND_MS = 800;
/** Meter levels (core/level.ts `toMeter`): above SPEECH_ON it is speech; the silence clock restarts while above SPEECH_OFF. */
export const SPEECH_ON = 0.22;
export const SPEECH_OFF = 0.16;
/** Words are sent as they were heard rather than wait longer than this for the list of corrections. */
const FIXES_WAIT_MS = 500;
/** Where nothing was taught, or it cannot be read: words go on as they were said. */
const PLAIN: Taught = { ...NOTHING, styles: { agent: "said", notes: "said", board: "said", messages: "said" } };
/** How many of the last things said can still be looked at and undone. */
const MADE_KEPT = 20;
const SENDING_MIN_MS = 600;
/** How long Voice waits to say an answer before it leaves it to the Agent's own view. */
const ANSWER_MS = 25_000;
const RUN_POLL_MS = 400;
const RUN_WAIT_MS = 8000;
/** After Mini has spoken: how long the island stays before it folds away. Without speech it stays a little longer to be read. */
export const CLOSE_AFTER_SPOKEN_MS = 1200;
export const CLOSE_AFTER_SILENT_MS = 2600;
export const LEVELS = 96;
/** An open session that nobody talks to closes after this long (the original Mini's `idleStop`). */
export const IDLE_STOP_MS = 90_000;
/**
 * A recording that could not be turned into words waits in memory this long for Try again: long enough to look at Settings › Models
 * and come back. It is never written anywhere, and goes at once when the session ends, a new recording starts or the microphone is
 * muted or taken away.
 */
export const RECORDING_WAITS_MS = 5 * 60_000;
/** The last stretch of that silence is counted down where the person can see it, with a way to keep listening (VOI-02). */
export { CLOSING_WARN_MS };
/** After Mini stops speaking its echo is still in the room: the gate stays raised this long. */
export const ECHO_TAIL_MS = 1500;
/** Interim transcripts kept per turn (with their times), to put Talk and point's mark numbers where they were made. */
const MAX_SAMPLES = 400;

class Failure extends Error {
  constructor(readonly error: VoiceError) { super(error.message); }
}

export class VoiceController {
  s: Session = initial();
  choice: Choice = { engine: "none", label: "Checking…" };
  /** Smoothed input level 0..1 and its recent history, newest last. Not reactive: the scene reads them every frame. */
  level = 0;
  levels = new Float32Array(LEVELS);
  /** Mini is talking (speechSynthesis running). */
  speaking = false;

  private listeners = new Set<() => void>();
  private session = 0;
  private speakToken = 0;
  private starting = false;
  /** Which start `starting` is about: one that was given up may answer long after the next one has begun. */
  private begun = 0;
  /** The last recording asked for has opened, failed or been let go: the microphone is asked for once at a time. */
  private opened: Promise<unknown> = Promise.resolve();
  private pressedAt = 0;
  private releasedWhileStarting = false;
  private rec: Recording | undefined;
  private web: WebSession | undefined;
  private meter: Meter | null = null;
  private heardSpeech = false;
  private lastLoud = 0;
  /** When a recording last ended by itself: silence, or its own limit. */
  private stoppedItselfAt = -Infinity;
  private cancelClose: (() => void) | null = null;
  private disposed = false;
  private cancelWait: (() => void) | null = null;
  private cancelIdle: (() => void) | null = null;
  /** When the open session closes for silence, while it is counting down to it (the last CLOSING_WARN_MS), else null. */
  closesAt: number | null = null;
  private grantOpened = false;
  private gate = new NoiseGate(true);
  private rawSeen = false;
  private spoken: Spoken[] = [];
  private lastSpokeAt = -Infinity;
  /** Talk and point (Labs): when this turn started listening, what was heard when, and the marks the shell says were made meanwhile. */
  private turnAt = 0;
  private samples: HeardSample[] = [];
  private marks: TalkMark[] = [];
  /** The Agent pane on screen the shell named for this turn's marked words (else they go to the side panel). */
  private marksTo: TalkAgentTarget | undefined;
  /** What was said and could not be turned into words, for Try again (RECORDING_WAITS_MS). */
  private unread: Clip | undefined;
  /** When the words being sent were heard; sending them again does not change it. */
  heardAt = 0;
  /** The Agent chat the words said at `at` went to. In memory only, as everything a session knows. */
  sentTo: { at: number; chat: string } | null = null;
  /** The new chat this session (`n`) got its last answer in: what is said next in the same session goes on there. */
  private answeredIn: { n: number; chat: string } | null = null;
  /** A chat that was to be gone on in and no longer exists. */
  private lostChat = "";
  /** Say it, see it (Labs): the shell's command bar takes the words (`voice.sayit`); they are published as heard, never sent. */
  private sayIt = false;
  /** Whoever takes the words records them elsewhere, so only a recogniser that reads a recording will do. */
  private recordedOnly = false;
  /** The line Mini says while the agent works, for presenters that want to show it too. */
  narrationSink: ((line: string) => void) | null = null;

  /** Called with every smoothed input level (0..1) as it arrives, for the live meter. */
  levelSink: ((v: number) => void) | null = null;

  /** On a call: the chat every turn of it goes to, and turns in a row where nothing was understood. */
  private callChat = "";
  private misses = 0;
  /** A voice message has just been kept: the session is over, whatever "After Mini answers" says. */
  private messageKept = false;
  /** What was said to `dictate`, until the view that asked takes it. In memory only. */
  private written: { n: number; text: string; made?: Made } | null = null;
  /** What was made of the last things said, newest first (words/made.ts), so it can be shown and undone. In memory only. */
  private lately: { at: number; made: Made }[] = [];
  /** The person hung up: work already asked for goes on without them (any other interruption stops it). */
  private hangingUp = false;

  constructor(private p: Platform) {}

  // ---------------------------------------------------------------- store
  subscribe(fn: () => void) { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; }
  private dispatch(e: Event) {
    const next = reduce(this.s, e);
    if (next === this.s) return;
    this.s = next;
    for (const l of [...this.listeners]) l();
  }
  get face(): Face { return face(this.s); }
  get open() { return isOpen(this.s); }

  /** Which engine would be used right now (for the set-up hint and the status line). */
  async refreshChoice(): Promise<Choice> {
    const providers = await this.p.speechProviders().catch(() => []);
    this.choice = chooseEngine(this.p.settings(), providers, !!this.p.webSpeech);
    for (const l of [...this.listeners]) l();
    return this.choice;
  }

  // ---------------------------------------------------------------- opening and closing
  /** A session starts (Voice button, menu, home view). With a session already open it behaves like the orb. */
  async start(source: string): Promise<void> {
    if (this.open && this.s.phase !== "error") { this.orbClick(); return; }
    this.unread = undefined;
    this.touch();
    this.warm();
    this.dispatch({ type: "open", source });
    this.armIdle();
    if (this.p.settings().wake === "tap") this.dispatch({ type: "ready" });
    else await this.begin("toggle");
  }

  /**
   * Call the Agent, a bot or a chat (core/call.ts). It rings while speech gets ready (`speech/warm`, at most RING_MAX_MS), says a
   * few words so a person who is not looking knows it is their turn, and then listens after every answer until they hang up.
   * Calling again while on that call changes nothing; calling somebody else hangs up first.
   */
  async call(to: CallWith, source: string): Promise<void> {
    const on = this.s.call;
    if (on && this.s.phase !== "error" && on.id === to.id && on.kind === to.kind) return;
    if (this.open) this.end();
    this.touch();
    this.dispatch({ type: "open", source, call: to });
    this.armIdle();
    this.misses = 0;
    this.callChat = to.id || `conv_${crypto.randomUUID()}`;
    const mine = this.session;
    const n = this.s.n;
    await Promise.race([Promise.all([this.p.warm?.(), this.refreshChoice()]), new Promise<void>((done) => { this.p.after(RING_MAX_MS, done); })]).catch(() => undefined);
    // Hung up, muted, or talked over while it rang: the person is already past the greeting.
    if (mine !== this.session || this.s.n !== n || this.s.phase !== "starting" || this.starting) return;
    this.dispatch({ type: "picked", at: this.p.now() });
    if (this.s.muted) { this.dispatch({ type: "ready" }); return; }
    if (this.choice.engine === "none" && (await this.refreshChoice()).engine === "none") { if (mine === this.session) this.fail(SETUP); return; }
    if (mine !== this.session) return;
    if (this.p.tts && this.p.settings().speakReplies) this.reply(pickUpLine(to), "confirm");
    else { this.pressedAt = this.p.now(); await this.begin("toggle"); }
  }

  /** Ask more about something asked before: listens, and the words go to that request's own chat, which knows what came before. */
  askMore(chat: string, source: string): AskResult {
    const ph = this.s.phase;
    if (this.s.call || this.starting || ph === "starting" || ph === "listening" || ph === "thinking") return { sent: false, reason: "busy" };
    if (this.open) this.end();
    this.touch();
    this.warm();
    this.dispatch({ type: "open", source, follow: chat });
    this.armIdle();
    this.pressedAt = this.p.now();
    void this.begin("toggle");
    return { sent: true };
  }

  /** Leave a voice message: what is said until Send is kept for `to`, which answers when it can. Nobody waits for the answer. */
  async leaveMessage(to: CallWith, source: string): Promise<void> {
    if (!this.p.leave) return;
    if (this.open) this.end();
    this.touch();
    this.warm();
    this.dispatch({ type: "open", source, leaving: to });
    this.armIdle();
    await this.begin("toggle");
  }

  /** Write down what is said until Done, for a box in Voice's own view. The words go to nobody from here: that view takes them (`takeWritten`). */
  dictate(source: string): DictateResult {
    const ph = this.s.phase;
    if (this.s.call || this.starting || ph === "starting" || ph === "listening" || ph === "thinking") return { reason: "busy" };
    if (this.open) this.end();
    this.touch();
    this.warm();
    this.written = null;
    this.dispatch({ type: "open", source, dictating: true });
    this.armIdle();
    void this.begin("toggle");
    return { n: this.s.n };
  }
  takeWritten(n: unknown): { text: string; made?: Made } {
    const w = this.written;
    if (!w || w.n !== n) return { text: "" };
    this.written = null;
    return { text: w.text, ...(w.made ? { made: w.made } : {}) };
  }
  /** What was made of the words heard at `at`: the exact words, and what was changed in them. */
  madeAt(at: number): Made | undefined { return this.lately.find((x) => x.at === at)?.made; }

  /** The shortcut went down. Hold to talk, tap to keep listening; with a recording running in `toggle` mode it sends. */
  async press(source: string): Promise<void> {
    this.touch();
    this.warm();
    const s = this.s;
    if (s.phase === "listening") { if (s.mode === "toggle") void this.stop(); return; }
    // Barge-in (VOI-04): starting to talk silences Mini at once, before the microphone is even asked for.
    this.bargeIn();
    if (this.starting) return;
    if (s.phase === "thinking") this.interruptThinking();
    this.pressedAt = this.p.now();
    if (!this.open || s.phase === "error") this.dispatch({ type: "open", source });
    this.armIdle();
    if (this.s.muted) this.dispatch({ type: "unmute" }); // pressing to talk is asking to be heard
    await this.begin("hold");
  }

  /** Listen now, whatever "When you start" says (the menu bar window). Mini stops talking first; already listening, nothing changes. */
  async listen(source: string): Promise<void> {
    if (this.s.phase === "listening" || this.starting) return;
    this.touch();
    this.warm();
    this.bargeIn();
    if (this.s.phase === "thinking") this.interruptThinking();
    if (!this.open || this.s.phase === "error") this.dispatch({ type: "open", source });
    this.armIdle();
    if (this.s.muted) this.dispatch({ type: "unmute" });
    this.pressedAt = this.p.now();
    await this.begin("toggle");
  }

  /** The shortcut went up: a quick press leaves the microphone on, a long one sends. */
  release() {
    if (this.starting) { this.releasedWhileStarting = true; return; }
    this.applyRelease();
  }
  private applyRelease() {
    const s = this.s;
    if (s.phase !== "listening" || s.mode !== "hold") return;
    if (this.p.now() - this.pressedAt < TAP_MS) this.dispatch({ type: "toggle" });
    else void this.stop();
  }

  /** Click on the orb: listen (from ready, an error or while Mini answers), or send what has been said. */
  orbClick() {
    this.touch();
    const s = this.s;
    if (s.phase === "listening") { void this.stop(); return; }
    this.bargeIn();
    if (this.starting) return;
    if (s.phase === "thinking") this.interruptThinking();
    if (s.phase === "off") { void this.start("orb"); return; }
    if (s.muted) this.dispatch({ type: "unmute" });
    this.pressedAt = this.p.now();
    void this.begin("toggle");
  }

  /** "Done": while listening it sends what was said; in any other state it ends the session. */
  done() {
    this.touch();
    if (this.s.phase === "listening" && !this.s.muted) { void this.stop(); return; }
    if (this.s.phase === "thinking" && this.p.now() - this.stoppedItselfAt < SAME_SEND_MS) return;
    this.end();
  }

  /** End the session now: stop recording and speaking. */
  end() {
    this.touch();
    this.setSayIt(false); // the hold on the words lasts one session at most
    const call = this.s.call;
    if (call && this.s.phase === "thinking" && this.cancelWait) { this.hangingUp = true; this.p.notify(hungUpNote(call)); }
    this.cancelAll();
    this.hangingUp = false;
    this.messageKept = false; // that session is over; the next one may be a call, which must not end after its greeting
    this.callChat = "";
    this.dispatch({ type: "close" });
  }

  toggleMute() {
    this.touch();
    if (!this.open) return;
    if (this.s.muted) {
      this.dispatch({ type: "unmute" });
      if (this.s.phase === "ready" || this.s.phase === "starting") { this.pressedAt = this.p.now(); void this.begin("toggle"); }
      return;
    }
    // Muting throws away what the microphone had: the person asked not to be heard.
    this.session++;
    this.cancelWait?.(); this.cancelWait = null;
    this.starting = false;
    this.unread = undefined;
    this.rec?.cancel(); this.rec = undefined;
    this.web?.abort(); this.web = undefined;
    this.stopMeter();
    this.dispatch({ type: "mute" });
  }

  /**
   * From the error face: try what went wrong again. Words that could not be sent are sent, and a recording that could not be read is
   * read, without the person saying them twice; anything else listens again. (The round button always listens afresh.)
   */
  retry() {
    this.touch();
    if (this.s.phase !== "error") return;
    // A missing grant: open where it is given (the Library), then listen again on the next press.
    if (this.s.error?.kind === "mic_grant" && !this.grantOpened && this.p.allowMic) {
      this.grantOpened = true;
      this.p.allowMic();
      return;
    }
    this.grantOpened = false;
    if (this.s.error?.kind === "send" && this.s.heard) { void this.sendAgain(this.s.heard); return; }
    if (this.unread) { void this.readAgain(this.unread); return; }
    this.dispatch({ type: "ready" });
    this.pressedAt = this.p.now();
    void this.begin("toggle");
  }

  /**
   * Words the person wrote in Voice's own view (what it misheard, corrected) go out like spoken ones: to whoever Talk to names, with
   * the answer shown and spoken as always. They never interrupt a turn or a call. Only that view can ask for this (core/ownCalls.ts).
   */
  sendWritten(raw: string): AskResult {
    const text = cleanTranscript(raw);
    if (!text) return { sent: false, reason: "empty" };
    const ph = this.s.phase;
    if (this.s.call || this.starting || ph === "starting" || ph === "listening" || ph === "thinking") return { sent: false, reason: "busy" };
    if (this.open) this.end();
    this.sayIt = false;
    this.messageKept = false;
    this.marks = [];
    this.marksTo = undefined;
    this.touch();
    this.dispatch({ type: "open", source: "written" });
    this.dispatch({ type: "again" });
    this.armIdle();
    this.heardAt = this.p.now();
    void this.send(text, ++this.session);
    return { sent: true };
  }

  /** The words of the last turn go out again, to the same place: the Agent, or the voice message they were for. */
  private async sendAgain(text: string) {
    const mine = ++this.session;
    this.dispatch({ type: "again" });
    await this.send(text, mine);
  }

  /** The recording that could not be read is read again, by whichever speech model is chosen now. */
  private async readAgain(clip: Clip) {
    const mine = ++this.session;
    this.dispatch({ type: "again" });
    await this.refreshChoice();
    if (mine !== this.session) return;
    if (this.choice.engine === "none") { this.fail(SETUP); return; }
    // The browser's own recognition listens for itself: it cannot be handed a recording.
    if (this.choice.engine === "browser") { this.unread = undefined; this.dispatch({ type: "ready" }); this.pressedAt = this.p.now(); void this.begin("toggle"); return; }
    await this.read(clip, mine);
  }

  // ---------------------------------------------------------------- listening
  private async begin(mode: "hold" | "toggle") {
    const st = this.s.phase;
    if (st === "listening" || st === "thinking" || this.starting || this.s.muted || !this.open) return;
    this.starting = true;
    this.unread = undefined;
    this.messageKept = false;
    this.releasedWhileStarting = false;
    const mine = ++this.session;
    const begun = ++this.begun;
    const p = this.p;
    try {
      const providers = await p.speechProviders().catch(() => []);
      if (mine !== this.session) return;
      const settings = p.settings();
      this.choice = chooseEngine(settings, providers, !!p.webSpeech && !this.recordedOnly);
      if (this.choice.engine === "none") { this.fail(SETUP); return; }
      this.stopSpeechOutput();
      this.heardSpeech = false;
      this.lastLoud = p.now();
      this.rawSeen = false;
      this.gate.enabled = settings.noiseGate;
      this.gate.newTurn(p.now());
      this.levels.fill(0);
      this.turnAt = p.now();
      this.samples = [];
      this.marks = [];
      this.marksTo = undefined;
      const onLevel = (v: number) => this.onLevel(v, mine);
      const onRaw = (v: number) => this.onRaw(v, mine);
      if (this.choice.engine === "server") {
        if (!p.canRecord()) throw Object.assign(new Error("recording unsupported"), { name: "unsupported" });
        // One that was ended while its microphone was still opening is let go first, or this one hears that it is in use.
        await this.opened;
        if (mine !== this.session) return;
        const asked = p.startRecording({ deviceId: settings.inputDevice, onLevel, onRaw, maxMs: MAX_RECORD_MS, onAutoStop: () => { if (mine === this.session) this.stopItself(); } })
          .then((rec) => { if (mine === this.session) return rec; rec.cancel(); return undefined; });
        this.opened = asked.catch(() => undefined);
        const rec = await asked;
        if (!rec || mine !== this.session) { rec?.cancel(); return; }
        this.rec = rec;
      } else {
        this.meter = await p.startMeter(settings.inputDevice, onLevel, onRaw);
        if (mine !== this.session) { this.meter?.stop(); this.meter = null; return; }
        const web = p.startWebSpeech(p.webSpeech!, { lang: effectiveLanguage(settings, p.navigatorLanguage()), onInterim: (t) => { if (mine === this.session) { this.lastLoud = p.now(); this.speechHeard(); this.sample(t); this.dispatch({ type: "interim", text: t }); } } });
        this.web = web;
        void web.done.then((r) => this.onWebDone(mine, r));
        // Not every browser's recogniser says that it has nothing to hear with: some stay silent, and Voice would go on "listening".
        void p.noMicrophone?.().then((none) => { if (none && mine === this.session && this.web === web) this.fail(explainMic({ name: "NotFoundError" })); });
      }
      if (this.s.call && !this.s.call.since) this.dispatch({ type: "picked", at: p.now() });
      this.dispatch({ type: "listening", engine: this.choice.engine, mode });
      this.armIdle();
      if (this.releasedWhileStarting) this.applyRelease();
    } catch (e) {
      if (mine === this.session) this.fail(explainMic(e));
    } finally {
      if (begun === this.begun) this.starting = false;
    }
  }

  private onLevel(v: number, mine: number) {
    if (mine !== this.session) return;
    this.level = v;
    this.levelSink?.(v);
    this.levels.copyWithin(0, 1);
    this.levels[LEVELS - 1] = v;
    const s = this.s;
    // Whoever takes the words wants to know that some are being said, also where silence does not send them.
    if (this.sayIt && s.phase === "listening" && !this.gated && v > SPEECH_ON) this.speechHeard();
    if (s.phase !== "listening" || s.mode !== "toggle" || !(this.p.settings().autoSend || s.call) || s.leaving || s.dictating) return; // a message has pauses in it, so Send ends it; on a call nobody is there to press Send
    const t = this.p.now();
    // With the gate listening, it decides what is speech (onRaw); until it knows the room, the meter's own thresholds do.
    if (!this.gated) {
      if (v > SPEECH_ON) this.speechHeard();
      if (v > SPEECH_OFF) this.lastLoud = t;
    }
    if (this.heardSpeech && t - this.lastLoud >= SILENCE_MS) { this.heardSpeech = false; this.stopItself(); }
  }

  private speechHeard() { if (this.heardSpeech) return; this.heardSpeech = true; this.notifyListeners(); }
  /** Listening, and the person has begun to speak. */
  get hearing() { return this.s.phase === "listening" && this.heardSpeech; }

  /** The noise gate is on, getting raw levels and has learned the room. */
  private get gated() { return this.gate.enabled && this.rawSeen && !this.gate.state.calibrating; }

  /** Mini's own voice is playing, or its echo still hangs in the room. */
  private get playing() { return this.speaking || this.p.now() - this.lastSpokeAt < ECHO_TAIL_MS; }

  private onRaw(raw: number, mine: number) {
    if (mine !== this.session) return;
    this.rawSeen = true;
    if (!this.gate.enabled) return;
    const t = this.p.now();
    const st = this.gate.feed(raw, t, this.playing);
    if (st.calibrating) return;
    if (this.gate.onset) { this.speechHeard(); this.armIdle(); }
    if (st.speaking) this.lastLoud = t;
  }

  /** Re-arm the 90 s idle stop: quiet for 75 s, then a 15 s countdown the person can see and stop (`keep`). */
  private armIdle() {
    this.cancelIdle?.(); this.cancelIdle = null;
    this.clearClosing();
    if (!this.open || this.disposed) return;
    // A recording that waits for Try again is not closed on after 90 seconds, and nothing is listening meanwhile.
    this.cancelIdle = this.unread
      ? this.p.after(RECORDING_WAITS_MS, () => { this.cancelIdle = null; this.letGo(); })
      : this.p.after(IDLE_STOP_MS - CLOSING_WARN_MS, () => { this.cancelIdle = null; this.onQuiet(); });
  }
  /** Busy or mid-sentence: not idle. */
  private get busy() {
    const ph = this.s.phase;
    return ph === "thinking" || ph === "answering" || this.speaking || this.starting || (ph === "listening" && this.heardSpeech);
  }
  /** Nobody pressed Try again: the recording goes, and so does the card that offered it. */
  private letGo() {
    this.unread = undefined;
    if (this.s.phase !== "error") { this.armIdle(); return; }
    this.p.notify("Voice let go of the recording it could not turn into words.");
    this.end();
  }
  private onQuiet() {
    if (!this.open) return;
    if (this.busy) { this.armIdle(); return; }
    this.closesAt = this.p.now() + CLOSING_WARN_MS;
    this.notifyListeners();
    this.cancelIdle = this.p.after(CLOSING_WARN_MS, () => { this.cancelIdle = null; this.onIdle(); });
  }
  private onIdle() {
    if (!this.open) return;
    // Busy or mid-sentence: not idle, look again later.
    if (this.busy) { this.armIdle(); return; }
    this.closesAt = null;
    this.p.notify("Voice stopped listening after 90 seconds of silence.");
    this.end();
  }
  private clearClosing() {
    if (this.closesAt === null) return;
    this.closesAt = null;
    this.notifyListeners();
  }

  /** "Keep listening" on the closing countdown: the session stays open and the silence clock starts again. */
  keep() { this.touch(); }

  private stopItself() { this.stoppedItselfAt = this.p.now(); void this.stop(); }

  /** Stop recording and carry on to transcription (Done, key release, silence, the recording's own limit). */
  async stop() {
    const s = this.s;
    if (s.phase !== "listening") return;
    const mine = this.session;
    this.dispatch({ type: "stopped" });
    this.stopMeter();
    this.level = 0;
    const rec = this.rec;
    this.rec = undefined;
    try {
      if (s.engine === "browser") { this.web?.stop(); return; } // the words arrive through onWebDone
      if (!rec) return;
      const clip = await rec.stop();
      if (mine !== this.session) return;
      if (clip.durationMs < MIN_SPEECH_MS) throw new Failure(TOO_SHORT);
      // Nothing rose above the room: no point asking a model, which would invent words for silence.
      if (clip.peak < SILENCE_RMS || (this.gated && clip.peak < Math.max(SILENCE_RMS, this.gate.state.floor * 1.5))) throw new Failure(NO_SPEECH);
      await this.read(clip, mine);
    } catch (e) {
      try { rec?.cancel(); } catch { /* already released */ } // a recording that would not stop must not keep the microphone
      if (mine !== this.session) return;
      if (e instanceof Failure && this.missed()) return;
      this.fail(e instanceof Failure ? e.error : isMicTaken(e) ? MIC_TAKEN : explainTranscribe(e));
    }
  }

  /** Turn a recording into words and pass them on. One that could not be read is held for Try again. */
  private async read(clip: Clip, mine: number) {
    let text: string;
    try {
      text = await this.p.transcribe(clip, { language: this.p.settings().language || undefined, provider: this.choice.provider, wav: this.choice.wav });
    } catch (e) {
      if (mine !== this.session) return;
      const error = isMicTaken(e) ? MIC_TAKEN : explainTranscribe(e);
      this.unread = error.kind === "transcribe" ? clip : undefined;
      this.fail(this.unread ? stillHeard(error) : error);
      this.armIdle();
      return;
    }
    if (mine !== this.session) return;
    this.unread = undefined;
    await this.deliver(text, mine);
  }

  /**
   * What it can touch (Labs): the person took Voice's microphone away on Mini's map (`access.changed`, sent only with that
   * switch on). Whatever was being heard is thrown away, never transcribed or sent, and an open session that was listening,
   * starting to or waiting to shows why, with Allow Microphone, which only opens the Library. A reply being thought about or
   * spoken carries on: it needs no microphone.
   */
  micTaken() {
    if (!this.open) return;
    const ph = this.s.phase;
    if (ph !== "listening" && ph !== "ready" && ph !== "starting" && !this.starting && !this.unread) return;
    this.touch();
    this.session++;
    this.cancelWait?.(); this.cancelWait = null;
    this.starting = false;
    this.unread = undefined;
    this.gate.discard();
    this.fail(MIC_TAKEN);
  }

  /** The microphone was put back: a face that said it was missing goes back to ready. It does not start listening. */
  micBack() {
    if (this.s.phase !== "error" || this.s.error?.kind !== "mic_grant") return;
    this.touch();
    this.grantOpened = false;
    this.dispatch({ type: "ready" });
  }

  private async onWebDone(mine: number, r: { text: string; error?: VoiceError }) {
    if (mine !== this.session || this.web === undefined) return;
    this.web = undefined;
    if (this.s.phase === "listening") { this.stoppedItselfAt = this.p.now(); this.dispatch({ type: "stopped" }); this.stopMeter(); } // it ended by itself
    if (this.s.phase !== "thinking") return;
    if (!r.text && r.error) { if (r.error.kind !== "no_speech" || !this.missed()) this.fail(r.error); return; }
    await this.deliver(r.text, mine);
  }

  // ---------------------------------------------------------------- hand-off to the Agent
  private async deliver(raw: string, mine: number) {
    const text = cleanTranscript(raw);
    if (!text || isNonSpeech(text)) { if (!this.missed()) this.fail(NO_SPEECH); return; }
    // Mini's own voice, heard back through the speakers, is not a request (it would become a loop of Mini talking to itself).
    // Words another app had it say are never the person's, whatever the noise gate: what Voice sends is the owner speaking.
    const now = this.p.now();
    if ((this.p.settings().noiseGate && echoesSpoken(text, this.spoken, now)) || echoesSpoken(text, this.spoken.filter((e) => e.fromApp), now)) { if (this.missed()) return; this.dispatch({ type: "ready" }); this.level = 0; return; }
    this.misses = 0;
    this.heardAt = now;
    const made = await this.withFixes(text);
    if (mine !== this.session) return;
    if (this.s.dictating) { this.written = { n: this.s.n, text: made.plain.text, made }; this.end(); return; }
    if (!this.sayIt) this.lately = [{ at: now, made }, ...this.lately].slice(0, MADE_KEPT);
    await this.send((this.sayIt ? made.plain : made.as[this.s.leaving ? "messages" : "agent"]).text, mine);
  }

  /**
   * What was heard with the person's own corrections, terms and saved texts, then the team's fixes, and the writing style of each place
   * it may go to; as it was heard when none of that can be read. The command bar runs a plan on words alone ("do it"), so while it
   * listens only names are spelled right: no saved text, no style and no teammate's fix has a part in them.
   */
  private async withFixes(text: string): Promise<Made> {
    const late = this.p.sleep(FIXES_WAIT_MS);
    const read = <T,>(list: (() => Promise<T>) | undefined, none: T): Promise<T> => (list ? Promise.race([list().catch(() => none), late.then(() => none)]) : Promise.resolve(none));
    const [fixes, team, taught] = await Promise.all([read(this.p.wordFixes, []), read(this.p.teamWords, []), read(this.p.taught, PLAIN)]);
    const words = this.sayIt ? { fixes, terms: taught.terms, snippets: [], styles: PLAIN.styles } : { fixes, team, terms: taught.terms, snippets: taught.snippets, styles: taught.styles };
    return make(text, words, this.p.settings().language, new Date(this.p.now()));
  }

  /** Send words on: to the command bar, to the voice message they are for, or to the Agent. */
  private async send(text: string, mine: number) {
    this.dispatch({ type: "heard", text });
    // Say it, see it: the command bar shows what the words would do and waits for the person; nothing goes to the Agent from here,
    // nothing is said aloud, and the island rests in "ready" with the words still published as `heard` for the shell to read.
    if (this.sayIt) { this.takeMarks(); this.level = 0; this.dispatch({ type: "ready" }); return; }
    if (this.s.leaving) { this.takeMarks(); return this.keepMessage(this.s.leaving, text, mine, SAY.left(this.s.leaving.title), true); }
    this.narrate(text);
    // Talk and point: with marks the words go to the Agent's panel with them (the headless ask takes no pictures); without, as always.
    const to = this.marksTo;
    const marks = this.takeMarks();
    if (marks.length) {
      const m = talkPointMessage(text, marks, this.samples);
      return this.handOffToPanel(agentLaunch(m.prompt, m.attachments, to), mine, SAY.marked, text);
    }
    if (this.p.ask && this.p.bots && this.p.getRun && this.p.target) return this.deliverAnswer(text, mine);
    return this.handOffToPanel(agentLaunch(text), mine, SAY.sent, text);
  }

  /**
   * On a call, a turn with nothing in it (a cough, a door, Mini's own voice) is not an error to stop at: it listens again. After a few
   * in a row the room is too loud for that, and it waits for a tap, still on the call, until the silence clock ends it. False when
   * this is no call.
   */
  private missed(): boolean {
    if (!this.s.call) return false;
    this.level = 0;
    this.dispatch({ type: "ready" });
    if (++this.misses < MISSES_BEFORE_TAP) { this.pressedAt = this.p.now(); void this.begin("toggle"); }
    else this.misses = 0;
    return true;
  }

  /** Keep the words as a voice message, and say so. */
  private async keepMessage(to: CallWith, text: string, mine: number, line: string, over = false) {
    try { await this.p.leave!(to, text); } catch (e) { if (mine === this.session) this.fail(explainKeep(e)); return; }
    if (mine !== this.session) return;
    this.messageKept = over;
    this.reply(line, "confirm");
  }

  /** Read speech models ahead without waiting for them. */
  private warm() { void this.p.warm?.().catch(() => undefined); }

  /** Open the Agent panel with the message, wait a moment for its run to start, and say so. */
  private async handOffToPanel(launch: AgentLaunch, mine: number, sent: string, heard: string) {
    let before: Set<string> | null = null;
    try { before = new Set((await this.p.listRuns()).map((r) => r.id)); } catch { before = null; }
    if (mine !== this.session) return;
    try { this.p.handOff(launch); } catch (e) { return this.fail(explainSend(e)); }
    this.remember(heard, "");
    // "Thinking" lasts until the Agent has started a run (or a moment, when the Agent's runs cannot be listed).
    const [run] = await Promise.all([before ? this.waitForRun(before, mine) : Promise.resolve(undefined), this.p.sleep(SENDING_MIN_MS)]);
    if (mine !== this.session) return;
    // Runs could be listed but none started: the Agent did not take the message. Say so rather than claim success.
    const unconfirmed = before !== null && !run;
    this.dispatch({ type: "agent", status: run ? (run.status === "done" ? "done" : "running") : unconfirmed ? "unconfirmed" : "unknown" });
    this.reply(unconfirmed ? SAY.unconfirmed : sent, "confirm");
  }

  // ---------------------------------------------------------------- Talk and point (Labs)
  /**
   * The shell's current marks for this turn (`voice.marks`, @mini/types/talkPoint), or null to forget them. Only marks made since this
   * turn started listening count, and only while its words are still to be sent: a late message about an earlier sentence is ignored.
   */
  setMarks(msg: TalkMarksMessage | null) {
    const ph = this.s.phase;
    if (ph !== "listening" && ph !== "thinking") return;
    this.marks = msg ? msg.marks.filter((m) => m.at >= this.turnAt) : [];
    this.marksTo = this.marks.length ? msg?.to : undefined;
  }

  /** The marks to send with this turn's words, timed from when Voice itself started listening; the next turn starts with none. */
  private takeMarks(): TalkMark[] {
    const out = this.marks.map((m) => ({ ...m, ms: Math.max(0, m.at - this.turnAt) }));
    this.marks = [];
    this.marksTo = undefined;
    return out;
  }

  // ---------------------------------------------------------------- Say it, see it (Labs)
  /** The shell's command bar takes (or gives back) the words of the turns that follow (`voice.sayit`, @mini/types/sayIt). */
  setSayIt(on: boolean, recorded = false) { this.sayIt = on; this.recordedOnly = on && recorded; }
  /** The bar has the words (for tests and the session view). */
  get sayItOn() { return this.sayIt; }

  private sample(text: string) {
    if (this.samples.length >= MAX_SAMPLES) this.samples.shift();
    this.samples.push({ at: this.p.now(), text });
  }

  private interruptThinking() {
    this.session++;
    this.cancelWait?.();
    this.cancelWait = null;
    this.dispatch({ type: "ready" });
  }

  private async deliverAnswer(text: string, mine: number) {
    const p = this.p;
    const stop = Symbol("stop");
    let stopWaiting!: () => void;
    const stopped = new Promise<typeof stop>((resolve) => { stopWaiting = () => resolve(stop); });
    const call = this.s.call;
    const cancelDeadline = p.after(call ? CALL_ANSWER_MS : ANSWER_MS, stopWaiting);
    // Nobody is looking: silence for longer than this would sound like a dropped call.
    const cancelStill = call ? p.after(CALL_STILL_MS, () => { if (mine === this.session && this.s.phase === "thinking" && !this.speaking && p.settings().speakReplies) this.speakAside(CALL_SAY.still); }) : undefined;
    const steps = new StepNarration();
    let cancelPoll: (() => void) | undefined;
    // What the Agent does for us: once asked, a headless run exists (it may not be listed yet) until the ask returns.
    let asked = false;
    let runId: string | undefined;
    let outcome: { status?: string; text?: string } | undefined;
    let failure: unknown;
    let conversationId = "";
    const follow = this.s.follow !== this.lostChat ? this.s.follow : "";
    let to: CallWith | undefined;
    let prompt = text;
    let before = new Set<string>();
    const ended = () => outcome !== undefined || failure !== undefined;
    const stopRun = async () => {
      if (!p.cancelRun) return;
      for (let i = 0; !runId && !ended() && i < 5; i++) {
        runId = findNewRun(before, (await p.listRuns().catch(() => [] as RunInfo[])).filter((r) => r.conversationId === conversationId))?.id;
        if (!runId) await p.sleep(RUN_POLL_MS);
      }
      if (runId && !ended()) await p.cancelRun(runId).catch(() => {});
    };
    // Barge-in, mute, a new utterance or the end of the session: nobody waits for this answer, so its run stops too (it
    // would keep spending tokens and holding the bot). The deadline below only stops waiting: the run carries on in Agent.
    const cancel = () => {
      cancelPoll?.();
      stopWaiting();
      if (asked && !ended() && !this.hangingUp) void stopRun();
    };
    this.cancelWait = cancel;
    const bounded = <T>(promise: Promise<T>) => Promise.race([promise, stopped]);
    try {
      const setup = await bounded(Promise.all([p.bots!(), p.target!(), p.listRuns().catch(() => [])]));
      if (setup === stop) {
        if (mine === this.session) this.fail(explainSend(new Error("Could not reach Agent.")));
        return;
      }
      if (mine !== this.session) return;
      const [bots, pinned, previous] = setup;
      const match = matchBotTarget(text, bots);
      // On a call every turn goes to who was called; the main Agent still hands a turn to a bot the person names.
      const called = call && call.kind !== "agent" ? call : undefined;
      const bot = called ? undefined : match?.bot ?? (call ? undefined : bots.find((b) => b.id === (follow || pinned)));
      const going = follow || (this.answeredIn?.n === this.s.n ? this.answeredIn.chat : "");
      conversationId = called?.id ?? bot?.id ?? (call ? this.callChat : going || `conv_${crypto.randomUUID()}`);
      this.sentTo = { at: this.heardAt, chat: conversationId };
      this.remember(text, called ? (called.kind === "bot" ? called.id : "") : bot?.id ?? "");
      if (bot && match) prompt = match.prompt;
      to = called ?? (bot ? { id: bot.id, title: bot.title, kind: "bot" } : call ? { ...MAIN_AGENT, id: conversationId } : follow ? { id: follow, title: "That chat", kind: "chat" } : undefined);
      before = new Set(previous.map((r) => r.id));
      const finished = Symbol("finished");
      let wake!: () => void;
      const completed = new Promise<typeof finished>((resolve) => { wake = () => resolve(finished); });
      const whileRunning = <T>(promise: Promise<T>) => Promise.race([promise, stopped, completed]);
      asked = true;
      void p.ask!(prompt, conversationId, !!bot || !!called || !!follow).then((r) => { outcome = r; wake(); }, (e) => { failure = e; wake(); });
      const pollDelays = [400, 800, 1500];
      let pollStep = 0;
      while (mine === this.session) {
        if (failure) throw failure;
        if (outcome) break;
        if (!runId) {
          const runs = await whileRunning(p.listRuns().catch(() => []));
          if (runs === stop || runs === finished) break;
          runId = findNewRun(before, runs.filter((r) => r.conversationId === conversationId))?.id;
        }
        if (mine !== this.session) return;
        if (runId) {
          const perStep = narratesSteps(p.settings());
          const run = await whileRunning(p.getRun!(runId, perStep ? { card: true } : undefined).catch(() => undefined));
          if (run === stop || run === finished) break;
          if (perStep && run?.status === "running" && mine === this.session) this.narrateStep(steps, run.card);
          if (run && (run.status === "waiting" || run.status === "done" || run.status === "error" || run.status === "stopped")) { outcome = run; break; }
        }
        if (mine !== this.session || outcome || failure) continue;
        const delay = pollDelays[Math.min(pollStep++, pollDelays.length - 1)];
        const tick = await whileRunning(new Promise<void>((resolve) => {
          cancelPoll = p.after(delay, () => { cancelPoll = undefined; resolve(); });
        }));
        if (tick === stop || tick === finished) break;
      }
      if (mine !== this.session) return;
      if (failure) throw failure;
      const status = outcome?.status;
      if (status === "done" && !call && !bot) this.answeredIn = { n: this.s.n, chat: conversationId };
      if (status === "waiting") {
        this.dispatch({ type: "agent", status: "waiting" });
        this.reply("Needs your approval in Agent.", "confirm");
      } else if (status === "done" && outcome?.text?.trim()) {
        this.dispatch({ type: "agent", status: "done" });
        this.reply(toSpeakable(outcome.text, 320).split(/(?<=[.!?])\s+/).slice(0, 3).join(" "), "reply");
      } else if (status === "done") {
        this.dispatch({ type: "agent", status: "done" });
        this.reply("Finished in Agent.", "confirm");
      } else if (status === "error" || status === "stopped") {
        this.dispatch({ type: "agent", status });
        this.reply(SAY.error, "confirm");
      } else {
        this.dispatch({ type: "agent", status: "running" });
        this.reply("Still working on that in Agent.", "confirm");
      }
    } catch (e) {
      if (mine !== this.session) return;
      const busy = (e as { reason?: unknown } | null)?.reason === "chat_busy";
      // Busy with something else: what was said is not lost, it becomes a voice message for when there is room.
      if (busy && to && p.leave) await this.keepMessage(to, prompt, mine, CALL_SAY.kept(to.title));
      // A call goes on: an error card on a screen nobody is looking at would only be silence.
      else if (call) this.reply(busy ? CALL_SAY.busy : CALL_SAY.failed, "confirm");
      // Deleted in Agent meanwhile: Send again may start over, not run into the same wall.
      else if (follow && conversationId === follow && (e as { code?: unknown } | null)?.code === "not_found") { this.lostChat = follow; this.fail(CHAT_GONE); }
      else this.fail(explainSend(e));
    } finally { cancelStill?.(); cancelDeadline(); cancelPoll?.(); if (this.cancelWait === cancel) this.cancelWait = null; }
  }

  /** Keep what was said for the widget, when the person keeps transcripts (WG-VOICE1). Only words that went to the Agent get here. */
  private remember(text: string, botId: string) {
    if (!this.p.remember || !this.p.settings().keepRecent) return;
    try { this.p.remember({ text, at: this.heardAt, botId }); } catch { /* keeping never breaks voice */ }
  }

  private async waitForRun(before: Set<string>, mine: number): Promise<RunInfo | undefined> {
    for (let waited = 0; waited < RUN_WAIT_MS && mine === this.session; waited += RUN_POLL_MS) {
      try { const run = findNewRun(before, await this.p.listRuns()); if (run) return run; } catch { return undefined; }
      await this.p.sleep(RUN_POLL_MS);
    }
    return undefined;
  }

  // ---------------------------------------------------------------- answering
  /**
   * Mini says something (a confirmation, or text from another app through `voice.say.v1`). Opens the island when it is at rest.
   * Respects "Speak replies"; without speech the words stay on screen a little longer. Never talks over a recording.
   */
  async say(text: string, kind: "confirm" | "reply" = "reply"): Promise<{ spoken: boolean; reason?: string }> {
    const st = this.s.phase;
    if (st === "listening" || st === "thinking" || this.starting) return { spoken: false, reason: "busy" };
    if (!toSpeakable(text)) return { spoken: false, reason: "empty" };
    if (!this.open) this.dispatch({ type: "open", source: "action" });
    return this.reply(text, kind, true);
  }

  /** `fromApp`: another app's words (`say`), never taken for the person's when they are heard back. */
  private reply(text: string, kind: "confirm" | "reply", fromApp = false): { spoken: boolean; reason?: string } {
    this.touch();
    const settings = this.p.settings();
    const tts = this.p.tts;
    const say = toSpeakable(text);
    this.dispatch({ type: "answer", text: say || text, kind });
    const token = ++this.speakToken;
    if (!tts || !settings.speakReplies || !say) {
      this.afterAnswer(false);
      return { spoken: false, reason: !tts ? "unsupported" : !settings.speakReplies ? "replies_off" : "empty" };
    }
    this.speaking = true;
    this.rememberSpoken(say, fromApp);
    this.notifyListeners();
    tts.speak(say, { voice: settings.voice, rate: settings.rate, lang: settings.language || undefined, provider: settings.speakProvider || undefined }, () => {
      if (token !== this.speakToken || this.disposed) return;
      this.speaking = false;
      this.lastSpokeAt = this.p.now();
      this.notifyListeners();
      this.afterAnswer(true);
    });
    return { spoken: true };
  }

  private rememberSpoken(text: string, fromApp = false) {
    const now = this.p.now();
    this.spoken = [...this.spoken.filter((e) => now - e.at < 60_000), { text, at: now, ...(fromApp ? { fromApp: true as const } : {}) }].slice(-6);
  }

  /** One short line while the agent works ("On it."), if the person wants it and Mini can speak. Cut short by the reply. */
  private narrate(text: string) {
    const settings = this.p.settings();
    if (!settings.narrate || !settings.speakReplies || !this.p.tts) return;
    const line = acknowledgement(text);
    if (line) this.speakAside(line);
  }

  /** Per-step narration (VOI-04, Labs "Narrate each step"): the run's current step, when it is new and there is room to say it. */
  private narrateStep(steps: StepNarration, card: unknown) {
    const settings = this.p.settings();
    if (!narratesSteps(settings) || !settings.speakReplies || !this.p.tts || this.s.phase !== "thinking") return;
    const line = steps.next(card, this.p.now(), this.speaking);
    if (line) this.speakAside(line);
  }

  /** Say a line while the agent works (shown by presenters too). The reply, a press or the end of the session cuts it short. */
  private speakAside(line: string) {
    const settings = this.p.settings();
    const tts = this.p.tts;
    if (!tts) return;
    this.narrationSink?.(line);
    this.rememberSpoken(line);
    const token = ++this.speakToken;
    this.speaking = true;
    this.notifyListeners();
    tts.speak(line, { voice: settings.voice, rate: settings.rate, lang: settings.language || undefined, provider: settings.speakProvider || undefined }, () => {
      if (token !== this.speakToken || this.disposed) return;
      this.speaking = false;
      this.lastSpokeAt = this.p.now();
      this.notifyListeners();
    });
  }

  /** Mini has finished: listen for a follow-up, or fold the island away after a moment. */
  private afterAnswer(spoken: boolean) {
    if (!this.open || this.s.phase !== "answering") return;
    if (this.s.call && this.s.muted) { this.dispatch({ type: "ready" }); return; } // muted on a call: it stays up until they unmute or hang up
    if ((this.s.call || this.p.settings().afterReply === "listen") && !this.s.muted && !this.messageKept) { this.pressedAt = this.p.now(); void this.begin("toggle"); return; }
    this.cancelClose?.();
    const n = this.s.n;
    this.cancelClose = this.p.after(spoken ? CLOSE_AFTER_SPOKEN_MS : CLOSE_AFTER_SILENT_MS, () => {
      this.cancelClose = null;
      if (this.s.n === n && this.s.phase === "answering") this.end();
    });
  }

  stopSpeaking() { this.stopSpeechOutput(); }
  /**
   * Barge-in (VOI-04): the person starts to talk (the Talk shortcut goes down, the orb is pressed), so whatever Mini is saying stops now,
   * not once the microphone is open. Voice never listens while Mini speaks (it stops speaking first), so speech it detects can't
   * interrupt; a press can, and does at once.
   */
  private bargeIn() { if (this.speaking) this.stopSpeechOutput(); }
  private stopSpeechOutput() {
    this.speakToken++;
    this.p.tts?.cancel();
    if (this.speaking) { this.speaking = false; this.lastSpokeAt = this.p.now(); this.notifyListeners(); }
  }

  // ---------------------------------------------------------------- housekeeping
  /** Anything the person does keeps the island open: the fold-away timer starts over only when Mini next finishes. */
  private touch() { this.cancelClose?.(); this.cancelClose = null; if (this.open) this.armIdle(); }
  private notifyListeners() { for (const l of [...this.listeners]) l(); }
  private stopMeter() { this.meter?.stop(); this.meter = null; }

  private cancelAll() {
    this.cancelIdle?.(); this.cancelIdle = null;
    this.closesAt = null;
    this.gate.discard();
    this.rawSeen = false;
    this.unread = undefined;
    this.session++;
    this.cancelWait?.(); this.cancelWait = null;
    this.starting = false;
    this.rec?.cancel(); this.rec = undefined;
    this.web?.abort(); this.web = undefined;
    this.stopMeter();
    this.stopSpeechOutput();
    this.level = 0;
    this.levels.fill(0);
  }

  private fail(error: VoiceError) {
    this.rec?.cancel(); this.rec = undefined;
    this.web?.abort(); this.web = undefined;
    this.stopMeter();
    this.level = 0;
    this.dispatch({ type: "fail", error });
  }

  dispose() {
    this.disposed = true;
    this.touch();
    this.cancelAll();
    this.listeners.clear();
  }
}
