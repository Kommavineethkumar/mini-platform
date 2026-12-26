// Read aloud (Labs): this window's own speech, and the one rule about it: only a voice the engine says is on this device
// (`localService === true`) may be given a PDF's words. A voice that says anything else, or nothing, sends the words it reads
// to a server. Small and with no imports, as the More menu asks it too.

/** What is used of the browser's `SpeechSynthesisVoice`. */
export interface VoiceLike { name: string; lang: string; voiceURI: string; localService: boolean; default: boolean }

/** On this device, by the engine's own plain yes. */
export const isLocal = (v: VoiceLike | null | undefined): v is VoiceLike => !!v && v.localService === true;
const nameOf = (v: VoiceLike): string => String(v.name ?? "").trim().toLowerCase();
/**
 * The voices of a list that may be given a PDF's words. An engine is handed a voice but may look it up again by its name or its
 * `voiceURI`, so a local voice that shares either with one that is not local is left out: the other could be the one that speaks.
 */
export function localVoices<V extends VoiceLike>(voices: readonly V[]): V[] {
  const away: VoiceLike[] = voices.filter((v) => v.localService !== true), names = new Set(away.map(nameOf)), uris = new Set(away.map((v) => v.voiceURI));
  return voices.filter((v) => isLocal(v) && !names.has(nameOf(v)) && !uris.has(v.voiceURI));
}
/** Whether the voice an utterance holds is, in this list, still one that may be given the words. */
export const mayRead = (voices: readonly VoiceLike[], held: VoiceLike | null | undefined): boolean =>
  isLocal(held) && localVoices(voices).some((v) => v.voiceURI === held.voiceURI && v.name === held.name);

export interface UtteranceLike { text: string; voice: unknown; lang: string; rate: number; onstart: unknown; onend: unknown; onerror: unknown; onboundary: unknown }
export interface SynthLike {
  readonly speaking: boolean; readonly pending: boolean; readonly paused: boolean;
  getVoices(): readonly VoiceLike[];
  speak(u: never): void;
  cancel(): void;
  resume(): void;
  addEventListener?(type: "voiceschanged", cb: () => void): void;
  removeEventListener?(type: "voiceschanged", cb: () => void): void;
}
export interface Engine { synth: SynthLike; utterance(text: string): UtteranceLike }

/** This window's speech, or null where there is none. */
export function engineOf(win: unknown): Engine | null {
  const w = win as { speechSynthesis?: SynthLike; SpeechSynthesisUtterance?: new (text: string) => UtteranceLike } | null | undefined;
  const synth = w?.speechSynthesis, U = w?.SpeechSynthesisUtterance;
  return synth && typeof synth.getVoices === "function" && typeof U === "function" ? { synth, utterance: (text) => new U(text) } : null;
}

/** Whether this window can read aloud: yes, no, or not known yet because the list of voices is still empty. */
export function speechHere(engine: Engine | null): "yes" | "no" | "unknown" {
  if (!engine) return "no";
  const all = engine.synth.getVoices();
  return all.length === 0 ? "unknown" : localVoices(all).length ? "yes" : "no";
}

export const NO_VOICE = "There is no voice on this computer to read with. Add one in the computer's speech settings, then try again. Mini never sends a PDF's words to an online voice.";
export const NO_WORDS = "This PDF has no words to read. It looks like a scan.";
export const NO_TEXT = "Reader could not read this PDF's text.";
