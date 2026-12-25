// Talking in the menu bar window. What is said there goes into the window's own chat and the answer is read out, so it is the same
// conversation as a typed one, only spoken: approvals, Stop, going on by typing and opening it in the Agent all work as they do.
//
// Voice does what it always does: it asks for the microphone (recorded in that window, state/micElsewhere.ts), knows when the person has
// finished, turns the sound into words with the person's own speech model, and speaks. It hands the words over instead of sending them
// (`voice.sayit`) and is told what to read out (`voice.say`). This file is the talk itself: whose turn it is and what comes next. It
// listens again after each answer, as a call does, until the person ends it; when nobody says anything it lets go of the microphone and
// waits for a press. Closing the window ends the talk at once, and what was being said waits in the box, not sent.
//
// Pure of signals and of frames: glanceBoot.ts hands both in.
import { parseVoiceSession, type VoiceSessionState } from "@mini/sdk/voice-session";
import { LISTEN_COMMAND, RETRY_COMMAND, SAY_COMMAND, SAYIT_COMMAND, SEND_COMMAND } from "@mini/types/sayIt";
import type { GlanceBot, GlanceChat } from "./glanceChat";
import type { MicRequest } from "./micElsewhere";

/**
 * `starting`: the microphone is opening. `listening`. `reading`: what was said is being turned into words. `thinking`: Mini has them and
 * is at work. `speaking`: the answer is read out. `ready`: the microphone is off and a press starts it. `error`: it cannot go on by itself.
 */
export type TalkPhase = "starting" | "listening" | "reading" | "thinking" | "speaking" | "ready" | "error";
/** Where the person goes to put it right: Voice's own view (a speech model), Settings › Models, the system's microphone list, the Library. */
export type TalkFix = "voice" | "models" | "microphone" | "library";
export interface TalkError { title: string; text: string; steps?: string[]; fix?: TalkFix }
export interface GlanceTalk {
  phase: TalkPhase;
  /** Listening: some words are being said. */
  hearing?: true;
  /** Ready: why it stopped listening, when that is worth saying. */
  note?: string;
  error?: TalkError;
  /** The microphone this window is asked to record with. */
  mic?: MicRequest;
}
/** Said but not sent, because the window closed first: it goes in the box. */
export interface GlanceSaid { id: string; text: string }

/** Nobody says anything for this long: the microphone goes off. */
export const TALK_QUIET_MS = 12_000;
/** Voice that has not begun to speak after this long will not (Speak replies is off, or there is no voice). */
export const TALK_SAY_MS = 2_500;
/** After the window closed, words still on their way are waited for this long. */
export const TALK_LEAVE_MS = 30_000;
export const TALK_WORDS = {
  missed: "I didn't catch that.",
  quiet: "The microphone is off.",
  waiting: "I need your answer first. It is in the window.",
  lost: "Voice stopped. Press Try again.",
} as const;

export interface TalkDeps {
  /** A command for Voice's session frame. False when it is not there. */
  tell(name: string, args: Record<string, unknown>): boolean;
  after(ms: number, fn: () => void): () => void;
  newId(): string;
  talk: { value: GlanceTalk | null };
  said: { value: GlanceSaid | null };
  chat(): GlanceChat | null;
  ask(text: string, bot?: GlanceBot): void;
  stopRun(): void;
}

/** What the window says about a problem Voice met. Voice's own words name places it cannot open; this window can. */
export function talkError(e: { kind: string; message: string; steps?: string[] } | null): TalkError {
  // Voice's one sentence says again what the title says, and that it cannot open the system's settings: this window has a button for it.
  const text = (e?.message || "Something went wrong.").replace(/^Mini can't use the microphone\.\s*|\s*Mini can't open these settings for you\./g, "");
  switch (e?.kind) {
    case "setup": return { title: "Set up your voice first", text: "Mini needs a speech model to understand you. Pick one in Voice, then talk here.", fix: "voice" };
    case "mic_denied": return { title: "Mini can't use the microphone", text, ...(e.steps?.length ? { steps: e.steps } : {}), fix: "microphone" };
    case "mic_grant": return { title: "Voice needs your microphone", text, fix: "library" };
    case "mic_missing": return { title: "No microphone", text, ...(e.steps?.length ? { steps: e.steps } : {}) };
    case "transcribe": return { title: "Your words were not understood", text, ...(/Settings › Agent › Models/.test(text) ? { fix: "models" as const } : {}) };
    default: return { title: "That did not work", text };
  }
}

export function createTalker(d: TalkDeps) {
  let bot: GlanceBot | undefined;
  /** Voice listened since words were last taken: only then are the ones it publishes this turn's. */
  let armed = false;
  let leaving = false;
  /** The answer has been heard to start. */
  let spoke = false;
  let toldWaiting = false;
  let last: VoiceSessionState | null = null;
  let cancel = () => {};
  const timer = (ms: number, fn: () => void) => { cancel(); cancel = d.after(ms, fn); };
  const calm = () => { cancel(); cancel = () => {}; };
  const at = () => d.talk.value?.phase;
  const set = (t: GlanceTalk) => { d.talk.value = t; };

  const finish = () => {
    calm();
    armed = leaving = false;
    if (d.talk.value) d.talk.value = null;
    d.tell("voice.end", {});
  };
  const rest = (note?: string) => { calm(); armed = false; set({ phase: "ready", ...(note ? { note } : {}) }); };
  const listen = (): boolean => {
    calm();
    armed = spoke = false;
    // A session begun somewhere else (its key, the main window) is not this talk.
    if (last && !["off", "ready", "answering", "error"].includes(last.phase)) d.tell("voice.end", {});
    if (!d.tell(SAYIT_COMMAND, { on: true, recorded: true }) || !d.tell(LISTEN_COMMAND, { source: "menubar" })) return false;
    set({ phase: "starting" });
    return true;
  };
  const speak = (text: string) => {
    spoke = false;
    set({ phase: "speaking" });
    // Voice forgets who takes the words when its session closes, and it may listen by itself after an answer.
    d.tell(SAYIT_COMMAND, { on: true, recorded: true });
    d.tell(SAY_COMMAND, { text });
    timer(TALK_SAY_MS, () => { if (at() === "speaking" && !spoke) rest(); });
  };
  const spokenOut = () => { if (d.chat()?.busy) { calm(); set({ phase: "thinking" }); } else listen(); };

  const take = (words: string) => {
    armed = false;
    if (leaving) { d.said.value = { id: d.newId(), text: words }; finish(); return; }
    calm();
    toldWaiting = false;
    set({ phase: "thinking" });
    d.ask(words, bot);
  };

  const follow = (data: unknown) => {
    const s = data === undefined ? null : parseVoiceSession(data);
    last = s;
    const phase = at();
    if (!phase) return;
    if (!s) { if (leaving) finish(); else if (phase !== "thinking" && phase !== "ready") { calm(); set({ phase: "error", error: { title: "That did not work", text: TALK_WORDS.lost } }); } return; }
    if (phase === "speaking") {
      if (s.speaking) { if (!spoke) { spoke = true; calm(); } }
      else if (spoke) spokenOut();
      else if (s.phase === "off") rest();
      return;
    }
    // Mini is at work on what was said, or the microphone is off: what Voice does then is not this talk's turn.
    if (phase === "thinking" || phase === "ready") return;
    if (armed && s.heard && s.phase !== "listening" && s.phase !== "error") { take(s.heard); return; }
    switch (s.phase) {
      case "listening":
        if (leaving) break;
        if (!armed) { armed = true; timer(TALK_QUIET_MS, () => { if (at() === "listening") { d.tell("voice.end", {}); rest(TALK_WORDS.quiet); } }); }
        if (s.hearing) calm();
        if (phase !== "listening" || !!d.talk.value?.hearing !== s.hearing) set({ phase: "listening", ...(s.hearing ? { hearing: true } : {}) });
        break;
      case "thinking": if (armed && !leaving) { calm(); if (phase !== "reading") set({ phase: "reading" }); } break;
      case "ready":
        if (leaving) finish();
        else if (s.muted) rest(TALK_WORDS.quiet);
        else if (armed) rest(TALK_WORDS.missed);
        break;
      case "error":
        if (leaving) finish();
        else if (s.error?.kind === "no_speech" || s.error?.kind === "too_short") rest(TALK_WORDS.missed);
        else { calm(); armed = false; set({ phase: "error", error: talkError(s.error) }); }
        break;
      case "off": if (leaving) finish(); else if (armed) rest(TALK_WORDS.quiet); break;
    }
  };

  /** The window's chat changed: the answer is in, or the run needs the person. */
  const chatMoved = (c: GlanceChat | null) => {
    if (at() !== "thinking") return;
    const t = c?.turns[c.turns.length - 1];
    if (c?.busy) {
      if (t?.state !== "waiting" || toldWaiting) return;
      toldWaiting = true;
      d.tell(SAY_COMMAND, { text: TALK_WORDS.waiting });
      return;
    }
    if (t?.who === "mini" && t.state === "done" && t.text) speak(t.text); else rest();
  };

  return {
    follow, chatMoved,
    /** False when Voice is not there to listen. */
    start(who?: GlanceBot): boolean { bot = who; leaving = false; return listen(); },
    /** The one big button: send now, listen, talk over the answer, or stop the work. */
    tap(): void {
      switch (at()) {
        case "listening": d.tell(SEND_COMMAND, {}); break;
        case "speaking": case "ready": case "error": listen(); break;
        case "thinking": d.stopRun(); break;
        default: break;
      }
    },
    /** What was said and could not be read is still there: it is read again. Anything else is said again. */
    retry(): void {
      if (at() !== "error") return;
      if (last?.phase !== "error" || last.error?.kind !== "transcribe") { listen(); return; }
      calm();
      armed = true;
      set({ phase: "reading" });
      d.tell(RETRY_COMMAND, {});
    },
    end(): void { if (at()) finish(); },
    /** The window closed. */
    leave(): void {
      const t = d.talk.value;
      if (!t || leaving) return;
      if (t.phase === "reading" || (t.phase === "listening" && t.hearing)) { leaving = true; timer(TALK_LEAVE_MS, finish); set({ ...t, phase: "reading" }); } else finish();
    },
    took(id: string): void { if (d.said.value?.id === id) d.said.value = null; },
    /** Mini was locked. */
    forget(): void { if (at()) finish(); d.said.value = null; },
  };
}
export type Talker = ReturnType<typeof createTalker>;
