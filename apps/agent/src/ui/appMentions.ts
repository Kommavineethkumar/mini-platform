// "@" finds a Board task, a Schedule event and an app in Builder, as it finds a note (noteMentions.ts): each app is asked by its own
// read-only action, under the person's rules, while the list is open. One table says how each one is asked and read; the rest is
// shared. An app that is not there, is off, refuses or waits for a decision offers nothing, and is not asked again until the list
// is opened anew.
import { sayDate, SHORT_MONTHS } from "@mini/sdk/days";
import { useEffect, useRef, useState } from "preact/hooks";
import { parseSource, placedSource } from "@mini/sdk";
import { MAX_ATTACHMENTS } from "../core/launch";
import { type PickedKind, type PickedSource, isPickedRef, pickedRefId } from "../core/picked";
import type { ActionInfo, ContextAttachment } from "../core/types";
import { tabText } from "./composerAdd";
import type { Controller } from "./controller";

/** How long typing must pause before an app is asked, and how many letters a plain "@word" needs. */
const WAIT_MS = 200;
const MIN_LETTERS = 2;
const MAX_ROWS = 200;
/** Schedule answers for at most 31 days and 100 events at once: today and the 30 days after it. */
const DAYS_AHEAD = 30;
const MAX_EVENTS = 100;
const MAX_TITLE = 60;
const MAX_NOTES = 4000;
/** The Board cuts a task's notes here in its list, and ends them with "…". */
const LISTED_NOTES = 600;

/** A row of the "@" list, with all its chip needs. */
export interface AppPick {
  title: string;
  /** The line beside the name: what it is, and where it stands. */
  sub: string;
  from: PickedSource;
  /** What the chip tells the model. */
  text: string;
  /** Only the person can see it: its chip says so, and a run that is given it counts as private. */
  private?: true;
  /** Finished: offered only when tasks were asked for, after the open ones. */
  done?: true;
  /** Words that find it again, to read it afresh when it is picked. */
  words?: string;
}

type Rec = Record<string, unknown>;
const rec = (v: unknown): Rec => (v && typeof v === "object" && !Array.isArray(v) ? (v as Rec) : {});
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const texts = (v: unknown, max: number): string[] => list(v).slice(0, max).map((x) => tabText(x, 60)).filter(Boolean);
/** Someone's longer words: the lines stay, what cannot be seen goes. */
// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are exactly what is taken out
const long = (v: unknown, max: number): string => (typeof v === "string" ? v.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, "").trim().slice(0, max) : "");
/** "Name: words" for each part that has any. */
const lines = (parts: [string, string][]): string => parts.filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`).join("\n");

// ---------------------------------------------------------------- days in words

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const pad = (n: number) => String(n).padStart(2, "0");
const dayOf = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const utc = (day: string) => Date.parse(`${day}T00:00:00Z`);

/** "today", "tomorrow", "Friday" within the week when `near`, else "Fri 26 Dec", with the year when it is more than half a year away. */
export function dayWords(day: string, now: Date, near = false): string {
  const today = dayOf(now), at = new Date(utc(day)), ahead = Math.round((utc(day) - utc(today)) / 86_400_000);
  if (ahead === 0) return "today";
  if (ahead === 1) return "tomorrow";
  if (ahead === -1) return "yesterday";
  const week = WEEKDAYS[at.getUTCDay()] ?? "";
  if (near && ahead > 1 && ahead < 7) return week;
  return sayDate(at.getUTCDate(), SHORT_MONTHS[at.getUTCMonth()] ?? "", Math.abs(ahead) < 183 ? undefined : day.slice(0, 4), week.slice(0, 3));
}
/** The day of `YYYY-MM-DD` or `YYYY-MM-DDTHH:mm`, and its time when it has one. */
function stamp(v: unknown): { day: string; time: string } | undefined {
  const m = typeof v === "string" ? /^(\d{4}-\d\d-\d\d)(?:T(\d\d:\d\d))?/.exec(v) : null;
  return m?.[1] && Number.isFinite(utc(m[1])) ? { day: m[1], time: m[2] ?? "" } : undefined;
}

// ---------------------------------------------------------------- each app's answer, read

/** What finds a title again: its first words, whole ones. */
const searchWords = (title: string): string => (title.length <= 100 ? title : title.slice(0, 100).replace(/\s\S*$/, ""));

/** The Board's tasks, last changed first. Undefined when it is not the Board's answer. */
export function tasksFrom(raw: unknown, now: Date): AppPick[] | undefined {
  const out = rec(raw), board = rec(out.board);
  if (!Array.isArray(out.tasks)) return undefined;
  // The column its review names as the finished one, else the last one, as the Board itself has it.
  const doneId = typeof board.doneColumn === "string" ? board.doneColumn : rec(list(board.columns).at(-1)).id;
  const rows = out.tasks.map(rec).sort((a, b) => (Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0));
  return rows.flatMap((t): AppPick[] => {
    const title = tabText(t.title, 200), column = tabText(t.column, 40), due = stamp(t.due), done = !!t.columnId && t.columnId === doneId;
    const from = parseSource({ kind: "task", id: t.id, title });
    if (from?.kind !== "task" || !title) return [];
    // A bot is named by its address there, which says nothing to anybody.
    const who = tabText(t.assignee, 60).replace(/^agent:\s*/, ""), notes = long(t.notes, MAX_NOTES);
    const cut = typeof t.notes === "string" && (t.notes.length > MAX_NOTES || (t.notes.length > LISTED_NOTES && t.notes.endsWith("…")));
    return [{
      title: tabText(title, MAX_TITLE), from, words: searchWords(title), ...(done ? { done: true as const } : {}),
      sub: ["Task", column, due && !done ? `${due.day < dayOf(now) ? "was due" : "due"} ${dayWords(due.day, now, true)}` : ""].filter(Boolean).join(" · "),
      text: lines([["Task on the Board", title], ["Column", column], ["Finished", done ? "yes" : ""], ["Due", due ? [due.day, due.time].filter(Boolean).join(" ") : ""], ["Assignee", /^(bot|user):/.test(who) ? "" : who],
        ["Labels", texts(t.labels, 20).join(", ")], ["Waits for", texts(t.blockedBy, 10).join(", ")]])
        + (notes ? `\n\nNotes:\n${notes}` : "") + (cut ? "\n\n(The notes are cut short here. Read the task before changing them.)" : ""),
    }];
  });
}

/**
 * The coming events, each once (a repeating one at its next time), then the ones of today that are over. An event only the person
 * can see is a busy block with no words, which is never offered, until they turn on "Let Chat read my Only me events" in Schedule's
 * settings. Then Schedule gives the Agent its words, marked `private`, here as in a run, and the mark goes on the chip.
 */
export function eventsFrom(raw: unknown, now: Date): AppPick[] | undefined {
  const out = rec(raw);
  if (!Array.isArray(out.events) || out.problem) return undefined;
  const at = `${dayOf(now)}T${pad(now.getHours())}:${pad(now.getMinutes())}`, found = new Map<string, { over: boolean; pick: AppPick }>();
  for (const e of out.events.map(rec)) {
    if (e.busy === true) continue;
    const title = tabText(e.title, 120), start = stamp(e.start), end = stamp(e.end), from = parseSource({ kind: "event", id: e.id, day: e.day ?? start?.day, title });
    if (from?.kind !== "event" || !title || !start) continue;
    const over = typeof e.end === "string" && e.end <= at, had = found.get(from.id);
    if (had && (!had.over || over)) continue;
    const notes = long(e.notes, MAX_NOTES), only = e.private === true;
    // In the order of the time it is listed at, not of the one before.
    found.delete(from.id);
    found.set(from.id, { over, pick: {
      title: tabText(title, MAX_TITLE), from, ...(only ? { private: true as const } : {}),
      sub: `Event · ${dayWords(start.day, now)}${start.time ? ` ${start.time}` : ""}${only ? " · Private" : ""}`,
      text: lines([["Event on the Schedule", title], ["Day", start.day], ["Time", start.time && end?.time ? `${start.time} to ${end.day === start.day ? "" : `${end.day} `}${end.time}` : start.time],
        ["Repeats", tabText(e.repeats, 40)], ["Link", tabText(e.link, 500)], ["Host", tabText(e.host, 60)], ["People", texts(e.people, 50).join(", ")]])
        + (notes ? `\n\nNotes:\n${notes}` : ""),
    } });
  }
  const all = [...found.values()];
  return [...all.filter((x) => !x.over), ...all.filter((x) => x.over)].map((x) => x.pick);
}

/** The apps in Builder, last changed first, as Builder gives them. */
export function appsFrom(raw: unknown): AppPick[] | undefined {
  const out = rec(raw);
  if (!Array.isArray(out.apps)) return undefined;
  return out.apps.map(rec).flatMap((a): AppPick[] => {
    const title = tabText(a.name, 120), from = parseSource({ kind: "app", id: a.draftId, title });
    if (from?.kind !== "app" || !title) return [];
    const version = Number.isSafeInteger(a.version) && (a.version as number) > 0 ? `version ${a.version}` : "nothing made yet";
    return [{ title: tabText(title, MAX_TITLE), from, sub: `App · ${version}`,
      text: `${lines([["App made in Builder", title], ["About", tabText(a.about, 400)], ["Stands at", version]])}\n\nThis is what Builder says about the app. Its code was not read.` }];
  });
}

const SESSION_KIND: Readonly<Record<string, string>> = { meeting: "Meeting", brainstorm: "Brainstorm", build: "Build session", review: "Review" };

/** Personal sessions in Creative, as `creative.sessions.find.v1` answers them (only when the person turned on Agent access in Creative). */
export function sessionsFrom(raw: unknown, now: Date): AppPick[] | undefined {
  const out = rec(raw);
  if (!Array.isArray(out.sessions)) return undefined;
  return out.sessions.map(rec).flatMap((s): AppPick[] => {
    const title = tabText(s.title, 120), from = parseSource({ kind: "session", id: s.id, title });
    if (from?.kind !== "session" || !title) return [];
    const kindWord = SESSION_KIND[String(s.kind ?? "")] ?? "Session";
    const day = typeof s.date === "string" && /^\d{4}-\d\d-\d\d$/.test(s.date) ? dayWords(s.date, now) : "";
    const cameTo = tabText(s.cameTo, 160), group = tabText(s.group, 60);
    return [{
      title: tabText(title, MAX_TITLE), from, words: searchWords(title),
      sub: [kindWord, cameTo || day].filter(Boolean).join(" · "),
      text: lines([["Creative session", title], ["Kind", kindWord], ["Date", typeof s.date === "string" ? s.date : ""], ["Group", group], ["Summary", cameTo]]),
    }];
  });
}

/** One Creative session read in full via `creative.session.read.v1`: its lanes and readable cards. */
export function sessionDetailFrom(raw: unknown, now: Date): AppPick[] | undefined {
  const out = rec(raw), s = rec(out.session);
  const title = tabText(s.title, 120), from = parseSource({ kind: "session", id: s.id, title });
  if (from?.kind !== "session" || !title) return undefined;
  const kindWord = SESSION_KIND[String(s.kind ?? "")] ?? "Session";
  const day = typeof s.date === "string" && /^\d{4}-\d\d-\d\d$/.test(s.date) ? dayWords(s.date, now) : "";
  const cameTo = tabText(s.cameTo, 160), group = tabText(s.group, 60);
  const lanes = list(out.lanes).map(rec).flatMap((l) => {
    const lt = tabText(l.title, 60);
    const cards = list(l.cards).map(rec).flatMap((c) => {
      const words = long(c.text, 500);
      if (!words) return [];
      const label = tabText(c.label, 20), votes = typeof c.votes === "number" && c.votes > 0 ? ` (${c.votes} ${c.votes === 1 ? "vote" : "votes"})` : "";
      const answers = texts(c.answers, 5);
      return [`- ${label ? `[${label}] ` : ""}${words}${votes}${answers.length ? ` | Answers: ${answers.join("; ")}` : ""}`];
    });
    return lt && cards.length ? [`${lt}:\n${cards.join("\n")}`] : [];
  });
  const body = lanes.length ? `\n\n${lanes.join("\n\n").slice(0, MAX_NOTES)}` : "";
  const note = out.incomplete === true ? "\n\n(Only the first cards are shown here. Read the session in Creative for all of them.)" : "";
  return [{
    title: tabText(title, MAX_TITLE), from,
    sub: [kindWord, cameTo || day].filter(Boolean).join(" · "),
    text: `${lines([["Creative session", title], ["Kind", kindWord], ["Date", typeof s.date === "string" ? s.date : ""], ["Group", group], ["Summary", cameTo]])}${body}${note}`,
  }];
}

// ---------------------------------------------------------------- the table

interface AppKind {
  app: string;
  action: RegExp;
  input: (q: string, now: Date) => Rec;
  read: (raw: unknown, now: Date) => AppPick[] | undefined;
  /** Its answer holds all there is, whatever is typed: asked once for each opening of the list, and filtered here. */
  once?: true;
  /** Read again when it is picked: it may have changed since the row was drawn. */
  fresh?: true;
  /** Read one item in full on pick, when a detail action exists (`ONE[kind]`). */
  detailOnPick?: true;
  /** What the list says when it has none to show: for the words typed, and for none. */
  none: (q: string) => string;
  /** The app by its name, for when it did not answer. */
  name: string;
}

const KINDS: Record<PickedKind, AppKind> = {
  task: {
    app: "dev.mini.teamboard", action: /^teamboard\.tasks\.list\.v\d+$/, name: "The Board", fresh: true, read: tasksFrom,
    input: (q) => ({ ...(q ? { query: q } : {}), limit: MAX_ROWS }),
    none: (q) => (q ? `No tasks match “${q}”.` : "No tasks on the board here yet."),
  },
  event: {
    app: "dev.mini.schedule", action: /^schedule\.events\.list\.v\d+$/, name: "Schedule", once: true, read: eventsFrom,
    input: (_q, now) => ({ from: dayOf(now), to: dayOf(new Date(now.getFullYear(), now.getMonth(), now.getDate() + DAYS_AHEAD)), limit: MAX_EVENTS }),
    none: (q) => `${q ? `No events in the next ${DAYS_AHEAD} days match “${q}”.` : `No events to list in the next ${DAYS_AHEAD} days.`} Private ones are listed when “Let Chat read my Only me events” is on in Schedule’s settings.`,
  },
  app: {
    app: "dev.mini.builder", action: /^builder\.apps\.list\.v\d+$/, name: "Builder", read: appsFrom,
    input: (q) => (q ? { find: q } : {}),
    none: (q) => (q ? `No apps in Builder match “${q}”.` : "No apps in Builder yet."),
  },
  session: {
    app: "dev.mini.creative", action: /^creative\.sessions\.find\.v\d+$/, name: "Creative", detailOnPick: true, read: sessionsFrom,
    input: (q) => ({ ...(q ? { query: q } : {}), limit: 20 }),
    none: (q) => `${q ? `No sessions in Creative match “${q}”.` : "No sessions in Creative yet."} Personal sessions appear here when “Let Mini’s Agent work with my sessions” is on in Creative’s settings.`,
  },
};
const ALL = Object.keys(KINDS) as PickedKind[];
export const isAppMention = (kind: string | undefined): kind is PickedKind => kind !== undefined && Object.hasOwn(KINDS, kind);

/** The newest version of the action that lists a kind. It must come from that app and only read: any app can declare an id of that shape. */
export function pickAction(actions: readonly Pick<ActionInfo, "id" | "appId" | "sideEffect">[] | undefined, kind: PickedKind): string | undefined {
  return readOnly(actions, KINDS[kind].app, KINDS[kind].action);
}
const readOnly = (actions: readonly Pick<ActionInfo, "id" | "appId" | "sideEffect">[] | undefined, app: string, action: RegExp): string | undefined =>
  (actions ?? []).filter((a) => a.appId === app && action.test(a.id) && a.sideEffect === "none").sort((a, b) => b.id.localeCompare(a.id))[0]?.id;

/** Whether a kind can be offered here: its app is there. */
export const canPick = (c: Pick<Controller, "state">, kind: PickedKind): boolean => !!pickAction(c.state?.actions, kind);

/** Ask one app for `q`, or for what is recent or coming when it is empty. Undefined when it did not answer. */
export async function findPicks(c: Pick<Controller, "mini" | "state">, kind: PickedKind, q: string, now = new Date()): Promise<AppPick[] | undefined> {
  const action = pickAction(c.state?.actions, kind);
  if (!action) return undefined;
  try {
    const res = await c.mini.invoke(action, KINDS[kind].input(q.trim().slice(0, 100), now));
    return res.status === "ok" ? KINDS[kind].read(res.output, now) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The ones worth offering for `q`: names that hold every word of it, those that start with it first, in the order the app gave.
 * What is on the message already is left out. When one kind was asked for (`explicit`), finished tasks follow the open ones, and so
 * does what the app found by other words than its name.
 */
export function suggestPicks(picks: readonly AppPick[], q: string, held: ReadonlySet<string | undefined>, explicit: boolean): AppPick[] {
  const query = q.trim().toLowerCase(), all = query.split(/\s+/).filter(Boolean);
  const rank = (p: AppPick) => { const t = (p.from.title ?? p.title).toLowerCase(); return t.startsWith(query) ? 0 : all.every((w) => t.includes(w)) ? 1 : 2; };
  return picks.filter((p) => !held.has(pickedRefId(p.from)) && (explicit ? !KINDS[p.from.kind].once || rank(p) < 2 : !p.done && rank(p) < 2))
    .map((p, i) => ({ p, i, d: Number(!!p.done), r: rank(p) })).sort((a, b) => a.d - b.d || a.r - b.r || a.i - b.i).map(({ p }) => p);
}

/** Up to `room` of them for a plain "@word", one of each kind in turn and at most two of a kind, kept together by kind. */
export function sharePicks(picks: readonly AppPick[], room: number): AppPick[] {
  const by = ALL.map((k) => picks.filter((p) => p.from.kind === k));
  const taken = [0, 1].flatMap((n) => by.flatMap((of) => of.slice(n, n + 1))).slice(0, Math.max(0, room));
  return by.flatMap((of) => of.filter((p) => taken.includes(p)));
}
/** Most rows they take together, so that pages and chats keep some of what is left of the eight. */
export const MAX_SHARED = 3;

// ---------------------------------------------------------------- picking one

/** The chip of a picked thing: its words, as data, and the way back to it in the workspace and project it was found in. */
export const pickChip = (p: AppPick, context: unknown): ContextAttachment =>
  ({ kind: "doc", label: tabText(p.title, 40), refId: pickedRefId(p.from), text: p.text, untrusted: true, from: placedSource(p.from, context), ...(p.private ? { private: true as const } : {}) });

/** What `attachRead` puts on the message for a pick. A task is read again first, a session reads its cards, and one that is gone is said to be. */
async function readPick(c: Pick<Controller, "mini" | "state">, p: AppPick): Promise<ContextAttachment> {
  const { app, fresh, detailOnPick, read, input, name } = KINDS[p.from.kind], context = c.mini.context, now = new Date();
  if (detailOnPick) {
    const one = ONE[p.from.kind], detailAction = readOnly(c.state.actions, app, one.action);
    if (!detailAction) return pickChip(p, context);
    const res = await c.mini.invoke(detailAction, one.input(p.from)).catch(() => null);
    if (res?.status === "pending") throw new Error(`Waiting for an answer to read “${p.title}”.`);
    const detailed = res?.status === "ok" ? one.read(res.output, now)?.[0] : undefined;
    return pickChip(detailed ?? p, context);
  }
  if (!fresh) return pickChip(p, context);
  const action = pickAction(c.state.actions, p.from.kind);
  const res = action ? await c.mini.invoke(action, input(p.words ?? p.title, now)).catch(() => null) : null;
  if (res?.status === "pending") throw new Error(`Waiting for an answer to read “${p.title}”.`);
  const rows = res?.status === "ok" ? read(res.output, now) : undefined;
  if (!rows) throw new Error(`Could not read “${p.title}”: ${res?.status === "denied" ? res.error.message : `${name} did not answer.`}`);
  const again = rows.find((x) => x.from.id === p.from.id);
  if (!again) throw new Error(`“${p.title}” is not there any more.`);
  return pickChip(again, context);
}

/** Whether the message has room for it; says so when it has not. */
function roomFor(c: Controller, from: PickedSource): boolean {
  const id = pickedRefId(from), have = c.state.attachments.filter((a) => isPickedRef(a.refId));
  if (have.length < MAX_ATTACHMENTS || have.some((a) => a.refId === id)) return true;
  c.set({ error: `A message can carry up to ${MAX_ATTACHMENTS} tasks, events, apps and sessions.` });
  return false;
}

export async function attachPick(c: Controller, p: AppPick): Promise<void> {
  if (!roomFor(c, p.from)) return;
  await c.attachRead("doc", () => readPick(c, p));
}

/** How one thing is read when only its id is known: what another app says it has open beside the chat (besideItems.ts). */
const ONE: Record<PickedKind, { action: RegExp; input: (from: PickedSource) => Rec; read: (raw: unknown, now: Date) => AppPick[] | undefined }> = {
  task: { action: /^teamboard\.task\.get\.v\d+$/, input: (f) => ({ id: f.id }), read: (raw, now) => { const t = rec(raw); return tasksFrom({ tasks: [t], board: { doneColumn: t.done === true ? t.columnId : "" } }, now); } },
  // It answers with the id as a recipe names it, the day at its end (`e1@2026-12-28`).
  event: { action: /^schedule\.event\.get\.v\d+$/, input: (f) => ({ id: f.kind === "event" ? `${f.id}@${f.day}` : f.id }), read: (raw, now) => { const e = rec(raw); return eventsFrom({ events: [{ ...e, id: String(e.id).replace(/@\d{4}-\d\d-\d\d$/, "") }] }, now); } },
  app: { action: KINDS.app.action, input: () => ({}), read: appsFrom },
  session: { action: /^creative\.session\.read\.v\d+$/, input: (f) => ({ session: f.id }), read: sessionDetailFrom },
};

/** A thing known by its id and title, on the message as if it had been picked: read now, and said in one sentence when it can't be. */
export async function attachOpen(c: Controller, from: PickedSource): Promise<void> {
  const { action: named, input, read } = ONE[from.kind], { app, name } = KINDS[from.kind], title = tabText(from.title, MAX_TITLE);
  if (!roomFor(c, from)) return;
  await c.attachRead("doc", async () => {
    const action = readOnly(c.state.actions, app, named), res = action ? await c.mini.invoke(action, input(from)).catch(() => null) : null;
    if (res?.status === "pending") throw new Error(`Waiting for an answer to read “${title}”.`);
    if (res?.status === "denied") throw new Error(`Could not read “${title}”: ${res.error.message}`);
    const pick = (res?.status === "ok" ? read(res.output, new Date()) : undefined)?.find((x) => x.from.id === from.id);
    if (!pick) throw new Error(action ? `Could not read “${title}”. It may be gone, or ${name} did not answer.` : `Could not read “${title}”: ${name} is not here.`);
    return pickChip(pick, c.mini.context);
  });
}

// ---------------------------------------------------------------- while the list is open

type Found = Partial<Record<PickedKind, { for: string; picks: AppPick[]; silent: boolean }>>;
const NONE: Found = {};
/** One opening of the list: who did not answer, and what is asked only once. */
interface Opening { key: string; quiet: Set<PickedKind>; asked: Map<PickedKind, Promise<AppPick[] | undefined>> }

export interface AppOffer { picks: AppPick[]; waiting: boolean; /** What to say of the one kind asked for when it has nothing to show. */ note: string }

/** What the apps offer for the "@" list while it is open (`key` tells one opening from the next). `only` is the kind `@task:` and its like ask for. */
export function useAppMentions(c: Controller, key: string | undefined, q: string, only: PickedKind | undefined): AppOffer {
  const [found, setFound] = useState<Found>(NONE);
  const opening = useRef<Opening>();
  const place = `${c.mini?.context?.workspace ?? ""} ${c.mini?.context?.project ?? ""}`, here = key === undefined ? undefined : `${place} ${key}`;
  const kinds = here !== undefined && (only || q.length >= MIN_LETTERS) ? (only ? [only] : ALL).filter((k) => canPick(c, k)) : [];
  const asking = kinds.join();
  useEffect(() => {
    if (opening.current?.key !== here) {
      opening.current = here === undefined ? undefined : { key: here, quiet: new Set(), asked: new Map() };
      setFound(NONE);
    }
    const mine = opening.current;
    if (!mine || !asking) { setFound(NONE); return; }
    let stale = false;
    const t = setTimeout(() => {
      for (const k of kinds) {
        const say = (picks: AppPick[] | undefined) => {
          if (!picks) mine.quiet.add(k);
          if (!stale) setFound((f) => ({ ...f, [k]: { for: q, picks: picks ?? [], silent: !picks } }));
        };
        if (mine.quiet.has(k)) { say(undefined); continue; }
        const ask = mine.asked.get(k) ?? findPicks(c, k, q);
        if (KINDS[k].once) mine.asked.set(k, ask);
        void ask.then(say);
      }
    }, WAIT_MS);
    return () => { stale = true; clearTimeout(t); };
  }, [c, here, q, asking]);
  return {
    picks: kinds.flatMap((k) => found[k]?.picks ?? []),
    waiting: kinds.some((k) => found[k]?.for !== q),
    note: !only ? "" : found[only]?.silent === false ? KINDS[only].none(q) : `${KINDS[only].name} could not be searched right now.`,
  };
}
