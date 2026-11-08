// First-run logic (pure, unit tested).
import type { CatalogEntry } from "@mini/types";
import type { InstallReview } from "../../api/client";

export type Start = "me" | "org" | "portal";
export type Step = "welcome" | "workspace" | "recovery" | "engine" | "apps" | "model" | "account" | "managed" | "portal" | "done";

/** Every path: welcome, where Mini lives, the browser engine, starter apps, the agent's model. `done` ends each. */
export const FLOWS: Record<Start, Step[]> = {
  me: ["welcome", "workspace", "recovery", "engine", "apps", "model"],
  org: ["welcome", "workspace", "recovery", "account", "managed", "engine", "apps", "model"],
  portal: ["welcome", "workspace", "recovery", "portal", "account", "managed", "engine", "apps", "model"],
};

export const stepInfo = (start: Start, step: Step) => ({ index: step === "done" ? FLOWS[start].length : FLOWS[start].indexOf(step) + 1, total: FLOWS[start].length });
export const nextStep = (start: Start, step: Step): Step => FLOWS[start][FLOWS[start].indexOf(step) + 1] ?? "done";
export const prevStep = (start: Start, step: Step): Step | undefined => (step === "done" ? FLOWS[start][FLOWS[start].length - 1] : FLOWS[start][FLOWS[start].indexOf(step) - 1]);

// ---------------------------------------------------------------- resume after a quit
/** What first run remembers between launches: the path, the step and the apps picked so far. */
export interface Progress { start: Start; step: Step; apps?: string[]; v: 1 }
export const PROGRESS_KEY = "mini.onboarding.progress";
const STARTS: Start[] = ["me", "org", "portal"];

/** Parse stored progress; anything unknown or stale falls back to the start (`undefined`). */
export function parseProgress(raw: unknown): Progress | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const p = raw as Partial<Progress>;
  if (p.v !== 1 || !STARTS.includes(p.start as Start)) return undefined;
  const start = p.start as Start;
  const step = p.step === "done" || FLOWS[start].includes(p.step as Step) ? (p.step as Step) : "welcome";
  const apps = Array.isArray(p.apps) ? p.apps.filter((x): x is string => typeof x === "string").slice(0, 64) : undefined;
  return { v: 1, start, step, apps };
}

// ---------------------------------------------------------------- starter apps
const DEFAULT_APPS = ["dashboard", "browser", "agent", "terminal", "editor", "notes"];
const base = (e: Pick<CatalogEntry, "packageId" | "name">) => (e.packageId.split(".").pop() ?? e.name).toLowerCase();

/** Apps offered on first run: the local (built-in) catalog, without browser engines (the engine step offers those). */
export const localEntries = (all: CatalogEntry[]) => all.filter((e) => e.source === "local" && !/\.engine\./.test(e.packageId));

/** First-party apps preselected for first run (the Dashboard when it is bundled); already installed ones are left out. */
export function defaultSelection(entries: CatalogEntry[]): string[] {
  return entries.filter((e) => !e.installed && DEFAULT_APPS.includes(base(e))).map((e) => e.packageId);
}

/** Order the first-party apps the way the sidebar lists them, then the rest by name. */
export function sortFirstParty(entries: CatalogEntry[]): CatalogEntry[] {
  const rank = (e: CatalogEntry) => { const i = DEFAULT_APPS.indexOf(base(e)); return i < 0 ? 99 : i; };
  return [...entries].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
}

/** The Dashboard's package id among installed app ids, if there is one. */
export const dashboardId = (ids: string[]) => ids.find((id) => id.split(".").pop() === "dashboard");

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
