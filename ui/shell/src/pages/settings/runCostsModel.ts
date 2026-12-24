// Settings › Agent › Models › What runs cost: the pure part. The keys and defaults mirror apps/agent/manifest.json (a test holds
// the two together); the Agent reads them in core/settings.ts. No I/O and no DOM.

export const RUN_COST_KEYS = ["costBudgetUsd", "easySteps"] as const;
export type RunCostKey = (typeof RUN_COST_KEYS)[number];
export interface RunCosts { /** Dollars, as the person typed them; "" is no limit. */ costBudgetUsd: string; easySteps: boolean }

/** The values to show: what is saved, else the default. The Agent reads a limit it cannot use as none, so that shows as none too. */
export function runCosts(saved: Record<string, unknown> | undefined): RunCosts {
  const limit = saved?.costBudgetUsd;
  const text = typeof limit === "number" ? String(limit) : typeof limit === "string" ? limit.trim() : "";
  return { costBudgetUsd: readAmount(text) ?? "", easySteps: saved?.easySteps !== false };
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
