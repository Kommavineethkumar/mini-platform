// Model providers and routing (V2): validation and options (pure, unit tested).
import { plainReason } from "./assistantWords";
import type { AcpRegistration, DetectedAgent, DetectedState, ModelProvider } from "../../api/client";

export type ProviderKind = ModelProvider["kind"];

export const PROVIDER_KINDS: { value: ProviderKind; label: string; keyed: boolean; defaultUrl?: string; sample: string; sub: string }[] = [
  { value: "anthropic", label: "Anthropic", keyed: true, sample: "claude-sonnet-4-5", sub: "Claude models with an API key" },
  { value: "openai", label: "OpenAI", keyed: true, sample: "gpt-5", sub: "GPT models with an API key" },
  { value: "ollama", label: "Ollama", keyed: false, defaultUrl: "http://localhost:11434", sample: "llama3.3", sub: "Models running on this computer" },
  { value: "openai_compatible", label: "OpenAI-compatible", keyed: true, defaultUrl: "https://", sample: "my-model", sub: "Any server that speaks the OpenAI API" },
];
/** Where a person makes a key, on the service's own site. */
export const KEY_PAGES = { anthropic: "https://console.anthropic.com/settings/keys", openai: "https://platform.openai.com/api-keys" } as const;
export const kindLabel = (k: ProviderKind) => PROVIDER_KINDS.find((p) => p.value === k)?.label ?? k;

export interface ProviderForm { kind: ProviderKind; baseUrl: string; apiKey: string; models: string; transcribe?: string; speak?: string; voice?: string }

/** Only OpenAI-style providers have speech endpoints (`/audio/transcriptions`, `/audio/speech`). */
export const hasSpeech = (k: ProviderKind) => k === "openai" || k === "openai_compatible";
const SPEECH_FIELDS = ["transcribe", "speak", "voice"] as const;
export type ProviderSpeech = Partial<Record<(typeof SPEECH_FIELDS)[number], string>>;
/** The speech models the form declares, blanks dropped; undefined when there are none. */
export function formSpeech(f: ProviderForm): ProviderSpeech | undefined {
  if (!hasSpeech(f.kind)) return undefined;
  const out: ProviderSpeech = {};
  for (const k of SPEECH_FIELDS) {
    const v = f[k]?.trim();
    if (v) out[k] = v;
  }
  return Object.keys(out).length ? out : undefined;
}

export const parseModels = (s: string): string[] => [...new Set(s.split(/[,\n]/).map((x) => x.trim()).filter(Boolean))];

export function validateProvider(f: ProviderForm): Partial<Record<keyof ProviderForm, string>> {
  const e: Partial<Record<keyof ProviderForm, string>> = {};
  const meta = PROVIDER_KINDS.find((p) => p.value === f.kind)!;
  if (meta.keyed && f.kind !== "openai_compatible" && !f.apiKey.trim()) e.apiKey = "Paste an API key. It goes to the vault.";
  if (f.kind === "ollama" || f.kind === "openai_compatible" || f.baseUrl.trim()) {
    try {
      const u = new URL(f.baseUrl.trim());
      if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error();
      if (f.kind === "openai_compatible" && !u.hostname) throw new Error();
    } catch { e.baseUrl = "Enter a full address like http://localhost:11434."; }
  }
  const models = parseModels(f.models);
  const speech = formSpeech(f);
  // A server that only does speech (a local Whisper, say) has no chat models to name.
  if (!models.length && !(f.kind === "openai_compatible" && (speech?.transcribe || speech?.speak))) e.models = "Name at least one model.";
  else if (models.some((m) => /\s/.test(m) || m.length > 100)) e.models = "Model names have no spaces.";
  for (const k of SPEECH_FIELDS) if ((f[k]?.trim().length ?? 0) > 100) e[k] = "At most 100 characters.";
  if (speech?.voice && !speech.speak && f.kind !== "openai") e.voice = "Name the text-to-speech model this voice belongs to.";
  return e;
}

export function providerBody(f: ProviderForm) {
  const models = parseModels(f.models);
  const body: { kind: ProviderKind; baseUrl?: string; apiKey?: string; models: string[]; default?: string; speech?: ProviderSpeech } = { kind: f.kind, models, default: models[0] };
  if (f.baseUrl.trim()) body.baseUrl = f.baseUrl.trim().replace(/\/+$/, "");
  if (f.apiKey.trim()) body.apiKey = f.apiKey.trim();
  const speech = formSpeech(f);
  if (speech) body.speech = speech;
  return body;
}

export const ROUTING_TASKS: { key: string; title: string; sub: string }[] = [
  { key: "chat", title: "Chat and quick answers", sub: "Fast and cheap" },
  { key: "agent", title: "Agent tasks", sub: "The default for runs" },
  { key: "code", title: "Code and review", sub: "Slower, stronger" },
  { key: "private", title: "Private tabs and vault", sub: "Can stay on this computer" },
];

/** How many model names a provider's row spells out: one that lists dozens would fill the card. */
const MODELS_NAMED = 3;
/** A provider's models for its row: all of a few, else the first and how many more there are. */
export const modelsText = (models: readonly string[]): string =>
  models.length <= MODELS_NAMED + 1 ? models.join(", ") : `${models.slice(0, MODELS_NAMED).join(", ")} and ${models.length - MODELS_NAMED} more`;

/** Model names across providers, each once. */
export function modelOptions(providers: ModelProvider[]): { value: string; label: string }[] {
  const seen = new Set<string>();
  const out: { value: string; label: string }[] = [];
  for (const p of providers) for (const m of p.models) if (!seen.has(m)) { seen.add(m); out.push({ value: m, label: `${m} · ${kindLabel(p.kind)}` }); }
  return out;
}

/** The status chip for a detected coding agent: its words and colour, and what the row can offer. */
export type DetectedChipKind = "ok" | "progress" | "warn" | "danger" | "neutral";
export interface DetectedChip { label: string; kind: DetectedChipKind }
const DETECTED_CHIPS: Record<DetectedState, DetectedChip> = {
  ready: { label: "Ready", kind: "ok" },
  checking: { label: "Checking…", kind: "progress" },
  unreachable: { label: "Unreachable", kind: "danger" },
  needsSignIn: { label: "Needs sign-in", kind: "warn" },
  installed: { label: "Installed", kind: "neutral" },
  removed: { label: "Removed", kind: "neutral" },
  locked: { label: "Locked", kind: "neutral" },
};
export const detectedChip = (a: Pick<DetectedAgent, "state">): DetectedChip => DETECTED_CHIPS[a.state];

/** One line under the agent's name: why it can't be used, else its models, else where it was found. */
export function detectedSub(a: DetectedAgent): string {
  if (a.state === "locked") return "Unlock Mini to use it.";
  if (a.state === "removed") return "You removed it; looking again won't add it back.";
  if (a.state === "needsSignIn") return "Installed, not signed in.";
  if (a.state === "unreachable") return plainReason(a.reason ?? "The last check failed.");
  const n = a.registration?.status?.models.length ?? 0;
  if (a.state === "ready" && n) return `${n} model${n === 1 ? "" : "s"}${a.registration?.allowTurns ? "" : " · off in Agent"}`;
  return a.binaryPath;
}

/** What an assistant's row can do besides being removed. */
export type AssistantStep = "refresh" | "signIn" | "enable" | "disable";

/**
 * The steps an assistant's row offers, the one most people need next first: that one is the row's button, the others wait in its
 * More menu. One that could not be reached is signed in to first, and read again once the person was sent to its sign-in; one with
 * no models yet has them read; one that is ready is turned on; one in use has its models and usage read again.
 */
export function assistantSteps(row: Pick<AcpRegistration, "allowTurns" | "canSignIn" | "status" | "checkError">, sentToSignIn = false): AssistantStep[] {
  const models = !!row.status?.models.length;
  const all: AssistantStep[] = ["refresh"];
  if (row.allowTurns) all.push("disable");
  else if (models) all.push("enable");
  if (row.canSignIn) all.push("signIn");
  const first: AssistantStep = sentToSignIn ? "refresh" : row.canSignIn && row.checkError ? "signIn" : models && !row.allowTurns && !row.checkError ? "enable" : "refresh";
  return [first, ...all.filter((s) => s !== first)];
}

/** One line under an assistant's name: why it could not be read, else its models and when they were. */
export function assistantSub(row: Pick<AcpRegistration, "status" | "checkError">): string {
  if (row.checkError) return `The last check failed. ${plainReason(row.checkError.reason)}`;
  if (!row.status) return "Press Refresh to read its models.";
  const n = row.status.models.length;
  return `${n} model${n === 1 ? "" : "s"} · refreshed ${new Date(row.status.checkedAt).toLocaleString()}`;
}

/** Which actions a detected agent's row offers. */
export function detectedActions(a: DetectedAgent): { toggle: boolean; signIn: boolean; remove: boolean; restore: boolean } {
  const reg = a.registration;
  return {
    toggle: !!reg && a.state !== "locked",
    signIn: a.state === "needsSignIn" ? !!a.command : !!reg?.canSignIn && a.state === "unreachable",
    remove: !!reg && a.state !== "locked",
    restore: a.state === "removed",
  };
}
