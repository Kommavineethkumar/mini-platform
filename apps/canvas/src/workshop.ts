// Workshops on a shared Canvas board: one facilitated flow from private drafts to a published decision. Pure: types,
// validation, the stage machine, what each person may see, the tally, and the records sent to Teamboard.
//
// Kept in the `canvas-workshop` room beside the canvas room, apart from frame comments (feedback.ts). Every record is an
// entry, because an entry carries `by`, the writer the portal recorded, and that is what each record is checked against:
//   entry "w:<user>"                -> Session  a workshop run by <user>: the stage, the frozen results, the decision and
//                                               its publication. It counts only when the portal says <user> wrote it.
//   entry "i:<session>:<draft>"     -> Idea     a submitted idea, written by its author once the vote opens
//   entry "v:<session>:<user>"      -> Ballot   one per voter; it only counts when the portal says the voter wrote it
// Drafts never enter the room: they wait in this device's storage until the facilitator opens the vote (workshopIo.ts).
//
// Why not the room's arrangement: the portal lets every member arrange a team room and the SDK does not say who wrote an
// arrangement key, so a session kept there could be moved on, reset or rewritten by anyone who can write the board.
// Whoever starts a workshop facilitates it; only they can move it on or publish it, and every client enforces that here.

export const WORKSHOP_ROOM = "canvas-workshop";
export const WORKSHOP_LABEL = "Workshop";
export const DECISION_LABEL = "Decision";

export const STAGES = ["collect", "vote", "decide", "published"] as const;
export type Stage = (typeof STAGES)[number];
export const STAGE_NAME: Record<Stage, string> = { collect: "Ideas", vote: "Review and vote", decide: "Decide", published: "Published" };

/** The first workflow is deliberately small: a few ideas each, a few votes each, a few follow-ups. */
export const LIMITS = { title: 120, idea: 280, ideasEach: 3, ideas: 12, votes: 3, followUps: 5, rationale: 2000, name: 120, task: 200 } as const;

export interface Person { id: string; name: string }
export interface Session {
  kind: "workshop";
  id: string;
  title: string;
  facilitator: Person;
  stage: Stage;
  /** When each stage was opened (ms, the facilitator's clock). */
  opened: Partial<Record<Stage, number>>;
  /** Frozen when voting closes: the published record cites these, whatever later happens to the entries. */
  results?: Result[];
  voters?: number;
  voteCloseSeal?: string;
  decision?: Decision;
  publication?: Publication;
}
export interface Result { idea: string; text: string; author: Person; votes: number }
export interface FollowUp { title: string; assignee: Person; due: string | null }
export interface Decision { idea: string; title: string; rationale: string; review: string | null; followUps: FollowUp[] }
export interface TaskRef { id: string; title: string; assignee?: Person }
/** "publishing" is written before the first task is created, so a retry (by the facilitator, on any device) knows to look. */
export interface Publication { state: "publishing" | "published"; by: Person; at: number; decisionTask?: TaskRef; tasks?: TaskRef[] }

export interface Idea { kind: "idea"; session: string; author: Person; text: string }
export interface Ballot { kind: "ballot"; session: string; ideas: string[] }
export type WorkshopEntry = Idea | Ballot | Session;
/** An entry as the room hands it over: `by` is the writer the portal recorded, not anything the writer claimed. */
export interface Stored<T> { id: string; value: T; by: string; at: number; seq: number; pending?: true }
export interface IdeaView { id: string; text: string; author: Person; at: number }

// ---------------------------------------------------------------- ids

const ID_CHARS = "abcdefghijkmnopqrstuvwxyz23456789";
const RAND = /^[a-z0-9]{12}$/;
const USER = /^[A-Za-z0-9_.-]{1,64}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export function newId(rand: (n: number) => Uint8Array = (n) => crypto.getRandomValues(new Uint8Array(n))): string {
  let s = "";
  for (const b of rand(12)) s += ID_CHARS[b % ID_CHARS.length];
  return s;
}
/** The entry a person's workshop lives in: one per facilitator, so nobody else's write can pass for theirs. */
export const sessionId = (user: string) => `w:${user}`;
export const ideaId = (session: string, draft: string) => `i:${session}:${draft}`;
export const ballotId = (session: string, user: string) => `v:${session}:${user}`;

// ---------------------------------------------------------------- validation

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const text = (v: unknown, max: number, empty = false): v is string => typeof v === "string" && v.length <= max && (empty || v.trim().length > 0);
const isPerson = (v: unknown): v is Person => isRecord(v) && typeof v.id === "string" && USER.test(v.id) && text(v.name, LIMITS.name);
const isDate = (v: unknown): v is string => typeof v === "string" && DATE.test(v) && realDate(v);
function realDate(s: string): boolean {
  const [y, m, d] = s.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
}

/** Why an idea's text cannot be submitted, or null. */
export function ideaProblem(t: string): string | null {
  if (!t.trim()) return "Write the idea first";
  if (t.length > LIMITS.idea) return `Keep an idea under ${LIMITS.idea} characters`;
  return null;
}

/** The room's validator: a malformed entry from any client is refused on write and never shown. */
export function validEntry(id: string, value: unknown): string | null {
  if (!isRecord(value)) return "not a workshop entry";
  if (id.startsWith("w:")) {
    const user = id.slice(2);
    if (!USER.test(user) || !isRecord(value.facilitator) || value.facilitator.id !== user) return "not this person's workshop";
    return sessionProblem(value);
  }
  const [kind, session, rest, extra] = id.split(":");
  if (extra !== undefined || !RAND.test(session ?? "") || value.session !== session) return "not a workshop entry id";
  if (kind === "i") {
    if (value.kind !== "idea" || !RAND.test(rest ?? "")) return "not an idea";
    if (!isPerson(value.author)) return "the author is malformed";
    return ideaProblem(typeof value.text === "string" ? value.text : "") === null ? null : "the idea text is malformed";
  }
  if (kind === "v") {
    if (value.kind !== "ballot" || !USER.test(rest ?? "")) return "not a ballot";
    const ideas = value.ideas;
    if (!Array.isArray(ideas) || ideas.length > LIMITS.votes || !ideas.every((x) => typeof x === "string" && x.length <= 40)) return "the ballot is malformed";
    return new Set(ideas).size === ideas.length ? null : "a ballot names an idea twice";
  }
  return "not a workshop entry";
}

function resultsOk(v: unknown): boolean {
  return Array.isArray(v) && v.length <= LIMITS.ideas && v.every((r) => isRecord(r) && typeof r.idea === "string" && text(r.text, LIMITS.idea) && isPerson(r.author) && Number.isInteger(r.votes) && (r.votes as number) >= 0);
}
function taskRefOk(v: unknown): boolean {
  return isRecord(v) && typeof v.id === "string" && v.id.length > 0 && text(v.title, LIMITS.task) && (v.assignee === undefined || isPerson(v.assignee));
}
/** Why a decision cannot be published, or null. `results` are the frozen options it must pick from. */
export function decisionProblem(d: unknown, results: readonly Result[]): string | null {
  if (!isRecord(d)) return "There is no decision yet";
  if (!results.some((r) => r.idea === d.idea)) return "Pick one of the ideas";
  if (!text(d.title, LIMITS.task)) return "Give the decision a short title";
  if (!text(d.rationale, LIMITS.rationale, true)) return `Keep the reason under ${LIMITS.rationale} characters`;
  if (d.review !== null && !isDate(d.review)) return "The review date is not a real date";
  const f = d.followUps;
  if (!Array.isArray(f) || f.length === 0) return "Add at least one follow-up task";
  if (f.length > LIMITS.followUps) return `At most ${LIMITS.followUps} follow-up tasks`;
  for (const [i, x] of f.entries()) {
    if (!isRecord(x) || !text(x.title, LIMITS.task)) return `Follow-up ${i + 1} needs a title`;
    if (!isPerson(x.assignee)) return `Follow-up ${i + 1} needs someone to own it`;
    if (x.due !== null && !isDate(x.due)) return `Follow-up ${i + 1} has a due date that is not a real date`;
  }
  return null;
}

/** Why a value is not a well-formed session, or null. */
export function sessionProblem(s: unknown): string | null {
  if (!isRecord(s) || s.kind !== "workshop" || typeof s.id !== "string" || !RAND.test(s.id)) return "not a workshop";
  if (!text(s.title, LIMITS.title) || !isPerson(s.facilitator) || !STAGES.includes(s.stage as Stage) || !isRecord(s.opened)) return "the workshop is malformed";
  const stage = s.stage as Stage;
  if (!Object.entries(s.opened).every(([k, v]) => STAGES.includes(k as Stage) && typeof v === "number") || typeof s.opened.collect !== "number") return "the stage times are malformed";
  if (s.results !== undefined && !resultsOk(s.results)) return "the results are malformed";
  if ((stage === "decide" || stage === "published") && s.results === undefined) return "a closed vote has no results";
  if (s.voters !== undefined && !(Number.isInteger(s.voters) && (s.voters as number) >= 0)) return "the voter count is malformed";
  if (s.decision !== undefined && decisionProblem(s.decision, s.results as Result[] ?? []) !== null) return "the decision is malformed";
  const p = s.publication;
  if (p !== undefined) {
    if (!isRecord(p) || (p.state !== "publishing" && p.state !== "published") || !isPerson(p.by) || typeof p.at !== "number" || s.decision === undefined) return "the publication is malformed";
    if (p.state === "published" && (!taskRefOk(p.decisionTask) || !Array.isArray(p.tasks) || !p.tasks.every(taskRefOk))) return "the publication is malformed";
  }
  if (stage === "published" && (p as Publication | undefined)?.state !== "published") return "a published workshop has no publication";
  return null;
}

/**
 * The session in one entry, or null. It counts only when the portal recorded its facilitator as the writer: a write
 * by anyone else (a member who may write the board but does not run this workshop) is ignored, whatever it claims.
 */
export function ownSession(e: Stored<unknown>): Session | null {
  if (!e.id.startsWith("w:") || e.by !== e.id.slice(2) || validEntry(e.id, e.value) !== null) return null;
  const s = e.value as Session;
  return s.publication === undefined || s.publication.by.id === e.by ? s : null;
}

/**
 * The board's workshop: the one running (started earliest, so a later start cannot push it aside), else the one
 * published last. Null when there is none.
 */
export function readSession(entries: readonly Stored<unknown>[]): Session | null {
  let running: Session | null = null;
  let done: { session: Session; at: number; seq: number } | null = null;
  for (const e of entries) {
    const s = ownSession(e);
    if (!s) continue;
    const start = s.opened.collect ?? 0;
    if (s.stage !== "published") { if (!running || start < (running.opened.collect ?? 0) || (start === running.opened.collect && s.id < running.id)) running = s; }
    else {
      const at = s.opened.published ?? 0;
      if (!done || at > done.at || (at === done.at && (e.seq > done.seq || (e.seq === done.seq && s.id < done.session.id)))) {
        done = { session: s, at, seq: e.seq };
      }
    }
  }
  return running ?? done?.session ?? null;
}

// ---------------------------------------------------------------- the stage machine

export function newSession(id: string, title: string, facilitator: Person, now: number): Session {
  return { kind: "workshop", id, title: title.trim().slice(0, LIMITS.title), facilitator, stage: "collect", opened: { collect: now } };
}

/** The stage the facilitator can move to next by hand. Publishing is its own step (it writes to Teamboard). */
export function nextStage(s: Session): "vote" | "decide" | null {
  return s.stage === "collect" ? "vote" : s.stage === "vote" ? "decide" : null;
}

/** Only outstanding writes to this vote can affect its frozen result. */
export function hasPendingVoteEntries(s: Session, entries: readonly Stored<unknown>[]): boolean {
  return entries.some(e => e.pending === true && (e.id.startsWith(`i:${s.id}:`) || e.id.startsWith(`v:${s.id}:`)));
}

/** The session moved on a stage. Closing the vote freezes the results the decision will cite. */
export function advance(s: Session, entries: readonly Stored<unknown>[], now: number): Session {
  const to = nextStage(s);
  if (!to) throw new Error(`A workshop at "${STAGE_NAME[s.stage]}" has no next stage to open by hand`);
  const next: Session = { ...s, stage: to, opened: { ...s.opened, [to]: now } };
  if (to === "decide") {
    if (hasPendingVoteEntries(s, entries)) throw new Error("Wait for Mini to confirm pending ideas or votes before closing.");
    const ideas = visibleIdeas(entries, next);
    const b = ballots(entries, next, ideas);
    next.results = tally(ideas, b);
    next.voters = b.size;
  }
  return next;
}

export function publishing(s: Session, decision: Decision, by: Person, now: number): Session {
  return { ...s, decision, publication: { state: "publishing", by, at: now } };
}
export function published(s: Session, by: Person, now: number, decisionTask: TaskRef, tasks: TaskRef[]): Session {
  return { ...s, stage: "published", opened: { ...s.opened, published: now }, publication: { state: "published", by, at: now, decisionTask, tasks } };
}

// ---------------------------------------------------------------- what people see

function entriesOf<T>(entries: readonly Stored<unknown>[], kind: "i" | "v", session: string): Stored<T>[] {
  const prefix = `${kind}:${session}:`;
  return entries.filter((e) => e.id.startsWith(prefix) && validEntry(e.id, e.value) === null) as Stored<T>[];
}

/**
 * The ideas everyone sees: none while ideas are being drafted (an early write is never shown), then each one whose
 * writer is its author, oldest first, at most `ideasEach` per person and `ideas` in all.
 */
export function visibleIdeas(entries: readonly Stored<unknown>[], s: Session): IdeaView[] {
  if (s.stage === "collect") return [];
  const each = new Map<string, number>(), out: IdeaView[] = [];
  const sorted = entriesOf<Idea>(entries, "i", s.id).filter((e) => e.by === e.value.author.id).sort((a, b) => a.seq - b.seq);
  for (const e of sorted) {
    const n = each.get(e.by) ?? 0;
    if (n >= LIMITS.ideasEach || out.length >= LIMITS.ideas) continue;
    each.set(e.by, n + 1);
    out.push({ id: e.id, text: e.value.text, author: e.value.author, at: e.at });
  }
  return out;
}

/** Each voter's ballot, counting only ballots written by the voter they are filed under and ideas that are shown. */
export function ballots(entries: readonly Stored<unknown>[], s: Session, ideas: readonly IdeaView[]): Map<string, string[]> {
  const shown = new Set(ideas.map((i) => i.id)), out = new Map<string, string[]>();
  for (const e of entriesOf<Ballot>(entries, "v", s.id)) {
    if (e.id !== ballotId(s.id, e.by)) continue;
    const picks = e.value.ideas.filter((i) => shown.has(i));
    if (picks.length) out.set(e.by, picks);
  }
  return out;
}

/** Votes per idea, most first; ties keep the order the ideas came in. */
export function tally(ideas: readonly IdeaView[], b: ReadonlyMap<string, string[]>): Result[] {
  const n = new Map<string, number>();
  for (const picks of b.values()) for (const i of picks) n.set(i, (n.get(i) ?? 0) + 1);
  return ideas.map((i, k) => ({ k, r: { idea: i.id, text: i.text, author: i.author, votes: n.get(i.id) ?? 0 } }))
    .sort((a, b2) => b2.r.votes - a.r.votes || a.k - b2.k).map((x) => x.r);
}

/** My ballot with `idea` added or taken off, or null when I have no votes left. */
export function toggleVote(mine: readonly string[], idea: string): string[] | null {
  if (mine.includes(idea)) return mine.filter((i) => i !== idea);
  return mine.length >= LIMITS.votes ? null : [...mine, idea];
}

// ---------------------------------------------------------------- what goes to Teamboard

/** One searchable word per published task, so a retry finds what an earlier attempt already created. */
export const refOf = (session: string, part: string) => `wk${session}${part}`;
const REF_LINE = /^Workshop ref: (wk[a-z0-9]+)$/m;
export const refIn = (notes: string | null | undefined): string | null => REF_LINE.exec(notes ?? "")?.[1] ?? null;

export interface PlannedTask { ref: string; title: string; notes: string; labels: string[]; assignee: Person | null; due: string | null }

const bullet = (s: string) => s.replace(/\s+/g, " ").trim();

/**
 * The follow-ups first, then the decision record citing them. The record is a Teamboard decision (Prompt 38's
 * shape in apps/teamboard/src/decisions.ts): the "Decision" label and the Context / Options / Decision / Review date
 * sections, so Teamboard's Decisions filter and review-date reminder pick it up as written.
 */
export function followUpTasks(s: Session, d: Decision): PlannedTask[] {
  const decisionRef = refOf(s.id, "d");
  return d.followUps.map((f, i) => ({
    ref: refOf(s.id, `f${i}`),
    title: f.title.trim(),
    labels: [WORKSHOP_LABEL],
    assignee: f.assignee,
    due: f.due,
    notes: [
      `Follow-up from the workshop "${bullet(s.title)}", facilitated by ${s.facilitator.name}.`,
      `Decision: ${bullet(d.title)}`,
      `Decision ref: ${decisionRef}`,
      "",
      `Workshop ref: ${refOf(s.id, `f${i}`)}`,
    ].join("\n"),
  }));
}

export function decisionNotes(s: Session, d: Decision, where: string) {
  const results = s.results ?? [];
  const chosen = results.find((r) => r.idea === d.idea);
  const day = new Date(s.opened.collect ?? 0).toISOString().slice(0, 10);
  const options = results.map((r) => `- ${bullet(r.text)} (${r.author.name}; ${r.votes} vote${r.votes === 1 ? "" : "s"})${r.idea === d.idea ? " - chosen" : ""}`);
  const before = [
    "## Context",
    `Decided in the workshop "${bullet(s.title)}" on the ${where} Canvas board, facilitated by ${s.facilitator.name} (${day}).`,
    `${results.length} idea${results.length === 1 ? "" : "s"}; ${s.voters ?? 0} teammate${s.voters === 1 ? "" : "s"} voted.`,
    "",
    "## Options",
    ...(options.length ? options : ["- (none)"]),
    "",
    "## Decision",
    bullet(chosen?.text ?? d.title),
    ...(d.rationale.trim() ? ["", d.rationale.trim()] : []),
    "",
    "Follow-up tasks:",
  ].join("\n");
  const after = [
    "",
    "## Review date",
    d.review ?? "",
    "",
    `Workshop ref: ${refOf(s.id, "d")}`,
  ].join("\n");
  return { before, after };
}

export function decisionTask(s: Session, d: Decision, followUps: readonly TaskRef[], where: string): PlannedTask {
  const { before, after } = decisionNotes(s, d, where);
  const lines = followUps.map(t => `- ${bullet(t.title)}${t.assignee ? ` - ${t.assignee.name}` : ""} (task ${t.id})`);
  const notes = [before, ...lines, after].join("\n");
  return { ref: refOf(s.id, "d"), title: d.title.trim(), notes, labels: [DECISION_LABEL, WORKSHOP_LABEL], assignee: s.facilitator, due: null };
}
