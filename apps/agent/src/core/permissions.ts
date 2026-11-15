// Risk classes, the person's allow / ask / deny rules, and dry runs.
//
// The host stays the enforcer of modes and approvals; these rules can only tighten what a run does before it reaches the
// host (a `deny` stops the call here, an `ask` is left to the host's approval flow, an `allow` never widens the mode).
// Pure, no I/O.
import type { ActionInfo, InvokeResponse, PermissionDecision, PermissionRule, PermissionScope, RiskClass } from "./types";

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Words of an action id (`notes.delete.v1` → notes, delete) plus a tool name an MCP-style call carries in its input. */
function wordsOf(action: string, input: unknown): string[] {
  const parts = [action];
  if (isRecord(input)) for (const k of ["tool", "toolName", "method", "operation", "op"]) if (typeof input[k] === "string") parts.push(input[k] as string);
  return parts
    .join(".")
    .replace(/([a-z])([A-Z])/g, "$1_$2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w && !/^v\d+$/.test(w));
}

const CREDENTIAL = new Set(["vault", "secret", "secrets", "credential", "credentials", "auth", "oauth", "login", "signin", "password", "passwords", "token", "tokens", "apikey", "keychain"]);
const DESTRUCTIVE = new Set(["delete", "remove", "rm", "drop", "destroy", "reset", "wipe", "purge", "erase", "truncate", "uninstall", "revoke"]);
const SEND = new Set(["send", "post", "publish", "share", "email", "mail", "webhook", "deploy", "tweet", "reply", "notify", "broadcast", "invite", "release"]);
const READ = new Set(["read", "get", "list", "search", "find", "query", "show", "view", "fetch", "lookup", "snapshot", "status", "describe", "count", "stat", "inspect"]);

/**
 * How risky a call is. The action's declared side effect decides first (`none` is a read whatever its name), then what
 * the action's words say, then where it writes.
 */
export function classifyActionRisk(action: string, info?: Pick<ActionInfo, "sideEffect"> | ActionInfo, input?: unknown): RiskClass {
  const side = info?.sideEffect;
  if (side === "none") return "read";
  const words = wordsOf(action, input);
  if (words.some((w) => CREDENTIAL.has(w)) || (words.includes("api") && words.includes("key"))) return "credential";
  const browserOrMcp = /^(mcp|browser)\./.test(action);
  // The app's own name (`mail`, `trash`) says little; the verbs after it say what the call does.
  const verbs = words.slice(1);
  const destructive = verbs.some((w) => DESTRUCTIVE.has(w));
  const sends = verbs.some((w) => SEND.has(w)) || words[0] === "webhook";
  // Without a declared side effect, a read verb right after the app name (`notes.list`) is a read.
  if (side === undefined && !browserOrMcp && verbs.length > 0 && READ.has(verbs[0]) && !destructive && !sends) return "read";
  if (side === "destructive" || destructive) return "destructive";
  if (sends) return "send_publish";
  if (side === "external" || browserOrMcp) return "write_external";
  return "write_local";
}

// ---------------------------------------------------------------- rules

const patternCache = new Map<string, RegExp>();

/** `*` matches anything (dots included); everything else is literal. `notes.*` matches every notes action. */
export function matchActionPattern(pattern: string, action: string): boolean {
  const p = String(pattern ?? "").trim();
  if (!p) return false;
  if (p === "*") return true;
  if (!p.includes("*")) return p === action;
  let re = patternCache.get(p);
  if (!re) {
    re = new RegExp(`^${p.split("*").map((s) => s.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*")}$`);
    if (patternCache.size > 500) patternCache.clear();
    patternCache.set(p, re);
  }
  return re.test(action);
}

const MAIN_KEYS = ["path", "filePath", "file", "command", "cmd", "url", "target", "dir", "directory"] as const;

/** The input's main text that an `inputPrefix` is matched against: a path, a command or a URL. */
export function mainInputText(input: unknown): string | undefined {
  if (!isRecord(input)) return undefined;
  for (const k of MAIN_KEYS) {
    const v = input[k];
    if (typeof v === "string" && v.trim()) return v.trim();
    if (Array.isArray(v) && v.length && v.every((x) => typeof x === "string")) return (v as string[]).join(" ").trim();
  }
  return undefined;
}

/** How specific a rule is: literal characters of its pattern, plus its input prefix and site. */
function specificity(rule: PermissionRule): number {
  const literal = rule.actionPattern === "*" ? 0 : rule.actionPattern.replace(/\*/g, "").length + (rule.actionPattern.includes("*") ? 0 : 100);
  return literal + (rule.inputPrefix ? 1_000 + rule.inputPrefix.length : 0) + (rule.host ? 500 : 0);
}

const DECISION_RANK: Record<PermissionDecision, number> = { allow: 0, ask: 1, deny: 2 };

function ruleApplies(rule: PermissionRule, call: { action: string; input?: unknown; host?: string }): boolean {
  if (!rule || typeof rule.actionPattern !== "string" || !(rule.decision in DECISION_RANK)) return false;
  if (!matchActionPattern(rule.actionPattern, call.action)) return false;
  if (rule.inputPrefix) {
    const text = mainInputText(call.input);
    if (!text || !text.startsWith(rule.inputPrefix)) return false;
  }
  if (rule.host) {
    const h = (call.host ?? "").replace(/^www\./, "").toLowerCase();
    const want = rule.host.replace(/^www\./, "").toLowerCase();
    if (!h || (h !== want && !h.endsWith(`.${want}`))) return false;
  }
  return true;
}

/**
 * The rule that decides a call: the most specific one that applies; on a tie, deny beats ask beats allow.
 * Returns `{}` when no rule applies.
 */
export function evaluatePermissionRules(rules: PermissionRule[] | undefined, call: { action: string; input?: unknown; host?: string }): { rule?: PermissionRule; decision?: PermissionDecision } {
  let best: PermissionRule | undefined;
  let bestScore = -1;
  for (const rule of rules ?? []) {
    if (!ruleApplies(rule, call)) continue;
    const score = specificity(rule);
    if (!best || score > bestScore || (score === bestScore && DECISION_RANK[rule.decision] > DECISION_RANK[best.decision])) {
      best = rule;
      bestScore = score;
    }
  }
  return best ? { rule: best, decision: best.decision } : {};
}

/** The part of a path or command that "similar" calls share: a path's folder, a command's first word. */
function similarPrefix(input: unknown): string | undefined {
  if (!isRecord(input)) return undefined;
  for (const k of ["path", "filePath", "file", "dir", "directory"] as const) {
    const v = input[k];
    if (typeof v !== "string" || !v.trim()) continue;
    const i = v.trim().lastIndexOf("/");
    return i > 0 ? v.trim().slice(0, i + 1) : undefined;
  }
  for (const k of ["command", "cmd"] as const) {
    const v = input[k];
    const text = typeof v === "string" ? v : Array.isArray(v) && v.every((x) => typeof x === "string") ? (v as string[]).join(" ") : "";
    const first = text.trim().split(/\s+/)[0];
    if (first) return `${first} `;
  }
  return undefined;
}

let ruleSeq = 0;

/**
 * A rule for "Allow similar" / "Always deny": the exact action narrowed to the path's folder or the command's first word
 * when the input has one; otherwise, for an allow of a non-destructive action, every action of the same app (`notes.*`).
 * Denies, and anything destructive or touching credentials, stay on the exact action.
 */
export function derivePermissionRule(action: string, input: unknown, scope: PermissionScope, decision: PermissionDecision, now = Date.now()): PermissionRule {
  const inputPrefix = similarPrefix(input);
  const risk = classifyActionRisk(action, undefined, input);
  const app = action.split(".")[0];
  const broad = decision === "allow" && !inputPrefix && risk !== "destructive" && risk !== "credential" && app && app !== action;
  const actionPattern = broad ? `${app}.*` : action;
  const label = `${decision === "allow" ? "Allow" : decision === "deny" ? "Deny" : "Ask for"} ${actionPattern}${inputPrefix ? ` on ${inputPrefix.trim()}…` : ""}`;
  return {
    id: `rule_${now.toString(36)}_${(++ruleSeq).toString(36)}`,
    actionPattern,
    ...(inputPrefix ? { inputPrefix } : {}),
    decision,
    scope,
    createdAt: now,
    note: label,
  };
}

const RISK_VERBS: Record<RiskClass, string> = {
  read: "read data with",
  write_local: "write locally with",
  write_external: "change something outside Mini with",
  send_publish: "send or publish with",
  destructive: "delete or overwrite with",
  credential: "touch credentials with",
};

/** Most characters of the input summary a dry-run receipt keeps (the full input travels as `wouldSendInput`). */
const RECEIPT_SUMMARY_CHARS = 600;

/** A short, one-line description of a call's input: its main text (path, command, URL) and the names of its other fields. */
export function summarizeToolInput(input: unknown, max = RECEIPT_SUMMARY_CHARS): string {
  if (input === undefined || input === null) return "(no input)";
  if (typeof input !== "object") return String(input).slice(0, max);
  const main = mainInputText(input);
  let json: string;
  try {
    json = JSON.stringify(input) ?? "";
  } catch {
    json = "(input that cannot be shown)";
  }
  const keys = isRecord(input) ? Object.keys(input).slice(0, 12) : [];
  const head = main ? `${main}${keys.length > 1 ? ` (fields: ${keys.join(", ")})` : ""}` : json;
  return head.length > max ? `${head.slice(0, max - 1)}…` : head;
}

/**
 * The result a write gets in a dry run: a receipt of what it would have done, with nothing sent to the app. It names
 * the action and its risk in words, keeps a bounded summary of the input and the input itself, so the model (and the
 * Test Bench) can say exactly what a real run would change.
 */
export function simulateDryRunTool(action: string, input: unknown, risk: RiskClass): InvokeResponse {
  const inputSummary = summarizeToolInput(input);
  const description = `Dry run: would ${RISK_VERBS[risk] ?? "call"} ${action} — ${inputSummary}`;
  return {
    status: "ok",
    invocation: `dryrun_${action}`,
    output: {
      dryRun: true,
      simulated: true,
      simulatedAction: action,
      risk,
      description,
      inputSummary,
      wouldSendInput: input,
      note: "Dry run: no changes were written.",
      guidance: "Report what this call would have done; do not claim it happened.",
    },
  };
}
