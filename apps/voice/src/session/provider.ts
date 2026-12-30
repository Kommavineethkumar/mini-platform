// Voice as the provider of `voice.session` (docs/INTEGRATION.md): the one place that holds the microphone and the session. It publishes
// what happened (state, and the input level as a signal), answers the calls a presenter may make, and keeps one ordinary activity up
// (`notify/activity`) so that the shell's own island can show "Listening" when the Island app is not there. Nothing here knows who is
// looking: the Island app, Voice's own view and the built-in island all read the same state.
import { fitVoiceSession, HEARD_MAX, VOICE_SESSION_FEATURES, VOICE_SESSION_LINK, VOICE_SESSION_VERSION, isVoiceCall, type VoiceSessionState } from "@mini/sdk/voice-session";
import type { LinkProvider, ProvideOptions } from "@mini/sdk/link";
import type { ActivitySpec } from "@mini/sdk/activities";
import { parseCall, type Call, type CallWith } from "../core/call";
import { copyFor } from "../core/copy";
import { errorCard } from "../core/errors";
import { historyId } from "../core/liveBits";
import { isOwnCall, VOICE_APP, type AskResult, type DictateResult, type OwnCall } from "../core/ownCalls";
import type { RecentTranscript } from "../core/recent";
import type { Choice } from "../core/providers";
import type { Face, Session, VoiceSettings } from "../core/types";
import type { Made } from "../words/made";

/** What the provider needs from the controller (the real `VoiceController` fits; tests pass a small fake). */
export interface SessionSource {
  s: Session;
  face: Face;
  choice: Choice;
  speaking: boolean;
  /** When the open session closes for silence, during its countdown (VOI-02). Optional: older fakes have none. */
  closesAt?: number | null;
  /** The person has begun to speak; whoever takes the words has them all. Optional: older fakes have none. */
  readonly hearing?: boolean;
  readonly sayItOn?: boolean;
  levelSink: ((v: number) => void) | null;
  subscribe(fn: () => void): () => void;
  start(source: string): Promise<void>;
  /** Call the Agent, a bot or a chat (core/call.ts). Optional: older fakes have none. */
  call?(to: CallWith, source: string): Promise<void>;
  /** Leave a voice message for a bot, a chat or the Agent (core/messages.ts). Optional, as `call`. */
  leaveMessage?(to: CallWith, source: string): Promise<void>;
  press(source: string): Promise<void>;
  release(): void;
  orbClick(): void;
  done(): void;
  end(): void;
  toggleMute(): void;
  retry(): void;
  stopSpeaking(): void;
  say(text: string, kind?: "confirm" | "reply"): Promise<{ spoken: boolean; reason?: string }>;
  /** "Keep listening" on the closing countdown. */
  keep?(): void;
  /** When the words of this turn were heard. Optional: older fakes have none. */
  readonly heardAt?: number;
  /** The Agent chat the words heard at `at` went to. */
  readonly sentTo?: { at: number; chat: string } | null;
  /** Listen, and go on in that chat (core/ownCalls.ts `more`). */
  askMore?(chat: string, source: string): AskResult;
  /** Send words the person wrote like spoken ones (core/ownCalls.ts `ask`). */
  sendWritten?(text: string): AskResult;
  /** Write down what is said for a box in Voice's own view, and hand the words over once (core/ownCalls.ts `dictate`, `dictated`). */
  dictate?(source: string): DictateResult;
  takeWritten?(n: unknown): { text: string; made?: Made };
  /** What was made of the words heard at that time (words/made.ts). */
  madeAt?(at: number): Made | undefined;
}
export interface ActivityApi {
  start(spec: ActivitySpec): Promise<unknown>;
  update(id: string, patch: Record<string, unknown>): Promise<unknown>;
  end(id: string, o?: { final?: Record<string, unknown>; dismissAfterMs?: number }): Promise<unknown>;
}
export interface HistoryRow { id: string; text: string; at: number; agent: string | null; /** What Mini said back to it (for Replay), empty until it answered. */ reply: string; /** The Agent chat it went to. Only for Voice's own view: it is never published. */ chat?: string }
export interface ProviderDeps {
  ctl: SessionSource;
  provide: (link: string, o: ProvideOptions) => LinkProvider;
  activities: ActivityApi | null;
  settings(): VoiceSettings;
  now(): number;
  /** What is kept of what was said (platform/host.ts `forgetOne`, `putBackOne`). */
  kept?: { forget(at: number): Promise<RecentTranscript | null>; putBack(at: number, entry: RecentTranscript | null): Promise<void> };
  /** The recordings library (recordings/service.ts). Optional: older fakes have none. */
  recordings?(args: unknown): unknown;
  /** What the shell last said about the system-wide shortcut. */
  shortcut(): VoiceSessionState["shortcut"];
  /** Run `fn` after `ms`; returns the cancel function. Without it a reading whose view went away is only forgotten by the next one. */
  after?(ms: number, fn: () => void): () => void;
}

export const VOICE_ACTIVITY_ID = "voice.session";
/** The entry in the island while a text is read aloud: it goes on while the person is in another app, so it needs a Stop there. */
export const READING_ACTIVITY_ID = "voice.reading";
const HISTORY_MAX = 5;
/** Voice's own view can go further back, until Mini closes, for a person who has not turned keeping off. */
const HISTORY_KEEP = 50;
/** The view that reads says so with every sentence. This long without a word: it is gone. */
export const READING_LOST_MS = 3 * 60_000;
/** How long Mini's own words wait for a reading to fall silent. */
export const READING_YIELD_MS = 300;
/** A session in which somebody talks or is about to. An error on screen is silent. */
const talking = (s: Pick<Session, "phase">) => s.phase !== "off" && s.phase !== "error";

/** The state to publish. Pure. */
export function snapshot(src: Pick<SessionSource, "s" | "face" | "choice" | "speaking" | "closesAt" | "hearing" | "sayItOn">, history: readonly HistoryRow[], settings: Pick<VoiceSettings, "wake">, shortcut: VoiceSessionState["shortcut"], reading = ""): VoiceSessionState {
  const { s, face } = src;
  const c = copyFor(s, face, settings.wake);
  return fitVoiceSession({
    v: 1, n: s.n, phase: s.phase, face, muted: s.muted, mode: s.mode, engine: s.engine,
    interim: s.interim.slice(-400), heard: s.heard.slice(0, src.sayItOn ? HEARD_MAX : 400), reply: s.reply.slice(0, 800), replyKind: s.replyKind, agent: s.agent,
    error: s.error ? { kind: s.error.kind, message: s.error.message.slice(0, 400), ...(s.error.steps?.length ? { steps: s.error.steps.slice(0, 6).map((x) => x.slice(0, 160)) } : {}) } : null, speaking: src.speaking, hearing: src.hearing ?? false,
    status: c.status, text: c.text.slice(0, 800), soft: c.soft, action: c.action, muteLabel: c.muteLabel, wake: settings.wake,
    engineLabel: src.choice.label.slice(0, 80), history: history.slice(0, HISTORY_MAX).map(({ chat: _chat, ...h }) => ({ ...h, text: h.text.slice(0, 200), reply: h.reply.slice(0, 300) })), shortcut,
    closesAt: src.closesAt ?? null, call: s.call ? { title: s.call.title.slice(0, 60), kind: s.call.kind, since: s.call.since } : null, reading,
  });
}

/** The activity for a face: never carries what was said (other presenters, and the built-in island, are not the person's transcript). */
export function activityFor(face: Face, call: Pick<Call, "title" | "since"> | null = null, dictating = false, error: Session["error"] = null): { title: string; subtitle?: string; compactText: string; priority: "normal" | "high" | "urgent" } | null {
  if (call && face !== "off" && face !== "error") {
    const doing = face === "muted" ? "The microphone is off" : face === "listening" ? "The microphone is on" : face === "thinking" ? "Working on it" : face === "answering" ? "Talking" : "Waiting for you";
    return call.since ? { title: `On a call with ${call.title}`, subtitle: doing, compactText: face === "muted" ? "Muted" : "", priority: "high" } : { title: `Calling ${call.title}`, compactText: "", priority: "high" };
  }
  switch (face) {
    case "off": return null;
    case "starting": return { title: "Voice is starting", compactText: "", priority: "high" };
    case "ready": return { title: "Voice is ready", subtitle: "Tap to talk", compactText: "", priority: "normal" };
    case "muted": return { title: "Voice is muted", subtitle: "The microphone is off", compactText: "Muted", priority: "normal" };
    case "listening": return { title: "Listening", subtitle: "The microphone is on", compactText: "", priority: "high" };
    case "thinking": return { title: dictating ? "Writing down what you said" : "Sending to the Agent", compactText: "", priority: "high" };
    case "answering": return { title: "Mini is answering", compactText: "", priority: "normal" };
    case "error": {
      if (!error) return { title: "Voice needs attention", compactText: "", priority: "urgent" };
      const { title, text } = errorCard(error), words = text.replace(/\s+/g, " ");
      return { title: error.kind === "setup" ? "Voice needs a speech model" : title === "Needs attention" ? "Voice needs attention" : title, subtitle: words.length > 120 ? `${words.slice(0, 119).trimEnd()}…` : words, compactText: "", priority: "urgent" };
    }
  }
}

export class SessionProvider {
  private link: LinkProvider;
  private history: HistoryRow[] = [];
  private off: () => void;
  private lastN = 0;
  /** The request taken out of Recent last, for Undo: its row here, if it had one, and what was kept of it. */
  private removed: { at: number; row: HistoryRow | undefined; entry: RecentTranscript | null } | null = null;
  /** When the requests were said that were taken out, so a turn still under way does not come back by itself. */
  private dropped = new Set<number>();
  /** Numbers the later turns of a session, so each has a row id of its own. */
  private turns = 0;
  private activityOn = false;
  /** What is shown now is a trouble, not a microphone that listens. */
  private trouble = false;
  private lastActivity = "";
  private lastPublished = "";
  private startedAt = 0;
  private recorded = new Set<number>();
  /** The reading that has the voice, how far it is, and the one asked to stop that has not said it did. */
  private reading: { id: string; at: number; of: number } | null = null;
  private yielding: { id: string; done: () => void; over: Promise<void> } | null = null;
  private cancelLost: (() => void) | null = null;
  private readingShown = false;

  constructor(private d: ProviderDeps) {
    this.link = d.provide(VOICE_SESSION_LINK, {
      version: VOICE_SESSION_VERSION,
      features: [...VOICE_SESSION_FEATURES],
      onOpen: () => { this.publish(true); return true; },
      onCall: (name, args, from) => (isOwnCall(name) && from?.appId === VOICE_APP ? this.ownCall(name, args) : this.call(name, args)),
    });
    d.ctl.levelSink = (v) => this.link.signal([Math.max(0, Math.min(1, v))]);
    this.off = d.ctl.subscribe(() => this.changed());
    this.publish(true);
  }

  /** How a recording for the library goes (recordings/service.ts `signalOf`). The first number stays the level of a talk with Mini. */
  signalRecording(v: number[]) { this.link.signal([0, ...v]); }

  /** The shell reports the system-wide shortcut's state (or the settings changed): publish again. */
  refresh() { this.publish(true); }

  private changed() {
    // Whoever talks to Mini, or hears it, does not hear a text read over it.
    if (talking(this.d.ctl.s)) this.stopReading();
    this.track();
    this.publish(false);
    void this.syncActivity();
  }

  /** Remember what was asked, once per turn, and follow the Agent's progress on it. */
  private track() {
    const { s } = this.d.ctl;
    if (!s.heard) return;
    const id = historyId(s.n);
    const at = this.d.ctl.heardAt || this.d.now();
    if (this.dropped.has(at)) return;
    // A session may have many turns (a call, a follow-up, saying it again), and each is a row of its own; the first keeps its id.
    const last = this.history.find((h) => h.id === id || h.id.startsWith(`${id}.`));
    const turn = last && last.text !== s.heard ? `${id}.${++this.turns}` : "";
    const row = turn ? undefined : last;
    // Mini's latest answer to what was asked is kept for Replay (a "Sent to the Agent" is followed by the Agent's own words); a later
    // turn in the same session, about something else, does not change it.
    const reply = s.phase === "answering" ? s.reply : "";
    const sent = this.d.ctl.sentTo;
    if (row) { if (sent && sent.at === row.at) row.chat = sent.chat; row.agent = s.agent; if (reply && row.text === s.heard) row.reply = reply; return; }
    this.history = [{ id: turn || id, text: s.heard, at, agent: s.agent, reply }, ...this.history].slice(0, this.most());
  }

  private most() { return this.d.settings().keepRecent ? HISTORY_KEEP : HISTORY_MAX; }

  private publish(force: boolean) {
    const st = snapshot(this.d.ctl, this.history, this.d.settings(), this.d.shortcut(), this.reading?.id ?? "");
    const sig = JSON.stringify(st);
    if (!force && sig === this.lastPublished) return;
    this.lastPublished = sig;
    this.link.publish(st);
  }

  private async syncActivity() {
    const api = this.d.activities;
    if (!api) return;
    const { s, face } = this.d.ctl;
    const a = activityFor(face, s.call, s.dictating, s.error);
    try {
      if (!a) {
        if (this.activityOn) { this.activityOn = false; this.lastActivity = ""; await api.end(VOICE_ACTIVITY_ID, { dismissAfterMs: 0 }); }
        return;
      }
      const trouble = face === "error";
      if (!this.activityOn || s.n !== this.lastN || trouble !== this.trouble) {
        this.lastN = s.n; this.startedAt = this.d.now(); this.activityOn = true; this.lastActivity = ""; this.trouble = trouble;
        // Nothing is recorded while an error stands: no "Recording" and no clock over it. A kind cannot change, so it is another entry in the
        // place of this one.
        await api.start({ id: VOICE_ACTIVITY_ID, kind: trouble ? "generic" : "recording", title: a.title, ...(a.subtitle ? { subtitle: a.subtitle } : {}), priority: a.priority, ...(trouble ? {} : { startedAt: this.startedAt }), icon: "mic", compact: { icon: "mic", ...(a.compactText ? { text: a.compactText } : {}) }, actions: [{ id: "end", label: trouble ? "Close" : s.call ? "Hang up" : "End" }] });
        this.lastActivity = a.title + (a.subtitle ?? "");
        return;
      }
      const key = a.title + (a.subtitle ?? "");
      if (key !== this.lastActivity) {
        this.lastActivity = key;
        await api.update(VOICE_ACTIVITY_ID, { title: a.title, subtitle: a.subtitle ?? null, priority: a.priority, compact: { icon: "mic", ...(a.compactText ? { text: a.compactText } : {}) } });
      }
    } catch { /* an old host without activities: the session still works, it just has no indicator in the built-in island */ }
  }

  // ---- reading aloud (Voice's own view speaks; here is only who has the voice)
  /** Ask the view that reads to stop. True when one was reading. */
  stopReading(): boolean {
    const was = this.reading;
    if (!was) return false;
    this.reading = null;
    this.cancelLost?.(); this.cancelLost = null;
    let done!: () => void;
    const over = new Promise<void>((r) => { done = r; });
    this.yielding = { id: was.id, done, over };
    this.publish(false);
    void this.syncReading();
    return true;
  }

  /** Mini wants to say something: when a reading has to fall silent first, resolves once it has (or after READING_YIELD_MS), else null. */
  voiceFree(): Promise<void> | null {
    this.stopReading();
    const y = this.yielding;
    if (!y) return null;
    const over = () => { if (this.yielding === y) this.yielding = null; };
    return Promise.race([y.over, new Promise<void>((r) => { if (this.d.after) this.d.after(READING_YIELD_MS, r); else setTimeout(r, READING_YIELD_MS); })]).then(over);
  }

  private onReading(args: unknown): { ok: boolean; reason?: string } {
    const a = (args ?? {}) as { id?: unknown; on?: unknown; at?: unknown; of?: unknown };
    const id = typeof a.id === "string" ? a.id : "";
    if (!/^[A-Za-z0-9-]{1,40}$/.test(id)) throw Object.assign(new Error("A reading needs an id."), { code: "invalid_input" });
    if (a.on !== true) {
      if (this.yielding?.id === id) { this.yielding.done(); this.yielding = null; }
      if (this.reading?.id === id) { this.reading = null; this.cancelLost?.(); this.cancelLost = null; this.publish(false); void this.syncReading(); }
      return { ok: true };
    }
    if (talking(this.d.ctl.s)) return { ok: false, reason: "busy" };
    const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0);
    this.reading = { id, at: n(a.at), of: n(a.of) };
    this.yielding = null;
    this.cancelLost?.();
    this.cancelLost = this.d.after?.(READING_LOST_MS, () => { this.stopReading(); this.yielding = null; }) ?? null;
    this.publish(false);
    void this.syncReading();
    return { ok: true };
  }

  /** The island's entry for it. It never says what is read: other presenters are not the person's page. */
  private async syncReading() {
    const api = this.d.activities, r = this.reading;
    if (!api) return;
    try {
      if (!r) { if (this.readingShown) { this.readingShown = false; await api.end(READING_ACTIVITY_ID, { dismissAfterMs: 0 }); } return; }
      const progress = r.of > 0 ? Math.min(1, r.at / r.of) : null;
      if (this.readingShown) { await api.update(READING_ACTIVITY_ID, { progress }); return; }
      this.readingShown = true;
      await api.start({ id: READING_ACTIVITY_ID, kind: "media", title: "Reading aloud", progress, priority: "normal", icon: "speaker", compact: { icon: "speaker" }, actions: [{ id: "read-stop", label: "Stop" }] });
    } catch { /* an old host without activities: Voice's own view still has Pause */ }
  }

  // ---- calls from presenters (validated by the shell: the name must be a known one)
  private async call(name: string, args: unknown): Promise<unknown> {
    if (!isVoiceCall(name)) throw Object.assign(new Error(`Unknown call ${name}.`), { code: "not_found" });
    const c = this.d.ctl;
    const src = ((args as { source?: unknown } | null)?.source);
    const source = typeof src === "string" ? src.slice(0, 32) : "island";
    switch (name) {
      case "start": {
        const asked = (args as { call?: unknown } | null)?.call;
        const kept = (args as { message?: unknown } | null)?.message;
        if (kept !== undefined) {
          const forWhom = parseCall(kept);
          if (!forWhom) throw Object.assign(new Error("Voice cannot leave a message there."), { code: "invalid_input" });
          if (c.leaveMessage) { void c.leaveMessage(forWhom, source); break; }
        }
        const to = asked === undefined ? null : parseCall(asked);
        if (asked !== undefined && !to) throw Object.assign(new Error("Voice cannot call that."), { code: "invalid_input" });
        if (to && c.call) void c.call(to, source); else void c.start(source);
        break;
      }
      case "press": void c.press(source); break;
      case "release": c.release(); break;
      case "orb": c.orbClick(); break;
      case "done": c.done(); break;
      case "mute": c.toggleMute(); break;
      case "retry": c.retry(); break;
      case "end": c.end(); break;
      case "stopSpeaking": c.stopSpeaking(); break;
      case "keep": c.keep?.(); break;
      case "say": {
        const t = (args as { text?: unknown } | null)?.text;
        return c.say(typeof t === "string" ? t.slice(0, 2000) : "", "reply");
      }
    }
    return { ok: true };
  }

  /** What Voice's own view asks for, and nobody else may (core/ownCalls.ts). */
  private ownCall(name: OwnCall, args: unknown): unknown {
    const { id, text, at, n } = (args ?? {}) as { id?: unknown; text?: unknown; at?: unknown; n?: unknown };
    switch (name) {
      case "words": {
        if (id === undefined) return { text: this.d.ctl.s.heard, reply: "" };
        const row = this.history.find((h) => h.id === id);
        return { text: row?.text ?? "", reply: row?.reply ?? "" };
      }
      case "reading": return this.onReading(args);
      case "ask": return this.d.ctl.sendWritten?.(typeof text === "string" ? text : "") ?? null;
      case "dictate": return this.d.ctl.dictate?.("view") ?? null;
      case "dictated": return this.d.ctl.takeWritten?.(n) ?? { text: "" };
      case "made": { const when = typeof at === "number" ? at : this.history.find((h) => h.id === id)?.at; return (when === undefined ? undefined : this.d.ctl.madeAt?.(when)) ?? null; }
      case "chats": return Object.fromEntries(this.history.flatMap((h) => (h.chat ? [[h.id, h.chat]] : [])));
      case "more": {
        const chat = this.history.find((h) => h.id === id)?.chat;
        return chat && this.d.ctl.askMore ? this.d.ctl.askMore(chat, "view") : { sent: false };
      }
      case "earlier": return { rows: this.history.slice(HISTORY_MAX, this.most()).map(({ chat: _chat, ...h }) => ({ ...h, text: h.text.slice(0, 200), reply: h.reply.slice(0, 300) })) };
      case "forget": return typeof at === "number" && Number.isFinite(at) ? this.forget(at) : { ok: false };
      case "putBack": return this.putBack();
      case "rec": return this.d.recordings?.(args) ?? null;
    }
  }

  /** Take a request out of what is kept first, so that a failure there leaves the row to try again on, and then out of the list. */
  private async forget(at: number): Promise<{ ok: boolean }> {
    const entry = (await this.d.kept?.forget(at)) ?? null;
    const row = this.history.find((h) => h.at === at);
    this.removed = { at, row, entry };
    this.dropped.add(at);
    this.history = this.history.filter((h) => h !== row);
    this.publish(true);
    return { ok: true };
  }

  private async putBack(): Promise<{ ok: boolean }> {
    const was = this.removed;
    if (!was) return { ok: false };
    await this.d.kept?.putBack(was.at, was.entry);
    this.removed = null;
    this.dropped.delete(was.at);
    if (was.row) this.history = [...this.history, was.row].sort((a, b) => b.at - a.at).slice(0, this.most());
    this.publish(true);
    return { ok: true };
  }

  dispose() { this.off(); this.cancelLost?.(); this.d.ctl.levelSink = null; this.link.close(); }
}
