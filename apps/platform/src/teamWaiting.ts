// "What am I waiting for, and who waits for me?" for an agent: the tasks, items and questions between the person and their team. The
// same lists as the inbox's "Waiting on others" (ui/shell/src/state/inboxGiven.ts), the hand-overs of shared items and the questions
// with answers. And asking a teammate how a task is going, which is a comment on it and waits for the person's yes like any other.
import type { WorkerCtx } from "@mini/sdk/worker";
import { handoverState, lastWord, readComment, type HandoverComment } from "@mini/briefs/handover";
import type { DiscussionEntry } from "@mini/types/discussionIndex";
import { parseEntry } from "@mini/types/discussionIndex";
import { itemLink } from "@mini/types/itemLink";
import { bounded, coded } from "./core";
import { BOARD, TEAM_WORDS, askedPerson, kept, linkTo, named, orgPath, peopleNamed, personNamed, placeOf, portal, readRoom, whereabouts, words, type Place, type Untrusted } from "./team";
import { coverFor } from "./teamCover";
import { meetingsAhead, type Ahead } from "./teamMeetings";
import { openQuestions, type AskedQuestion } from "./teamQuestion";
import { statuses, type Says } from "./teamStatus";
import { COMMENT_MAX, flat, saidBy } from "./teamWrite";

/** Where something that was given stands, by what the two of them said since. */
export type Stands = "no_answer" | "they_have_it" | "they_wrote" | "you_asked" | "finished" | "ready_for_a_look";
interface Talk { stands: Stands; /** When that was. */ at?: string; /** What was said then. */ said?: string }
export interface GivenOut extends Talk { task: string; title: string; to: string; since?: string; due?: string; late?: true; where?: string; link?: string }
export interface MyTask { task: string; title: string; addedBy: string; since: string; column?: string; due?: string; late?: true; where?: string; link?: string }
export interface GivenItem extends Talk { app: string; key: string; title: string; to?: string; from?: string; since: string; link?: string }
export interface Covering { for: string; /** Their words for being away. */ says: string; until?: string; /** What they want the person to know. */ note?: string; /** What the person keeps for them so far. */ kept?: string; /** Their tasks that are due before they are back: they stay theirs. */ tasks: { task: string; title: string; due?: string; late?: true; where?: string; link?: string }[] }
/** A meeting of the next two weeks somebody has not answered: the person, or, when they host it, `notYet`. */
export interface Invitation { event: string; title: string; start: string; end: string; host?: string; notYet?: string[]; /** They answered, and the time changed since. */ again?: true }
export interface Waiting {
  place: { kind: Place["kind"]; name: string };
  /** Those asked about with `people`, and what they say of themselves now. */
  people?: { name: string; status?: Says }[];
  /** Names of `people` that nobody in this organization has, like a guest in a meeting. */
  notHere?: string[];
  /** What the person gave or asked, and still waits for. */
  onOthers: { tasks: GivenOut[]; items: GivenItem[]; questions: AskedQuestion[]; meetings?: Invitation[] };
  /** What is with the person, or asked of them. */
  onYou: { tasks: MyTask[]; items: GivenItem[]; questions: AskedQuestion[]; meetings?: Invitation[] };
  /** Teammates who are away and whose work the person looks after until they are back. */
  covering?: Covering[];
  /** How many more there are than are listed. */
  more?: Record<string, number>;
  gaps: string[];
  untrusted: Untrusted;
}

const enc = encodeURIComponent;
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const list = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter(isObj) : []);
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const iso = (ms: number): string => new Date(ms).toISOString();
const SAID = 300;
/** A hand-over is a message and an entry written one after the other: the person's own words that close to it are the hand-over itself. */
const SAME = 60_000;

/** A day (`2026-12-24`), and whether it is over for the person: their computer's day, not the Portal's. */
function dated(due: unknown, now: number): { due?: string; late?: true } {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(str(due))) return {};
  const d = new Date(now), today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  return { due: str(due), ...(str(due) < today ? { late: true as const } : {}) };
}
/** Past their date first, then what waits longest. */
const byWait = (a: { due?: string; late?: true; since?: string }, b: typeof a): number => {
  const k = (x: typeof a) => `${x.late ? `0${x.due}` : "1"} ${x.since ?? "9"}`;
  return k(a) < k(b) ? -1 : k(a) > k(b) ? 1 : 0;
};

// ---------------------------------------------------------------- tasks

/** A task the person gave to a teammate that is not done, as the Portal lists them for whoever gave it. */
interface Given { id: string; title: string; holder: { id: string; name: string }; at: number; said: HandoverComment[]; raw: Record<string, unknown> }
async function givenTasks(ctx: WorkerCtx, at: Place): Promise<Given[]> {
  const r = await portal<{ tasks?: unknown }>(ctx, "GET", orgPath(at, "tasks/given"));
  return list(r?.tasks).flatMap((t) => {
    const who = isObj(t.holder) ? t.holder : {}, given = isObj(t.given) ? t.given : {};
    return str(t.id) && str(who.id) ? [{ id: str(t.id), title: str(t.title) || "A task", holder: { id: str(who.id), name: str(who.name) || "A teammate" }, at: Number(given.at) || 0, said: (Array.isArray(given.said) ? given.said : []).map(readComment).filter((c): c is HandoverComment => c !== null), raw: t }] : [];
  });
}

/** What was said, without the names that say whom it was for. */
const plain = (body: string): string => words(body.replace(/@\{(?:user:)?[^{}\s]+\}\s*/g, ""), {}).trim().slice(0, SAID);
function talkOn(t: Given, me: string): Talk {
  const last = lastWord(t.said, t.holder.id, me), has = handoverState(t.said, t.holder.id), taken = has.answer === "taken" ? (has.answeredAt ?? 0) : 0;
  if (last && last.at > taken) return { stands: last.mine ? "you_asked" : last.says === "finished" ? "finished" : last.says === "ready" ? "ready_for_a_look" : "they_wrote", at: iso(last.at), ...(plain(last.body) ? { said: plain(last.body) } : {}) };
  return taken ? { stands: "they_have_it", at: iso(taken) } : { stands: "no_answer" };
}

type Tree = Awaited<ReturnType<typeof whereabouts>>;
/** Where a task's board is, by the names the person sees, and the link to it: a task can be on any board of the organization. */
function boardOf(tree: Tree | null, at: Place, t: Record<string, unknown>): { where?: string; link?: string } {
  const ws = tree?.orgs?.find((o) => o.id === at.org)?.workspaces?.find((w) => w.id === t.workspaceId), project = ws?.projects?.find((p) => p.id === t.projectId);
  const name = t.projectId ? named(project?.name, "") : named(ws?.name, "");
  const link = str(t.workspaceId) ? itemLink({ app: BOARD, key: `task:${str(t.id)}`, workspace: str(t.workspaceId), ...(str(t.projectId) ? { project: str(t.projectId) } : {}) }) : null;
  return { ...(name ? { where: name } : {}), ...(link ? { link } : {}) };
}

// ---------------------------------------------------------------- items

function itemRow(at: Place, e: DiscussionEntry): GivenItem {
  const w = e.with as NonNullable<DiscussionEntry["with"]>, mine = w.to.id === at.me.id;
  const other = mine ? w.by.id : w.to.id, word: Talk = e.last.id === other && e.lastAt > w.at + (mine ? SAME : 0) ? { stands: "they_wrote", at: iso(e.lastAt) } : e.last.id === at.me.id && e.lastAt > w.at + SAME ? { stands: "you_asked", at: iso(e.lastAt) } : { stands: "no_answer" };
  return { app: e.app, key: e.key, title: e.title, ...(mine ? { from: w.by.name } : { to: w.to.name }), since: iso(w.at), ...word, ...linkTo(at, e) };
}

// ---------------------------------------------------------------- all of it

export async function teamWaiting(ctx: WorkerCtx, input: { person?: unknown; people?: unknown; limit?: unknown }): Promise<Waiting> {
  if (input.person !== undefined && input.people !== undefined) throw coded("invalid_input", "Give person or people, not both.");
  const limit = bounded(input.limit, 10, 1, 30), at = await placeOf(ctx), me = at.me.id, now = Date.now(), one = await askedPerson(ctx, at, input.person), several = input.people === undefined ? null : await peopleNamed(ctx, at, input.people);
  if (one?.id === me) throw coded("invalid_input", "Say a teammate, or leave person out for everything between the person and their team.");
  /** Null for everyone. */
  const them = several ? new Set(several.people.map((p) => p.id)) : one ? new Set([one.id]) : null, about = (id: unknown): boolean => !them || them.has(String(id));
  const gaps: string[] = [...(several?.unsure ?? [])], failures: unknown[] = [], more: Record<string, number> = {};
  const part = async <T>(what: string, read: Promise<T>): Promise<T | null> => { try { return await read; } catch (e) { failures.push(e); gaps.push(`${what} could not be read: ${(e as Error).message}`); return null; } };
  const [tree, given, mine, items, asked, asks, says, cover, ahead] = await Promise.all([
    whereabouts(ctx).catch(() => null), part("Tasks given to others", givenTasks(ctx, at)), part("The person's own tasks", portal<{ tasks?: unknown }>(ctx, "GET", orgPath(at, "tasks?assignee=me"))),
    part("Items handed over", readRoom(ctx, at, "items").then((d) => kept(d, parseEntry).filter((e) => e.with && !e.resolved))),
    part("Questions the person asked", openQuestions(ctx, at, "asked", limit, them)), part("Questions for the person", openQuestions(ctx, at, "waiting", limit, them)),
    several?.people.length ? statuses(ctx, at, now).catch(() => { gaps.push("What people say of themselves could not be read just now."); return null; }) : null,
    coverFor(ctx, at, now).catch((e: Error) => { gaps.push(`Whose work the person looks after could not be read: ${e.message}`); return null; }),
    meetingsAhead(ctx, at, { now }).catch((e: Error) => { gaps.push(`Invitations could not be read: ${e.message}`); return null; }),
  ]);
  if (failures.length === 5) throw failures[0];
  const top = <T>(name: string, rows: T[]): T[] => { if (rows.length > limit) more[name] = rows.length - limit; return rows.slice(0, limit); };
  const out = (given ?? []).filter((t) => about(t.holder.id)).map((t): GivenOut => ({ task: t.id, title: t.title, to: t.holder.name, ...(t.at ? { since: iso(t.at) } : {}), ...dated(t.raw.due, now), ...talkOn(t, me), ...boardOf(tree, at, t.raw) }));
  const own = list(mine?.tasks).filter((t) => t.done !== true && str(t.id)).flatMap((t): MyTask[] => {
    const by = isObj(t.createdBy) ? t.createdBy : {};
    return !about(by.id) ? [] : [{ task: str(t.id), title: str(t.title) || "A task", addedBy: by.id === me ? "You" : str(by.name) || "A teammate", since: iso(Number(t.createdAt) || 0), ...(str(t.columnName) ? { column: str(t.columnName) } : {}), ...dated(t.due, now), ...boardOf(tree, at, t) }];
  });
  const outItems = (items ?? []).filter((e) => e.with?.by.id === me && e.with.to.id !== me && about(e.with.to.id)).map((e) => itemRow(at, e));
  const inItems = (items ?? []).filter((e) => e.with?.to.id === me && about(e.with.by.id)).map((e) => itemRow(at, e));
  if (asked?.more) more["onOthers.questions"] = asked.more;
  if (asks?.more) more["onYou.questions"] = asks.more;
  gaps.push(...(asks?.gaps ?? []), ...(ahead?.gaps ?? []));
  // Of a meeting that repeats, only the next time is told: the later ones would push everything else out.
  const nextOnly = (rows: Ahead[]): Ahead[] => rows.filter((r, i) => rows.findIndex((x) => x.meeting.event === r.meeting.event) === i), when = ({ meeting: m }: Ahead) => ({ event: m.event, title: m.title, start: m.start, end: m.end });
  const invited = nextOnly((ahead?.rows ?? []).filter((r) => r.meeting.asks && about(r.host.id))).map((r): Invitation => ({ ...when(r), host: r.meeting.host, ...(r.meeting.yours ? { again: true as const } : {}) }));
  const hosting = nextOnly((ahead?.rows ?? []).filter((r) => r.meeting.hosting && r.open.some((p) => about(p.id)))).map((r): Invitation => ({ ...when(r), notYet: r.open.filter((p) => about(p.id)).map((p) => p.name) }));
  const covering = (cover ?? []).filter((c) => about(c.id)).map((c): Covering => ({ for: c.name, says: c.says, ...(c.until ? { until: c.until } : {}), ...(c.note ? { note: c.note } : {}), ...(c.kept ? { kept: c.kept } : {}), tasks: top(`covering.${c.name}`, c.due.filter((t) => str(t.id)).map((t) => ({ task: str(t.id), title: str(t.title) || "A task", ...dated(t.due, now), ...boardOf(tree, at, t) }))) }));
  return {
    place: { kind: at.kind, name: at.name },
    ...(several ? { people: several.people.map((p) => { const s = says?.get(p.id); return { name: p.name, ...(s ? { status: s } : {}) }; }) } : {}), ...(several?.notHere.length ? { notHere: several.notHere } : {}),
    onOthers: { tasks: top("onOthers.tasks", out.sort(byWait)), items: top("onOthers.items", outItems.sort(byWait)), questions: asked?.questions ?? [], ...(hosting.length ? { meetings: top("onOthers.meetings", hosting) } : {}) },
    onYou: { tasks: top("onYou.tasks", own.sort(byWait)), items: top("onYou.items", inItems.sort(byWait)), questions: asks?.questions ?? [], ...(invited.length ? { meetings: top("onYou.meetings", invited) } : {}) },
    ...(covering.length ? { covering } : {}),
    ...(Object.keys(more).length ? { more } : {}), gaps, untrusted: TEAM_WORDS,
  };
}

/** Ask whoever has a task that the person gave them. The comment names them, as "Ask" in the inbox does, so they are told. */
export async function askAbout(ctx: WorkerCtx, input: { task?: unknown; title?: unknown; to?: unknown; text?: unknown }): Promise<{ asked: true; to: string; after: number }> {
  const text = saidBy(input.text, "The question", COMMENT_MAX, true), title = saidBy(input.title, "title", 500, true), id = str(input.task).trim();
  if (!/^[A-Za-z0-9_.-]{1,128}$/.test(id)) throw coded("invalid_input", "task must be the task's id, as platform.team.waiting.v1 gives it.");
  const at = await placeOf(ctx), [to, given] = await Promise.all([personNamed(ctx, at, input.to), givenTasks(ctx, at)]), t = given.find((x) => x.id === id);
  if (!t) throw coded("not_found", `That is not a task ${at.me.name} gave a teammate and still waits for: it may be done, or with someone else now.`);
  // The person said yes to this task and this teammate, by name.
  if (flat(t.title) !== flat(title)) throw coded("invalid_input", `That task is called “${t.title}”. Ask again with that title.`);
  if (t.holder.id !== to.id) throw coded("conflict", `${t.holder.name} has this task now, not ${to.name}.`);
  const { comment } = await portal<{ comment?: unknown }>(ctx, "POST", `tasks/${enc(id)}/comments`, { body: `@{${to.id}} ${text}` });
  // From when to look for the answer, by the Portal's own clock.
  return { asked: true, to: to.name, after: readComment(comment)?.createdAt || Date.now() };
}
