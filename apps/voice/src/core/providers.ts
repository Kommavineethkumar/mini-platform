// Which speech-to-text engine to use. Mirrors crates/mini-caps/src/model/transcribe.rs (`select_transcriber`), so the view
// can say "set up a voice model" before anyone has to record something.
import type { Engine, VoiceSettings } from "./types";

export interface ModelEntry {
  provider?: string;
  kind?: string;
  id: string;
  default?: boolean;
  /** True for the organisation's gateway. It proxies chat only, so the host never transcribes with it. */
  gateway?: boolean;
}

export interface SpeechProvider {
  id: string;
  kind: "openai" | "openai_compatible";
  /** The speech model the host will use (or the first listed), for display. */
  model: string;
  /** True when it is picked automatically (OpenAI, or a compatible server that lists a speech model). */
  auto: boolean;
}

const SPEECH = ["whisper", "transcribe", "speech", "stt", "parakeet", "canary", "voxtral"];
export const isSpeechModel = (id: string) => SPEECH.some((k) => id.toLowerCase().includes(k));

/** Providers that can transcribe, from `model/models` (one row per provider + model). OpenAI-compatible ones are listed even if automatic selection would skip them: the person may pick them by hand. The organisation's gateway is left out, as the host transcribes with the person's own providers only. */
export function speechProviders(models: ModelEntry[]): SpeechProvider[] {
  const out: SpeechProvider[] = [];
  for (const m of models) {
    if (!m.provider || m.gateway || (m.kind !== "openai" && m.kind !== "openai_compatible")) continue;
    let p = out.find((x) => x.id === m.provider);
    if (!p) out.push((p = { id: m.provider, kind: m.kind, model: m.kind === "openai" ? "whisper-1" : m.id, auto: m.kind === "openai" }));
    if (isSpeechModel(m.id)) { p.auto = true; if (!isSpeechModel(p.model)) p.model = m.id; }
  }
  return out;
}

export interface Choice {
  engine: Engine | "none";
  /** Provider id to pass to `model/transcribe`; undefined lets the host choose. */
  provider?: string;
  /** Short words for the UI, e.g. "OpenAI · whisper-1". */
  label: string;
}

export function chooseEngine(s: Pick<VoiceSettings, "provider">, providers: SpeechProvider[], hasWebSpeech: boolean): Choice {
  const named = providers.find((p) => p.id === s.provider);
  if (s.provider === "browser" && hasWebSpeech) return { engine: "browser", label: "Browser speech recognition" };
  if (named) return { engine: "server", provider: named.id, label: `${named.id} · ${named.model}` };
  const auto = providers.find((p) => p.auto);
  if (auto) return { engine: "server", label: `${auto.id} · ${auto.model}` };
  if (hasWebSpeech) return { engine: "browser", label: "Browser speech recognition" };
  return { engine: "none", label: "No voice model" };
}
