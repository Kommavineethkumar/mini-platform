// Settings › Voice › Test the microphone (FLOWS.md SET-19): pure parts of the mic test panel. The level comes from the local
// microphone stream through an analyser; nothing is recorded or kept. Heard text is shown only when the window's speech
// recognition can run on this device (processLocally / ondevice-only); otherwise recognition could send audio to a server, so
// the panel shows the level alone and says why. Voice.tsx draws the panel.

/** Longest test: the microphone is let go after this even if Stop is never pressed. */
export const MIC_TEST_MS = 30_000;
/** How often the meter reads the analyser. */
export const MIC_TEST_TICK_MS = 50;

export const MIC_TEST_KEPT = "Nothing is kept. The test audio stays on this computer and is dropped when the test stops.";
export const HEARD_NEEDS_LOCAL = "What Mini heard shows only when this window can turn speech into words on this computer. It cannot here, so the test shows the level alone.";
export const MIC_DENIED = "Mini may not use the microphone. Allow it for Mini in your system's privacy settings, then try again.";
export const MIC_MISSING = "No microphone was found. Plug one in or pick another input device.";

/** The analyser's RMS (0..1) as a meter percentage: speech sits well below full scale, so it is stretched (as Voice's own meter does). */
export function levelPercent(rms: number): number {
  if (!Number.isFinite(rms) || rms <= 0) return 0;
  return Math.round(Math.min(1, Math.sqrt(rms) * 1.35) * 100);
}

/** Rise quickly, fall slowly, so the bar reads as a level and not as noise. */
export function smoothLevel(prev: number, next: number): number {
  return Math.round(prev + (next - prev) * (next > prev ? 0.6 : 0.18));
}

/** Words for a getUserMedia failure. */
export function micError(e: unknown): string {
  const name = (e as { name?: string } | null)?.name;
  if (name === "NotAllowedError" || name === "SecurityError") return MIC_DENIED;
  if (name === "NotFoundError" || name === "OverconstrainedError") return MIC_MISSING;
  return e instanceof Error && e.message ? e.message : "Mini could not open the microphone.";
}

/** The language to listen for: the Voice app's own setting, else the window's (Voice's effectiveLanguage). */
export function micTestLanguage(raw: Record<string, unknown> | null | undefined, navLang?: string): string {
  const v = raw?.language;
  return typeof v === "string" && /^[A-Za-z]{2,3}([-_][A-Za-z0-9]{2,8})?$/.test(v) ? v.replace("_", "-") : navLang || "en-US";
}

/** The words heard so far: final pieces, then the piece still being heard. */
export function heardText(results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal?: boolean }>): string {
  let out = "";
  for (let i = 0; i < results.length; i++) out += results[i]?.[0]?.transcript ?? "";
  return out.replace(/\s+/g, " ").trim();
}

// ---------------------------------------------------------------- on-device recognition

interface RecognitionLike {
  lang: string; continuous: boolean; interimResults: boolean;
  processLocally?: boolean; mode?: string;
  onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal?: boolean }> }) => void) | null;
  onerror: ((ev: unknown) => void) | null;
  onend: (() => void) | null;
  start(): void; stop(): void; abort?(): void;
}
interface RecognitionCtor {
  new (): RecognitionLike;
  /** Chrome 139+: whether recognition for these languages can run here; with processLocally, on this device. */
  available?: (o: { langs: string[]; processLocally: boolean }) => Promise<string>;
  /** An earlier draft of the same question. */
  availableOnDevice?: (lang: string) => Promise<string>;
}

export interface LocalRecognizer {
  start(onText: (text: string) => void): void;
  stop(): void;
}

/**
 * A recognizer that runs on this device, or null. Null unless the window says on-device recognition is available for `lang`
 * now (not merely downloadable) and the instance accepts the on-device switch: a recognizer that might send audio to a server
 * is never used here.
 */
export async function localRecognizer(win: unknown, lang: string): Promise<LocalRecognizer | null> {
  const w = win as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor } | undefined;
  const Ctor = w?.SpeechRecognition ?? w?.webkitSpeechRecognition;
  if (!Ctor) return null;
  let state: string | undefined;
  try {
    if (typeof Ctor.available === "function") state = await Ctor.available({ langs: [lang], processLocally: true });
    else if (typeof Ctor.availableOnDevice === "function") state = await Ctor.availableOnDevice(lang);
  } catch { return null; }
  if (state !== "available") return null;
  let rec: RecognitionLike;
  try { rec = new Ctor(); } catch { return null; }
  if ("processLocally" in rec) rec.processLocally = true;
  else if ("mode" in rec) rec.mode = "ondevice-only";
  else return null;
  rec.lang = lang;
  rec.continuous = true;
  rec.interimResults = true;
  return {
    start(onText) {
      rec.onresult = (ev) => onText(heardText(ev.results));
      rec.onerror = () => {};
      rec.onend = null;
      try { rec.start(); } catch { /* already started */ }
    },
    stop() {
      rec.onresult = null;
      try { rec.abort ? rec.abort() : rec.stop(); } catch { /* already stopped */ }
    },
  };
}
