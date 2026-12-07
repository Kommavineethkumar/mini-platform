// Spoken output through the browser's speechSynthesis, when it exists.
import { chunkSpeech, estimateSpeechMs } from "../core/speechText";

export interface VoiceInfo { name: string; lang: string; default: boolean }
export interface SpeakOptions {
  /** Browser voice name; "" is the device default. */
  voice: string;
  rate: number;
  lang?: string;
  /** A provider id to speak through `model/speak` instead of the browser's voice (servertts.ts). */
  provider?: string;
}
export type DoneReason = "end" | "cancel" | "error";

export interface Tts {
  speak(text: string, o: SpeakOptions, done: (reason: DoneReason) => void): void;
  cancel(): void;
  voices(): VoiceInfo[];
  /** Voices load late in some browsers; called when the list changes. Returns the unsubscribe. */
  onVoices(cb: () => void): () => void;
}

export function createTts(win: Window = window): Tts | null {
  const synth = win.speechSynthesis;
  const Utterance = (win as unknown as { SpeechSynthesisUtterance?: typeof SpeechSynthesisUtterance }).SpeechSynthesisUtterance;
  if (!synth || typeof Utterance !== "function") return null;
  let token = 0;
  let timer = 0;
  let finish: ((r: DoneReason) => void) | null = null;

  const end = (r: DoneReason) => {
    window.clearTimeout(timer);
    const f = finish;
    finish = null;
    f?.(r);
  };

  return {
    speak(text, o, done) {
      this.cancel();
      const mine = ++token;
      finish = done;
      const parts = chunkSpeech(text);
      const voice = o.voice ? synth.getVoices().find((v) => v.name === o.voice) : undefined;
      const next = (i: number) => {
        if (mine !== token) return;
        if (i >= parts.length) return end("end");
        const u = new Utterance(parts[i]!);
        if (voice) { u.voice = voice; u.lang = voice.lang; } else if (o.lang) u.lang = o.lang;
        u.rate = o.rate;
        u.onend = () => next(i + 1);
        u.onerror = (e) => { if (mine === token && e.error !== "canceled" && e.error !== "interrupted") end("error"); };
        synth.speak(u);
      };
      // Some engines (headless browsers, no voices installed) never report the end: do not stay "speaking" forever.
      timer = window.setTimeout(() => { if (mine === token) { synth.cancel(); end("end"); } }, estimateSpeechMs(text, o.rate));
      next(0);
      try { synth.resume(); } catch { /* ignore */ }
    },
    cancel() {
      token++;
      try { synth.cancel(); } catch { /* ignore */ }
      end("cancel");
    },
    voices: () => synth.getVoices().map((v) => ({ name: v.name, lang: v.lang, default: v.default })),
    onVoices(cb) {
      synth.addEventListener?.("voiceschanged", cb);
      return () => synth.removeEventListener?.("voiceschanged", cb);
    },
  };
}
