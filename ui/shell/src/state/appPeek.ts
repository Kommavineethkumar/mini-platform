// The card an app's button in the sidebar opens (frame/sidebar/AppPeek.tsx, docs/design/spaces.md "Peek cards"): which of its widgets it shows and which
// of its own commands it offers. Nothing here is made for the card: the widgets are the app's own, read by the host as for any place that shows
// them, and the commands are the ones the command bar lists for it.
import { computed, effect, signal } from "@preact/signals";
import type { WidgetData } from "@mini/types";
import { launcherCommandsOf } from "@mini/types/launcher";
import type { ShellApp } from "../api/client";
import { lockedNow, presenting } from "./audience";
import { glanceAudience, screenShared } from "./glanceSafeStore";
import { launcherSettings } from "./launcherSettings";
import { pressLauncherRow } from "./store";
import { mayRun, newLabel } from "./teamWrites";
import { whatMattersNow } from "./widgetNow";

/** Kept on this device; nothing is lost when the browser keeps nothing. */
const ls = {
  get<T>(k: string, d: T): T { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v) as T; } catch { return d; } },
  set(k: string, v: unknown): void { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* a private window */ } },
};

/** Settings › Appearance › Sidebar "Cards for apps", kept on this device. */
export const appCards = signal<boolean>(ls.get("mini.appCards", true));
effect(() => { ls.set("mini.appCards", appCards.value); });
/** What a card says is the person's own, so there is none while Mini is locked, presenting, shared or hiding details from others. */
export const peeksShown = computed(() => appCards.value && !lockedNow.value && !presenting.value && !screenShared.value && glanceAudience.value === "you");

/** The most widgets one card asks for, and the most commands it offers. */
export const PEEK_WIDGETS = 3, PEEK_QUICK = 3;

export interface PeekWidget { app: string; widget: string; title: string; privacy?: string }
/** The app's own widgets for the sidebar, as it lists them; what waits on the person goes first. A secret one is never opened by resting. */
export function peekWidgets(a: Pick<ShellApp, "id" | "manifest">): PeekWidget[] {
  const all = (a.manifest.widgets ?? []).filter((w) => w.privacy !== "secret" && (!w.placements || w.placements.includes("sidebar")));
  const first = all.filter((w) => w.id === "needs-you");
  return [...first, ...all.filter((w) => !first.includes(w))].slice(0, PEEK_WIDGETS).map((w) => ({ app: a.id, widget: w.id, title: w.title, privacy: w.privacy }));
}

/** Whether a widget has anything to say besides that there is nothing. */
export function saysSomething(d: WidgetData | null | undefined): boolean {
  if (!d || d.kind === "empty") return false;
  if (d.kind === "list" || d.kind === "timeline") return !!d.items?.length;
  if (d.kind === "table") return !!d.rows?.length;
  if (d.kind === "chart") return !!d.series?.some((s) => s.points.length);
  if (d.kind === "markdown") return !!d.markdown?.trim();
  return d.value !== undefined || !!d.progress || !!d.items?.length;
}

export interface PeekSeen { widget: string; data?: WidgetData | null }
/** Which widget the card opens at: the one the person chose for this app, else what matters now, else the first that says something. */
export function peekFirst(list: readonly PeekSeen[], chosen: string | undefined, now: number): string | undefined {
  const full = list.filter((w) => saysSomething(w.data));
  if (chosen && full.some((w) => w.widget === chosen)) return chosen;
  const best = whatMattersNow(full.map((w) => ({ id: w.widget, data: w.data })), now);
  return best?.why ? best.id : full[0]?.widget ?? list[0]?.widget;
}

const CHOSEN = "mini.appCards.widget";
const chosen = signal<Record<string, string>>(ls.get<Record<string, string>>(CHOSEN, {}));
export const chosenWidget = (app: string): string | undefined => (typeof chosen.value[app] === "string" ? chosen.value[app] : undefined);
export function chooseWidget(app: string, widget: string): void { chosen.value = { ...chosen.peek(), [app]: widget }; ls.set(CHOSEN, chosen.peek()); }

export type Quick = { id: string; label: string; icon: string } & ({ do: "new" } | { do: "command"; row: string });
/**
 * A few of the app's own commands: its "New", then what can be done from where the person is, then what opens something. The ones the
 * person hid in the command bar, or may not use here, are not offered. `create: false`: its "New" is said elsewhere.
 */
export function quickOf(a: Pick<ShellApp, "id" | "manifest" | "enabled">, { create = true, max = PEEK_QUICK }: { create?: boolean; max?: number } = {}): Quick[] {
  const label = newLabel(a), hidden = launcherSettings.value.hidden;
  const order = { run: 0, open: 1, screen: 2 } as const;
  const own = launcherCommandsOf(a.manifest)
    .filter((c) => c.default !== false && !hidden.includes(`launch:${a.id}/${c.id}`) && (!c.action || mayRun({ id: c.action })))
    // Its "New table" beside a "New table" of the shell's own is one command said twice.
    .filter((c) => !label || c.title.toLowerCase() !== label.toLowerCase())
    .sort((x, y) => order[x.mode] - order[y.mode])
    .map((c): Quick => ({ id: c.id, label: c.title, icon: c.icon ?? "zap", do: "command", row: `launch:${a.id}/${c.id}` }));
  // "Save a quick note" does what "New note" does, and without opening the app.
  const thing = label?.toLowerCase().split(" ").pop(), direct = launcherCommandsOf(a.manifest).some((c) => c.mode === "run" && (c.icon === "plus" || (!!thing && c.title.toLowerCase().includes(thing))) && own.some((q) => q.id === c.id));
  return [...(create && label && !direct ? [{ id: "new", label, icon: "plus", do: "new" } satisfies Quick] : []), ...own].slice(0, max);
}
/** Run one as if it was picked in the command bar, which asks for what it needs. */
export const pressQuick = (q: Quick & { do: "command" }): void => pressLauncherRow(q.row);
