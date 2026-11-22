// Model providers and routing (V2): validation and options (pure, unit tested).
import type { DetectedAgent, DetectedState, ModelProvider } from "../../api/client";

export type ProviderKind = ModelProvider["kind"];

export const PROVIDER_KINDS: { value: ProviderKind; label: string; keyed: boolean; defaultUrl?: string; sample: string; sub: string }[] = [
  { value: "anthropic", label: "Anthropic", keyed: true, sample: "claude-sonnet-4-5", sub: "Claude models with an API key" },
  { value: "openai", label: "OpenAI", keyed: true, sample: "gpt-5", sub: "GPT models with an API key" },
  { value: "ollama", label: "Ollama", keyed: false, defaultUrl: "http://localhost:11434", sample: "llama3.3", sub: "Models running on this Mac" },
  { value: "openai_compatible", label: "OpenAI-compatible", keyed: true, defaultUrl: "https://", sample: "my-model", sub: "Any server that speaks the OpenAI API" },
];
export const kindLabel = (k: ProviderKind) => PROVIDER_KINDS.find((p) => p.value === k)?.label ?? k;

export interface ProviderForm { kind: ProviderKind; baseUrl: string; apiKey: string; models: string }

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
  if (!models.length) e.models = "Name at least one model.";
  else if (models.some((m) => /\s/.test(m) || m.length > 100)) e.models = "Model names have no spaces.";
  return e;
}

export function providerBody(f: ProviderForm) {
  const models = parseModels(f.models);
  const body: { kind: ProviderKind; baseUrl?: string; apiKey?: string; models: string[]; default?: string } = { kind: f.kind, models, default: models[0] };
  if (f.baseUrl.trim()) body.baseUrl = f.baseUrl.trim().replace(/\/+$/, "");
  if (f.apiKey.trim()) body.apiKey = f.apiKey.trim();
  return body;
}

export const ROUTING_TASKS: { key: string; title: string; sub: string }[] = [
  { key: "chat", title: "Chat and quick answers", sub: "Fast and cheap" },
  { key: "agent", title: "Agent tasks", sub: "The default for runs" },
  { key: "code", title: "Code and review", sub: "Slower, stronger" },
  { key: "private", title: "Private tabs and vault", sub: "Can stay on this Mac" },
];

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
  if (a.state === "removed") return "You removed it; a rescan won't add it back.";
  if (a.state === "needsSignIn") return "Installed, not signed in.";
  if (a.state === "unreachable") return a.reason ?? "The last check failed.";
  const n = a.registration?.status?.models.length ?? 0;
  if (a.state === "ready" && n) return `${n} model${n === 1 ? "" : "s"}${a.registration?.allowTurns ? "" : " · off in Agent"}`;
  return a.binaryPath;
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
