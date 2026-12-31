// The versions of an app that left Builder, beside the one being worked on (docs/design/builder-updates.md). Publishing sends a copy,
// so people go on using it while the app is changed here; this says which one they have, what is new since, what they would lose, and
// puts an earlier one back. Each entry of `Draft.sent` names what it was made of, so it does not depend on the chat's history: a turn
// can be undone and written over, and the version people use is still here. Pure apart from hashing. No DOM, no Preact.
import { changeLines, summaryOf } from "./app/changes";
import { commit, keepSource, numberAt, reviveHeader, reviveNamed, snapshotSha, withApp } from "./app/history";
import { type Loss, lossesBetween } from "./app/keeps";
import { MAX_NEWS, newsStart, type Note, reviveNotes } from "./app/news";
import { lookOf, namingOf, sentTurn, withNaming } from "./naming";
import { onOneLine, splitPointed } from "./point";
import type { AppDraft, Draft, SentTo, SentVersion } from "./types";

/** Sent versions kept with a draft. */
export const MAX_SENT = 8;

const TO: ReadonlySet<unknown> = new Set<SentTo>(["mini", "shared", "file", "asked"]);
const reviveOne = (raw: unknown): SentVersion | undefined => {
  if (!raw || typeof raw !== "object") return undefined;
  const v = raw as Record<string, unknown>;
  if (typeof v.version !== "string" || typeof v.turn !== "string") return undefined;
  const header = reviveHeader(v.header), naming = reviveNamed(v.naming), news = reviveNotes(v.news);
  const out = Array.isArray(v.out) ? [...new Set(v.out.filter((x): x is SentTo => TO.has(x)))] : [];
  return {
    version: v.version, turn: v.turn,
    ...(typeof v.key === "string" ? { key: v.key } : {}), ...(typeof v.look === "string" ? { look: v.look } : {}),
    ...(typeof v.at === "number" && Number.isFinite(v.at) ? { at: v.at } : {}), ...(typeof v.sha === "string" ? { sha: v.sha } : {}),
    ...(header ? { header } : {}), ...(naming ? { naming } : {}), ...(out.length ? { out } : {}), ...(news ? { news } : {}),
  };
};
/** The sent versions of a stored draft. Drafts kept before there could be several hold one. */
export const reviveSent = (raw: unknown): SentVersion[] =>
  (Array.isArray(raw) ? raw : [raw]).flatMap((v) => reviveOne(v) ?? []).slice(0, MAX_SENT);

/** `entry` in front, and the list back in its size: a version nobody is known to have goes before one that went out. */
export function withSent(list: readonly SentVersion[] | undefined, entry: SentVersion): SentVersion[] {
  const all = [entry, ...(list ?? []).filter((x) => x.version !== entry.version)];
  while (all.length > MAX_SENT) {
    let at = all.length - 1;
    for (let i = all.length - 1; i > 0; i -= 1) if (!all[i]?.out) { at = i; break; }
    all.splice(at, 1);
  }
  return all;
}

/** The entry for a package made from `d` (its id and version are the package's) as turn `turn` of its app. */
export async function sentEntry(d: Draft, turn: string, key?: string, at = Date.now()): Promise<SentVersion> {
  return { version: d.version, turn, ...(key ? { key } : {}), look: lookOf(d), at, ...(d.app ? { sha: await snapshotSha(d.app.html), header: d.app.header } : {}), naming: namingOf(d) };
}

/** `now` with what was published from `sent` kept: the id, the version, the list, and the page the newest one was made of. */
export function keptAfter(now: Draft, sent: Draft): Draft {
  const next: Draft = { ...now, id: sent.id, version: sent.version, ...(sent.sent ? { sent: sent.sent } : {}) };
  const newest = sent.sent?.[0];
  if (!next.app || !sent.app || !newest?.sha || newest.version !== sent.version) return next;
  return { ...next, app: keepSource(next.app, (sent.sent ?? []).flatMap((x) => x.sha ?? []), sent.app.html) };
}

/** The draft with version `version` known to have gone to `to`. The same draft when that changes nothing. */
export function markedOut(d: Draft, version: string, to: SentTo): Draft {
  const entry = d.sent?.find((x) => x.version === version);
  if (!entry || entry.out?.includes(to)) return d;
  return { ...d, sent: (d.sent ?? []).map((x) => (x === entry ? { ...x, out: [...(x.out ?? []), to] } : x)) };
}

const pageOf = (app: AppDraft, entry: SentVersion): string | undefined =>
  app.snapshots[entry.sha ?? app.turns.find((t) => t.id === entry.turn)?.sha ?? ""];

/** The page of the version people have, or may have: one was made to give out, and Mini has not said yet where it went. */
export const livePage = (d: Draft): string | undefined => { const live = liveVersion(d) ?? d.sent?.[0]; return d.app && live ? pageOf(d.app, live) : undefined; };
/** Someone has it: an admin who was only asked does not count. */
const wentOut = (x: SentVersion): boolean => x.out?.some((to) => to !== "asked") ?? false;
/** Its package left Builder for other people, or waits with their admin: what this version holds can no longer change. */
export const isGiven = (x: SentVersion): boolean => x.out?.some((to) => to !== "mini") ?? false;
/** Other people use this app: it was shared with them. One that was only added to this Mini, saved as a file or asked of an admin is not known to have a team. */
export const peopleUse = (d: Pick<Draft, "sent">): boolean => d.sent?.some((x) => x.out?.includes("shared")) ?? false;
/** The version other people were last given. */
export const givenVersion = (d: Pick<Draft, "sent">): SentVersion | undefined => d.sent?.find(isGiven);

/** The version people have: the newest that went out, or the one Mini says it has (`inMini`) when that is newer or nothing is known. */
export function liveVersion(d: Pick<Draft, "sent">, inMini?: string): SentVersion | undefined {
  return d.sent?.find((x) => wentOut(x) || x.version === inMini);
}

/** Whether `entry` is the app as it is on screen. */
export function isOnScreen(d: Draft, entry: SentVersion): boolean {
  const app = d.app;
  if (!app) return false;
  const same = entry.sha ? entry.sha === app.turns[app.head]?.sha : sentTurn(d, entry.version) === app.head;
  return same && (entry.look === undefined || entry.look === lookOf(d));
}

const DAY = { day: "numeric", month: "short" } as const;
/** What a sent version is called: the chat's number for it, or the day it was sent once the chat no longer has it. */
export function sentName(d: Pick<Draft, "app" | "sent">, entry: SentVersion): string {
  const i = sentTurn(d, entry.version);
  if (i >= 0 && d.app) return `Version ${numberAt(d.app, i)}`;
  return entry.at ? `The version of ${new Date(entry.at).toLocaleDateString(undefined, DAY)}` : "An earlier version";
}
const lowerFirst = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

/** One quiet line beside the version on screen, once people have another one: "version 3 is published". */
export function liveLine(d: Draft): string | undefined {
  const live = liveVersion(d);
  return live && !isOnScreen(d, live) ? `${lowerFirst(sentName(d, live))} is published` : undefined;
}

export interface Since {
  /** `new`: people do not have these yet. `back`: an earlier version is on screen, and these go away for them. */
  way: "new" | "back";
  lines: string[];
  /** How many more there are. */
  more: number;
}
const SHOWN = 3;
const LINE = 90;
const short = (ask: string) => { const s = onOneLine(splitPointed(ask).said); return s.length > LINE ? `${s.slice(0, LINE - 1).trimEnd()}…` : s; };

/** What is different on screen from the version people have, in the person's own words where the chat still has them. Null when nothing is. */
export function sinceLive(d: Draft, live: SentVersion): Since | null {
  const app = d.app;
  if (!app || isOnScreen(d, live)) return null;
  const at = sentTurn(d, live.version);
  const cut = (way: Since["way"], all: string[]): Since => ({ way, lines: all.slice(0, SHOWN), more: Math.max(0, all.length - SHOWN) });
  if (at >= 0 && at !== app.head) {
    const turns = at < app.head ? app.turns.slice(at + 1, app.head + 1) : app.turns.slice(app.head + 1, at + 1);
    const asks = turns.filter((t) => t.sha !== t.parent || t.naming).map((t) => short(t.ask)).filter(Boolean).reverse();
    if (asks.length > 0) return cut(at < app.head ? "new" : "back", asks);
  }
  const before = pageOf(app, live);
  return before === undefined || before === app.html ? null : cut("new", changeLines(summaryOf(before, app.html)));
}

/** What people would stop seeing if the app on screen took the place of the version they have. */
export function lossesIn(d: Draft, live: SentVersion | undefined): Loss[] {
  const before = d.app && live ? pageOf(d.app, live) : undefined;
  return d.app && before !== undefined ? lossesBetween(before, d.app.html) : [];
}

/** The notes of the version the one on screen was made from. After going back to an earlier one, those of what was taken out are not among them. */
function notesBefore(d: Draft, app: AppDraft, theirs: SentVersion): readonly Note[] {
  for (let i = app.head; i >= 0; i -= 1) {
    const from = d.sent?.find((x) => isGiven(x) && x.sha !== undefined && x.sha === app.turns[i]?.sha);
    if (from) return from.news ?? [];
  }
  return theirs.news ?? [];
}

/** What was said of each change since `theirs` before it was made (core/app/sayFirst.ts), as one note. "" when one of them has no such words: it would be left out. */
function saidSince(d: Draft, app: AppDraft, theirs: SentVersion): string {
  const at = sentTurn(d, theirs.version);
  if (at < 0 || at >= app.head) return "";
  const turns = app.turns.slice(at + 1, app.head + 1).filter((t) => t.sha !== t.parent);
  if (turns.length === 0 || turns.some((t) => !t.said?.people.length)) return "";
  let text = "";
  for (const line of new Set(turns.flatMap((t) => t.said?.people ?? []))) if (text.length + line.length < MAX_NEWS) text += `${text ? " " : ""}${line}`;
  return text;
}

/**
 * What to ask before the app on screen goes to people who have `theirs`: what is new in it. `text` is what was written for this
 * version already, or a first go at it; `asked` is what the maker asked Builder for since. Null when they have this one.
 */
export function newsToTell(d: Draft, theirs: SentVersion | undefined): { text: string; asked: string[]; before: readonly Note[] } | null {
  const app = d.app;
  if (!app || !theirs || isOnScreen(d, theirs)) return null;
  // Written since: an earlier version that is on screen again has words people read when it was new.
  const mine = d.sent?.slice(0, d.sent.indexOf(theirs)).find((x) => x.news && isOnScreen(d, x));
  const had = pageOf(app, theirs), since = sinceLive(d, theirs);
  const text = mine ? mine.news?.find((n) => n.version === mine.version)?.text ?? "" : saidSince(d, app, theirs) || (had === undefined ? "" : newsStart(had, app.html));
  return { text, asked: since?.way === "new" && sentTurn(d, theirs.version) >= 0 ? since.lines : [], before: notesBefore(d, app, theirs) };
}

export interface Earlier { entry: SentVersion; name: string; onScreen: boolean }
/** The versions that went out, newest first, that can be put on screen again. */
export function earlierVersions(d: Draft, inMini?: string): Earlier[] {
  const app = d.app;
  if (!app) return [];
  return (d.sent ?? []).filter((x) => (wentOut(x) || x.version === inMini) && pageOf(app, x) !== undefined)
    .map((entry) => ({ entry, name: sentName(d, entry), onScreen: isOnScreen(d, entry) }));
}

/** What the chat says under it, so it is clear that nothing was thrown away. */
export const PUT_BACK_SAY = "It's on screen again. What came after it is still in this chat, and Undo brings it back. Publish to give it to people.";

/**
 * The draft with a published version on screen again, as a step of its own: the changes made since stay in the chat, and Undo
 * returns to them. The same draft when that version is no longer kept, or is on screen already.
 */
export async function putBack(d: Draft, version: string): Promise<Draft> {
  const entry = d.sent?.find((x) => x.version === version);
  const html = d.app && entry ? pageOf(d.app, entry) : undefined;
  if (!d.app || !entry || html === undefined || isOnScreen(d, entry)) return d;
  const to = entry.naming ?? namingOf(d);
  const next = withNaming(d, to);
  const header = entry.header ?? d.app.turns.find((t) => t.id === entry.turn)?.header;
  const app = await commit(d.app, {
    html, ...(header ? { header } : {}), ask: `Go back to ${lowerFirst(sentName(d, entry))}`, say: PUT_BACK_SAY, status: "done",
    ...(lookOf(next) !== lookOf(d) ? { naming: { from: namingOf(d), to: namingOf(next) } } : {}),
  });
  return withApp(next, app);
}
