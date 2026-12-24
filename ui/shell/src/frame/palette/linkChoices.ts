// A web link in the launcher: what can be done with it without opening the Browser first. Pasted alone it is opened, or put away
// until tomorrow; the other times are in the row's Actions menu. "snooze <link> friday 9am" names the job and the time. Pure:
// Palette.tsx runs a row through its own `verb` path, only on the person's press, and the Browser's action does the work.
//
// A choice is offered only while the app that does it lists its action, so nothing here is a promise. A link that may hold a sign-in
// code can be opened and is never kept (`carriesSignIn`; the Browser's action checks it again).
import type { ActionInfo } from "@mini/types";
import { carriesSignIn } from "@mini/types/pageAddress";
import { clockSaid, dateOrder, parseQuickAdd, startOfDay } from "../../state/quickAdd";
import type { PaletteItem } from "../../state/rank";
import type { Field, FormValues } from "../../state/schema";
import { snoozeChoices, type SnoozeChoice } from "../../state/sidebarModel";
import { checkPick, defaultPick } from "../../state/snoozePick";
import { selectionUrl } from "./barRows";
import { dayName } from "./glance";
import { shortAddress } from "./plainWords";
import type { QuickMade } from "./quickAddMade";

export const ADDRESS_ID = "web:address", ADDRESS_GROUP_KEY = "address";
export const SNOOZE_LINK = "browser.page.snooze.v1";
const PREFIX = "link-do:";
/** The longest link the Browser's action takes. */
const LINK_MAX = 2000;

export interface LinkAsk {
  url: string;
  /** The job that was typed before the link; null for a link alone. */
  job: "snooze" | null;
  /** What was typed after it. */
  when: string;
}
/** A link alone, or a job and a link. Null for everything else: a sentence that holds a link is not about the link. */
export function readLink(typed: string): LinkAsk | null {
  const alone = selectionUrl(typed);
  if (alone) return { url: alone, job: null, when: "" };
  const m = /^\s*snooze\s+(\S+)(?:\s+(\S[\s\S]*?))?\s*$/i.exec(typed), url = m ? selectionUrl(m[1] ?? "") : null;
  return url ? { url, job: "snooze", when: m?.[2] ?? "" } : null;
}

/** What a row does: `run` it as it is, `pick` a time first, or `say` why it cannot be done. `action`, `input`: as every `verb` row has them. */
export type LinkRow =
  | { do: "run"; url: string; until: number; action: ActionInfo; input: Record<string, unknown>; made: QuickMade }
  | { do: "pick"; url: string; action: ActionInfo; says?: string }
  | { do: "say"; url: string; says: string };
export const linkOf = (it: PaletteItem | undefined): LinkRow | null => (it?.id.startsWith(PREFIX) ? (it.data as LinkRow) : null);
/** A row about the link in the field, the one that opens it included. */
export const isLinkRow = (it: PaletteItem | undefined): boolean => it?.id === ADDRESS_ID || !!linkOf(it);
/** What Return does, for the foot and the button. */
export const linkVerb = (r: LinkRow): string => (r.do === "run" ? "snooze it" : r.do === "pick" ? "choose a time" : "do nothing");

// ---------------------------------------------------------------- times

/** "tomorrow at 9:00 AM", "Friday at 5:00 PM", and for later today "8:00 PM". */
export function untilSaid(until: number, now: number): string {
  const day = startOfDay(until);
  return day === startOfDay(now) ? clockSaid(until) : `${dayName(day, now, true)} at ${clockSaid(until)}`;
}

const NAMED: Record<string, SnoozeChoice["id"]> = { tonight: "tonight", tomorrow: "tomorrow", weekend: "weekend", "this weekend": "weekend", "the weekend": "weekend", "next week": "nextweek" };
let order: ReturnType<typeof dateOrder> | null = null;
/** The one time the words name, or null: they name none, a time that comes again and again, or something else as well. */
export function readUntil(words: string, now: number): number | null {
  const w = words.trim().replace(/^(?:until|till|to|for)\s+(?=\S)/i, (m) => (/^for/i.test(m) ? "in " : "")).replace(/^in (?=(?:the|this|next)\b)/i, "");
  const named = NAMED[w.toLowerCase()];
  if (named) return snoozeChoices(now).find((c) => c.id === named)?.until ?? null;
  order ??= dateOrder();
  // Read as a reminder is, so a time means the same in both. "Page" stands for the link: any other word left over was not a time.
  const q = parseQuickAdd(`remind me to page ${w}`, { now, order });
  if (q?.kind !== "reminder" || q.needsTime || q.repeat || q.title.toLowerCase() !== "page") return null;
  return q.at > now ? q.at : null;
}

// ---------------------------------------------------------------- the rows

const row = (id: string, title: string, sub: string, icon: string, data: LinkRow): PaletteItem => ({ id: `${PREFIX}${id}`, kind: data.do === "run" ? "verb" : "view", title, sub, icon, data });

export function snoozeRow(url: string, id: string, until: number, action: ActionInfo, now: number): PaletteItem {
  const said = untilSaid(until, now), page = shortAddress(url), short = page.length > 60 ? `${page.slice(0, 59)}…` : page;
  return row(`snooze:${id}`, `Snooze until ${said}`, "Comes back as a tab in the Browser", "clock", {
    do: "run", url, until, action, input: { url, until: new Date(until).toISOString() }, made: { made: `Snoozed until ${said}: ${short}`, kind: "link", appId: action.appId },
  });
}
const pickRow = (url: string, action: ActionInfo, says?: string): PaletteItem => row("pick", "Choose when it comes back…", says ?? "Any day and time", "cal", { do: "pick", url, action, ...(says ? { says } : {}) });

/** Every way to snooze this link now, "tomorrow" first; empty when it cannot be kept, or no app here does it. */
export function snoozeRows(url: string, actions: readonly ActionInfo[], now: number): PaletteItem[] {
  const action = actions.find((a) => a.id === SNOOZE_LINK);
  if (!action || url.length > LINK_MAX || carriesSignIn(url)) return [];
  const times = snoozeChoices(now).sort((a, b) => Number(b.id === "tomorrow") - Number(a.id === "tomorrow"))
    // On a Friday "the weekend" is tomorrow: one row for one moment.
    .filter((c, i, all) => all.findIndex((x) => x.until === c.until) === i);
  return [...times.map((c) => snoozeRow(url, c.id, c.until, action, now)), pickRow(url, action)];
}

/** The rows for what is in the field, the likeliest first. A link alone shows two at most. */
export function linkRows(ask: LinkAsk, actions: readonly ActionInfo[], now: number): PaletteItem[] {
  const open: PaletteItem = { id: ADDRESS_ID, kind: "web", title: `Open ${shortAddress(ask.url)}`, sub: "In the Browser", icon: "globe", data: { url: ask.url } };
  const action = actions.find((a) => a.id === SNOOZE_LINK), all = snoozeRows(ask.url, actions, now);
  if (!ask.job) return [open, ...all.slice(0, 1)];
  if (!action) return [open];
  if (!all.length) {
    const says = `${carriesSignIn(ask.url) ? "It may hold a sign-in code" : "It is too long"}. You can still open it.`;
    return [row("no", "Mini does not keep this link", says, "info", { do: "say", url: ask.url, says }), open];
  }
  if (!ask.when) return [...all, open];
  const until = readUntil(ask.when, now);
  return [until === null || until > now + 365 * 86_400_000 ? pickRow(ask.url, action, "Mini could not read one time in what you typed") : snoozeRow(ask.url, "typed", until, action, now), open];
}

// ---------------------------------------------------------------- choosing a time

export const pickForm = (now: number): { fields: Field[]; values: FormValues } => {
  const p = defaultPick(now);
  return { fields: [{ key: "day", label: "Day", type: "string", required: true, format: "mini-day" }, { key: "time", label: "Time", type: "string", required: true, format: "mini-time" }], values: { day: p.date, time: p.time } };
};
/** The row for the time that was chosen, or one sentence for why it cannot be that one. */
export function rowFromPick(r: { url: string; action: ActionInfo }, given: Record<string, unknown>, now: number): PaletteItem | string {
  const p = checkPick(String(given.day ?? ""), String(given.time ?? ""), now);
  return p.ok ? snoozeRow(r.url, "picked", p.until, r.action, now) : p.line;
}
