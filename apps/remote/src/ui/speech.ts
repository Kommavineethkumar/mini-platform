// Say it, land it (labs.sayland): speech on the phone. Mini listens only through the browser's own speech API, and only when
// that API says it can recognise on this phone (`processLocally`), so no audio goes to the browser's maker. Without that the
// capture is typed (a phone keyboard's own dictation still works there), and the chip row says which of the two it is.

export type SpeechKind = "device" | "typing";

/** The parts of a SpeechRecognitionResultList the capture reads. */
export interface AltLike { transcript: string; confidence: number }
export interface ResultLike { readonly length: number; isFinal: boolean; [i: number]: AltLike | undefined }
export interface ResultListLike { readonly length: number; [i: number]: ResultLike | undefined }

interface RecLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  processLocally?: boolean;
  onresult: ((e: { results: ResultListLike }) => void) | null;
  onerror: ((e: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
export interface RecCtor {
  new (): RecLike;
  prototype: object;
  available?: (o: { langs: string[]; processLocally: boolean }) => Promise<string>;
}

/** The browser's recognizer class, or null. */
export function recognizer(g: unknown = globalThis): RecCtor | null {
  const w = g as { SpeechRecognition?: RecCtor; webkitSpeechRecognition?: RecCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

/** "device" only when the browser says it recognises `lang` on this phone; "typing" otherwise. */
export async function speechKind(g: unknown, lang: string): Promise<SpeechKind> {
  const C = recognizer(g);
  if (!C || typeof C.available !== "function" || !("processLocally" in C.prototype)) return "typing";
  try { return (await C.available({ langs: [lang], processLocally: true })) === "available" ? "device" : "typing"; }
  catch { return "typing"; }
}

/** Below this confidence the engine is unsure, and its other transcripts become a chip the person must settle. */
export const SURE_CONFIDENCE = 0.75;

export interface Heard { text: string; alts: string[]; final: boolean }

/** The words so far and, once the last result is final and the engine was unsure of it, its other transcripts. */
export function readResults(list: ResultListLike): Heard {
  const parts: string[] = [];
  let last: ResultLike | undefined;
  for (let i = 0; i < list.length; i++) {
    const r = list[i];
    if (!r) continue;
    parts.push(r[0]?.transcript.trim() ?? "");
    last = r;
  }
  const text = parts.filter(Boolean).join(" ");
  const final = !!last?.isFinal;
  const alts: string[] = [];
  const best = last?.[0];
  if (final && last && best && best.confidence < SURE_CONFIDENCE) {
    const head = parts.slice(0, -1).filter(Boolean).join(" ");
    for (let j = 1; j < last.length; j++) {
      const a = last[j]?.transcript.trim();
      if (a) alts.push(head ? `${head} ${a}` : a);
    }
  }
  return { text, alts, final };
}

/** Listen once on this phone. Returns a stop function (which keeps what was heard so far). */
export function listen(C: RecCtor, lang: string, on: { heard(h: Heard): void; end(error?: string): void }): () => void {
  const r = new C();
  r.lang = lang;
  r.processLocally = true;
  r.continuous = false;
  r.interimResults = true;
  r.maxAlternatives = 3;
  let failed: string | undefined;
  r.onresult = (e) => on.heard(readResults(e.results));
  r.onerror = (e) => { failed = e.error === "not-allowed" ? "Mini may not use the microphone here. Type instead." : e.error === "no-speech" ? "Nothing was heard." : "Listening stopped. Type instead, or try again."; };
  r.onend = () => on.end(failed);
  try { r.start(); } catch { on.end("Listening could not start. Type instead."); return () => {}; }
  return () => { try { r.stop(); } catch { /* already stopped */ } };
}
