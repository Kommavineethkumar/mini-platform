// What the "Connect a model" sheet shows (frame/ConnectModel.tsx), worked out from the same reads Settings › Models makes.
import type { DetectedAgent, DetectedView, ModelProvider, ProviderDiscovery } from "../api/client";
import { envKeySub, envKeyState, shownEnvKeys, usableAgents, usableEnvKeys } from "../pages/onboarding/logic";

/** What pressing a row's button does; `none`: nothing to press, `note` says where it stands. */
export type FoundStep = "connect" | "use" | "signIn" | "check" | "none";
export interface FoundRow { key: string; name: string; sub: string; step: FoundStep; note?: string; runtime?: string; agent?: DetectedAgent }

/** A provider kind the sheet takes a key for. */
export type KeyKind = "anthropic" | "openai";

const many = (n: number) => `${n} model${n === 1 ? "" : "s"}`;

/** Is there anything the agent can think with now? A connected runtime with no model in it does not count. */
export const modelReady = (have: Pick<ModelProvider, "models">[], v?: DetectedView): boolean =>
  have.some((p) => p.models.length > 0) || usableAgents(v).length > 0 || usableEnvKeys(v).length > 0;

function agentRow(a: DetectedAgent): FoundRow | undefined {
  const row = { key: `agent:${a.id}`, name: a.name, agent: a };
  const reg = a.registration;
  const n = reg?.status?.models.length ?? 0;
  switch (a.state) {
    case "ready": return reg && !reg.allowTurns ? { ...row, step: "use", sub: `Signed in, with ${many(n)}. Turned off for the agent.` } : { ...row, step: "none", note: "Ready", sub: many(n) };
    case "checking": return { ...row, step: "none", note: "Checking…", sub: "Seeing which models it has" };
    case "needsSignIn": return a.command ? { ...row, step: "signIn", sub: "On this computer, not signed in yet. Signing in opens the Terminal." } : undefined;
    case "unreachable": return reg?.canSignIn ? { ...row, step: "signIn", sub: a.reason ?? "It did not answer. Signing in again may help." } : reg ? { ...row, step: "check", sub: a.reason ?? "It did not answer." } : undefined;
    // Installed but unknown, removed by the person, or locked: nothing this sheet can finish in one press.
    default: return undefined;
  }
}

/** Everything found on this computer, what is one press from working first. */
export function foundRows(v: DetectedView | undefined, d: ProviderDiscovery | undefined, have: Pick<ModelProvider, "kind" | "baseUrl">[]): FoundRow[] {
  const connected = (r: ProviderDiscovery["runtimes"][number]) => have.some((p) => p.kind === r.kind || (!!p.baseUrl && p.baseUrl === r.baseUrl));
  const runtimes = (d?.runtimes ?? []).filter((r) => r.reachable).map((r): FoundRow => {
    const row = { key: `rt:${r.kind}`, name: r.label, runtime: r.kind };
    if (!r.models.length) return { ...row, step: "none", note: "No model yet", sub: "Running on this computer" };
    return connected(r) ? { ...row, step: "none", note: "Connected", sub: many(r.models.length) }
      : { ...row, step: "connect", sub: `${many(r.models.length)} on this computer. Nothing you write leaves it.` };
  });
  const agents = (v?.agents ?? []).map(agentRow).filter((r): r is FoundRow => !!r);
  const keys = shownEnvKeys(v).map((k): FoundRow => {
    const state = envKeyState(k);
    return { key: k.id, name: `${k.name} key`, step: "none", note: state === "ready" ? "Ready" : state === "checking" ? "Checking…" : "Not working", sub: envKeySub(k) };
  });
  const rank: Record<FoundStep, number> = { connect: 0, use: 1, none: 2, signIn: 3, check: 4 };
  return [...runtimes, ...agents, ...keys].map((r, at) => ({ r, at })).sort((a, b) => rank[a.r.step] - rank[b.r.step] || a.at - b.at).map((x) => x.r);
}

/** Ollama answers but holds no model: the one command that gets a small one. */
export const OLLAMA_PULL = "ollama pull llama3.2";
export const ollamaEmpty = (d: ProviderDiscovery | undefined): boolean => !!d?.runtimes.some((r) => r.kind === "ollama" && r.reachable && !r.models.length);
export const ollamaHere = (d: ProviderDiscovery | undefined): boolean => !!d?.runtimes.some((r) => r.kind === "ollama" && r.reachable);

const CHAT: Record<KeyKind, RegExp> = { anthropic: /^claude/i, openai: /^(gpt-|o\d|chatgpt)/i };
const NOT_CHAT = /audio|realtime|transcribe|tts|image|search|instruct|embedding|moderation/i;
/**
 * The models to save with a key, the default first: the usual one when the account has it (its dated name counts), then the
 * rest that can chat. `listed` is empty when the provider could not be asked, and then the usual one is saved on its own.
 */
export function modelsFor(kind: KeyKind, usual: string, listed: readonly string[]): string[] {
  const chat = listed.filter((m) => CHAT[kind].test(m) && !NOT_CHAT.test(m));
  const first = chat.find((m) => m === usual) ?? chat.find((m) => m.startsWith(`${usual}-`)) ?? (kind === "anthropic" ? chat.find((m) => /sonnet/i.test(m)) : undefined) ?? chat[0] ?? usual;
  return [first, ...chat.filter((m) => m !== first)].slice(0, 20);
}
