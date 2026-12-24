// A spoken debrief, as plain data: the draft built from a transcript, the edits a person can make to it, and the exact
// preview of what would reach a project, or another app as text. Pure and deterministic (no model, no network); the session that records, transcribes and
// publishes lives in session/debrief.ts.
//
// Privacy rules, kept here so they are testable without a browser:
//  - the recording is never part of a draft or a preview; only text can be shared;
//  - the transcript is shared only when the person says so, and never with an excerpt they removed;
//  - anything derived from a removed excerpt (summary line, question, task) goes with it;
//  - an assignee is proposed only for an explicit "assign to NAME" / "NAME will …" that matches exactly one project member.

export interface Member { id: string; name: string; email?: string }
export interface Project { id: string; name: string }

export interface Excerpt { id: string; text: string; removed: boolean; /** Looks like a secret, number or contact detail: removed until the person says otherwise. */ flagged: boolean }
/** A line the draft proposes. `from` is the excerpt it came from (null when the person wrote it), so removing the excerpt removes the line. */
export interface Line { id: string; text: string; from: string | null; included: boolean }
export interface Assignee { member: Member | null; /** The name that was spoken, when it did not resolve to one member. */ heard: string | null; note: string | null; /** The person chose (or cleared) it: never matched again from speech. */ manual?: boolean }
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
}

export const MAX_TASK_TITLE = 200;
const MAX_TASKS = 25;

// ------------------------------------------------------------------ what looks sensitive

const SENSITIVE: RegExp[] = [
  /[\w.+-]+@[\w-]+\.[\w.-]+/,
  /(?:\+?\d[\s().-]?){9,}/,
  /\b(?:password|passcode|passphrase|api key|secret|token|private key|credit card|card number|ssn|social security)\b/i,
  /\bsk-[A-Za-z0-9_-]{8,}/,
  /\b(?:ghp|gho|xox[abp]|AKIA)[A-Za-z0-9_-]{8,}/,
  /\b[A-Za-z0-9_-]{28,}\b/,
];
export const looksSensitive = (text: string) => SENSITIVE.some((r) => r.test(text));

// ------------------------------------------------------------------ transcript → draft

const norm = (t: string) => t.replace(/\s+/g, " ").trim();
export function sentences(text: string): string[] {
  return (norm(text).match(/[^.!?]+(?:[.!?]+|$)/g) ?? []).map((s) => s.trim()).filter((s) => /[\p{L}\p{N}]/u.test(s));
}

const QUESTION = /\?\s*$|^(?:open question|question|not sure|unclear|do we know|does anyone know|who owns|we still (?:need|have) to (?:find out|decide|check))\b/i;
const TASK = /^(?:todo|to-do|action item|action)\b|\b(?:assign(?:ed)? .* to|need(?:s)? to|has to|have to|should|must|let'?s|follow up|going to|will)\b/i;
const NOT_NAMES = new Set(["i", "we", "you", "they", "he", "she", "it", "this", "that", "there", "someone", "somebody", "everyone", "everybody", "nobody", "anyone", "team", "which", "who", "what", "then", "also", "and", "so", "but", "that'll", "which'll", "one"]);

const NAME = "([A-Za-z][\\w'’-]*(?: [A-Za-z][\\w'’-]*)?)";
const ASSIGN = /\bassign(?:ed)?\b(.*)$/i;
const TO_NAME = new RegExp(`\\bto ${NAME}`, "gi");
const SUBJECT = new RegExp(`^(?:and |then |so |also )?${NAME} (?:will|needs? to|should|is going to|can|to)\\b`, "i");

export function taskTitle(sentence: string): string {
  const s = norm(sentence).replace(/^(?:todo|to-do|action item|action)\s*[:,-]?\s*/i, "").replace(/[.!\s]+$/, "");
  const t = s.charAt(0).toUpperCase() + s.slice(1);
  return t.length > MAX_TASK_TITLE ? `${t.slice(0, MAX_TASK_TITLE - 1).trimEnd()}…` : t;
}

/** Candidate names from the sentence: an explicit "assign to" first, then a leading "NAME will …". Pronouns and groups never count. */
function spokenNames(sentence: string): string[] {
  const out: string[] = [];
  const add = (raw: string) => {
    const words = raw.split(" ");
    // "assign to Priya next week": keep the first word when the second is not capitalised, to avoid swallowing the sentence.
    const picked = words.length === 2 && !/^[A-Z]/.test(words[1]) ? [words[0]] : words;
    if (!picked.every((w) => NOT_NAMES.has(w.toLowerCase()))) out.push(picked.join(" "));
  };
  // "assign … to NAME": only when the sentence names one person after a "to" (two candidates means we do not guess).
  const rest = ASSIGN.exec(sentence)?.[1];
  if (rest) {
    const to = [...rest.matchAll(TO_NAME)].map((m) => m[1]).filter((n) => /^[A-Z]/.test(n));
    if (to.length === 1) add(to[0]);
    else if (to.length > 1) return [];
  }
  const subject = SUBJECT.exec(sentence);
  if (!out.length && subject) add(subject[1]);
  return out;
}

const lc = (s: string) => s.trim().toLowerCase();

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
  return { member: null, heard: /^[A-Z]/.test(heard) ? heard : null, note: /^[A-Z]/.test(heard) ? `"${heard}" is not a member of this project.` : null };
}

export function buildDraft(args: { id: string; transcript: string; today: string; members?: Member[]; project?: Project | null }): Draft {
  const members = args.members ?? [];
  const excerpts: Excerpt[] = sentences(args.transcript).map((text, i) => ({ id: `x${i + 1}`, text, removed: false, flagged: false }));
  for (const x of excerpts) if (looksSensitive(x.text)) { x.flagged = true; x.removed = true; }
  const summary: Line[] = [];
  const questions: Line[] = [];
  const tasks: DraftTask[] = [];
  for (const x of excerpts) {
    const line = { text: x.text, from: x.id, included: true };
    if (QUESTION.test(x.text)) questions.push({ id: `q${questions.length + 1}`, ...line, text: x.text.replace(/^(?:open question|question)\s*[:,-]?\s*/i, "") });
    else if (TASK.test(x.text) && tasks.length < MAX_TASKS) tasks.push({ id: `t${tasks.length + 1}`, ...line, text: taskTitle(x.text), assignee: resolveAssignee(x.text, members) });
    else if (summary.length < 4) summary.push({ id: `s${summary.length + 1}`, ...line });
  }
  return { id: args.id, title: `Debrief ${args.today}`, excerpts, summary, questions, tasks, keepTranscript: false, project: args.project ?? null, members };
}

// ------------------------------------------------------------------ edits (each returns a new draft)

const wordRe = (w: string) => new RegExp(`(?<![\\p{L}\\p{N}_])${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}_])`, "giu");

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
    tasks: d.tasks.map((t) => ({ ...line(t), assignee: t.assignee })),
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
      return x ? { ...t, assignee: resolveAssignee(x.text, d.members) } : t;
    }),
  };
}

export function setProject(d: Draft, project: Project | null, members: Member[]): Draft {
  const sameProject = d.project?.id === project?.id;
  const tasks = d.tasks.map((task) => {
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

type Group = "summary" | "questions" | "tasks";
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

export const setTitle = (d: Draft, title: string): Draft => ({ ...d, title });
export const setKeepTranscript = (d: Draft, keep: boolean): Draft => ({ ...d, keepTranscript: keep });

// ------------------------------------------------------------------ what will be shared

export interface PreviewItem { key: string; kind: "handoff" | "task"; title: string; notes: string; assignee: { id: string; name: string } | null; labels: string[] }
export interface Preview {
  project: Project;
  items: PreviewItem[];
  transcriptIncluded: boolean;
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
  summary: string[];
  questions: string[];
  tasks: { id: string; text: string; assignee: { id: string; name: string } | null }[];
  /** The checked transcript lines, only when the person switched them on. */
  transcript: string[];
}
export function leaving(d: Draft): Leaving {
  const words = (ls: Line[]) => ls.filter((l) => live(d, l)).map((l) => norm(l.text));
  return {
    title: norm(d.title),
    summary: words(d.summary),
    questions: words(d.questions),
    tasks: d.tasks.filter((t) => live(d, t)).map((t) => ({ id: t.id, text: norm(t.text), assignee: t.assignee.member ? { id: t.assignee.member.id, name: t.assignee.member.name } : null })),
    transcript: d.keepTranscript ? d.excerpts.filter((x) => !x.removed).map((x) => norm(x.text)).filter(Boolean) : [],
  };
}

const EMPTY = "There is nothing to share: every line was removed.";
const SENSITIVE_LEFT = "Something that looks like a secret, number or contact detail is still in the text. Edit or remove it.";

export function handoffNotes(d: Draft): string {
  const l = leaving(d), parts: string[] = [];
  if (l.summary.length) parts.push(`Summary\n${bullets(l.summary)}`);
  if (l.questions.length) parts.push(`Open questions\n${bullets(l.questions)}`);
  if (l.transcript.length) parts.push(`Transcript (text only, edited by the speaker)\n${l.transcript.join(" ")}`);
  return parts.join("\n\n");
}

/** The draft as a document any app can take: what "Send to…" hands over. */
export interface DebriefText { title: string; text: string; /** Reasons it cannot be sent yet, as in `Preview`. Empty means ready. */ blocked: string[] }
export function debriefMarkdown(d: Draft): DebriefText {
  const l = leaving(d), parts: string[] = [];
  if (l.summary.length) parts.push(`## Summary\n\n${bullets(l.summary)}`);
  if (l.questions.length) parts.push(`## Open questions\n\n${bullets(l.questions)}`);
  if (l.tasks.length) parts.push(`## Tasks\n\n${l.tasks.map((t) => `- [ ] ${t.text}${t.assignee ? ` (${t.assignee.name})` : ""}`).join("\n")}`);
  if (l.transcript.length) parts.push(`## Transcript\n\n${l.transcript.join(" ")}`);
  const text = parts.join("\n\n"), blocked: string[] = [];
  if (!text) blocked.push(EMPTY);
  if (looksSensitive(`${l.title}\n${text}`)) blocked.push(SENSITIVE_LEFT);
  return { title: l.title || "Debrief", text, blocked };
}

function fnv(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, "0");
}

export function buildPreview(d: Draft): Preview | null {
  if (!d.project) return null;
  const items: PreviewItem[] = [];
  const notes = handoffNotes(d);
  const { title, tasks } = leaving(d);
  if (notes || tasks.length) items.push({ key: `${d.id}:handoff`, kind: "handoff", title, notes, assignee: null, labels: ["debrief"] });
  for (const t of tasks) items.push({ key: `${d.id}:${t.id}`, kind: "task", title: t.text, notes: "", assignee: t.assignee, labels: ["debrief"] });
  const blocked: string[] = [];
  if (!items.length) blocked.push(EMPTY);
  if (items.some((i) => !i.title)) blocked.push("Every item needs a title.");
  if (items.some((i) => i.title.length > MAX_TASK_TITLE)) blocked.push(`A title is longer than ${MAX_TASK_TITLE} characters.`);
  if (items.some((i) => looksSensitive(`${i.title}\n${i.notes}`))) blocked.push(SENSITIVE_LEFT);
  const body = JSON.stringify({ p: d.project.id, items });
  return { project: d.project, items, transcriptIncluded: d.keepTranscript && items.some((i) => i.notes.includes("Transcript (")), blocked, digest: fnv(body) };
}
