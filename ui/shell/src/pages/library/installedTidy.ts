// Library › Installed, tidying several apps at once: which apps each chip holds, which can be selected, what Turn off and Turn on
// would change, and the words for how it went. Pure: nothing is read, stored or sent here (tidyRun.ts does the work).
import type { Scope } from "@mini/types";
import type { ShellApp, UsageInfo } from "../../api/client";
import { blockedHostNotice } from "../../state/hostCompatibility";
import { installedUse } from "./installedUse";
import { noticesOf } from "./logic";

export type TidyFilter = "all" | "unused" | "off" | "look";
export interface TidyRow { app: ShellApp }
export interface TidyFacts {
  usage: UsageInfo | null | undefined;
  /** The row says something beyond on and off: blocked, rolled back (installedNote and its kin). */
  noted: (a: ShellApp) => boolean;
  now?: number;
}

const LABELS: Readonly<Record<TidyFilter, string>> = { all: "All", unused: "Not opened lately", off: "Turned off", look: "Needs a look" };
const FILTERS = Object.keys(LABELS) as TidyFilter[];

export function inTidyFilter(a: ShellApp, filter: TidyFilter, facts: TidyFacts): boolean {
  switch (filter) {
    case "all": return true;
    case "unused": return !!installedUse(a, facts.usage, facts.now)?.nudge;
    // One that cannot run on this Mini keeps its place as an app that is on; it needs a look, and nobody turned it off.
    case "off": return !a.enabled && !blockedHostNotice(a);
    case "look": return !!blockedHostNotice(a) || noticesOf(a).length > 0 || facts.noted(a);
  }
}

export interface TidyChip { value: TidyFilter; label: string; count: number }
/** The chips to draw: one with nothing in it is not there unless it is the one pressed, and "All" alone is no choice. */
export function tidyChips(rows: readonly TidyRow[], facts: TidyFacts, chosen: TidyFilter): TidyChip[] {
  const chips = FILTERS.map((value) => ({ value, label: LABELS[value], count: rows.filter((r) => inTidyFilter(r.app, value, facts)).length }))
    .filter((c) => c.value === "all" || c.count > 0 || c.value === chosen);
  return chips.length > 1 ? chips : [];
}

/** The empty list under a pressed chip: what is now true of every app. */
export const EMPTY_WORDS: Readonly<Record<Exclude<TidyFilter, "all">, string>> = {
  unused: "Every app was opened lately", off: "No apps are turned off", look: "No apps need a look",
};

/** Why an app cannot be selected, in words for its row; undefined when it can. */
export const whyNotPicked = (a: ShellApp): string | undefined => (a.required ? "Required by your organisation, so it stays" : undefined);

/** What Turn off and Turn on would each change among the selected apps, and the ones that can only be uninstalled. */
export function turnPlan(apps: readonly ShellApp[]): { off: ShellApp[]; on: ShellApp[]; stuck: ShellApp[] } {
  const plan = { off: [] as ShellApp[], on: [] as ShellApp[], stuck: [] as ShellApp[] };
  for (const a of apps) {
    if (a.required) continue;
    if (a.enabled) plan.off.push(a);
    else if (blockedHostNotice(a) || noticesOf(a).some((n) => n.kind === "reserved_namespace")) plan.stuck.push(a);
    else plan.on.push(a);
  }
  return plan;
}

/** The ids from one row to another, both included, in the order they are shown. Only `to` when `from` is not in the list any more. */
export function rangeOf(order: readonly string[], from: string | undefined, to: string): string[] {
  const a = from === undefined ? -1 : order.indexOf(from), b = order.indexOf(to);
  if (b < 0) return [];
  return a < 0 ? [to] : order.slice(Math.min(a, b), Math.max(a, b) + 1);
}

/** "Notes", "Notes and Bills", "Notes, Bills and 2 more". */
export function names(list: readonly { manifest: { name: string } }[]): string {
  const n = list.map((a) => a.manifest.name);
  return n.length <= 2 ? n.join(" and ") : n.length === 3 ? `${n[0]}, ${n[1]} and ${n[2]}` : `${n[0]}, ${n[1]} and ${n.length - 2} more`;
}

export const appCount = (n: number): string => `${n} ${n === 1 ? "app" : "apps"}`;

/** "3 selected", and how many of them the search or the chip hides now. */
export const pickedWords = (picked: number, hidden: number): string => (hidden > 0 ? `${picked} selected, ${hidden} not shown` : `${picked} selected`);

export type TidyDeed = "turned off" | "turned on" | "uninstalled";
export interface TidyFailure { app: ShellApp; why: string }
export interface TidyRun { done: ShellApp[]; failed: TidyFailure[]; /** It stopped part-way: the person went to another workspace, or away. */ left: boolean }

/** How it went, for a toast: "3 uninstalled", "Notes turned off", "2 uninstalled, Notes could not be". */
export function runWords(deed: TidyDeed, { done, failed, left }: TidyRun, purged = false): string {
  const missed = names(failed.map((f) => f.app));
  const kept = deed !== "uninstalled" || !done.length ? "" : purged ? ` ${done.length === 1 ? "Its" : "Their"} data was deleted.` : ` ${done.length === 1 ? "Its" : "Their"} data is kept on this computer.`;
  const did = done.length === 1 ? `${names(done)} ${deed}` : `${done.length} ${deed}`;
  const said = failed.length ? (done.length ? `${did}, ${missed} could not be.${kept}` : `${missed} could not be ${deed}.`)
    : done.length ? (kept || left ? `${did}.${kept}` : did) : "Nothing was changed.";
  return left ? `${said} Mini stopped there, because you left this list.` : said;
}

/** The failures by their reason, so one that stopped every app is said once. */
export function failureLines(failed: readonly TidyFailure[]): { who: string; why: string }[] {
  const by = new Map<string, ShellApp[]>();
  for (const f of failed) by.set(f.why, [...(by.get(f.why) ?? []), f.app]);
  return [...by].map(([why, apps]) => ({ who: names(apps), why }));
}

const sameScope = (a: Scope, b: Scope | undefined): boolean => !!b && a.kind === b.kind && (a.id ?? "") === (b.id ?? "");

/** The copy about to be removed is the one the dialog named. */
export const sameCopy = (listed: ShellApp, now: Pick<ShellApp, "id" | "scope" | "version" | "installedAt">): boolean =>
  listed.id === now.id && sameScope(listed.scope, now.scope) && listed.version === now.version && listed.installedAt === now.installedAt;

/** The host's answer names this app, this copy and this choice about its data. */
export function receiptHolds(receipt: unknown, a: ShellApp, purge: boolean): boolean {
  const r = receipt as { removed?: unknown; scope?: Scope; purged?: unknown } | null | undefined;
  return r?.removed === a.id && sameScope(a.scope, r.scope) && r.purged === purge;
}
