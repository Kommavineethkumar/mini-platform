// Which speech-to-text and text-to-speech engines to use. Mirrors crates/mini-caps/src/model/transcribe.rs
// (`select_transcriber`) and speak.rs (`select_speaker`), so the view can say "set up a voice model" before anyone has to
// record something.
import type { Engine, VoiceSettings } from "./types";

export interface ModelEntry {
  provider?: string;
  kind?: string;
  id: string;
  default?: boolean;
  /** True for the organisation's gateway. It proxies chat only, so the host never transcribes with it. */
  gateway?: boolean;
}

/** The speech models a provider declares in Settings › Models, from `model/models` (`providers[].speech`). */
export interface SpeechDecl {
  transcribe?: string;
  speak?: string;
  voice?: string;
}

/** One provider from `model/models` (`providers`). Unlike the model rows, it is there even when the provider lists no models. */
export interface ProviderRow {
  id: string;
  /** The name the person gave it in Settings › Models. */
  name?: string;
  kind?: string;
  gateway?: boolean;
  /** False when the provider is turned on but cannot be used (shown disabled). */
  available?: boolean;
  speech?: SpeechDecl;
}

/** The kind `model/models` gives the speech models installed on this computer (provider id `on-device`). */
export const ON_DEVICE = "local_speech";
/** That model hears English only (crates/mini-caps/src/speech.rs); the host skips it for other languages. */
export const isEnglish = (language?: string) => !language || language === "en" || language.startsWith("en-");
/** The kinds as Settings › Models calls them. A provider that was never given a name has its kind, or its kind's own word, for one. */
const KIND_NAMES: Readonly<Record<string, string>> = { openai: "OpenAI", openai_compatible: "OpenAI-compatible" };
/** What a person calls a provider: its own name; its kind in plain words, or its id, only when it has none. */
export const nameOf = (p: { id: string; kind: string; name?: string }): string => {
  if (p.kind === ON_DEVICE) return "On this device";
  const name = p.name?.trim() || p.id;
  return (Object.hasOwn(KIND_NAMES, name) && KIND_NAMES[name]) || name;
};

export interface SpeechProvider {
  id: string;
  name?: string;
  kind: "openai" | "openai_compatible" | typeof ON_DEVICE;
  /** The speech model the host will use (or the first listed), for display. */
  model: string;
  /** True when it is picked automatically (OpenAI, or a compatible server that lists a speech model). */
  auto: boolean;
  /** True when the model was declared as the provider's speech-to-text model; the host tries these first. */
  declared?: true;
}

type SpeechKind = SpeechProvider["kind"];
const speechKind = (k?: string): k is SpeechKind => k === "openai" || k === "openai_compatible" || k === ON_DEVICE;
const usable = (r: ProviderRow): r is ProviderRow & { kind: SpeechKind } => !r.gateway && r.available !== false && speechKind(r.kind);

const SPEECH = ["whisper", "transcribe", "speech", "stt", "parakeet", "canary", "voxtral"];
export const isSpeechModel = (id: string) => SPEECH.some((k) => id.toLowerCase().includes(k));

/** Providers that can transcribe, from `model/models` (one row per provider + model). OpenAI-compatible ones are listed even if automatic selection would skip them: the person may pick them by hand. The organisation's gateway is left out, as the host transcribes with the person's own providers only. */
export function speechProviders(models: ModelEntry[], rows: ProviderRow[] = []): SpeechProvider[] {
  const out: SpeechProvider[] = [];
  for (const m of models) {
    if (!m.provider || m.gateway || (m.kind !== "openai" && m.kind !== "openai_compatible")) continue;
    let p = out.find((x) => x.id === m.provider);
    if (!p) {
      p = { id: m.provider, kind: m.kind, model: m.kind === "openai" ? "whisper-1" : m.id, auto: m.kind === "openai" };
      out.push(p);
    }
    if (isSpeechModel(m.id)) { p.auto = true; if (!isSpeechModel(p.model)) p.model = m.id; }
  }
  // A declared model replaces the guess from its name, and counts even for a provider that lists no models at all.
  for (const r of rows) {
    const model = r.speech?.transcribe;
    if (!model || !usable(r)) continue;
    const p = out.find((x) => x.id === r.id);
    if (p) Object.assign(p, { model, auto: true, declared: true });
    else out.push({ id: r.id, kind: r.kind, model, auto: true, declared: true });
  }
  for (const p of out) { const name = rows.find((r) => r.id === p.id)?.name; if (name) p.name = name; }
  return out;
}

/** A provider that can read text aloud through `model/speak`. */
export interface Speaker {
  id: string;
  name?: string;
  kind: SpeechKind;
  model: string;
  /** The voice it declares; undefined leaves the choice to the provider. */
  voice?: string;
}

/** OpenAI always can (the host has a default model for it); a compatible server only when it declares a text-to-speech model. */
export function speakers(rows: ProviderRow[]): Speaker[] {
  const out: Speaker[] = [];
  for (const r of rows) {
    if (!usable(r)) continue;
    const model = r.speech?.speak ?? (r.kind === "openai" ? "gpt-4o-mini-tts" : "");
    if (model) out.push({ id: r.id, kind: r.kind, model, ...(r.name ? { name: r.name } : {}), ...(r.speech?.voice ? { voice: r.speech.voice } : {}) });
  }
  return out;
}

export interface SpeakChoice {
  engine: "browser" | "server" | "none";
  /** Provider id to pass to `model/speak`. */
  provider?: string;
  label: string;
}

/** The browser's voice unless a provider was picked. A provider is used unasked only when this browser cannot speak at all. */
export function chooseSpeaker(s: Pick<VoiceSettings, "speakProvider">, list: Speaker[], hasBrowserVoice: boolean): SpeakChoice {
  const named = s.speakProvider ? list.find((p) => p.id === s.speakProvider) : undefined;
  const pick = named ?? (hasBrowserVoice ? undefined : list[0]);
  if (pick) return { engine: "server", provider: pick.id, label: `${nameOf(pick)} · ${pick.model}` };
  return hasBrowserVoice ? { engine: "browser", label: "Browser voice" } : { engine: "none", label: "No voice" };
}

export interface Choice {
  engine: Engine | "none";
  /** Provider id to pass to `model/transcribe`; undefined lets the host choose. */
  provider?: string;
  /** Short words for the UI, e.g. "OpenAI · whisper-1". */
  label: string;
  /** True when the recording must be sent as WAV: the engine on this computer reads nothing else. */
  wav?: true;
}

function listenerFor(s: Pick<VoiceSettings, "provider"> & { language?: string }, providers: SpeechProvider[]): { named?: SpeechProvider; auto?: SpeechProvider } {
  const remote = providers.filter((p) => p.kind !== ON_DEVICE);
  return {
    named: providers.find((p) => p.id === s.provider),
    auto: (isEnglish(s.language) ? providers.find((p) => p.kind === ON_DEVICE) : undefined) ?? remote.find((p) => p.declared) ?? remote.find((p) => p.auto),
  };
}

/** Who gets the recording when somebody speaks, as `chooseEngine` chooses; "" when it stays on this computer or nothing listens. */
export function recordingGoesTo(s: Pick<VoiceSettings, "provider"> & { language?: string }, providers: SpeechProvider[], hasWebSpeech: boolean): string {
  const { engine, wav } = chooseEngine(s, providers, hasWebSpeech), { named, auto } = listenerFor(s, providers), by = named ?? auto;
  if (engine === "browser") return "Your browser's speech service";
  return engine === "server" && !wav && by ? nameOf(by) : "";
}

/** What stands for the speech model while there is none. */
export const NO_ENGINE = "No voice model";
/** As the host chooses: the named provider; else speech on this computer when it is installed and the language is English; else a declared model, then a guessed one. */
export function chooseEngine(s: Pick<VoiceSettings, "provider"> & { language?: string }, providers: SpeechProvider[], hasWebSpeech: boolean): Choice {
  const { named, auto } = listenerFor(s, providers);
  const wav = (p: SpeechProvider) => (p.kind === ON_DEVICE ? { wav: true as const } : {});
  if (s.provider === "browser" && hasWebSpeech) return { engine: "browser", label: "Browser speech recognition" };
  if (named) return { engine: "server", provider: named.id, label: `${nameOf(named)} · ${named.model}`, ...wav(named) };
  if (auto) return { engine: "server", label: `${nameOf(auto)} · ${auto.model}`, ...wav(auto) };
  if (hasWebSpeech) return { engine: "browser", label: "Browser speech recognition" };
  return { engine: "none", label: NO_ENGINE };
}
