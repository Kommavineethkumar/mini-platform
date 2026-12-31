// A web link in the launcher: what can be done with it without opening the Browser first. Pasted alone it is opened, watched or
// snoozed: opening leads, the one of the others this person uses most stands under it, and the rest are in the rows' Actions menu.
// "snooze <link> friday 9am", "snooze <link> every monday 9am", "watch <link> when it says “Book now”" and "get <link> opening hours"
// name the job. Pure: Palette.tsx runs a row through its own
// `verb` path, only on the person's press, and the Browser's action does the work.
//
// A choice is offered only while the app that does it lists its action, so nothing here is a promise. A link that may hold a sign-in
// code can be opened and is never kept (`carriesSignIn`; the Browser's action checks it again).
import { headOf } from "../../state/headOf";
import type { ActionInfo } from "@mini/types";
import { carriesSignIn } from "@mini/types/pageAddress";
import { nextRepeat, repeatSaid, type SnoozeRepeat } from "@mini/types/snoozeRepeat";
import { clockSaid, dateOrder, parseQuickAdd, startOfDay } from "../../state/quickAdd";
import type { PaletteItem, UsageCounts } from "../../state/rank";
import type { Field, FormValues } from "../../state/schema";
import { snoozeChoices, type SnoozeChoice } from "../../state/sidebarModel";
import { checkDraft, defaultPick, timeValue, type RepeatKind } from "../../state/snoozePick";
import { selectionUrl } from "./barRows";
import { dayName } from "./glance";
import { shortAddress } from "./plainWords";
import type { QuickMade } from "./quickAddMade";

export const ADDRESS_ID = "web:address", ADDRESS_GROUP_KEY = "address";
export const SNOOZE_LINK = "browser.page.snooze.v1";
/** The page watcher's own (docs/design/page-watch.md). */
export const WATCH_LINK = "browser.watch.create.v1", WATCH_PLAN = "browser.watch.plan.v1";
/** "Get one thing from a page" (docs/design/page-answers.md). */
export const GET_LINK = "browser.page.answer.v1";
const PREFIX = "link-do:";
/** The longest link the Browser's action takes. */
const LINK_MAX = 2000;

export interface LinkAsk {
  url: string;
  /** The job that was typed before the link; null for a link alone. */
  job: "snooze" | "watch" | "get" | null;
  /** What was typed after it: a time, what to look for, or what is wanted from the page. */
  rest: string;
  /** The link stood among other words, such as a message pasted from a chat: its rows say the address, as the person may not have read it. */
  amongWords?: true;
}
/** The one web address among other words, without the bracket or the full stop that follows it. Null for none, and for several: which one is meant is not guessed. */
function linkAmong(typed: string): string | null {
  if (!/\s/.test(typed.trim())) return null;
  const found = new Set<string>();
  for (const m of typed.matchAll(/(?:^|[\s(<["“'‘:])(https?:\/\/[^\s<>"“”]+)/gi)) {
    let t = m[1] ?? "";
    // A bracket closes the words around it, unless it was opened in the address ("/wiki/Mini_(car)").
    for (let was = ""; was !== t; ) { was = t; t = t.replace(/[.,;:!?…'’*_\]}]+$/, ""); if (t.endsWith(")") && t.split("(").length < t.split(")").length) t = t.slice(0, -1); }
    const url = selectionUrl(t);
    if (url) found.add(url);
  }
  return found.size === 1 ? [...found][0] ?? null : null;
}
/** Endings that are a site's and not a file's: "notes.md" and "main.rs" are files. */
const SITE = /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+(?:com|org|net|edu|gov|io|dev|ai|co|info|news|in|uk|de|fr|es|it|nl|be|ch|at|se|no|dk|fi|ie|eu|ca|au|nz|jp|br)(?::\d{2,5})?(?:[/?#]\S*)?$/i;
/** This computer or one beside it, which seldom has a certificate. */
const NEAR = /^(?:localhost|127\.0\.0\.1|(?:10|172|192)(?:\.\d{1,3}){3})(?::\d{2,5}(?:[/?#]\S*)?|\/\S*)$/i;
/** An address typed as people type it: "example.com", "localhost:3000". Only alone in the field. */
const bareAddress = (typed: string): string | null => { const t = typed.trim(); return NEAR.test(t) ? selectionUrl(`http://${t}`) : SITE.test(t) ? selectionUrl(`https://${t}`) : null; };

/** A link alone, a job and a link, or the one link among other words. */
export function readLink(typed: string): LinkAsk | null {
  const alone = selectionUrl(typed) ?? bareAddress(typed);
  if (alone) return { url: alone, job: null, rest: "" };
  const m = /^\s*(snooze|watch|get)\s+(\S+)(?:\s+(\S[\s\S]*?))?\s*$/i.exec(typed), url = m ? selectionUrl(m[2] ?? "") : null;
  if (url && m) return { url, job: (m[1] ?? "").toLowerCase() as "snooze" | "watch" | "get", rest: m[3] ?? "" };
  const among = linkAmong(typed);
  return among ? { url: among, job: null, rest: "", amongWords: true } : null;
}

/**
 * What a row does: `snooze`, `watch` and `get` run as they are (the last two ask once first, as they send requests out), `pick` a time
 * or `want` one thing first, or `say` why it cannot be done. `action`, `input`: as every `verb` row has them.
 */
export type SnoozeRow = { do: "snooze"; url: string; until: number; /** Comes back on this rule, again and again; `until` is the first time. */ repeat?: SnoozeRepeat; action: ActionInfo; input: Record<string, unknown>; made: QuickMade };
export type WatchRow = { do: "watch"; url: string; ask: string; every: Every; action: ActionInfo; input: Record<string, unknown>; made: QuickMade };
export type GetRow = { do: "get"; url: string; ask: string; action: ActionInfo; input: Record<string, unknown>; made: QuickMade };
export type LinkRow = SnoozeRow | WatchRow | GetRow | { do: "want"; url: string; action: ActionInfo } | { do: "pick"; url: string; action: ActionInfo; says?: string } | { do: "say"; url: string; says: string };
export const linkOf = (it: PaletteItem | undefined): LinkRow | null => (it?.id.startsWith(PREFIX) ? (it.data as LinkRow) : null);
/** A row about the link in the field, the one that opens it included. */
export const isLinkRow = (it: PaletteItem | undefined): boolean => it?.id === ADDRESS_ID || !!linkOf(it);
/** One that runs, with what it says once it has. */
export const linkMade = (r: LinkRow | null): QuickMade | undefined => (r?.do === "snooze" || r?.do === "watch" || r?.do === "get" ? r.made : undefined);
/** What Tab offers for the row. */
export const linkMore = (r: LinkRow): string | null => (r.do === "snooze" || r.do === "pick" ? "choose a time" : r.do === "watch" ? "say what to look for" : r.do === "get" ? "change what you want" : null);
/** What Return does, for the foot and the button. */
export const linkVerb = (r: LinkRow): string => (r.do === "snooze" ? "snooze it" : r.do === "watch" ? "watch it" : r.do === "pick" ? "choose a time" : r.do === "get" ? "get it" : r.do === "want" ? "say what you want" : "do nothing");

// ---------------------------------------------------------------- times

/** "tomorrow at 9:00 AM", "Friday at 5:00 PM", and for later today "8:00 PM". */
export function untilSaid(until: number, now: number): string {
  const day = startOfDay(until);
  return day === startOfDay(now) ? clockSaid(until) : `${dayName(day, now, true)} at ${clockSaid(until)}`;
}

const NAMED: Record<string, SnoozeChoice["id"]> = { tonight: "tonight", tomorrow: "tomorrow", weekend: "weekend", "this weekend": "weekend", "the weekend": "weekend", "next week": "nextweek" };
let order: ReturnType<typeof dateOrder> | null = null;
/** When a page comes back: once, or on a rule whose first time is `until`. */
export interface Back { until: number; repeat?: SnoozeRepeat }
/** What the words name, or null: they name no time, one a snooze cannot keep (every hour, every year), or something else as well. */
export function readUntil(words: string, now: number): Back | null {
  const w = words.trim().replace(/^(?:until|till|to|for)\s+(?=\S)/i, (m) => (/^for/i.test(m) ? "in " : "")).replace(/^in (?=(?:the|this|next)\b)/i, "");
  const named = NAMED[w.toLowerCase()];
  if (named) { const c = snoozeChoices(now).find((x) => x.id === named); return c ? { until: c.until } : null; }
  order ??= dateOrder();
  // Read as a reminder is, so a time means the same in both. "Page" stands for the link: any other word left over was not a time.
  const q = parseQuickAdd(`remind me to page ${w}`, { now, order });
  if (q?.kind !== "reminder" || q.needsTime || q.title.toLowerCase() !== "page") return null;
  if (!q.repeat) return q.at > now ? { until: q.at } : null;
  const r = q.repeat;
  const repeat: SnoozeRepeat | null = "daily" in r ? { at: r.daily, ...(r.days?.length ? { days: r.days } : {}) } : "repeats" in r && r.repeats === "month" ? { at: timeValue(q.at), monthDay: r.day } : null;
  return repeat ? { until: nextRepeat(repeat, now), repeat } : null;
}

// ---------------------------------------------------------------- the rows

const row = (id: string, title: string, sub: string, icon: string, data: LinkRow): PaletteItem => ({ id: `${PREFIX}${id}`, kind: data.do === "snooze" || data.do === "watch" || data.do === "get" ? "verb" : "view", title, sub, icon, data });

const clip = (s: string, max = 60): string => (s.length > max ? `${headOf(s, max - 1).trimEnd()}…` : s);
/** An app's action for this link, or undefined: nobody here does it, or the link is not one to keep. */
const actionFor = (id: string, url: string, actions: readonly ActionInfo[]): ActionInfo | undefined => (url.length > LINK_MAX || carriesSignIn(url) ? undefined : actions.find((a) => a.id === id));

/** Whether the Browser that is here can bring a link back again and again. */
const canRepeat = (a: ActionInfo): boolean => !!(a.input as { properties?: Record<string, unknown> } | undefined)?.properties?.repeat;

export function snoozeRow(url: string, id: string, { until, repeat }: Back, action: ActionInfo, now: number): PaletteItem {
  const said = untilSaid(until, now);
  if (repeat) return row(`snooze:${id}`, `Bring it back ${repeatSaid(repeat)}`, `As a tab, first ${said}`, "clock", {
    do: "snooze", url, until, repeat, action, input: { url, until: new Date(until).toISOString(), repeat }, made: { made: `Comes back ${repeatSaid(repeat)}: ${clip(shortAddress(url))}`, kind: "link", appId: action.appId },
  });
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
  return [...times.map((c) => snoozeRow(url, c.id, { until: c.until }, action, now)), pickRow(url, action)];
}

// ---------------------------------------------------------------- watching

const capital = (s: string): string => s.slice(0, 1).toUpperCase() + s.slice(1);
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
    do: "watch", url, ...w, action, // Certain words are one moment the person waits for, so they hear right away, as in the Browser's own form.
    input: { url, ...(w.ask ? { ask: w.ask, tell: "notice" } : {}), every: w.every },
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
  const looks = `Mini looks at this page on ${host} every ${r.every}, as a visitor who is not signed in, for 90 days or until you stop it in Watched pages.`;
  if (!r.ask) return { sentence: `${looks} It tells you of anything new in the daily summary.`, input: r.input };
  const means = typeof plan?.means === "string" ? plan.means : "";
  if (!means) return "Mini could not read what to look for. Try other words.";
  if (plan?.needsModel !== true) return { sentence: `${looks} ${means}`, input: r.input };
  if (plan.modelReady === false) return "This needs an AI service, and none is set up. Or put the exact words to look for in quotes.";
  return { sentence: `${looks} ${means} The page’s text goes to that service.`, input: { ...r.input, allowModel: true } };
}

/** What to look for, in a form. */
export const watchForm = (r: Pick<WatchRow, "ask" | "every">): { fields: Field[]; values: FormValues } => ({
  fields: [{ key: "ask", label: "What should Mini look for?", type: "string", required: false, description: "Such as: when it says “Book now”. Leave it empty for anything new." }, { key: "every", label: "Check every", type: "enum", required: true, options: EVERY.map((e) => ({ value: e, label: capital(e) })) }],
  values: { ask: r.ask, every: r.every },
});
export function watchFromForm(r: WatchRow, given: Record<string, unknown>): PaletteItem {
  const every = EVERY.find((e) => e === given.every) ?? r.every;
  return watchRow(r.url, { ask: String(given.ask ?? "").trim().slice(0, 300), every }, r.action);
}

// ---------------------------------------------------------------- one thing from the page

/** The most words the Browser takes for it. */
const WANT_MAX = 300;
export function getRow(url: string, ask: string, action: ActionInfo): PaletteItem {
  const page = clip(shortAddress(url)), want = ask.slice(0, WANT_MAX);
  return row("get", `Get from this page: ${clip(want, 48)}`, "Only that, in the page’s own words", "search", {
    do: "get", url, ask: want, action, input: { url, ask: want }, made: { made: want, starts: `Reading ${page}…`, kind: "answer", appId: action.appId, url },
  });
}
export const wantRows = (url: string, actions: readonly ActionInfo[]): PaletteItem[] => {
  const action = actionFor(GET_LINK, url, actions);
  return action ? [row("want", "Get one thing from this page…", "Such as a price or the opening hours", "search", { do: "want", url, action })] : [];
};
/** The question before the page is read. */
export function getQuestion(r: { url: string }): string {
  let host = r.url;
  try { host = new URL(r.url).host; } catch { /* kept whole */ }
  return `Mini reads this page on ${host} once, as a visitor who is not signed in, and tells you only what you asked for.`;
}
export const wantForm = (ask = ""): { fields: Field[]; values: FormValues } => ({
  fields: [{ key: "ask", label: "What do you want?", type: "string", required: true, description: "Such as: opening hours on Saturday. Mini reads the page once, without signing in." }], values: { ask },
});
export function getFromForm(r: { url: string; action: ActionInfo }, given: Record<string, unknown>): PaletteItem | string {
  const ask = String(given.ask ?? "").trim();
  return !ask ? "Say what you want from the page." : ask.length > WANT_MAX ? "Use fewer words." : getRow(r.url, ask, r.action);
}

// ---------------------------------------------------------------- the list

const NOT_KEPT = "It may hold a sign-in code. You can still open it.";
/** The rows for what is in the field, the likeliest first. A link alone shows two: opening it, and what this person does most with one. */
export function linkRows(ask: LinkAsk, actions: readonly ActionInfo[], now: number, usage?: UsageCounts): PaletteItem[] {
  const open: PaletteItem = { id: ADDRESS_ID, kind: "web", title: `Open ${shortAddress(ask.url)}`, sub: "In the Browser", icon: "globe", data: { url: ask.url } };
  const snooze = snoozeRows(ask.url, actions, now), watch = watchRows(ask.url, actions), want = wantRows(ask.url, actions);
  if (!ask.job) {
    const used = (it: PaletteItem) => usage?.get(`action:${(it.data as { action?: ActionInfo }).action?.id}`) ?? 0;
    const next = [...watch, ...snooze.slice(0, 1), ...want].sort((a, b) => used(b) - used(a)).slice(0, 1);
    return [open, ...(ask.amongWords ? next.map((r) => ({ ...r, sub: shortAddress(ask.url) })) : next)];
  }
  const id = { watch: WATCH_LINK, snooze: SNOOZE_LINK, get: GET_LINK }[ask.job], there = actions.some((a) => a.id === id), action = actionFor(id, ask.url, actions);
  if (!action) {
    const says = carriesSignIn(ask.url) ? NOT_KEPT : "It is too long. You can still open it.";
    return there ? [row("no", ask.job === "get" ? "Mini only opens this link" : "Mini does not keep this link", says, "info", { do: "say", url: ask.url, says }), open] : [open];
  }
  if (ask.job === "watch") return [watchRow(ask.url, readWatch(ask.rest), action), open];
  if (ask.job === "get") return [...(ask.rest ? [getRow(ask.url, ask.rest, action)] : want), open];
  if (!ask.rest) return [...snooze, open];
  const back = readUntil(ask.rest, now);
  return [!back || back.until > now + 365 * 86_400_000 || (back.repeat && !canRepeat(action)) ? pickRow(ask.url, action, "Mini could not read a time in what you typed") : snoozeRow(ask.url, "typed", back, action, now), open];
}

// ---------------------------------------------------------------- choosing a time

/** The rules a form offers. Several days of one's own are typed: "every monday and thursday 9am". */
const REPEATS: readonly { value: Exclude<RepeatKind, "days">; label: string }[] = [
  { value: "once", label: "Never" }, { value: "day", label: "Every day" }, { value: "weekday", label: "Every weekday (Mon to Fri)" }, { value: "week", label: "Every week on that day" }, { value: "month", label: "Every month on that day" },
];
export const pickForm = (now: number, action: ActionInfo): { fields: Field[]; values: FormValues } => {
  const p = defaultPick(now), repeats = canRepeat(action);
  return {
    fields: [
      { key: "day", label: "Day", type: "string", required: true, format: "mini-day" }, { key: "time", label: "Time", type: "string", required: true, format: "mini-time" },
      ...(repeats ? [{ key: "repeat", label: "Repeat", type: "enum", required: true, options: REPEATS.map((o) => ({ ...o })) } satisfies Field] : []),
    ],
    values: { day: p.date, time: p.time, ...(repeats ? { repeat: "once" } : {}) },
  };
};
/** The row for the time that was chosen, or one sentence for why it cannot be that one. */
export function rowFromPick(r: { url: string; action: ActionInfo }, given: Record<string, unknown>, now: number): PaletteItem | string {
  const kind = (canRepeat(r.action) && REPEATS.find((o) => o.value === given.repeat)?.value) || "once";
  const p = checkDraft({ date: String(given.day ?? ""), time: String(given.time ?? ""), kind, days: [] }, now);
  return p.ok ? snoozeRow(r.url, "picked", { until: p.until, ...(p.repeat ? { repeat: p.repeat } : {}) }, r.action, now) : p.line;
}
