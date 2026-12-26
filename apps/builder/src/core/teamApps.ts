// Apps shown to the team while they are still being made (docs/design/builder-team-apps.md): in the workspace or project that Builder
// is open in, a person shows a version of an app, teammates try it and say what they think, and the maker answers in the app. Nothing
// goes there until its maker presses Show.
//
// Two kinds of room. `team-apps` holds a small card for each app shown, the comments on it and what its maker has done about them. The
// app's page can be larger than one entry of a room, so each app has a room of its own with the page in pieces; the card says how many
// there are and what they add up to, so a half-written page is never shown. The apps that someone asks for are there too (teamAsks.ts).
//
// Everything read here was written by someone else: each entry is checked, one that is not under its writer's own name is left out,
// and a page only ever runs in Builder's sealed preview.
import type { CollabRoom, CollabRoomOptions, MiniCollab } from "@mini/sdk";
import type { CollabEntry } from "@mini/types";
import { type AppMark, reviveMark } from "./appIcon";
import type { AppHeader } from "./app/format";
import { MAX_SOURCE_BYTES, reviveHeader, snapshotSha } from "./app/history";
import { sanitize } from "./app/sanitize";
import { readIcon } from "@mini/draw";
import { readRule, type TeamRules, teamRules } from "./teamRules";
import { type AskValue, type MakeValue, readAskEntry, type TeamAsks, teamAsks, type WantValue } from "./teamAsks";
import { readBase, type TeamBase } from "./teamBase";
import { type HandValue, readHandEntry, type TakeValue, type TeamHands, teamHands } from "./teamHand";
import { type PickValue, readPick, type TeamPicks, type TeamVersion, teamPicks } from "./teamPicks";
import { dropTry, openTeamTry, type TeamTry } from "./teamTry";
import { readWork, type TeamWork, type TeamWorks, teamWorks, type WorkValue } from "./teamWork";
import { readWords, type TeamWords, wordsAsk } from "./teamWords";
import { isRecord, line, newId, ownerOf, readPart, type TeamPart, words } from "./teamText";

export const APPS_ROOM = "team-apps";
/** The most that a comment and a question to the team may say, in characters. */
export const MAX_COMMENT = 600;
export const MAX_QUESTION = 160;
export const MAX_CHANGED = 300;
/** At most four bytes for each character this side of the entry limit, once written as JSON inside JSON. */
const PIECE_CHARS = 20_000;
const MAX_PIECES = 24;
const ENTRY_MOST = 64 * 1024;
/** How long a page may take to arrive before the person is told that it did not. */
const PAGE_WAIT_MS = 12_000;

/** An app a person shows to the team. */
export interface TeamApp {
  key: string;
  name: string;
  about: string;
  /** Who shows it, as they were called then; "You" for the person's own. */
  by: string;
  /** The person's own name, where `by` says "You": their picture has its letter and colour, as everyone else sees it. */
  face?: string;
  mine: boolean;
  /** When this version was shown. */
  at: number;
  /** The version shown: its number in the maker's Builder, and the sha of its page. */
  number: number;
  version: string;
  /** What the maker asked the team; for a suggested version, what they say they changed. */
  question: string;
  /** What the maker says is new in this version, for those who saw the one before. */
  changed?: string;
  /** This is a version that someone suggests for another app shown here, made from a copy of it. */
  of?: TeamBase;
  /** The maker of that app has used exactly this version: when, and as which version of theirs. `both`: together with changes of their own. */
  used?: { at: number; number: number; version: string; both?: true };
  /** Another version of the same app that stands beside this one, for the team to say which they prefer (core/teamPicks.ts). */
  other?: TeamVersion;
  mark?: AppMark;
  /** Kept on this device until there is a connection. */
  waiting?: true;
}
/** The part of the app that a comment is about: its words ("Button: Add habit") and its place in the page. */
export type { TeamPart };
export interface TeamComment {
  id: string;
  app: string;
  text: string;
  by: string;
  face?: string;
  mine: boolean;
  at: number;
  /** The version that the comment was written on. */
  number: number;
  version: string;
  part?: TeamPart;
  /** The words that it asks for in the place of the part's own; `text` says the same. */
  words?: TeamWords;
  /** The comment that this one answers. */
  to?: string;
  /** Said about the app that this one carries on from, by whoever made that: the version is one of theirs. */
  from?: string;
  /** The maker has dealt with it. */
  done: boolean;
  /** The version that it was done in, when the maker said so. */
  doneIn?: number;
  /** The teammate who does what it asks for, while it is open (core/teamWork.ts). */
  work?: TeamWork;
  waiting?: true;
}
/** Whether a teammate thinks that a version is good as it is. Each person has one answer for each app: a new one takes its place. */
export interface TeamAnswer { by: string; mine: boolean; at: number; good: boolean; number: number; version: string }
/** What the team gets: the page and the header it was made with, never the chat, the versions or anything kept in the app. */
export interface TeamPage { header: AppHeader; html: string }
/** An app on its way to the team. */
export interface Showing { projectId: string; name: string; about: string; number: number; mark?: AppMark; question?: string; changed?: string; of?: TeamBase; page: TeamPage; other?: { number: number; page: TeamPage } }

export interface TeamApps extends TeamAsks, TeamPicks, TeamHands, TeamRules, TeamWorks {
  /** The workspace or project, by its name. */
  name: string;
  canWrite(): boolean;
  /** The list has been read from the team at least once, or from what this device kept of it. */
  ready(): boolean;
  /** Every app shown, newest first. */
  list(): TeamApp[];
  /** The name an app made here is shown under. */
  keyOf(projectId: string): string;
  show(app: Showing): Promise<void>;
  /** Stop showing: the page, the card and the comments on it go. */
  takeBack(key: string): Promise<void>;
  /** The page of an app, or of the other one of the two versions that the team was asked about. */
  page(app: Pick<TeamApp, "key">, other?: boolean): Promise<TeamPage>;
  /** What was said about one app, oldest first; for one that carries on from another, also what was still open there. */
  comments(key: string): TeamComment[];
  say(app: Pick<TeamApp, "key" | "number" | "version">, text: string, part?: TeamPart): Promise<void>;
  /** Suggest other words for a part. */
  sayWords(app: Pick<TeamApp, "key" | "number" | "version">, w: TeamWords, part: TeamPart): Promise<void>;
  /** Answer a comment on an app. An answer to an answer stands under the same comment. */
  reply(app: Pick<TeamApp, "key" | "number" | "version">, to: TeamComment, text: string): Promise<void>;
  /** Take back what one said. Answers with the way to put it back, as the same comment, so that the answers to it stand under it again. */
  unsay(id: string): Promise<(() => Promise<void>) | undefined>;
  /** The maker has dealt with a comment, or has not after all. */
  setDone(id: string, done: boolean, number?: number): Promise<void>;
  /** What each teammate thinks of an app, oldest first. */
  answers(key: string): TeamAnswer[];
  /** Say that this version looks good or needs changes; null takes the answer back. */
  answer(app: Pick<TeamApp, "key" | "number" | "version">, good: boolean | null): Promise<void>;
  /** The versions that teammates suggest for an app, newest first. */
  suggested(key: string): TeamApp[];
  /** The maker has put a suggested version into their app, as version `number`. */
  setUsed(suggestion: Pick<TeamApp, "key" | "version">, number: number, both?: boolean): Promise<void>;
  /** The maker went back to before that version: it is there to try and use again. */
  dropUsed(suggestion: Pick<TeamApp, "key" | "of">): Promise<void>;
  /** What people who try an app together add to it (teamTry.ts). */
  together(key: string): Promise<TeamTry>;
  onChange(f: () => void): () => void;
  close(): void;
}

interface SentPage extends TeamVersion { sum: string; pieces: number }
interface CardValue extends SentPage { v: 1; name: string; about: string; by: string; other?: SentPage; question?: string; changed?: string; mark?: AppMark; of?: TeamBase }
interface CommentValue { v: 1; app: string; text: string; by: string; number: number; version: string; part?: TeamPart; words?: TeamWords; to?: string }
interface DoneValue { v: 1; app: string; number?: number }
interface AnswerValue { v: 1; app: string; good: boolean; by: string; number: number; version: string }
interface UsedValue { v: 1; app: string; number: number; version: string; both?: true }
type Value = CardValue | CommentValue | DoneValue | AnswerValue | UsedValue | AskValue | WantValue | MakeValue | PickValue | HandValue | TakeValue | WorkValue;
interface Piece { v: 1; t: string }

const SHA = /^[0-9a-f]{64}$/;
const COMMENT_ID = /^say~[a-z0-9]{1,40}~[^~]{1,80}$/;
const slug = (projectId: string): string => projectId.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48) || "app";
const pageRoom = (key: string): string => `team-app-${slug(key.split("~")[1] ?? "")}`;

const readNumber = (raw: unknown): number => (typeof raw === "number" && Number.isInteger(raw) && raw > 0 && raw < 100_000 ? raw : 1);

/** Which page a card means: its version, and what its pieces add up to. */
function readSent(raw: unknown): SentPage | undefined {
  if (!isRecord(raw)) return undefined;
  const { number, version, sum, pieces } = raw;
  if (typeof version !== "string" || !SHA.test(version) || typeof sum !== "string" || !SHA.test(sum)) return undefined;
  if (typeof pieces !== "number" || !Number.isInteger(pieces) || pieces < 1 || pieces > MAX_PIECES) return undefined;
  return { number: readNumber(number), version, sum, pieces };
}
function readCard(raw: unknown): CardValue | undefined {
  const sent = isRecord(raw) && raw.v === 1 ? readSent(raw) : undefined;
  if (!sent || !isRecord(raw)) return undefined;
  // A version that someone suggests is one: the two to choose from are the maker's own.
  const second = raw.of === undefined ? readSent(raw.other) : undefined, other = second?.version === sent.version ? undefined : second;
  const mark = readMark(raw.mark), question = line(raw.question, MAX_QUESTION), changed = line(raw.changed, MAX_CHANGED), of = readBase(raw.of);
  return {
    v: 1, name: line(raw.name, 80) || "Untitled app", about: line(raw.about, 200), by: line(raw.by, 60), ...sent, ...(other ? { other } : {}),
    ...(question ? { question } : {}), ...(changed ? { changed } : {}), ...(mark ? { mark } : {}), ...(of ? { of } : {}),
  };
}
/** An app's icon as a teammate sent it: a symbol on a colour, or a drawing made of the plain shapes that Builder allows. */
function readMark(raw: unknown): AppMark | undefined {
  const mark = reviveMark(raw), drawn = mark && isRecord(raw) && raw.drawn !== undefined ? readIcon(raw.drawn) : undefined;
  return mark && { ...mark, ...(drawn?.ok ? { drawn: drawn.art } : {}) };
}
function readComment(raw: unknown): CommentValue | undefined {
  if (!isRecord(raw) || raw.v !== 1 || typeof raw.app !== "string" || typeof raw.version !== "string" || !SHA.test(raw.version)) return undefined;
  const text = words(raw.text, MAX_COMMENT), part = readPart(raw.part), to = typeof raw.to === "string" && COMMENT_ID.test(raw.to) ? raw.to : undefined;
  // Only what the maker would put in is shown: words beside a text of its own are not believed to be the same.
  const other = part && !to ? readWords(raw.words) : undefined;
  return text ? { v: 1, app: raw.app, text: other ? wordsAsk(other) : text, ...(other ? { words: other } : {}), by: line(raw.by, 60), number: readNumber(raw.number), version: raw.version, ...(part ? { part } : {}), ...(to ? { to } : {}) } : undefined;
}
const readDone = (raw: unknown): DoneValue | undefined => (isRecord(raw) && raw.v === 1 && typeof raw.app === "string" ? { v: 1, app: raw.app, ...(raw.number === undefined ? {} : { number: readNumber(raw.number) }) } : undefined);
const readAnswer = (raw: unknown): AnswerValue | undefined =>
  isRecord(raw) && raw.v === 1 && typeof raw.app === "string" && typeof raw.good === "boolean" && typeof raw.version === "string" && SHA.test(raw.version)
    ? { v: 1, app: raw.app, good: raw.good, by: line(raw.by, 60), number: readNumber(raw.number), version: raw.version } : undefined;
const readUsed = (raw: unknown): UsedValue | undefined =>
  isRecord(raw) && raw.v === 1 && typeof raw.app === "string" && typeof raw.version === "string" && SHA.test(raw.version) ? { v: 1, app: raw.app, number: readNumber(raw.number), version: raw.version, ...(raw.both === true ? { both: true as const } : {}) } : undefined;
const readAny = (id: string, raw: unknown): Value | undefined =>
  id.startsWith("app~") ? readCard(raw) : id.startsWith("say~") ? readComment(raw) : id.startsWith("done~") ? readDone(raw) : id.startsWith("answer~") ? readAnswer(raw) : id.startsWith("used~") ? readUsed(raw) : id.startsWith("hand~") || id.startsWith("take~") ? readHandEntry(id, raw) : id.startsWith("pick~") ? readPick(raw) : id.startsWith("rule~") ? readRule(raw) : id.startsWith("work~") ? readWork(raw) : readAskEntry(id, raw);

/** The page as it travels, in pieces small enough for one entry each. No piece ends in the middle of a character: a half one cannot be stored. */
export function pagePieces(page: TeamPage): string[] {
  const text = JSON.stringify({ v: 1, header: page.header, html: page.html });
  const out: string[] = [];
  for (let i = 0; i < text.length;) {
    let end = Math.min(text.length, i + PIECE_CHARS);
    if (end < text.length && /[\uD800-\uDBFF]/.test(text.charAt(end - 1))) end -= 1;
    out.push(text.slice(i, end));
    i = end;
  }
  return out;
}
/** A page from its pieces, cleaned the way Builder cleans every page before it is shown; undefined when it is not one. */
export function readPage(text: string): TeamPage | undefined {
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { return undefined; }
  if (!isRecord(raw) || raw.v !== 1 || typeof raw.html !== "string" || !raw.html.trim()) return undefined;
  if (new TextEncoder().encode(raw.html).length > MAX_SOURCE_BYTES) return undefined;
  const header = reviveHeader(raw.header);
  return header ? { header, html: sanitize(raw.html).html } : undefined;
}

/** A version on its way: its pieces, and what they add up to. */
async function sent({ number, page }: { number: number; page: TeamPage }): Promise<Omit<SentPage, "pieces"> & { pieces: string[] }> {
  const pieces = pagePieces(page);
  if (pieces.length > MAX_PIECES) throw new Error("This app is too big to show to your team.");
  return { number, version: await snapshotSha(page.html), sum: await snapshotSha(pieces.join("")), pieces };
}

type Collab = Pick<MiniCollab, "scope" | "room">;

/** The apps shown to the team that this Builder is open in, or null in a person's own copy. */
export async function openTeamApps(collab: Collab): Promise<TeamApps | null> {
  const scope = collab.scope(), me = scope.self?.id;
  if (scope.kind === "personal" || !me) return null;
  const called = line(scope.self?.name, 60) || "A teammate";
  const options: CollabRoomOptions<Value> = { scope: "team", presenceMs: 0, maxEntryBytes: ENTRY_MOST, validate: (id, v) => (readAny(id, v) ? null : "not something a team's app has") };
  const room = await collab.room<Value, never>(APPS_ROOM, options);
  const openPage = (key: string) => collab.room<Piece, never>(pageRoom(key), {
    scope: "team", presenceMs: 0, maxEntryBytes: ENTRY_MOST, validate: (_id, v) => (isRecord(v) && v.v === 1 && typeof v.t === "string" ? null : "not a piece of a page"),
  });
  /** An entry's own value, when it is under the name of the person who wrote it. */
  const who = (e: CollabEntry<Value>, by: string): Pick<TeamComment, "by" | "face" | "mine"> => (e.by === me ? { by: "You", ...(by ? { face: by } : {}), mine: true } : { by: by || "A teammate", mine: false });
  const own = <T extends Value>(e: CollabEntry<Value> | undefined, read: (raw: unknown) => T | undefined): T | undefined => (e && ownerOf(e.id) === e.by ? read(e.value) : undefined);
  const cards = () => room.entries().filter((e) => e.id.startsWith("app~"));
  const card = (key: string) => (key.startsWith("app~") ? own(room.get(key), readCard) : undefined);
  const doneId = (id: string, app: string) => `done~${id}~${ownerOf(app)}`;
  const answerId = (app: string) => `answer~${app}~${me}`;
  const run = async (work: () => Promise<unknown>) => { try { await work(); } catch (e) { throw said(e); } };
  const keyOf = (projectId: string) => `app~${slug(projectId)}~${me}`;

  const write = async (app: Pick<TeamApp, "key" | "number" | "version">, text: string, about: Pick<CommentValue, "part" | "to" | "words">) => {
    const value: CommentValue = { v: 1, app: app.key, text: words(text, MAX_COMMENT), by: called, number: app.number, version: app.version, ...about };
    if (!value.text) return;
    await run(() => room.update(`say~${newId()}~${me}`, value));
  };
  const usedId = (key: string, of: TeamBase) => `used~${key}~${ownerOf(of.app)}`;
  const list = () => cards().flatMap((e): TeamApp[] => {
    const c = own(e, readCard);
    if (!c) return [];
    // Someone suggests a version for another person's app, never for their own.
    const of = c.of && ownerOf(c.of.app) !== e.by ? c.of : undefined;
    const entry = of && room.get(usedId(e.id, of)), took = own(entry, readUsed);
    const used = entry && took?.app === e.id && took.version === c.version ? { at: entry.at, number: took.number, version: took.version, ...(took.both ? { both: true as const } : {}) } : undefined;
    return [{
      key: e.id, name: c.name, about: c.about, ...who(e, c.by), at: e.at, number: c.number, version: c.version,
      question: c.question ?? "", ...(c.changed ? { changed: c.changed } : {}), ...(c.other ? { other: { number: c.other.number, version: c.other.version } } : {}), ...(of ? { of } : {}), ...(used ? { used } : {}), ...(c.mark ? { mark: c.mark } : {}), ...(e.pending ? { waiting: true as const } : {}),
    }];
  }).sort((a, b) => b.at - a.at || a.name.localeCompare(b.name));

  /** What was said about one app itself, as its maker has ticked it off. */
  const commentsOf = (key: string): TeamComment[] => {
    const maker = ownerOf(key);
    return room.entries().flatMap((e): TeamComment[] => {
      const c = e.id.startsWith("say~") ? own(e, readComment) : undefined;
      if (!c || c.app !== key) return [];
      return [{
        id: e.id, app: key, text: c.text, ...who(e, c.by), at: e.at, number: c.number, version: c.version,
        ...(c.part ? { part: c.part } : {}), ...(c.words ? { words: c.words } : {}), ...(c.to ? { to: c.to } : {}), ...ticked(e.id, key, maker), ...(e.pending ? { waiting: true as const } : {}),
      }];
    });
  };
  const ticked = (id: string, key: string, maker: string): Pick<TeamComment, "done" | "doneIn"> => {
    const tick = room.get(doneId(id, key)), done = tick?.by === maker ? readDone(tick.value) : undefined;
    return { done: Boolean(done), ...(done?.number ? { doneIn: done.number } : {}) };
  };
  /** With what was open about the apps that this one carries on from, which its maker now ticks off. Two apps can't carry on from each other: a loop ends. */
  const allComments = (key: string, been: readonly string[] = []): TeamComment[] => {
    const before = hands.handedFrom(key);
    if (!before || been.includes(before.key)) return commentsOf(key);
    const old = allComments(before.key, [...been, key]), open = new Set(old.filter((c) => !c.to && !c.done).map((c) => c.id));
    const kept = old.filter((c) => open.has(c.to ?? c.id)).map((c) => ({ ...c, app: key, from: c.from ?? before.by, ...ticked(c.id, key, ownerOf(key)) }));
    return [...kept, ...commentsOf(key)];
  };
  const hands = teamHands({ room, me, called, keyOf, list, run }), works = teamWorks({ room, me, called, list, run });

  return {
    ...hands,
    ...works,
    ...teamAsks({ room, me, called, keyOf, list, run }),
    ...teamPicks({ room, me, called, list, run }),
    ...teamRules({ room, me, called, run }),
    name: scope.label.project || scope.label.workspace,
    canWrite: () => room.capabilities.canWrite && room.status !== "closed" && room.status !== "access-removed",
    ready: () => room.status !== "loading",
    keyOf,
    list,
    async show(app) {
      if (room.status !== "live") throw new Error("You are offline. Show the app when you are back online.");
      const key = keyOf(app.projectId), first = await sent(app), second = app.other && !app.of ? await sent(app.other) : undefined;
      const { number, version, sum, pieces } = first, other = second && second.version !== version ? second : undefined;
      const question = line(app.question, MAX_QUESTION), changed = line(app.changed, MAX_CHANGED);
      const value: CardValue = { v: 1, name: line(app.name, 80) || "Untitled app", about: line(app.about, 200), by: called, number, version, sum, pieces: pieces.length, ...(other ? { other: { ...other, pieces: other.pieces.length } } : {}), ...(question ? { question } : {}), ...(changed ? { changed } : {}), ...(app.of ? { of: app.of } : {}) };
      // A drawn icon can be large. The app is shown with its letters rather than not at all.
      const mark = app.mark && JSON.stringify(app.mark).length <= PIECE_CHARS ? app.mark : undefined;
      await run(async () => {
        const page = await openPage(key);
        try {
          const all = [first, ...(other ? [other] : [])].flatMap((s) => s.pieces.map((t, i) => ({ id: `${s.sum.slice(0, 16)}~${i}~${me}`, t })));
          // The new pieces, then the card that names them, then the old pieces go: whoever opens it in between gets one whole version.
          await loaded(page);
          if (all.some((p) => page.get(p.id)?.value.t !== p.t)) await page.batch(all.map((p) => ({ op: "set" as const, id: p.id, value: { v: 1 as const, t: p.t } })));
          // Nothing half shown: a page that is still waiting on this device would be named by a card that arrives without it.
          if (page.entries().some((e) => e.pending)) throw new Error("waiting");
          await room.update(key, { ...value, ...(mark ? { mark } : {}) });
          const now = new Set(all.map((p) => p.id));
          const old = page.entries().filter((e) => !now.has(e.id));
          // Pieces left behind are not shown to anyone, and go the next time.
          if (old.length) await page.batch(old.map((e) => ({ op: "del" as const, id: e.id }))).catch(() => {});
        } finally { page.close(); }
      });
    },
    async takeBack(key) {
      // The page has a room of its own, open only while this runs: what waits on this device would never leave it.
      if (room.status !== "live") throw new Error("You are offline. Stop showing the app when you are back online.");
      await run(async () => {
        const page = await openPage(key);
        try {
          await loaded(page);
          const pieces = page.entries();
          if (pieces.length) await page.batch(pieces.map((e) => ({ op: "del" as const, id: e.id })));
        } finally { page.close(); }
        const about = room.entries().filter((e) => e.id !== key && isRecord(e.value) && (e.value as { app?: unknown }).app === key);
        // What people added while they tried it goes too. Left behind, it is still out of everyone's sight.
        await dropTry(collab, key, loaded).catch(() => {});
        await room.batch([...about, { id: key }].map((e) => ({ op: "del" as const, id: e.id })));
      });
    },
    async page(app, other) {
      const all = card(app.key), c = other ? all?.other : all;
      if (!c) throw new Error("This app isn't shown any more.");
      const page = await openPage(app.key).catch((e) => { throw said(e); });
      try {
        const whole = async () => {
          const parts = Array.from({ length: c.pieces }, (_, i) => page.get(`${c.sum.slice(0, 16)}~${i}~${ownerOf(app.key)}`));
          if (parts.some((p) => !p || p.by !== ownerOf(app.key))) return undefined;
          const text = parts.map((p) => p?.value.t ?? "").join("");
          return (await snapshotSha(text)) === c.sum ? readPage(text) : undefined;
        };
        let found = await whole();
        if (!found) { await loaded(page); found = await whole(); }
        if (found) return found;
      } finally { page.close(); }
      throw new Error(room.status === "offline" ? "You are offline, and this app isn't on this device yet." : "This app didn't arrive whole. Try again in a moment.");
    },
    comments: (key) => allComments(key).map((c) => { const work = c.to || c.done ? undefined : works.workOn(c.id); return work ? { ...c, work } : c; }).sort((a, b) => a.at - b.at || a.id.localeCompare(b.id)),
    say: (app, text, part) => write(app, text, part ? { part: { label: line(part.label, 80), path: part.path } } : {}),
    sayWords: (app, w, part) => write(app, wordsAsk(w), { part: { label: line(part.label, 80), path: part.path }, words: w }),
    reply: (app, to, text) => write(app, text, { to: to.to ?? to.id }),
    async unsay(id) {
      const was = id.startsWith("say~") && ownerOf(id) === me ? own(room.get(id), readComment) : undefined;
      if (!was) return undefined;
      await run(() => room.remove(id));
      return () => run(() => room.update(id, was));
    },
    async setDone(id, done, number) {
      const said = own(room.get(id), readComment)?.app;
      // One's own app, or the one of one's own that carries on from it.
      let app = said;
      for (let i = 0; app && ownerOf(app) !== me && i < 8; i++) app = hands.hand(app)?.next?.key;
      if (!app || ownerOf(app) !== me) return;
      await run(() => (done ? room.update(doneId(id, app), { v: 1, app, ...(number ? { number } : {}) }) : room.remove(doneId(id, app))));
    },
    answers: (key) => room.entries().flatMap((e): TeamAnswer[] => {
      const a = e.id.startsWith("answer~") ? own(e, readAnswer) : undefined;
      // One each: an entry under any other id is not an answer, and a maker does not answer for their own app.
      if (!a || a.app !== key || e.by === ownerOf(key) || e.id !== `answer~${key}~${e.by}`) return [];
      return [{ by: e.by === me ? "You" : a.by || "A teammate", mine: e.by === me, at: e.at, good: a.good, number: a.number, version: a.version }];
    }).sort((a, b) => a.at - b.at || a.by.localeCompare(b.by)),
    async answer(app, good) {
      if (good === null) { if (room.get(answerId(app.key))) await run(() => room.remove(answerId(app.key))); return; }
      await run(() => room.update(answerId(app.key), { v: 1, app: app.key, good, by: called, number: app.number, version: app.version }));
    },
    suggested: (key) => list().filter((a) => a.of?.app === key),
    async setUsed(suggestion, number, both) {
      const of = card(suggestion.key)?.of;
      if (!of || ownerOf(of.app) !== me) return;
      await run(() => room.update(usedId(suggestion.key, of), { v: 1, app: suggestion.key, number, version: suggestion.version, ...(both ? { both: true as const } : {}) }));
    },
    async dropUsed(suggestion) {
      const id = suggestion.of && ownerOf(suggestion.of.app) === me ? usedId(suggestion.key, suggestion.of) : undefined;
      if (id && room.get(id)) await run(() => room.remove(id));
    },
    async together(key) {
      return openTeamTry(collab, key, loaded).catch((e) => { throw said(e); });
    },
    onChange(f) { const off = (["change", "access", "status", "replaced"] as const).map((t) => room.subscribe(t, () => f())); return () => { for (const o of off) o(); }; },
    close: () => room.close(),
  };
}

interface Loading { readonly status: CollabRoom<unknown, unknown>["status"]; subscribe(type: "status", f: () => void): () => void }
/** Once the room has heard from the team, or knows that it cannot. */
function loaded(room: Loading): Promise<void> {
  return new Promise((done) => {
    const settled = () => room.status !== "loading";
    if (settled()) { done(); return; }
    const end = () => { clearTimeout(timer); off(); done(); };
    const timer = setTimeout(end, PAGE_WAIT_MS);
    const off = room.subscribe("status", () => { if (settled()) end(); });
  });
}

/** Why the team did not get it, for the screen. */
const said = (e: unknown): Error => {
  const code = String((e as { collabCode?: unknown } | null)?.collabCode ?? "");
  if (code === "collab_forbidden") return new Error("You can try this team's apps, but not add to them. Ask someone who manages it.");
  if (code === "collab_too_large") return new Error("This team is showing as many apps as fit. Stop showing one you're done with, then try again.");
  return new Error("Your team didn't get this. Check your connection and try again.");
};
