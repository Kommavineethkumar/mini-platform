// Announcements, the pure part: what the portal answers (docs/PORTAL_API.md § Announcements), checked field by field, and the
// words and choices the screens share. No screen and no request here, so it is tested without a host.
import { bare, fmtDate, plural } from "./util";

export type AnnouncementState = "live" | "planned" | "held" | "down";

export interface Announcement {
  id: string; title: string; body: string;
  /** null: the whole organisation. */
  workspaceId: string | null; workspaceName: string | null;
  author: { id: string; name: string };
  state: AnnouncementState; guests: boolean;
  askConfirm: boolean; confirmBy: string | null; pinnedUntil: number | null;
  publishAt: number | null; publishedAt: number | null; createdAt: number;
  editedAt: number | null; editedBy: string | null; remindedAt: number | null;
  revision: number;
  /** Written for this person: an admin can open a workspace's announcement without being one of its people. */
  forMe: boolean; mine: boolean; seenAt: number | null; confirmedAt: number | null;
  toConfirm: boolean; askedAgain: boolean;
  /** May edit it, take it down and see who read it. */
  canManage: boolean;
  counts?: { audience: number; seen: number; confirmed: number };
  takenDownAt: number | null; takenDownBy: string | null;
}
export interface MayPost { org: boolean; workspaces: { id: string; name: string }[] }
export interface AnnouncementsHome { list: Announcement[]; waiting: number; mayPost: MayPost }
export interface AnnouncementsPage { list: Announcement[]; next: string | null; mayPost: MayPost }
export interface Reader { id: string; name: string; at: number | null }
export interface Readers { audience: number; seen: number; askConfirm: boolean; confirmed: Reader[]; waiting: Reader[]; remindFrom: number | null }

export const TITLE_MAX = 120, BODY_MAX = 10_000;
export const NOWHERE: MayPost = { org: false, workspaces: [] };

const rec = (v: unknown): Record<string, unknown> => (typeof v === "object" && v !== null && !Array.isArray(v) ? v as Record<string, unknown> : {});
const text = (v: unknown): string => (typeof v === "string" ? v : "");
const time = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const count = (v: unknown): number => Math.max(0, Math.floor(time(v) ?? 0));
const rows = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const STATES: readonly string[] = ["live", "planned", "held", "down"];

export function announcementOf(raw: unknown): Announcement | null {
  const r = rec(raw), id = text(r.id), title = text(r.title), state = text(r.state);
  if (!id || !title || !STATES.includes(state)) return null;
  const author = rec(r.author), c = r.counts ? rec(r.counts) : null;
  return {
    id, title, body: text(r.body), workspaceId: text(r.workspaceId) || null, workspaceName: text(r.workspaceName) || null,
    author: { id: text(author.id), name: text(author.name) || "Someone" }, state: state as AnnouncementState, guests: r.guests === true,
    askConfirm: r.askConfirm === true, confirmBy: text(r.confirmBy) || null, pinnedUntil: time(r.pinnedUntil),
    publishAt: time(r.publishAt), publishedAt: time(r.publishedAt), createdAt: time(r.createdAt) ?? 0,
    editedAt: time(r.editedAt), editedBy: text(r.editedBy) || null, remindedAt: time(r.remindedAt), revision: count(r.revision),
    forMe: r.forMe === true, mine: r.mine === true, seenAt: time(r.seenAt), confirmedAt: time(r.confirmedAt),
    toConfirm: r.toConfirm === true, askedAgain: r.askedAgain === true, canManage: r.canManage === true,
    ...(c ? { counts: { audience: count(c.audience), seen: count(c.seen), confirmed: count(c.confirmed) } } : {}),
    takenDownAt: time(r.takenDownAt), takenDownBy: text(r.takenDownBy) || null,
  };
}
export const mayPostOf = (raw: unknown): MayPost => {
  const r = rec(raw);
  return { org: r.org === true, workspaces: rows(r.workspaces).map(rec).filter((w) => text(w.id) && text(w.name)).map((w) => ({ id: text(w.id), name: text(w.name) })) };
};
const listOf = (raw: unknown): Announcement[] => rows(rec(raw).announcements).map(announcementOf).filter((a): a is Announcement => !!a);
export const homeOf = (raw: unknown): AnnouncementsHome => ({ list: listOf(raw), waiting: count(rec(raw).waiting), mayPost: mayPostOf(rec(raw).mayPost) });
export const pageOf = (raw: unknown): AnnouncementsPage => ({ list: listOf(raw), next: text(rec(raw).next) || null, mayPost: mayPostOf(rec(raw).mayPost) });
export function readersOf(raw: unknown): Readers {
  const r = rec(raw);
  const people = (v: unknown, at: string): Reader[] => rows(v).map(rec).filter((p) => text(p.userId)).map((p) => ({ id: text(p.userId), name: text(p.name) || "Someone", at: time(p[at]) }));
  return { audience: count(r.audience), seen: count(r.seen), askConfirm: r.askConfirm === true, confirmed: people(r.confirmed, "at"), waiting: people(r.waiting, "before"), remindFrom: time(r.remindFrom) };
}

// ---------------------------------------------------------------- where

export const mayPostAnywhere = (m: MayPost): boolean => m.org || m.workspaces.length > 0;
/** "Everyone in Acme", or the workspace's name. */
export const placeWords = (a: Pick<Announcement, "workspaceId" | "workspaceName">, orgName: string): string => (a.workspaceId ? a.workspaceName ?? "A workspace" : `Everyone in ${orgName}`);

// ---------------------------------------------------------------- days

const DAY = 86_400_000;
const two = (n: number) => String(n).padStart(2, "0");
/** `YYYY-MM-DD` on this device's calendar. */
export const dayOf = (at: number): string => { const d = new Date(at); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`; };
/** `YYYY-MM-DDTHH:MM`, what a date and time field holds. */
export const stampOf = (at: number): string => { const d = new Date(at); return `${dayOf(at)}T${two(d.getHours())}:${two(d.getMinutes())}`; };
export const fromStamp = (stamp: string): number | null => { const at = new Date(stamp).getTime(); return stamp && Number.isFinite(at) ? at : null; };
/** The end of a day here, which is when "until Friday" ends. */
export const endOfDay = (day: string): number | null => { const m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(day); return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 23, 59, 59).getTime() : null; };
const startOfDay = (at: number): number => new Date(at).setHours(0, 0, 0, 0);
const daysTo = (at: number, now: number): number => Math.round((startOfDay(at) - startOfDay(now)) / DAY);

/** "today", "tomorrow", "Friday", "Jan 3". */
export function dayWords(at: number, now: number): string {
  const n = daysTo(at, now), d = new Date(at);
  if (n === 0) return "today";
  if (n === 1) return "tomorrow";
  if (n === -1) return "yesterday";
  if (n > 1 && n < 7) return d.toLocaleDateString(undefined, { weekday: "long" });
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric", ...(d.getFullYear() === new Date(now).getFullYear() ? {} : { year: "numeric" }) });
}
const clock = (at: number) => new Date(at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
export const momentWords = (at: number, now: number): string => `${dayWords(at, now)} at ${clock(at)}`;

/** The day to confirm by, and whether it is past: "Confirm by Friday", "Was due yesterday". */
export function byWords(day: string | null, now: number): { text: string; late: boolean } | null {
  const at = day ? endOfDay(day) : null;
  if (at === null) return null;
  return at < now ? { text: `Was due ${dayWords(at, now)}`, late: true } : { text: `Confirm by ${dayWords(at, now)}`, late: false };
}

// ---------------------------------------------------------------- what a row says

/** The first words of the text without its Markdown marks, for a card; `cut` when there is more to read than it shows. */
export function excerpt(body: string, max = 280): { text: string; cut: boolean } {
  const plain = body
    .replace(/```[\s\S]*?(```|$)/g, " ")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^\s{0,3}(#{1,6}\s+|>\s?|[-*+]\s+|\d+[.)]\s+)/gm, "")
    .replace(/^\s*([-*_]\s*){3,}$/gm, "")
    .replace(/(\*\*|__|~~|`)/g, "")
    .replace(/(^|\W)[*_](\S(?:[^*_\n]*\S)?)[*_](?=\W|$)/g, "$1$2")
    .replace(/\s+/g, " ").trim();
  if (plain.length <= max) return { text: plain, cut: false };
  const head = plain.slice(0, max), at = head.lastIndexOf(" ");
  return { text: `${head.slice(0, at > max / 2 ? at : max).replace(/[\s,;:.]+$/, "")}…`, cut: true };
}
/** Whether a card shows everything there is, so that somebody can confirm it without opening it. Lists, tables, links and headings need the page. */
export const isWhole = (body: string, max = 280): boolean => !excerpt(body, max).cut && !/(^|\n)\s{0,3}(#|>|[-*+]\s|\d+[.)]\s|\||```)|\]\(|https?:\/\//.test(body);

export const isPinned = (a: Pick<Announcement, "pinnedUntil" | "state">, now: number): boolean => a.state === "live" && a.pinnedUntil !== null && a.pinnedUntil > now;
/** Not opened yet by somebody it is for. */
export const isNew = (a: Announcement): boolean => a.state === "live" && a.forMe && !a.mine && a.seenAt === null;

export const reachWords = (people: number, guests: number, withGuests: boolean): string =>
  people === 0 ? "Nobody else is there yet." : `Goes to ${plural(people, "person", "people")}.${guests && !withGuests ? ` ${plural(guests, "guest")} ${guests === 1 ? "is" : "are"} left out.` : ""}`;
/** "8 of 12 confirmed"; without a question, "Seen by 10 of 12". */
export function progressWords(a: Pick<Announcement, "askConfirm" | "counts">): string {
  const c = a.counts;
  if (!c) return "";
  if (!c.audience) return "Nobody to read it yet";
  return a.askConfirm ? (c.confirmed >= c.audience ? `All ${c.audience} confirmed` : `${c.confirmed} of ${c.audience} confirmed`) : `Seen by ${c.seen} of ${c.audience}`;
}
export const share = (part: number, whole: number): number => (whole > 0 ? Math.min(100, Math.round((part / whole) * 100)) : 0);

/** Pinned first, then by month, the newest first: "Pinned", "This month", "November 2026". */
export function byMonth(list: readonly Announcement[], now: number): { label: string; list: Announcement[] }[] {
  const out: { label: string; list: Announcement[] }[] = [];
  const put = (label: string, a: Announcement) => { const g = out.find((x) => x.label === label); if (g) g.list.push(a); else out.push({ label, list: [a] }); };
  for (const a of list) if (isPinned(a, now)) put("Pinned", a);
  const here = new Date(now);
  for (const a of list) {
    if (isPinned(a, now)) continue;
    const d = new Date(a.takenDownAt ?? a.publishedAt ?? a.publishAt ?? a.createdAt), same = d.getFullYear() === here.getFullYear() && d.getMonth() === here.getMonth();
    put(same ? "This month" : d.toLocaleDateString(undefined, { month: "long", year: "numeric" }), a);
  }
  return out;
}

// ---------------------------------------------------------------- writing one

export type PinFor = "none" | "1" | "7" | "14" | "day";
export interface Draft {
  title: string; body: string;
  /** "" is the whole organisation. */
  workspace: string;
  guests: boolean; askConfirm: boolean; confirmBy: string;
  pin: PinFor; pinDay: string;
  /** "" is now. */
  at: string;
}
export const emptyDraft = (may: MayPost): Draft => ({ title: "", body: "", workspace: may.org ? "" : may.workspaces[0]?.id ?? "", guests: false, askConfirm: false, confirmBy: "", pin: "none", pinDay: "", at: "" });
export const draftOf = (a: Announcement): Draft => ({
  title: a.title, body: a.body, workspace: a.workspaceId ?? "", guests: a.guests, askConfirm: a.askConfirm, confirmBy: a.confirmBy ?? "",
  pin: a.pinnedUntil ? "day" : "none", pinDay: a.pinnedUntil ? dayOf(a.pinnedUntil) : "", at: a.state === "planned" && a.publishAt ? stampOf(a.publishAt) : "",
});
export const isBlank = (d: Draft): boolean => !d.title.trim() && !d.body.trim();

/** A draft kept on this device, read back; what it cannot hold any more (a workspace that is gone) falls back to the first place there is. */
export function readDraft(raw: unknown, may: MayPost): Draft | null {
  const r = rec(raw), none = emptyDraft(may);
  const pin = text(r.pin) as PinFor, workspace = text(r.workspace);
  const d: Draft = {
    title: text(r.title).slice(0, TITLE_MAX), body: text(r.body).slice(0, BODY_MAX),
    workspace: (workspace === "" ? may.org : may.workspaces.some((w) => bare(w.id) === bare(workspace))) ? workspace : none.workspace,
    guests: r.guests === true, askConfirm: r.askConfirm === true, confirmBy: text(r.confirmBy),
    pin: ["none", "1", "7", "14", "day"].includes(pin) ? pin : "none", pinDay: text(r.pinDay), at: text(r.at),
  };
  return isBlank(d) ? null : d;
}

/** Until when a pin holds, from when the announcement goes out. */
export function pinUntil(d: Draft, from: number): number | null {
  if (d.pin === "none") return null;
  if (d.pin === "day") return endOfDay(d.pinDay);
  return endOfDay(dayOf(from + Number(d.pin) * DAY));
}

export type Problems = Partial<Record<"title" | "body" | "confirmBy" | "pinDay" | "at", string>>;
export function problemsOf(d: Draft, now: number, was?: Announcement): Problems {
  const out: Problems = {}, at = d.at ? fromStamp(d.at) : null;
  if (!d.title.trim()) out.title = "Add a title.";
  else if (d.title.trim().length > TITLE_MAX) out.title = `Use at most ${TITLE_MAX} characters.`;
  if (d.body.trim().length > BODY_MAX) out.body = `Use at most ${BODY_MAX.toLocaleString()} characters.`;
  if (d.at && at === null) out.at = "Pick a day and a time.";
  else if (at !== null && at <= now) out.at = "Pick a time that is still to come.";
  const from = at ?? now;
  if (d.askConfirm && d.confirmBy && (endOfDay(d.confirmBy) ?? 0) < from && d.confirmBy !== was?.confirmBy) out.confirmBy = "Pick a day after it is posted.";
  if (d.pin === "day") {
    const until = endOfDay(d.pinDay);
    if (until === null) out.pinDay = "Pick a day.";
    else if (until <= from && !(was?.pinnedUntil && dayOf(was.pinnedUntil) === d.pinDay)) out.pinDay = "Pick a day after it is posted.";
  }
  return out;
}

export interface NewAnnouncement { title: string; body: string; workspaceId?: string; guests: boolean; askConfirm: boolean; confirmBy?: string; pinnedUntil?: number; publishAt?: number; clientKey: string }
export function toCreate(d: Draft, clientKey: string, now: number): NewAnnouncement {
  const publishAt = d.at ? fromStamp(d.at) : null, until = pinUntil(d, publishAt ?? now);
  return {
    title: d.title.trim(), body: d.body.trim(), guests: d.guests, askConfirm: d.askConfirm, clientKey,
    ...(d.workspace ? { workspaceId: d.workspace } : {}), ...(d.askConfirm && d.confirmBy ? { confirmBy: d.confirmBy } : {}),
    ...(until !== null ? { pinnedUntil: until } : {}), ...(publishAt !== null ? { publishAt } : {}),
  };
}
export interface Change { revision: number; title?: string; body?: string; guests?: boolean; askConfirm?: boolean; confirmBy?: string | null; pinnedUntil?: number | null; publishAt?: number; publishNow?: boolean; askAgain?: boolean }
/** Only what is different, so that saving a corrected word does not send the rest again. Null: nothing is. */
export function toChange(a: Announcement, d: Draft, o: { askAgain: boolean; now: number }): Change | null {
  const c: Change = { revision: a.revision }, was = draftOf(a);
  if (d.title.trim() !== a.title) c.title = d.title.trim();
  if (d.body.trim() !== a.body) c.body = d.body.trim();
  if (d.guests !== a.guests) c.guests = d.guests;
  if (d.askConfirm !== a.askConfirm) c.askConfirm = d.askConfirm;
  const by = d.askConfirm && d.confirmBy ? d.confirmBy : null;
  if (by !== a.confirmBy) c.confirmBy = by;
  const at = d.at ? fromStamp(d.at) : null;
  if (a.state !== "live") { if (!at) c.publishNow = true; else if (d.at !== was.at) c.publishAt = at; }
  if (d.pin !== was.pin || d.pinDay !== was.pinDay) c.pinnedUntil = pinUntil(d, at ?? o.now);
  if (o.askAgain && a.state === "live" && d.askConfirm) c.askAgain = true;
  return Object.keys(c).length > 1 ? c : null;
}

/** The names under a list, for a message or a sheet: one to a line. */
export const readersCsvRows = (r: Readers): [string, string, string][] => [
  ...r.confirmed.map((p): [string, string, string] => [p.name, "Confirmed", p.at ? new Date(p.at).toISOString() : ""]),
  ...r.waiting.map((p): [string, string, string] => [p.name, "Not yet", ""]),
];
export const fileName = (title: string): string => `${title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "announcement"}-readers.csv`;
export const postedWords = (a: Announcement): string => fmtDate(a.publishedAt);
