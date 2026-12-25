// Settings › Agent › Models › What runs cost: the pure part. The keys and defaults mirror apps/agent/manifest.json (a test holds
// the two together); the Agent reads them in core/settings.ts. The backup model is another of its settings (docs/design/agent-model-down.md).
// No I/O and no DOM.
import type { ModelProvider } from "../../api/client";
import { kindLabel } from "./modelsLogic";

export const RUN_COST_KEYS = ["costBudgetUsd", "easySteps", "fallbackModel"] as const;
export type RunCostKey = (typeof RUN_COST_KEYS)[number];
export interface RunCosts { /** Dollars, as the person typed them; "" is no limit. */ costBudgetUsd: string; easySteps: boolean; /** The backup as the Agent names a model, `service::model`; "" is none. */ fallbackModel: string }

/** The values to show: what is saved, else the default. The Agent reads a limit it cannot use as none, so that shows as none too. */
export function runCosts(saved: Record<string, unknown> | undefined): RunCosts {
  const limit = saved?.costBudgetUsd;
  const text = typeof limit === "number" ? String(limit) : typeof limit === "string" ? limit.trim() : "";
  return { costBudgetUsd: readAmount(text) ?? "", easySteps: saved?.easySteps !== false, fallbackModel: typeof saved?.fallbackModel === "string" ? saved.fallbackModel.trim() : "" };
}

/** An amount as it is kept ("2.50"), "" for no limit, or undefined for text that is not an amount. "$2", "2,50" and "1 000" are read as people write them. */
export function readAmount(text: string): string | undefined {
  const t = text.replace(/[\s$]/g, "").replace(/^(\d*),(\d{1,2})$/, "$1.$2");
  if (!t) return "";
  return /^(\d+(\.\d*)?|\.\d+)$/.test(t) ? t.replace(/^\./, "0.").replace(/\.$/, "") : undefined;
}

/** The line under the limit: what happens with the amount that is set. */
export const limitLine = (amount: string): string =>
  amount === "" ? "No limit: a run spends what it needs."
    : Number(amount) === 0 ? "At 0 the agent cannot use a model. Clear it for no limit."
    : "A run pauses and asks you before it goes over this.";

export interface BackupChoice { value: string; label: string; /** The service the chat is sent to; none for a model on their own computers. */ service?: string }

/** The service a chat goes to, by the name people know: its web address for one Mini has no name for. None on the person's own computers, as the host tells them (`is_local_url`). */
function whereTo(p: ModelProvider): string | undefined {
  const url = p.baseUrl ?? (p.kind === "ollama" ? "http://localhost" : "");
  const host = /^(?:https?:\/\/)?(\[[^\]]*\]|[^/:]+)/i.exec(url)?.[1];
  if (host && /^(localhost|[^.]+\.local|127\.[\d.]+|10\.[\d.]+|192\.168\.[\d.]+|172\.(1[6-9]|2\d|3[01])\.[\d.]+|\[::1\])$/i.test(host)) return undefined;
  return p.kind === "anthropic" || p.kind === "openai" ? kindLabel(p.kind) : host ?? kindLabel(p.kind);
}

/** Every model that could be the backup, as the Agent names them. Coding agents cannot take over a chat, so they are not here. */
export const backupChoices = (providers: readonly ModelProvider[]): BackupChoice[] =>
  providers.flatMap((p) => p.models.map((m) => {
    const service = whereTo(p);
    return { value: `${p.id}::${m}`, label: `${m} · ${kindLabel(p.kind)}`, ...(service ? { service } : {}) };
  }));

/** The choice that is saved. Older settings hold a model with no service: that is its first one here, as the Agent reads it when only one has it. */
export const backupChosen = (saved: string, choices: readonly BackupChoice[]): BackupChoice | undefined =>
  choices.find((c) => c.value === saved) ?? choices.find((c) => !saved.includes("::") && c.value.endsWith(`::${saved}`));

/** The line under the choice: what happens, and where the chat then goes. */
export function backupLine(saved: string, choices: readonly BackupChoice[]): string {
  if (!saved) return "When a model is busy or down, Mini waits, and asks you before another one goes on.";
  const c = backupChosen(saved, choices);
  if (!c) return "This model is not there any more. Pick another.";
  return `Goes on by itself when your model is busy or down. ${c.service ? `The chat is then sent to ${c.service}.` : "It runs on your own computer."}`;
}
