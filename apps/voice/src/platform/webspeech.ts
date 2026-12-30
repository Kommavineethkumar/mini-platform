// Fallback recognition: the browser's Web Speech API (`webkitSpeechRecognition`), used only when no voice model is configured.
import { NO_SPEECH, explainWebSpeech } from "../core/errors";
import type { VoiceError } from "../core/types";

interface RecognitionResult { isFinal: boolean; 0: { transcript: string } }
interface RecognitionEvent { resultIndex: number; results: ArrayLike<RecognitionResult> }
export interface Recognition {
  lang: string; continuous: boolean; interimResults: boolean; maxAlternatives: number;
  start(): void; stop(): void; abort(): void;
  onresult: ((e: RecognitionEvent) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
}
export type RecognitionCtor = new () => Recognition;

export function recognitionCtor(win: Window = window): RecognitionCtor | null {
  const w = win as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

/** The last words come within a second or two of `stop`. */
const END_MS = 6000;

export interface WebSession {
  /** Ask it to finish: the final words arrive through `done`. */
  stop(): void;
  abort(): void;
  /** Resolves when recognition ends (after `stop`, or by itself when the person goes quiet). Never rejects. */
  done: Promise<{ text: string; error?: VoiceError }>;
}

export function startWebSpeech(Ctor: RecognitionCtor, o: { lang: string; onInterim: (text: string) => void }): WebSession {
  const rec = new Ctor();
  rec.lang = o.lang;
  rec.continuous = true;
  rec.interimResults = true;
  rec.maxAlternatives = 1;
  let finals = "";
  let interim = "";
  let errorCode = "";
  let aborted = false;
  let late: ReturnType<typeof setTimeout> | undefined;
  const done = new Promise<{ text: string; error?: VoiceError }>((resolve) => {
    rec.onresult = (e) => {
      interim = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        if (r.isFinal) finals += r[0].transcript + " "; else interim += r[0].transcript;
      }
      o.onInterim((finals + interim).trim());
    };
    rec.onerror = (e) => { if (e.error !== "aborted") errorCode = e.error; };
    rec.onend = () => {
      clearTimeout(late);
      const text = (finals + interim).trim();
      if (aborted) return resolve({ text: "" });
      if (text) return resolve({ text });
      resolve({ text: "", error: errorCode ? explainWebSpeech(errorCode) : NO_SPEECH });
    };
  });
  rec.start();
  return {
    stop: () => {
      try { rec.stop(); } catch { /* not started */ }
      // An engine that has gone (its service, or the microphone) may never say that it ended: what it heard until then is what there is.
      late = setTimeout(() => { const end = rec.onend; try { rec.abort(); } catch { /* gone */ } end?.(); }, END_MS);
    },
    abort: () => { aborted = true; clearTimeout(late); try { rec.abort(); } catch { /* not started */ } },
    done,
  };
}
