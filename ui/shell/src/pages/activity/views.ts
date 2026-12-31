// Quick filters and saved views (Activity). A quick filter narrows the log to what usually matters: what did not work, what was not
// allowed, what the person answered, what went outside Mini. A saved view is a name for a search and filters a person comes back
// to, kept on this device; it holds what was picked, never what was found. Pure, except the two that read and write the store.
import type { ActivityEvent } from "@mini/types";
import { readRange } from "./day";
import type { ActorFilter, RangeKey } from "./logic";

export type ResultFilter = "all" | "failed" | "denied" | "answered" | "outside" | "changes";
export const QUICK: { id: Exclude<ResultFilter, "all">; label: string; title: string }[] = [
  { id: "failed", label: "Did not work", title: "Only what failed" },
  { id: "denied", label: "Not allowed", title: "Only what you, a rule or Mini refused" },
  { id: "answered", label: "Your answers", title: "Only what you were asked, and what you said" },
  { id: "outside", label: "Went outside Mini", title: "Only what was sent, posted or changed somewhere else" },
  { id: "changes", label: "Changes by agents", title: "Only what an agent changed" },
];
const RESULTS: readonly ResultFilter[] = ["all", ...QUICK.map((q) => q.id)];
export const readResult = (v: unknown): ResultFilter | undefined => (RESULTS.includes(v as ResultFilter) ? (v as ResultFilter) : undefined);

const denied = (e: Pick<ActivityEvent, "result" | "detail">) => e.result === "denied" || e.detail?.decision === "deny";
export function resultMatches(e: Pick<ActivityEvent, "kind" | "result" | "detail" | "actor">, f: ResultFilter): boolean {
  switch (f) {
    case "all": return true;
    case "failed": return e.result === "error" && !denied(e);
    case "denied": return denied(e);
    case "answered": return e.kind === "request.decided" || e.detail?.decision !== undefined;
    case "outside": return e.kind === "action.invoke" && e.result === "ok" && e.detail?.sideEffect === "external";
    // As the host counts `changes`: what went through and is declared to change something.
    case "changes": return e.kind === "action.invoke" && e.result === "ok" && (e.actor.kind === "agent" || e.actor.kind === "external") && typeof e.detail?.sideEffect === "string" && e.detail.sideEffect !== "none";
  }
}
export function countResults(events: readonly ActivityEvent[]): Record<Exclude<ResultFilter, "all">, number> {
  const n = { failed: 0, denied: 0, answered: 0, outside: 0, changes: 0 };
  for (const e of events) for (const q of QUICK) if (resultMatches(e, q.id)) n[q.id]++;
  return n;
}

// ---------------------------------------------------------------- saved views

export interface Picked { actor: ActorFilter; app: string; q: string; range: RangeKey; result: ResultFilter; /** Apps left out of the list, by id. */ without?: readonly string[] }
/** The most apps left out at once. */
export const WITHOUT_MAX = 20;
export interface SavedView extends Picked { id: string; name: string; /** Mini says so when something new matches (state/activityTell.ts). */ tell?: true }
export const SAVED_KEY = "mini.activity.saved";
export const SAVED_MAX = 8;
export const NAME_MAX = 40;
export const EVERYTHING: Picked = { actor: "all", app: "", q: "", range: "30d", result: "all" };

const norm = (p: Picked) => [p.actor, p.app, p.q.trim().toLowerCase(), p.range, p.result, [...(p.without ?? [])].sort().join(" ")].join("\0");
export const samePick = (a: Picked, b: Picked): boolean => norm(a) === norm(b);
/** Whether anything is picked that leaves something out. The time alone is not worth a name. */
export const narrowed = (p: Picked): boolean => p.actor !== "all" || !!p.app || !!p.q.trim() || p.result !== "all" || !!p.without?.length;

/** Whether it is worth a name of its own: a quick filter alone is one press away already. */
export const worthSaving = (p: Picked): boolean => p.actor !== "all" || !!p.app || !!p.q.trim() || !!p.without?.length;

/** The kept view that is only a quick filter under its own name: the filter's chip stands for it, so the row has it once. */
export const quickKept = (list: readonly SavedView[], id: ResultFilter): SavedView | undefined => {
  const q = QUICK.find((x) => x.id === id);
  return q && list.find((v) => v.name === q.label && samePick(v, { ...EVERYTHING, result: q.id }));
};

/** Whether Mini can tell of it: what the person does themself is no news to them. */
export const canTell = (p: Picked): boolean => p.actor !== "you" && p.result !== "answered";

/** What is looked for without its own quotation marks, where it stands in Mini's. */
export const unquoted = (q: string): string => q.trim().replace(/^["“”](.+?)["“”]?$/, "$1").trim();
/** A name to start from, in the words of the filters: "Agent in Notes, did not work". */
export function suggestName(p: Picked, whoLabel: string, appLabel: string, nameOf: (app: string) => string = (x) => x): string {
  const q = unquoted(p.q);
  const base = [p.actor !== "all" ? whoLabel : "", p.app ? (p.actor !== "all" ? `in ${appLabel}` : appLabel) : ""].filter(Boolean).join(" ");
  const result = QUICK.find((x) => x.id === p.result)?.label ?? "";
  const words = [base, q ? `“${q}”` : "", result ? (base || q ? result.toLowerCase().replace(/\bmini\b/, "Mini") : result) : "", p.without?.length ? `without ${p.without.map(nameOf).join(", ")}` : ""].filter(Boolean).join(", ");
  return words.replace(/^without/, "Without").slice(0, NAME_MAX);
}

const text = (v: unknown, max: number): string | undefined => (typeof v === "string" && v.length <= max ? v : undefined);
function readOne(v: unknown): SavedView | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const id = text(o.id, 60), name = text(o.name, NAME_MAX)?.trim(), actor = text(o.actor, 200), app = text(o.app, 200), q = text(o.q, 200), result = readResult(o.result), range = readRange(o.range);
  const without = (Array.isArray(o.without) ? o.without : []).filter((x): x is string => !!text(x, 200)).slice(0, WITHOUT_MAX);
  if (!id || !name || !actor || app === undefined || q === undefined || !result || !range) return null;
  return { id, name, actor: actor as ActorFilter, app, q, range, result, ...(without.length ? { without } : {}), ...(o.tell === true ? { tell: true as const } : {}) };
}
export function readSaved(raw: string | null): SavedView[] {
  try { const v: unknown = JSON.parse(raw ?? "[]"); return Array.isArray(v) ? v.map(readOne).filter((x): x is SavedView => !!x).slice(0, SAVED_MAX) : []; } catch { return []; }
}
/** Told after each change on this device, so what listens for the views reads them again. */
export const SAVED_EVENT = "mini:activity-saved";
export function loadSaved(): SavedView[] {
  try { return readSaved(localStorage.getItem(SAVED_KEY)); } catch { return []; }
}
/**
 * False when this device could not keep it, so the page can say so instead of losing it quietly. What is stored and cannot be read
 * (damaged, or from a newer Mini) is never written over: a list as a whole is left as it is, one entry among others stays in it.
 */
export function storeSaved(list: readonly SavedView[]): boolean {
  try {
    const raw = localStorage.getItem(SAVED_KEY), was: unknown = JSON.parse(raw ?? "[]");
    if (!Array.isArray(was)) return false;
    const read = new Set(readSaved(raw).map((v) => v.id));
    localStorage.setItem(SAVED_KEY, JSON.stringify([...list, ...was.filter((v) => !read.has((v as { id?: string } | null)?.id ?? ""))]));
    if (typeof window !== "undefined") window.dispatchEvent(new Event(SAVED_EVENT));
    return true;
  } catch { return false; }
}
/** Two views never share a name: "Agent", "Agent 2". */
export function freeName(name: string, list: readonly SavedView[], own?: string): string {
  const base = name.trim().slice(0, NAME_MAX), taken = new Set(list.filter((v) => v.id !== own).map((v) => v.name.toLowerCase()));
  if (!taken.has(base.toLowerCase())) return base;
  for (let n = 2; ; n++) { const next = `${base.slice(0, NAME_MAX - 3)} ${n}`; if (!taken.has(next.toLowerCase())) return next; }
}
