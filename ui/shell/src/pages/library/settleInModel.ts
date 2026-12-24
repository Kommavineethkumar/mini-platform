// "Make it part of your day" (docs/design/builder-settle-in.md): which of an app's abilities are worth offering where it was just
// added, and in which words. Read from the installed manifest and what Mini says is on; no DOM and no requests.
import { placementsOf, type RunningRow, type WidgetData, type WidgetSize } from "@mini/types";
import { launcherCommandsOf, launcherSearchOf } from "@mini/types/launcher";
import type { ShellApp } from "../../api/client";
import { turnOnOffer } from "../settings/runningModel";

export type SettleKind = "work" | "widget" | "search" | "pin";
/** The most useful first: work that never runs unless it is turned on, what is seen without opening the app, then the ways back to it. */
export const SETTLE_ORDER: readonly SettleKind[] = ["work", "widget", "search", "pin"];

type AppManifest = ShellApp["manifest"];

/** What Mini says is so for the app now. Undefined: it could not be asked, and then nothing is offered on it. */
export interface SettleFacts {
  app: ShellApp;
  /** The app as it was before this version went in. Then only what is new is offered: the rest was offered when it was added. */
  had?: AppManifest;
  running: RunningRow | undefined;
  /** Where its widget can go here, or undefined when there is no room or it is there already. */
  widgetTo: "dashboard" | "sidebar" | undefined;
  /** Search asks it already, or the person said never to. */
  searched: boolean;
  inSidebar: boolean;
}
export interface SettleRow { kind: SettleKind; title: string; sub: string; /** What stands there once it is on. */ on: string }

export interface SettleWidget { id: string; title: string; size: WidgetSize; preview?: WidgetData | null; placements: readonly string[] }
/** The app's first widget that works without being set up. */
export function widgetOf(m: AppManifest): SettleWidget | undefined {
  for (const w of m.widgets ?? []) {
    const action = m.actions?.find((a) => a.id === w.action) as { input?: { required?: unknown } } | undefined;
    if (Array.isArray(action?.input?.required) && action.input.required.length > 0) continue;
    return { id: w.id, title: w.title, size: w.defaultSize ?? "m", preview: w.preview ?? null, placements: placementsOf(w) };
  }
  return undefined;
}

const cut = (s: string, n: number) => { const t = s.replace(/\s+/g, " ").trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };
const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
const NAMED_JOBS = 2;

/** What the app does by itself and when, in words: its reminders, and each of its jobs. */
export function workWords(m: Pick<AppManifest, "actions">, row: Pick<RunningRow, "triggers">): { title: string; sub: string } {
  const when = new Map<string, string>();
  let reminders: string | undefined;
  for (const t of row.triggers) {
    // Nearly every job also runs when Mini starts, to catch up. That is said only where it is all there is.
    if (t.type === "startup" && (when.has(t.action) || row.triggers.some((o) => o.action === t.action && o.type !== "startup"))) continue;
    // A line the host itself could not put in words.
    const at = t.describe.startsWith("Cron ") ? "on its own schedule" : lower(t.describe);
    if (/\.reminders\.v\d+$/.test(t.action)) reminders ??= at;
    else if (!when.has(t.action)) when.set(t.action, at);
  }
  const jobs = [...when].map(([action, at]) => `${cut(m.actions?.find((a) => a.id === action)?.title ?? "Its own work", 60)}, ${at}.`);
  const more = jobs.length - NAMED_JOBS;
  const does = [...jobs.slice(0, NAMED_JOBS), ...(more > 0 ? [`And ${more} more.`] : [])].join(" ");
  if (reminders === undefined) return { title: "Let it work by itself", sub: `${does} Also while the app is closed.` };
  const looks = `Mini looks for due ones ${reminders}, also while the app is closed.`;
  return jobs.length ? { title: "Let it remind me and work by itself", sub: `Reminders: Mini looks for due ones ${reminders}. ${does} Also while the app is closed.` } : { title: "Send me its reminders", sub: looks };
}

/** The rows to offer now. At most one of each kind, so never more than four. */
export function settleRows(f: SettleFacts): SettleRow[] {
  const m = f.app.manifest, name = m.name;
  const rows: Partial<Record<SettleKind, Omit<SettleRow, "kind">>> = {};
  const newWork = f.running?.triggers.some((t) => !f.had?.actions.some((a) => a.id === t.action));
  if (f.running && turnOnOffer(f.running) && newWork) rows.work = { ...workWords(m, f.running), on: "On. You can pause it in Settings › Background tasks." };
  if (f.widgetTo && !f.had?.widgets?.length) rows.widget = f.widgetTo === "dashboard"
    ? { title: "Show its widget on the Dashboard", sub: "It stays up to date there.", on: "It is on the Dashboard." }
    : { title: "Show its widget in the sidebar", sub: "It stays up to date there.", on: "It is in the sidebar." };
  if (launcherSearchOf(m) && !f.searched && !(f.had && launcherSearchOf(f.had))) rows.search = { title: "Let search look in it as I type", sub: `What you type in search then goes to ${name} too.`, on: `Search finds what you keep in ${name}.` };
  if (!f.inSidebar && !f.had && (m.views?.length ?? 0) > 0) rows.pin = { title: "Keep it in the sidebar", sub: "One press opens it.", on: "It is in the sidebar." };
  return SETTLE_ORDER.flatMap((kind) => { const r = rows[kind]; return r ? [{ kind, ...r }] : []; });
}

/** The words that add something to the app from anywhere ("Add a customer"), when it has such a command. */
export function addWords(m: unknown): string | undefined {
  const c = launcherCommandsOf(m).find((x) => x.mode !== "screen" && x.default !== false && /^add /i.test(x.title));
  return c && cut(c.title, 60);
}
