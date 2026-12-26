// Workspace-wide permission rules: allow / ask / deny rules that apply to every chat in this workspace, next to each
// chat's own. Kept as one list in the app's store (storage.kv is per app and workspace). A run takes them in once, where
// its turn is dispatched (loop.ts), so every check after that sees one merged list.
import { updateKv } from "./store";
import { leftOut } from "./stored";
import type { KvStore, PermissionRule } from "./types";

export const WORKSPACE_RULES_KEY = "rules:workspace";
export const MAX_WORKSPACE_RULES = 100;

const DECISIONS = new Set(["allow", "ask", "deny"]);
const isRule = (v: unknown): v is PermissionRule => {
  if (!v || typeof v !== "object") return false;
  const r = v as Record<string, unknown>;
  return typeof r.id === "string" && !!r.id && typeof r.actionPattern === "string" && !!r.actionPattern.trim() && typeof r.decision === "string" && DECISIONS.has(r.decision)
    && (r.inputPrefix === undefined || typeof r.inputPrefix === "string") && (r.host === undefined || typeof r.host === "string");
};

/** The stored list as rules. Entries that are not rules are dropped; a stored value that is not a list is an error, not "no rules". */
export function asWorkspaceRules(stored: unknown): PermissionRule[] {
  if (stored === undefined || stored === null) return [];
  if (!Array.isArray(stored)) throw new Error("The workspace's permission rules could not be read.");
  return stored.filter(isRule).map((r) => ({ ...r, scope: "workspace" as const }));
}

/** The stored rows that are no rule here. A newer Mini may read them: they stay when another rule is added or removed. */
const odd = (stored: unknown): unknown[] => leftOut(stored, isRule, "The workspace's permission rules");

/** Reads the workspace's rules. A failed read throws: a run must not start as if there were none. */
export async function readWorkspaceRules(store: KvStore): Promise<PermissionRule[]> {
  return asWorkspaceRules(await store.get<unknown>(WORKSPACE_RULES_KEY));
}

/**
 * A run's rules: its own, then the workspace's (once each, by id). `narrowed` runs (ones whose rules may only tighten)
 * take the workspace's ask and deny rules and leave its allow rules out. `undefined` when there are none at all.
 */
export function withWorkspaceRules(own: readonly PermissionRule[] | undefined, shared: readonly PermissionRule[], narrowed = false): PermissionRule[] | undefined {
  const add = narrowed ? shared.filter((r) => r.decision !== "allow") : shared;
  if (!add.length) return own ? [...own] : undefined;
  const seen = new Set((own ?? []).map((r) => r.id));
  return [...(own ?? []), ...add.filter((r) => !seen.has(r.id))];
}

export async function addWorkspaceRule(store: KvStore, rule: Omit<PermissionRule, "id" | "createdAt" | "scope">, id: string, now = Date.now()): Promise<PermissionRule[]> {
  const actionPattern = rule.actionPattern?.trim();
  if (!actionPattern) throw new Error("A rule needs an action pattern.");
  const next = await updateKv<unknown>(store, WORKSPACE_RULES_KEY, (cur) => {
    const list = asWorkspaceRules(cur);
    if (list.length >= MAX_WORKSPACE_RULES) throw new Error(`A workspace can hold at most ${MAX_WORKSPACE_RULES} rules; remove one first.`);
    return [...list, { ...rule, actionPattern, scope: "workspace", id, createdAt: now }, ...odd(cur)];
  });
  return asWorkspaceRules(next);
}

export async function removeWorkspaceRule(store: KvStore, id: string): Promise<PermissionRule[]> {
  const next = await updateKv<unknown>(store, WORKSPACE_RULES_KEY, (cur) => [...asWorkspaceRules(cur).filter((r) => r.id !== id), ...odd(cur)]);
  return asWorkspaceRules(next);
}
