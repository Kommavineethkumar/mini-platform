// Request forms: what a form asks, and what somebody answered. The Board's forms, whose answers become tasks (apps/teamboard/src/forms.ts),
// and those of an app made in Builder, whose answers become its records (ui/shell/src/state/madeForms.ts), are the same kind of form: the
// limits, the questions and what an answer has to be are here, once. Pure.

export const MAX_FORMS = 30, MAX_ASKS = 10, MAX_CHOICES = 12;
export const NAME_MAX = 60, ABOUT_MAX = 300, LABEL_MAX = 120, CHOICE_MAX = 80;
/** The longest answer to a short question that has to be given, and to any other. */
export const TITLE_MAX = 200, LONG_MAX = 4_000;
const FORM_ID = /^form\.[a-z0-9][a-z0-9-]{5,39}$/;
/** The form a shared item's key names (a form's own id, `form.<id>`), or undefined. Whether it is there, its app says. */
export const formOfKey = (key: string): string | undefined => (FORM_ID.test(key) ? key : undefined);
export const newFormId = (random: () => string = () => crypto.randomUUID()): string => `form.${random().toLowerCase()}`;

export type AskKind = "line" | "text" | "choice" | "due" | "date" | "yes";
/** What an answer is checked by. */
export interface AskOf { id: string; kind: AskKind; need?: boolean | undefined; choices?: readonly string[] | undefined }
export interface Named { id: string; name: string }
export type Answers = Readonly<Record<string, string>>;
export const YES = "yes";

/** Any text as one line of at most this many characters, never half a character at its end. */
export const formLine = (t: string, most: number): string => t.replace(/\s+/g, " ").trim().slice(0, most).replace(/[\uD800-\uDBFF]$/, "").trim();
export const cleanName = (t: string): string => formLine(t, NAME_MAX);
export const nameTaken = (name: string, forms: readonly { id: string; name: string }[], but?: string): boolean =>
  forms.some((f) => f.id !== but && f.name.toLocaleLowerCase() === cleanName(name).toLocaleLowerCase());

// ---- what a room holds was written by a teammate, so each part of a form is looked at before it is used

export const formText = (v: unknown, most: number): v is string => typeof v === "string" && v.length > 0 && v.length <= most && v.trim() === v;
export const isNamed = (v: unknown, idMax = 200): v is Named => {
  const r = v as Record<string, unknown> | null;
  return !!r && typeof r === "object" && !Array.isArray(r) && formText(r.id, idMax) && typeof r.name === "string" && r.name.length <= LABEL_MAX;
};
export const isFormTime = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0;
/** What every form has beside its questions: a name on one line, words about it, whether it is closed, and who saved it when. Why it is none, or null. */
export function headProblem(id: string, f: Record<string, unknown> | null | undefined): string | null {
  if (!FORM_ID.test(id)) return "a form's id is form.<id>";
  if (f?.v !== 1) return "a form is an object with v: 1";
  if (!formText(f.name, NAME_MAX) || cleanName(f.name) !== f.name) return `a name is 1 to ${NAME_MAX} characters on one line`;
  if (f.about !== undefined && !formText(f.about, ABOUT_MAX)) return `about is 1 to ${ABOUT_MAX} characters`;
  if (!Array.isArray(f.asks) || !f.asks.length || f.asks.length > MAX_ASKS) return `a form has 1 to ${MAX_ASKS} questions`;
  if (f.shut !== undefined && f.shut !== true) return "shut is true or left out";
  if (!isNamed(f.by)) return "by is who saved it: {id, name}";
  return isFormTime(f.at) ? null : "at is a time in milliseconds";
}
/** By name, those that take no requests last. */
export const formOrder = (a: { id: string; name: string; shut?: true }, b: { id: string; name: string; shut?: true }): number =>
  Number(!!a.shut) - Number(!!b.shut) || a.name.localeCompare(b.name, undefined, { numeric: true }) || (a.id < b.id ? -1 : 1);

// ---- filling one in

const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** What was answered, or "" for nothing that can be used. */
export const answerTo = (a: AskOf, answers: Answers): string => {
  const v = (answers[a.id] ?? "").trim();
  if (a.kind === "line") return formLine(v, a.need ? TITLE_MAX : LONG_MAX);
  if (a.kind === "choice") return a.choices?.includes(v) ? v : "";
  if (a.kind === "date" || a.kind === "due") return DAY.test(v) ? v : "";
  return a.kind === "yes" ? (v === YES ? YES : "") : v.slice(0, LONG_MAX);
};
/** What still stops these answers from being sent, by question. */
export function answerProblems(form: { asks: readonly AskOf[] }, answers: Answers, today: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const a of form.asks) {
    const v = answerTo(a, answers);
    if (a.need && !v) out[a.id] = a.kind === "choice" ? "Pick one." : a.kind === "date" || a.kind === "due" ? "Pick a date." : "This one needs an answer.";
    else if (a.kind === "due" && v && v < today) out[a.id] = "This day has passed. Pick another.";
  }
  return out;
}

export const asksWords = (n: number): string => (n === 1 ? "1 question" : `${n} questions`);
export const FORM_GONE = "That form is not here any more.";
export const FORM_CHANGED = "Somebody changed this form meanwhile, so yours was not saved over it. Open it again to see theirs.";
export const FORM_NOT_SENT = "Your request was not sent.";
export const FORM_FAILED = "The form was not changed. Check your connection and try again.";
