// A web link in the launcher: what can be done with it without opening the Browser first. Pasted alone it is opened, watched or
// snoozed: opening leads, the one of the others this person uses most stands under it, and the rest are in the rows' Actions menu.
// "snooze <link> friday 9am" and "watch <link> when it says “Book now”" name the job. Pure: Palette.tsx runs a row through its own
// `verb` path, only on the person's press, and the Browser's action does the work.
//
// A choice is offered only while the app that does it lists its action, so nothing here is a promise. A link that may hold a sign-in
// code can be opened and is never kept (`carriesSignIn`; the Browser's action checks it again).
import { headOf } from "../../state/headOf";
import type { ActionInfo } from "@mini/types";
import { carriesSignIn } from "@mini/types/pageAddress";
import { clockSaid, dateOrder, parseQuickAdd, startOfDay } from "../../state/quickAdd";
import type { PaletteItem, UsageCounts } from "../../state/rank";
import type { Field, FormValues } from "../../state/schema";
import { snoozeChoices, type SnoozeChoice } from "../../state/sidebarModel";
import { checkPick, defaultPick } from "../../state/snoozePick";
import { selectionUrl } from "./barRows";
import { dayName } from "./glance";
import { shortAddress } from "./plainWords";
import type { QuickMade } from "./quickAddMade";

export const ADDRESS_ID = "web:address", ADDRESS_GROUP_KEY = "address";
export const SNOOZE_LINK = "browser.page.snooze.v1";
/** The page watcher's own (docs/design/page-watch.md). */
export const WATCH_LINK = "browser.watch.create.v1", WATCH_PLAN = "browser.watch.plan.v1";
const PREFIX = "link-do:";
/** The longest link the Browser's action takes. */
const LINK_MAX = 2000;

export interface LinkAsk {
  url: string;
  /** The job that was typed before the link; null for a link alone. */
  job: "snooze" | "watch" | null;
  /** What was typed after it: a time, or what to look for. */
  rest: string;
}
/** A link alone, or a job and a link. Null for everything else: a sentence that holds a link is not about the link. */
export function readLink(typed: string): LinkAsk | null {
  const alone = selectionUrl(typed);
  if (alone) return { url: alone, job: null, rest: "" };
  const m = /^\s*(snooze|watch)\s+(\S+)(?:\s+(\S[\s\S]*?))?\s*$/i.exec(typed), url = m ? selectionUrl(m[2] ?? "") : null;
  return url && m ? { url, job: /^s/i.test(m[1] ?? "") ? "snooze" : "watch", rest: m[3] ?? "" } : null;
}

/**
 * What a row does: `snooze` and `watch` run as they are (a watch asks once first, as it sends requests out), `pick` a time first, or
 * `say` why it cannot be done. `action`, `input`: as every `verb` row has them.
 */
export type SnoozeRow = { do: "snooze"; url: string; until: number; action: ActionInfo; input: Record<string, unknown>; made: QuickMade };
export type WatchRow = { do: "watch"; url: string; ask: string; every: Every; action: ActionInfo; input: Record<string, unknown>; made: QuickMade };
export type LinkRow = SnoozeRow | WatchRow | { do: "pick"; url: string; action: ActionInfo; says?: string } | { do: "say"; url: string; says: string };
export const linkOf = (it: PaletteItem | undefined): LinkRow | null => (it?.id.startsWith(PREFIX) ? (it.data as LinkRow) : null);
/** A row about the link in the field, the one that opens it included. */
export const isLinkRow = (it: PaletteItem | undefined): boolean => it?.id === ADDRESS_ID || !!linkOf(it);
/** One that runs, with what it says once it has. */
export const linkMade = (r: LinkRow | null): QuickMade | undefined => (r?.do === "snooze" || r?.do === "watch" ? r.made : undefined);
/** What Tab offers for the row. */
export const linkMore = (r: LinkRow): string | null => (r.do === "snooze" || r.do === "pick" ? "choose a time" : r.do === "watch" ? "say what to look for" : null);
/** What Return does, for the foot and the button. */
export const linkVerb = (r: LinkRow): string => (r.do === "snooze" ? "snooze it" : r.do === "watch" ? "watch it" : r.do === "pick" ? "choose a time" : "do nothing");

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

const row = (id: string, title: string, sub: string, icon: string, data: LinkRow): PaletteItem => ({ id: `${PREFIX}${id}`, kind: data.do === "snooze" || data.do === "watch" ? "verb" : "view", title, sub, icon, data });

const clip = (s: string, max = 60): string => (s.length > max ? `${headOf(s, max - 1).trimEnd()}…` : s);
/** An app's action for this link, or undefined: nobody here does it, or the link is not one to keep. */
const actionFor = (id: string, url: string, actions: readonly ActionInfo[]): ActionInfo | undefined => (url.length > LINK_MAX || carriesSignIn(url) ? undefined : actions.find((a) => a.id === id));

export function snoozeRow(url: string, id: string, until: number, action: ActionInfo, now: number): PaletteItem {
  const said = untilSaid(until, now);
  return row(`snooze:${id}`, `Snooze until ${said}`, "Comes back as a tab", "clock", {
    do: "snooze", url, until, action, input: { url, until: new Date(until).toISOString() }, made: { made: `Snoozed until ${said}: ${clip(shortAddress(url))}`, kind: "link", appId: action.appId },
  });
}
const pickRow = (url: string, action: ActionInfo, says?: string): PaletteItem => row("pick", "Choose when it comes back…", says ?? "Any day and time", "cal", { do: "pick", url, action, ...(says ? { says } : {}) });

/** Every way to snooze this link now, "tomorrow" first; empty when it cannot be kept, or no app here does it. */
export function snoozeRows(url: string, actions: readonly ActionInfo[], now: number): PaletteItem[] {
  const action = actionFor(SNOOZE_LINK, url, actions);
  if (!action) return [];
  const times = snoozeChoices(now).sort((a, b) => Number(b.id === "tomorrow") - Number(a.id === "tomorrow"))
    // On a Friday "the weekend" is tomorrow: one row for one moment.
    .filter((c, i, all) => all.findIndex((x) => x.until === c.until) === i);
  return [...times.map((c) => snoozeRow(url, c.id, c.until, action, now)), pickRow(url, action)];
}

// ---------------------------------------------------------------- watching

export const EVERY = ["hour", "day", "week", "month"] as const;
export type Every = (typeof EVERY)[number];
const OFTEN = /(?:^|[\s,]+)(?:every\s+(hour|day|week|month)|(hourly|daily|weekly|monthly))$/i;
const LY: Record<string, Every> = { hourly: "hour", daily: "day", weekly: "week", monthly: "month" };
/** What to look for and how often, from what was typed after the link: "when it says “Book now” every day". */
export function readWatch(rest: string): { ask: string; every: Every } {
  const m = OFTEN.exec(rest.trim());
  return { ask: rest.trim().slice(0, m?.index ?? undefined).trim(), every: (m?.[1]?.toLowerCase() as Every | undefined) ?? LY[m?.[2]?.toLowerCase() ?? ""] ?? "hour" };
}

export function watchRow(url: string, w: { ask: string; every: Every }, action: ActionInfo): PaletteItem {
  const page = clip(shortAddress(url));
  return row("watch", w.ask ? `Watch this page: ${clip(w.ask, 48)}` : "Watch this page for changes", `Checked every ${w.every}, also with the Browser closed`, "eye", {
    do: "watch", url, ...w, action, input: { url, ...(w.ask ? { ask: w.ask } : {}), every: w.every },
    made: { made: `Watching ${page}, every ${w.every}.`, starts: `Looking at ${page} for the first time…`, kind: "watch", appId: action.appId },
  });
}
export const watchRows = (url: string, actions: readonly ActionInfo[]): PaletteItem[] => { const a = actionFor(WATCH_LINK, url, actions); return a ? [watchRow(url, { ask: "", every: "hour" }, a)] : []; };

/** What the watcher answered about words of the person's own (`browser.watch.plan.v1`). */
export interface WatchPlan { means?: unknown; needsModel?: unknown; modelReady?: unknown }
/** The question before a watch starts, with what it will be given; or one sentence for why it cannot. `plan`: for a watch with words of its own. */
export function watchQuestion(r: WatchRow, plan: WatchPlan | null): { sentence: string; input: Record<string, unknown> } | string {
  let host = r.url;
  try { host = new URL(r.url).host; } catch { /* kept whole */ }
  const looks = `Mini looks at this page on ${host} every ${r.every}, as a visitor who is not signed in, for 90 days or until you stop it.`;
  if (!r.ask) return { sentence: `${looks} It tells you when something on it changes.`, input: r.input };
  const means = typeof plan?.means === "string" ? plan.means : "";
  if (!means) return "Mini could not read what to look for. Try other words.";
  if (plan?.needsModel !== true) return { sentence: `${looks} ${means}`, input: r.input };
  if (plan.modelReady === false) return "This needs an AI service, and none is set up. Or put the exact words to look for in quotes.";
  return { sentence: `${looks} ${means} The page’s text goes to that service.`, input: { ...r.input, allowModel: true } };
}

/** What to look for, in a form. */
export const watchForm = (r: Pick<WatchRow, "ask" | "every">): { fields: Field[]; values: FormValues } => ({
  fields: [{ key: "ask", label: "Tell me when", type: "string", required: false, description: "Such as: it says “Book now”. Leave it empty for any change." }, { key: "every", label: "How often", type: "enum", required: true, options: EVERY.map((e) => ({ value: e, label: `Every ${e}` })) }],
  values: { ask: r.ask, every: r.every },
});
export function watchFromForm(r: WatchRow, given: Record<string, unknown>): PaletteItem {
  const every = EVERY.find((e) => e === given.every) ?? r.every;
  return watchRow(r.url, { ask: String(given.ask ?? "").trim().slice(0, 300), every }, r.action);
}

// ---------------------------------------------------------------- the list

const NOT_KEPT = "It may hold a sign-in code. You can still open it.";
/** The rows for what is in the field, the likeliest first. A link alone shows two: opening it, and what this person does most with one. */
export function linkRows(ask: LinkAsk, actions: readonly ActionInfo[], now: number, usage?: UsageCounts): PaletteItem[] {
  const open: PaletteItem = { id: ADDRESS_ID, kind: "web", title: `Open ${shortAddress(ask.url)}`, sub: "In the Browser", icon: "globe", data: { url: ask.url } };
  const snooze = snoozeRows(ask.url, actions, now), watch = watchRows(ask.url, actions);
  if (!ask.job) {
    const used = (it: PaletteItem) => usage?.get(`action:${(it.data as { action?: ActionInfo }).action?.id}`) ?? 0;
    return [open, ...[...watch, ...snooze.slice(0, 1)].sort((a, b) => used(b) - used(a)).slice(0, 1)];
  }
  const id = ask.job === "watch" ? WATCH_LINK : SNOOZE_LINK, there = actions.some((a) => a.id === id), action = actionFor(id, ask.url, actions);
  if (!action) {
    const says = carriesSignIn(ask.url) ? NOT_KEPT : "It is too long. You can still open it.";
    return there ? [row("no", "Mini does not keep this link", says, "info", { do: "say", url: ask.url, says }), open] : [open];
  }
  if (ask.job === "watch") return [watchRow(ask.url, readWatch(ask.rest), action), open];
  if (!ask.rest) return [...snooze, open];
  const until = readUntil(ask.rest, now);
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
