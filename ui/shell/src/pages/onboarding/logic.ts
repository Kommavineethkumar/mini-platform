// First-run logic (pure, unit tested).
import type { CatalogEntry } from "@mini/types";
import type { InstallReview } from "../../api/client";

export type Start = "me" | "org" | "portal";
export type Step = "welcome" | "apps" | "engine" | "models" | "agent" | "account" | "managed" | "portal" | "done";

export const FLOWS: Record<Start, Step[]> = {
  me: ["welcome", "apps", "engine", "models", "agent"],
  org: ["welcome", "account", "managed", "engine", "agent"],
  portal: ["welcome", "portal", "account", "managed", "engine", "agent"],
};

export const stepInfo = (start: Start, step: Step) => ({ index: FLOWS[start].indexOf(step) + 1, total: FLOWS[start].length });
export const nextStep = (start: Start, step: Step): Step => FLOWS[start][FLOWS[start].indexOf(step) + 1] ?? "done";
export const prevStep = (start: Start, step: Step): Step | undefined => FLOWS[start][FLOWS[start].indexOf(step) - 1];

const DEFAULT_APPS = ["browser", "agent", "terminal", "editor", "notes"];
const base = (e: Pick<CatalogEntry, "packageId" | "name">) => (e.packageId.split(".").pop() ?? e.name).toLowerCase();

/** Apps offered on the "Just me" path: the local (built-in) catalog. */
export const localEntries = (all: CatalogEntry[]) => all.filter((e) => e.source === "local");

/** First-party apps preselected for first run; already installed ones are left out. */
export function defaultSelection(entries: CatalogEntry[]): string[] {
  return entries.filter((e) => !e.installed && DEFAULT_APPS.includes(base(e))).map((e) => e.packageId);
}

/** Order the five first-party apps the way the sidebar lists them, then the rest by name. */
export function sortFirstParty(entries: CatalogEntry[]): CatalogEntry[] {
  const rank = (e: CatalogEntry) => { const i = DEFAULT_APPS.indexOf(base(e)); return i < 0 ? 99 : i; };
  return [...entries].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
}

export interface InstallOutcome { installed: string[]; reviews: InstallReview[]; failed: { name: string; error: string }[] }

/** Number of permissions the person is asked about across several reviews (automatic ones excluded). */
export const askCount = (reviews: InstallReview[]) => reviews.reduce((n, r) => n + r.capabilities.filter((c) => !c.autoGranted).length, 0);

/** Which account was just connected: the newest one that was not there before. */
export function newAccountId(before: string[], after: { id: string; portalUrl: string }[], portalUrl?: string): string | undefined {
  const fresh = after.filter((a) => !before.includes(a.id));
  if (fresh.length) return fresh[fresh.length - 1]!.id;
  const norm = (u: string) => u.replace(/\/+$/, "").toLowerCase();
  return portalUrl ? after.find((a) => norm(a.portalUrl) === norm(portalUrl))?.id : after[after.length - 1]?.id;
}
