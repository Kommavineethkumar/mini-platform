// Settings › Models › Agent harness (flow AGT-57): which engine runs the Agent's new chats. Mini's built-in loop, or one of
// the external agents registered under Agent providers. There is no new switch behind this: choosing an external agent turns
// it on in Agent (the same `allowTurns` the "Enable in Agent" button sets) and makes one of its models the Agent's default
// model (`defaultModel`, the same setting as the Agent's settings page), so new chats start on it through the model picker.
import type { AcpRegistration, DetectedView, ModelProvider } from "../../api/client";

/** The Agent app, whose `defaultModel` setting the choice writes. */
export const AGENT_APP = "dev.mini.agent";
/** The choice for Mini's own loop; an external harness is chosen by its registration id. */
export const BUILTIN = "builtin";

export type HarnessKind = "builtin" | "claude" | "codex" | "pi" | "acp" | "external";

/** What each kind of harness is, in one line (docs/AGENT_HARNESSES.md). */
export const HARNESS_LINES: Record<HarnessKind, string> = {
  builtin: "Mini's built-in loop, using your providers. Its plan card and every approval are Mini's own.",
  claude: "Claude Code runs the turn. It asks before each of its tool calls, and Mini shows the request.",
  codex: "Codex runs the turn. It asks only when it wants to go beyond its read-only sandbox.",
  pi: "Pi runs without tools: it answers and plans in words but cannot act, so there is nothing to approve.",
  acp: "An agent that speaks ACP. Its plan and permission requests appear in Mini's own cards.",
  external: "An agent on this computer that Mini starts and drives. Its steps and requests show in the chat.",
};

/** The runtimes Mini knows how to start (the presets of the Add an assistant dialog). */
export const RUNTIME_PRESETS = [
  { label: "Claude", command: "claude", args: [] as string[], profile: "CLAUDE_CONFIG_DIR" },
  { label: "ChatGPT (Codex)", command: "codex", args: ["app-server"], profile: "CODEX_HOME" },
  { label: "Pi", command: "pi", args: ["--mode", "rpc", "--no-session", "--no-extensions"], profile: "PI_CODING_AGENT_DIR" },
  { label: "Antigravity", command: "agy", args: ["acp"], profile: "GEMINI_HOME" },
  { label: "OpenCode", command: "opencode", args: ["acp"], profile: "OPENCODE_XDG" },
  { label: "Hermes", command: "hermes", args: ["acp"], profile: "HERMES_HOME" },
];
export type RuntimePreset = (typeof RUNTIME_PRESETS)[number];

/** Whether the technical fields of the Add an assistant dialog hold something of the person's own, not only what the preset put there. */
export function ownDetails(preset: RuntimePreset, now: { command: string; args: readonly string[]; profilePath: string }): boolean {
  return now.command !== preset.command || now.profilePath.trim() !== "" || now.args.length !== preset.args.length || now.args.some((a, i) => a !== preset.args[i]);
}

/** Whether what the host said is wrong is in those fields (`Registration::validate` names the field), so they must be in sight. */
export const technicalError = (error: string | undefined): boolean => /executable|argument|profile directory/i.test(error ?? "");

/**
 * Which protocol a runtime started this way speaks. The same rules as the host's `Registration::protocol()`
 * (crates/mini-host/src/acp_registration.rs), which is the one that decides; this only names it.
 */
export function protocolOf(command: string, args: readonly string[]): "claude" | "codex" | "pi" | "acp" {
  const exe = command.split(/[\\/]/).pop() ?? command;
  if (exe === "claude" && args.length === 0) return "claude";
  if (args.some((a, i) => a === "--mode" && args[i + 1] === "rpc")) return "pi";
  if (args[0] === "app-server") return "codex";
  return "acp";
}

/**
 * What kind of harness a registration is. The host does not say how a registration is started, so it is known only for one
 * that came from an agent detected on this computer; any other reads as an external agent, which is always true.
 */
export function harnessKind(row: AcpRegistration & { detectedId?: string | null }, detected?: DetectedView): HarnessKind {
  const a = detected?.agents.find((x) => x.registration?.id === row.id || (!!row.detectedId && x.id === row.detectedId));
  return a?.command ? protocolOf(a.command, a.args) : "external";
}

/** The provider part of a model key (`provider::model`), or undefined for a bare model id. */
export function providerOf(model: string): string | undefined {
  const i = model.indexOf("::");
  return i > 0 ? model.slice(0, i) : undefined;
}

/**
 * The model Mini's own loop would use for new chats: the first of your providers' default models, else a model from an
 * API key in the environment. Undefined when there is none, so the built-in loop has nothing to think with.
 */
export function builtinModel(providers: readonly ModelProvider[], detected?: DetectedView): string | undefined {
  for (const p of providers) {
    const m = p.default ?? p.models[0];
    if (m) return `${p.id}::${m}`;
  }
  for (const e of detected?.envProviders ?? []) if (!e.reason && !e.coveredByOwn && e.models[0]) return `${e.id}::${e.models[0]}`;
  return undefined;
}

/** Whether a registration can run the Agent's turns once chosen: it has checked in with at least one model. */
export const harnessReady = (row: AcpRegistration) => !!row.status?.models.length && !row.checkError;

/**
 * Which harness runs new chats now, read from the Agent's default model: the registration whose model it is, or the
 * built-in loop. An empty default leaves the choice to Mini's default model, which is the built-in loop when you have a
 * provider; with none, nothing is shown as chosen.
 */
export function currentHarness(defaultModel: string, regs: readonly AcpRegistration[], hasBuiltin: boolean): string | undefined {
  const p = providerOf(defaultModel);
  const reg = p ? regs.find((r) => r.id === p) : undefined;
  if (reg) return reg.id;
  if (!defaultModel && !hasBuiltin) return undefined;
  return BUILTIN;
}

/**
 * The default model to save when a harness is chosen: the current one when it already belongs to that harness, else the
 * harness's first model. Undefined when the harness has no model to run on.
 */
export function modelForHarness(choice: string, current: string, regs: readonly AcpRegistration[], builtin: string | undefined): string | undefined {
  if (choice === BUILTIN) {
    const p = providerOf(current);
    const onExternal = !!p && regs.some((r) => r.id === p);
    return current && !onExternal ? current : builtin;
  }
  const reg = regs.find((r) => r.id === choice);
  if (!reg || !harnessReady(reg)) return undefined;
  const models = reg.status?.models ?? [];
  const mine = providerOf(current) === reg.id && models.includes(current.slice(reg.id.length + 2));
  return mine ? current : `${reg.id}::${models[0]}`;
}
