// A spoken debrief, as plain data: the draft built from a transcript, the edits a person can make to it, and the exact
// preview of what would reach a project, or another app as text. Pure and deterministic (no model, no network); the session that records, transcribes and
// publishes lives in session/debrief.ts.
//
// Privacy rules, kept here so they are testable without a browser:
//  - the recording is never part of a draft or a preview; only text can be shared;
//  - the transcript is shared only when the person says so, and never with an excerpt they removed;
//  - anything derived from a removed excerpt (summary line, question, task) goes with it;
//  - a workspace gets the same preview as a project, and the entry it receives is built from that preview's lines and nothing else;
//  - an assignee is proposed only for an explicit "assign to NAME" / "NAME will …" that matches exactly one project member.

import type { When } from "@mini/sdk/write-down";
import { type HandoffContent, LINE_MOST, TITLE_MOST, TRANSCRIPT_MOST, contentProblem, plain } from "./teamHandoff";

export interface Member { id: string; name: string; email?: string }
/** Where a draft goes: a Board project, or the workspace itself (`team`), where everyone reads it in Voice. */
export interface Project { id: string; name: string; team?: true }

export interface Excerpt { id: string; text: string; removed: boolean; /** Looks like a secret, number or contact detail: removed until the person says otherwise. */ flagged: boolean }
/** A line the draft proposes. `from` is the excerpt it came from (null when the person wrote it), so removing the excerpt removes the line. */
export interface Line { id: string; text: string; from: string | null; included: boolean }
export interface Assignee { member: Member | null; /** The name that was spoken, when it did not resolve to one member. */ heard: string | null; note: string | null; /** The person chose (or cleared) it: never matched again from speech. */ manual?: boolean; /** For a workspace: the name as the person typed it. */ typed?: string; /** And the portal's id, when that person was picked from the people there. */ typedId?: string }
export interface DraftTask extends Line { assignee: Assignee }

export interface Draft {
  id: string;
  title: string;
  excerpts: Excerpt[];
  summary: Line[];
  questions: Line[];
  tasks: DraftTask[];
  keepTranscript: boolean;
  project: Project | null;
  members: Member[];
  /** When it was said, in milliseconds: "tomorrow" is the day after that one, also when the draft is finished later. */
  said?: number;
}

export const MAX_TASK_TITLE = 200;

// ------------------------------------------------------------------ what looks sensitive

/** Words that only name such a thing. */
const NAMES_ONE = /\b(?:password|passcode|passphrase|api key|secret|token|private key|credit card|card number|ssn|social security)\b/i;
const SENSITIVE: RegExp[] = [
  /[\w.+-]+@[\w-]+\.[\w.-]+/,
  /(?:\+?\d[\s().-]?){9,}/,
  /\bsk-[A-Za-z0-9_-]{8,}/,
  /\b(?:ghp|gho|xox[abp]|AKIA)[A-Za-z0-9_-]{8,}/,
  /\b[A-Za-z0-9_-]{28,}\b/,
];
export const looksSensitive = (text: string) => NAMES_ONE.test(text) || SENSITIVE.some((r) => r.test(text));
/** The same for a single term: "API key" is a term like any other, and only with a number beside it may it be the key. */
export const termSensitive = (term: string) => SENSITIVE.some((r) => r.test(term)) || (NAMES_ONE.test(term) && /\d/.test(term));
/** Why these words may not go to the team, for the person, or null. Nothing is cut or taken out on the way: what goes is what was on screen. */
export function wordsProblem(texts: readonly string[], most: number): string | null {
  const over = Math.max(...texts.map((t) => t.length)) - most;
  if (over > 0) return `This is ${over} ${over === 1 ? "character" : "characters"} too long. Make it shorter first.`;
  return texts.some(looksSensitive) ? "Something in this looks like a secret, a number or a contact detail. Take it out first." : null;
}

// ------------------------------------------------------------------ transcript → draft

const norm = (t: string) => t.replace(/\s+/g, " ").trim();
/** Marks that may end a sentence, with the quotes and brackets that close after them. */
const ENDS = /(?:[.!?]+|[。！？｡।॥؟۔]+)["'”’)\]»」』]*/gu;
/** A full stop after one of these is part of it: "Dr. Rao", "e.g. this". */
const SHORTENED = /(?:^|[\s("'“‘])(?:[Mm]rs?|Ms|[Dd]r|[Pp]rof|vs|approx|e\.g|i\.e)$/u;
const DAY = /^(?:(?:mon|tues|wednes|thurs|fri|satur|sun)day|(?:january|february|march|april|may|june|july|august|september|october|november|december))\b/i;
/** Whether these marks end a sentence, or stand in "3.5", "5 p.m. tomorrow", "Dr. Rao", an address or a file name. */
function endsHere(before: string, marks: string, after: string): boolean {
  if (!after || !/^[.!?]/.test(marks)) return true;
  if (/^\s/.test(after)) {
    const next = after.trimStart();
    if (marks !== "." || !next) return true;
    if (/(?:^|[\s\d])[ap]\.m$/i.test(before)) return !/^[\p{Ll}\d]/u.test(next) && !DAY.test(next);
    return !SHORTENED.test(before) && !(/(?:^|\s)No$/.test(before) && /^\d/.test(next));
  }
  // No space after it: a sentence only where the next one plainly starts ("agreed.We"), and never in an address or a link.
  if (/[@/][^\s]*$/.test(before)) return false;
  return /^\./.test(marks) ? /(?:\p{Ll}{2}|[\p{Lo}\p{M}])$/u.test(before) && /^["“‘(]?[\p{Lu}\p{Lo}]/u.test(after) : true;
}
/** How much on either side is looked at: a long text stays quick, and an address is hardly longer. */
const NEAR = 200;
function split(line: string): string[] {
  const out: string[] = [];
  let from = 0;
  for (const m of line.matchAll(ENDS)) {
    const end = m.index + m[0].length;
    if (endsHere(line.slice(Math.max(from, m.index - NEAR), m.index), m[0], line.slice(end, end + NEAR))) { out.push(line.slice(from, end)); from = end; }
  }
  return [...out, line.slice(from)];
}
export function sentences(text: string): string[] {
  // A line of its own is a thing of its own: a list typed without full stops stays a list.
  return text.split(/\n+/).flatMap((line) => split(norm(line).replace(/^\d{1,3}[.)]\s+(?=\D)/, ""))).map((s) => s.trim().replace(/^(?:[-*•]|\[[ x]?\])\s+/i, "")).filter((s) => /[\p{L}\p{N}]/u.test(s));
}

const QUESTION = /[?？؟]["'”’)\]»」』]*\s*$|^(?:open question|question|not sure|unclear|do we know|does anyone know|who owns|we still (?:need|have) to (?:find out|decide|check))\b/i;
const TASK = /^(?:todo|to-do|action item|action)\b|\b(?:assign(?:ed)? .* to|need(?:s)? to|has to|have to|should|must|let'?s|follow up|going to|will)\b/i;
// "Call the driver tomorrow", "buy milk": how people say a thing to do to themselves. Many of these words can also name a thing ("Call
// with Ravi went well", "Order arrived"), so those count only before what they are done to.
const FIRST = /^(?:(?:and|then|so|also|but|please|remember to|don['’]?t forget to)\s+)+/i;
const DO = /^(?:buy|send|ask|tell|remind|bring|renew|cancel|arrange|confirm|pick up|drop off|reply to|write to)\s+[\p{L}\p{N}]/iu;
const DO_TO = /^(?:(call|phone|ring|email|message|text|pay|meet|thank)|book|order|check|fix|clean|return|print|schedule|plan|review|prepare|finish|find|get|make|move|write|sign|update|collect)\s+(\S+)/i;
const THE = /^(?:the|a|an|my|our|his|her|their|your|this|that|these|those|some|it|them|him|all|both|another|\d+)$/i, WHOM = /^(?!(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day\b)\p{Lu}\p{Ll}/u;
function toDo(sentence: string): boolean {
  const s = sentence.replace(FIRST, ""), to = DO_TO.exec(s);
  return DO.test(s) || (!!to?.[2] && (THE.test(to[2]) || (!!to[1] && WHOM.test(to[2]))));
}

const NOT_NAMES = new Set(["i", "we", "you", "they", "he", "she", "it", "this", "that", "there", "someone", "somebody", "everyone", "everybody", "nobody", "anyone", "team", "which", "who", "what", "then", "also", "and", "so", "but", "that'll", "which'll", "one"]);

const NAME = "(\\p{L}[\\p{L}\\p{M}\\w'’-]*(?: \\p{L}[\\p{L}\\p{M}\\w'’-]*)?)", CAPITAL = /^\p{Lu}/u;
const ASSIGN = /\bassign(?:ed)?\b(.*)$/i;
const TO_NAME = new RegExp(`\\bto ${NAME}`, "giu");
const SUBJECT = new RegExp(`^(?:and |then |so |also )?${NAME} (?:will|needs? to|should|is going to|can|to)\\b`, "iu");

/** "I need to", "we should", "let's": how people say a task, and no part of what it is. "We will not …" is left whole. */
const SAYING = /^(?:(?:and|then|so|also|but)\s+)*(?:(?:i|we)(?:\s+(?:still|also))?\s+(?:(?:will|must|should|need to|have to|has to|got to)|(?:am|are) going to)|(?:i|we)['’](?:ll|m going to|re going to|ve got to)|let['’]?s)\s+(?!not\b|never\b|be\b|have\b|see\b)(?=\S)/i;

export function taskTitle(sentence: string): string {
  const s = norm(sentence).replace(/^(?:todo|to-do|action item|action)\s*[:,-]?\s*/i, "").replace(SAYING, "").replace(/(?<!\b[ap]\.m)[.!。！।\s]+$/i, "");
  const t = s.charAt(0).toUpperCase() + s.slice(1);
  return t.length > MAX_TASK_TITLE ? `${t.slice(0, MAX_TASK_TITLE - 1).trimEnd()}…` : t;
}

/** Candidate names from the sentence: an explicit "assign to" first, then a leading "NAME will …". Pronouns and groups never count. */
function spokenNames(sentence: string): string[] {
  const out: string[] = [];
  const add = (raw: string) => {
    const words = raw.split(" ");
    // "assign to Priya next week": keep the first word when the second is not capitalised, to avoid swallowing the sentence.
    const picked = words.length === 2 && !CAPITAL.test(words[1]) ? [words[0]] : words;
    if (!picked.every((w) => NOT_NAMES.has(w.toLowerCase()))) out.push(picked.join(" "));
  };
  // "assign … to NAME": only when the sentence names one person after a "to" (two candidates means we do not guess).
  const rest = ASSIGN.exec(sentence)?.[1];
  if (rest) {
    const to = [...rest.matchAll(TO_NAME)].map((m) => m[1]).filter((n) => CAPITAL.test(n));
    if (to.length === 1) add(to[0]);
    else if (to.length > 1) return [];
  }
  // "Ask Priya to send it" is for who says it, not for somebody called "Ask Priya".
  const subject = toDo(sentence) ? null : SUBJECT.exec(sentence);
  if (!out.length && subject) add(subject[1]);
  return out;
}

const lc = (s: string) => s.normalize("NFC").trim().toLowerCase();

/** One member, or nobody: a name that fits several people (two Sams) or nobody is left for the person to choose. */
export function resolveAssignee(sentence: string, members: Member[]): Assignee {
  const names = spokenNames(sentence);
  if (!names.length) return { member: null, heard: null, note: null };
  const heard = names[0];
  const exact = members.filter((m) => lc(m.name) === lc(heard));
  const first = members.filter((m) => lc(m.name.split(" ")[0]) === lc(heard.split(" ")[0]) && heard.split(" ").length === 1);
  const hit = exact.length ? exact : first;
  if (hit.length === 1) return { member: hit[0], heard, note: null };
  if (hit.length > 1) return { member: null, heard, note: `"${heard}" could be ${hit.map((m) => m.name).join(" or ")}: pick one.` };
  if (!members.length) return { member: null, heard, note: `Heard "${heard}": pick a project to match them to a person.` };
  return { member: null, heard: CAPITAL.test(heard) ? heard : null, note: CAPITAL.test(heard) ? `"${heard}" is not a member of this project.` : null };
}

export function buildDraft(args: { id: string; transcript: string; today: string; said?: number; members?: Member[]; project?: Project | null }): Draft {
  const members = args.members ?? [];
  const excerpts: Excerpt[] = sentences(args.transcript).map((text, i) => ({ id: `x${i + 1}`, text, removed: false, flagged: false }));
  for (const x of excerpts) if (looksSensitive(x.text)) { x.flagged = true; x.removed = true; }
  const summary: Line[] = [];
  const questions: Line[] = [];
  const tasks: DraftTask[] = [];
  for (const x of excerpts) {
    const line = { text: x.text, from: x.id, included: true };
    if (QUESTION.test(x.text)) questions.push({ id: `q${questions.length + 1}`, ...line, text: x.text.replace(/^(?:open question|question)\s*[:,-]?\s*/i, "") });
    else if (TASK.test(x.text) || toDo(x.text)) {
      // Said again in the same words, it is still one thing to do.
      const text = taskTitle(x.text);
      if (!tasks.some((t) => lc(t.text) === lc(text))) tasks.push({ id: `t${tasks.length + 1}`, ...line, text, assignee: resolveAssignee(x.text, members) });
    }
    // Every other sentence is in the summary: one left out would be lost without a word.
    else summary.push({ id: `s${summary.length + 1}`, ...line });
  }
  return { id: args.id, title: `Debrief ${args.today}`, excerpts, summary, questions, tasks, keepTranscript: false, project: args.project ?? null, members, ...(args.said === undefined ? {} : { said: args.said }) };
}

/** A handoff that could not be shared after all, as a draft again: the same lines, and the transcript only if it was in it. */
export function draftAgain(id: string, c: HandoffContent): Draft {
  const line = (l: string, text: string): Line => ({ id: l, text, from: null, included: true });
  return {
    id, title: c.title,
    excerpts: sentences(c.transcript ?? "").map((text, i) => ({ id: `x${i + 1}`, text, removed: false, flagged: false })),
    summary: c.summary.map((text, i) => line(`s${i + 1}`, text)),
    questions: c.questions.map((q) => line(q.id, q.text)),
    tasks: c.tasks.map((t) => ({ ...line(t.id, t.text), assignee: { member: null, heard: null, note: null, typed: t.for ?? "", ...(t.forId ? { typedId: t.forId } : {}) } })),
    keepTranscript: !!c.transcript, project: null, members: [],
  };
}

// ------------------------------------------------------------------ edits (each returns a new draft)

/** Written without spaces between words, so a name has no edge to look for. */
const NO_SPACES = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u;
/** The name as a word of its own. The vowel sign after a Hindi or Tamil letter belongs to its word, so that is not where it ends. */
const wordRe = (w: string) => { const it = w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); return new RegExp(NO_SPACES.test(w) ? it : `(?<![\\p{L}\\p{N}\\p{M}_])${it}(?![\\p{L}\\p{N}\\p{M}_])`, "giu"); };

/** In how many places of the draft a name stands: its title and its lines, or in the transcript alone. */
export function countTerm(d: Draft, name: string): { draft: number; transcript: number } {
  const a = name.trim();
  if (!a) return { draft: 0, transcript: 0 };
  const re = wordRe(a), count = (all: readonly string[]) => all.reduce((n, t) => n + (t.match(re)?.length ?? 0), 0);
  return { draft: count([d.title, ...[...d.summary, ...d.questions, ...d.tasks].map((l) => l.text)]), transcript: count(d.excerpts.map((x) => x.text)) };
}
/** What "Replace everywhere" did, in words. */
export function renamedSaid(n: { draft: number; transcript: number }, from: string, to: string): string {
  if (!n.draft && !n.transcript) return `“${from}” is not in this draft, so nothing was changed. Check how it is written above.`;
  return n.draft ? `“${from}” is now “${to}” in ${n.draft === 1 ? "1 place" : `${n.draft} places`}.` : `“${from}” is now “${to}” in the transcript. The lines above do not have it.`;
}

/** Fix a name that was heard wrong, everywhere it appears (transcript, summary, questions, task titles). Assignees are matched again afterwards. */
export function renameTerm(d: Draft, from: string, to: string): Draft {
  const a = from.trim();
  const b = to.trim();
  if (!a || a === b) return d;
  const re = wordRe(a);
  const fix = (t: string) => t.replace(re, () => b);
  const line = <T extends Line>(l: T): T => ({ ...l, text: fix(l.text) });
  const next: Draft = {
    ...d,
    title: fix(d.title),
    excerpts: d.excerpts.map((x) => ({ ...x, text: fix(x.text) })),
    summary: d.summary.map(line),
    questions: d.questions.map(line),
    tasks: d.tasks.map((t) => ({ ...line(t), assignee: t.assignee.typed === undefined || t.assignee.typedId ? t.assignee : { ...t.assignee, typed: fix(t.assignee.typed) } })),
  };
  return reassign(next);
}

/** Match every task's spoken name against the members again (after a rename or a project change). A person's own choice is kept. */
function reassign(d: Draft): Draft {
  return {
    ...d,
    tasks: d.tasks.map((t) => {
      if (t.assignee.manual) return t;
      const x = d.excerpts.find((e) => e.id === t.from);
      return x ? { ...t, assignee: { ...resolveAssignee(x.text, d.members), ...(t.assignee.typed !== undefined ? { typed: t.assignee.typed } : {}), ...(t.assignee.typedId ? { typedId: t.assignee.typedId } : {}) } } : t;
    }),
  };
}

export function setProject(d: Draft, project: Project | null, members: Member[]): Draft {
  const sameProject = d.project?.id === project?.id;
  const tasks = d.tasks.map((before) => {
    // Whoever was picked in one workspace is nobody in another; the name stays.
    const { typedId: _, ...named } = before.assignee, task = before.assignee.typedId && d.project && !sameProject ? { ...before, assignee: named } : before;
    const picked = task.assignee;
    if (!picked.manual || !picked.member) return task;
    const member = sameProject ? (members.find((candidate) => candidate.id === picked.member?.id) ?? null) : null;
    return { ...task, assignee: { ...picked, member } };
  });
  return reassign({ ...d, project, members, tasks });
}

export function setExcerptRemoved(d: Draft, id: string, removed: boolean): Draft {
  return { ...d, excerpts: d.excerpts.map((x) => (x.id === id ? { ...x, removed, flagged: removed ? x.flagged : false } : x)) };
}

export type LineGroup = "summary" | "questions" | "tasks";
type Group = LineGroup;
/** A line that was sorted wrong goes to the group it belongs in, at its end, with its words, its tick and the transcript line it came from. */
export function moveLine(d: Draft, from: Group, id: string, to: Group, nextId: () => string): Draft {
  const line = (d[from] as Line[]).find((l) => l.id === id);
  if (!line || from === to) return d;
  const base: Line = { id: nextId(), text: to === "tasks" ? taskTitle(line.text) : line.text, from: line.from, included: line.included };
  const said = d.excerpts.find((x) => x.id === line.from)?.text ?? line.text;
  const moved = to === "tasks" ? { ...base, assignee: resolveAssignee(said, d.members) } : base;
  return { ...d, [from]: (d[from] as Line[]).filter((l) => l !== line), [to]: [...(d[to] as Line[]), moved] } as Draft;
}

export function editLine(d: Draft, group: Group, id: string, patch: { text?: string; included?: boolean }): Draft {
  const apply = <T extends Line>(l: T): T => (l.id === id ? { ...l, ...(patch.text !== undefined ? { text: patch.text } : {}), ...(patch.included !== undefined ? { included: patch.included } : {}) } : l);
  return { ...d, [group]: (d[group] as Line[]).map(apply) } as Draft;
}

export function addLine(d: Draft, group: Group, text: string, nextId: () => string): Draft {
  const t = norm(text);
  if (!t) return d;
  const base: Line = { id: nextId(), text: t, from: null, included: true };
  if (group === "tasks") return { ...d, tasks: [...d.tasks, { ...base, text: taskTitle(t), assignee: { member: null, heard: null, note: null } }] };
  return { ...d, [group]: [...d[group], base] } as Draft;
}

/** The person picks (or clears) who a task is for. Nothing else ever sets this without an exact spoken match. */
export function setTaskAssignee(d: Draft, taskId: string, memberId: string | null): Draft {
  const member = memberId ? d.members.find((m) => m.id === memberId) ?? null : null;
  return { ...d, tasks: d.tasks.map((t) => (t.id === taskId ? { ...t, assignee: { member, heard: null, note: null, manual: true } } : t)) };
}

// A sentence often starts with a capital that is no name ("The build will …").
const NO_NAME = new Set([...NOT_NAMES, "the", "a", "an", "our", "my", "your", "his", "her", "their", "its", "these", "those", "all", "each", "both", "some", "any", "no", "people", "customers", "users"]);
/** Who a task is meant for in a handoff to the workspace: what the person typed, else a name that was said. "" when nobody. */
export function taskFor(t: DraftTask): string {
  if (t.assignee.typed !== undefined) return t.assignee.typed;
  const heard = t.assignee.heard ?? "";
  return CAPITAL.test(heard) && !NO_NAME.has(heard.split(" ")[0].toLowerCase()) ? heard : "";
}
/** `id`: they were picked from the people of the workspace. */
export function setTaskFor(d: Draft, taskId: string, name: string, id?: string): Draft {
  return { ...d, tasks: d.tasks.map((t) => { if (t.id !== taskId) return t; const { typedId: _, ...rest } = t.assignee; return { ...t, assignee: { ...rest, typed: name, ...(id ? { typedId: id } : {}) } }; }) };
}

export const setTitle = (d: Draft, title: string): Draft => ({ ...d, title });
export const setKeepTranscript = (d: Draft, keep: boolean): Draft => ({ ...d, keepTranscript: keep });

// ------------------------------------------------------------------ what will be shared

export interface PreviewItem { key: string; kind: "handoff" | "task"; title: string; notes: string; assignee: { id: string; name: string } | null; labels: string[]; /** The day it names, for a task in a project. */ due?: When }
export interface Preview {
  project: Project;
  items: PreviewItem[];
  transcriptIncluded: boolean;
  /** What the workspace receives, when it goes to one: the same words as `items`, and all of them. */
  handoff?: HandoffContent;
  /** Reasons the person cannot share yet. Empty means ready. */
  blocked: string[];
  /** Changes whenever anything that would be sent changes; publishing needs the digest the person saw. */
  digest: string;
}

/** The transcript line this one came from was removed, so it is not shared either, whatever its own tick says. */
export const leftOut = (d: Draft, l: Line): boolean => l.from !== null && !!d.excerpts.find((x) => x.id === l.from)?.removed;
/** Why, in words, for the person looking at the draft. */
export const leftOutNote = (d: Draft, l: Line): string => (d.excerpts.find((x) => x.id === l.from)?.flagged ? "Left out: it looks like a secret, a number or a contact detail." : "Left out, because its transcript line is unchecked.");

const live = (d: Draft, l: Line) => l.included && norm(l.text) !== "" && !leftOut(d, l);
const bullets = (ls: string[]) => ls.map((t) => `- ${t}`).join("\n");

/** What may leave this view, whichever way it goes: the one place that decides it. Nothing here comes from a removed excerpt or an unticked line. */
export interface Leaving {
  title: string;
  summary: Line[];
  questions: Line[];
  tasks: DraftTask[];
  /** The checked transcript lines, only when the person switched them on. */
  transcript: string;
}
export function leaving(d: Draft): Leaving {
  const lines = <T extends Line>(ls: T[]): T[] => ls.filter((l) => live(d, l)).map((l) => ({ ...l, text: norm(l.text) }));
  return {
    title: norm(d.title),
    summary: lines(d.summary),
    questions: lines(d.questions),
    tasks: lines(d.tasks),
    transcript: d.keepTranscript ? d.excerpts.filter((x) => !x.removed).map((x) => norm(x.text)).filter(Boolean).join(" ") : "",
  };
}

const EMPTY = "There is nothing to share: every line was removed.";
const SENSITIVE_LEFT = "Something that looks like a secret, number or contact detail is still in the text. Edit or remove it.";
const texts = (ls: Line[]) => ls.map((l) => l.text);

function notesOf(summary: string[], questions: string[], transcript: string): string {
  const parts: string[] = [];
  if (summary.length) parts.push(`Summary\n${bullets(summary)}`);
  if (questions.length) parts.push(`Open questions\n${bullets(questions)}`);
  if (transcript) parts.push(`Transcript (text only, edited by the speaker)\n${transcript}`);
  return parts.join("\n\n");
}

export function handoffNotes(d: Draft): string {
  const l = leaving(d);
  return notesOf(texts(l.summary), texts(l.questions), l.transcript);
}

/** The draft as a document any app can take: what "Send to…" hands over. */
export interface DebriefText { title: string; text: string; /** Reasons it cannot be sent yet, as in `Preview`. Empty means ready. */ blocked: string[] }
export function debriefMarkdown(d: Draft): DebriefText {
  const l = leaving(d), parts: string[] = [];
  const who = (t: DraftTask) => norm(t.assignee.member?.name ?? t.assignee.typed ?? "");
  if (l.summary.length) parts.push(`## Summary\n\n${bullets(texts(l.summary))}`);
  if (l.questions.length) parts.push(`## Open questions\n\n${bullets(texts(l.questions))}`);
  if (l.tasks.length) parts.push(`## Tasks\n\n${l.tasks.map((t) => `- [ ] ${t.text}${who(t) ? ` (${who(t)})` : ""}`).join("\n")}`);
  if (l.transcript) parts.push(`## Transcript\n\n${l.transcript}`);
  const text = parts.join("\n\n"), blocked: string[] = [];
  if (!text) blocked.push(EMPTY);
  if (looksSensitive(`${l.title}\n${text}`)) blocked.push(SENSITIVE_LEFT);
  return { title: l.title || "Debrief", text, blocked };
}

/** The draft as the workspace will hold it: only lines that are ticked and whose transcript line is still in, cleaned as a reader's Voice cleans them. */
export function handoffContent(d: Draft): HandoffContent {
  const l = leaving(d);
  // One character past the limit is kept, so that a line which is too long is seen to be (contentProblem) instead of cut in silence.
  const lines = <T extends Line>(ls: T[]) => ls.map((x) => ({ line: x, id: x.id, text: plain(x.text, LINE_MOST + 1) })).filter((x) => x.text);
  const transcript = plain(l.transcript, TRANSCRIPT_MOST + 1);
  return {
    title: plain(d.title, TITLE_MOST + 1),
    summary: texts(lines(l.summary).map((x) => ({ ...x.line, text: x.text }))),
    questions: lines(l.questions).map(({ id, text }) => ({ id, text })),
    tasks: lines(l.tasks).map(({ id, text, line }) => { const who = plain(taskFor(line), 80), forId = who && line.assignee.typedId; return { id, text, ...(who ? { for: who } : {}), ...(forId ? { forId } : {}) }; }),
    ...(transcript ? { transcript } : {}),
  };
}

type DueIn = (task: DraftTask) => When | undefined;
function previewItems(d: Draft, handoff: HandoffContent | undefined, due: DueIn): PreviewItem[] {
  const items: PreviewItem[] = [];
  const add = (key: string, kind: PreviewItem["kind"], title: string, notes: string, assignee: PreviewItem["assignee"], day?: When) => items.push({ key: `${d.id}:${key}`, kind, title, notes, assignee, labels: ["debrief"], ...(day ? { due: day } : {}) });
  if (handoff) {
    const notes = notesOf(handoff.summary, handoff.questions.map((q) => q.text), handoff.transcript ?? "");
    if (notes || handoff.tasks.length) add("handoff", "handoff", handoff.title, notes, null);
    for (const t of handoff.tasks) add(t.id, "task", t.text, "", t.for ? { id: t.forId ?? "", name: t.for } : null);
    return items;
  }
  const { title, tasks } = leaving(d), notes = handoffNotes(d);
  if (notes || tasks.length) add("handoff", "handoff", title, notes, null);
  for (const t of tasks) add(t.id, "task", t.text, "", t.assignee.member ? { id: t.assignee.member.id, name: t.assignee.member.name } : null, due(t));
  return items;
}

function fnv(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, "0");
}

/** `due`: the day a task names (core/debriefKeep.ts `dueIn`). A handoff to the workspace has none, only the words. */
export function buildPreview(d: Draft, due: DueIn = () => undefined): Preview | null {
  if (!d.project) return null;
  const handoff = d.project.team ? handoffContent(d) : undefined;
  const items = previewItems(d, handoff, due);
  const blocked: string[] = [];
  if (!items.length) blocked.push(EMPTY);
  if (items.some((i) => !i.title)) blocked.push("Every item needs a title.");
  if (items.some((i) => i.title.length > MAX_TASK_TITLE)) blocked.push(`A title is longer than ${MAX_TASK_TITLE} characters.`);
  if (items.some((i) => looksSensitive(`${i.title}\n${i.notes}${handoff && i.assignee && !i.assignee.id ? `\n${i.assignee.name}` : ""}`))) blocked.push(SENSITIVE_LEFT);
  const problem = handoff && contentProblem(handoff);
  if (problem) blocked.push(problem);
  const body = JSON.stringify({ p: d.project.id, items });
  return { project: d.project, items, ...(handoff ? { handoff } : {}), transcriptIncluded: d.keepTranscript && items.some((i) => i.notes.includes("Transcript (")), blocked, digest: fnv(body) };
}
