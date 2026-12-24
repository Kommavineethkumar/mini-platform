// A question on a page: a small piece that asks for one value ("Budget for May") which the page's scripts read under a name. It is kept
// as a text snippet of a few plain lines in a fence, so a Moldable from before it shows the same lines, keeps them, and carries them
// along in a copy. There is one answer for everyone; what each person says for themselves is a view used together (together.ts).
//
// An answer is a number or a line of text. It is read, checked and handed to a script as that value: nothing in it is ever parsed as
// code. On a shared page all of this was written by someone else's device, so a question that does not hold together says what is wrong
// and gives scripts nothing. Pure.
import type { Snippet } from "./notebook";
import type { Expr, Pattern, Stmt } from "./lang/ast";
import { BLOCKED } from "./lang/interp";
import { parse } from "./lang/parse";
import { cleanLine, secretLine } from "./teamPages";
import { sourceMark } from "./teamViews";

export type Kind = "number" | "text" | "choice";
export type Answer = number | string;
export interface Question {
  ask: string; name: string; kind: Kind; choices: string[];
  /** Absent until somebody answers, and when what is there is not of its kind: then `wrong` holds it, for the screen. */
  answer?: Answer; wrong?: string;
}

export const ASK_MOST = 120;
export const ANSWER_MOST = 200;
export const CHOICES_MOST = 12;
/** A whole question as text. */
const SOURCE_MOST = 8000;
const OPEN = "```moldscript question", CLOSE = "```";
export const isOpening = (line: string): boolean => /^```moldscript question\s*$/.test(line);
const line = (s: string, most: number): string => cleanLine(s.slice(0, most * 4), most).trim();

// ---- answers
const NUMBER = /^[-+]?(?:\d+|\d{1,3}(?:,\d{2,3})*,\d{3})?(?:\.\d+)?$/;
/** "1200", "1,200", "1,20,000" or "-3.5" as a number. Null for anything that could be meant another way. */
function toNumber(typed: string): number | null {
  const n = NUMBER.test(typed) && /\d/.test(typed) ? Number(typed.replace(/,/g, "")) : Number.NaN;
  // Only one that is written the same way again, so that what is read back is what was sent.
  return Number.isFinite(n) && Math.abs(n) <= Number.MAX_SAFE_INTEGER && NUMBER.test(String(n)) ? n + 0 || 0 : null;
}

function read(q: Pick<Question, "kind" | "choices">, words: string): Answer | null {
  if (q.kind === "number") return toNumber(words);
  return q.kind === "text" || q.choices.includes(words) ? words : null;
}

/** What a person typed as an answer, or why it cannot be one, in words for the screen. Nothing typed takes the answer away. */
export function answerFrom(q: Question, typed: string): { answer: Answer | undefined } | { problem: string } {
  const words = cleanLine(typed, ANSWER_MOST + 1).trim();
  if (!words) return { answer: undefined };
  if (Array.from(words).length > ANSWER_MOST) return { problem: `That is too long. An answer has at most ${ANSWER_MOST} letters.` };
  const answer = read(q, words);
  if (answer === null) return { problem: q.kind === "number" ? "This question asks for a number, like 1200 or 3.5." : "That is not one of the choices any more." };
  // With what is asked beside it too: "hunter2" alone says nothing, after "Password for the wifi" it does.
  if (secretLine(`${words}\n${q.name}: ${words}\n${q.name}=${words}\n${q.ask.replace(/\s+/g, "_")}: ${words}\n${q.ask.split(/\s+/)[0]}: ${words}`)) return { problem: "That looks like a secret, so it was not saved. Everyone who can open the page would see it." };
  return { answer };
}

/** An answer in a sentence. */
export const said = (a: Answer): string => (typeof a === "number" ? a.toLocaleString(undefined, { maximumFractionDigits: 20 }) : `“${a}”`);

// ---- as a snippet
export function questionSource({ ask, name, kind, choices }: Asks): string {
  return [OPEN, `ask: ${line(ask, ASK_MOST)}`, `name: ${name}`, `kind: ${kind}`, ...choices.map((c) => `choice: ${line(c, ANSWER_MOST)}`), CLOSE].join("\n");
}

/** The question a snippet holds, or null when it is any other text. */
export function readQuestion(source: string): Question | null {
  if (!source.trimStart().startsWith(OPEN) || source.length > SOURCE_MOST) return null;
  const lines = source.trim().split("\n");
  if (!isOpening(lines[0] ?? "") || lines.length < 2 || lines.findIndex((l, i) => i > 0 && l.startsWith("```")) !== lines.length - 1) return null;
  const all = lines.slice(1, -1).flatMap((l) => { const m = /^(\w+):(.*)$/s.exec(l); return m ? [[m[1], m[2]] as [string, string]] : []; });
  const one = (key: string, most: number) => line(all.find(([k]) => k === key)?.[1] ?? "", most);
  const kind = one("kind", 20), words = one("answer", ANSWER_MOST);
  if (kind !== "number" && kind !== "text" && kind !== "choice") return null;
  const choices = kind === "choice" ? [...new Set(all.flatMap(([k, v]) => (k === "choice" ? [line(v, ANSWER_MOST)] : [])))].filter(Boolean).slice(0, CHOICES_MOST) : [];
  const q: Question = { ask: one("ask", ASK_MOST) || "Untitled question", name: one("name", 60), kind, choices };
  const answer = words ? read(q, words) : undefined;
  return { ...q, ...(answer === null ? { wrong: words } : answer === undefined ? {} : { answer }) };
}

/** The same snippet with another answer. Every other line stays as it is, also one this Moldable does not know. */
export function withAnswer(source: string, answer: Answer | undefined): string {
  const lines = source.trim().split("\n").filter((l) => !l.startsWith("answer:"));
  if (answer !== undefined) lines.splice(-1, 0, `answer: ${answer}`);
  return lines.join("\n");
}

/** What the page asks: everything of a question but its answer. */
export type Asks = Pick<Question, "ask" | "name" | "kind" | "choices">;

/** The same snippet asking `next`. The answer stays while it still counts, and so does every line this Moldable does not know. */
export function withQuestion(source: string, next: Asks): string {
  const words = answerWords(readQuestion(source));
  const rest = source.trim().split("\n").slice(1, -1).filter((l) => !/^(?:ask|name|kind|choice|answer):/.test(l));
  return [...questionSource(next).split("\n").slice(0, -1), ...rest, ...(words !== undefined && read(next, words) !== null ? [`answer: ${words}`] : []), CLOSE].join("\n");
}
/** What stands there as the answer, also when it does not count as one. */
export const answerWords = (q: Question | null): string | undefined => (q?.answer === undefined ? q?.wrong : String(q.answer));

/** What is asked, in a sentence. */
export const asksSaid = ({ ask, name, kind, choices }: Asks): string =>
  `“${ask}”, ${kind === "choice" ? `one of ${choices.map((c) => `“${c}”`).join(", ")}` : kind === "number" ? "a number" : "a short text"}, called “${name}” in scripts`;

/** A snippet before and after, as a person reads them. What a question asks for is in both when that is what changed. */
export function readableBoth(before: string, now: string): [string, string] {
  const all = [before, now].map(readQuestion), [a, b] = all.map((q) => q && asksSaid({ ...q, ask: "" }));
  if (!a || !b || a === b) return [readable(before), readable(now)];
  const [was, is] = all.map((q) => q && [...(q.kind === "choice" ? q.choices.map((c) => `Choice: ${c}`) : [q.kind === "number" ? "A number" : "A short text"]), `Name in scripts: ${q.name}`].join("\n"));
  return [`${readable(before)}\n${was}`, `${readable(now)}\n${is}`];
}

/** A snippet as a person reads it. */
export function readable(source: string): string {
  const q = readQuestion(source);
  return q ? `${q.ask}\n${q.answer === undefined ? q.wrong ?? "No answer yet" : String(q.answer)}` : source;
}

// ---- names
const NAME = /^[A-Za-z_$][\w$]{0,39}$/;
// Words of the language: some of them the interpreter would take as a name, but no script could then read it.
const WORDS = new Set(("arguments async await break case catch class const continue debugger default delete do else enum export extends false finally for function get if import in "
  + "instanceof let new null of return set static super switch this throw true try typeof var void while with yield").split(" "));

/** Why scripts could not read an answer under this name, wherever the page is. `knows`: names every script has already. */
export function nameProblem(name: string, knows: (name: string) => boolean): string {
  if (!NAME.test(name)) return "Use letters, digits and _ only, and start with a letter.";
  if (BLOCKED.has(name) || WORDS.has(name)) return `Scripts cannot use “${name}” as a name.`;
  return knows(name) ? `Scripts already have something called “${name}”.` : "";
}

/** The question's words as a name nothing else has: "Budget for May" is `budgetForMay`. */
export function nameFor(ask: string, free: (name: string) => boolean): string {
  const words = ask.normalize("NFD").replace(/\p{M}/gu, "").replace(/['’]/g, "").match(/[A-Za-z0-9]+/g) ?? [];
  const name = words.map((w, i) => (i ? `${w[0]?.toUpperCase()}${w.slice(1).toLowerCase()}` : w.toLowerCase())).join("").replace(/^\d+/, "").slice(0, 30);
  const base = name ? `${name[0]?.toLowerCase()}${name.slice(1)}` : "answer";
  let n = 1;
  while (n < 1000 && !free(n === 1 ? base : `${base}${n}`)) n++;
  return n === 1 ? base : `${base}${n}`;
}

// ---- what the page's scripts have to do with it
/** `made`: what a script puts at the top of the page's scope by saying so. `gives`: that, and what it sets there. `reads`: every word in it. */
interface Names { made: Set<string>; gives: Set<string>; reads: Set<string> }
const known = new Map<string, Names>();

function namesIn(p: Pattern | Expr, out: Set<string>): void {
  switch (p.type) {
    case "Id": out.add(p.name); break;
    case "Default": namesIn(p.target, out); break;
    case "ObjPat": for (const x of p.props) namesIn(x.value, out); if (p.rest) namesIn(p.rest, out); break;
    case "ArrPat": for (const x of p.elems) if (x) namesIn(x, out); if (p.rest) namesIn(p.rest, out); break;
  }
}

/** Read once for each text: a page is drawn again at every key typed in it. */
function namesOf(source: string): Names {
  let names = known.get(source);
  if (names) return names;
  names = { made: new Set(), gives: new Set(), reads: new Set(source.match(/[A-Za-z_$][\w$]*/g) ?? []) };
  let top: Stmt[] = [];
  try { top = parse(source); } catch { /* It does not run as it is, so it makes nothing. */ }
  for (const st of top) {
    if (st.type === "Var") for (const d of st.decls) namesIn(d.target, names.made);
    else if (st.type === "FnDecl") names.made.add(st.fn.name);
    else if (st.type === "Expr" && st.expr.type === "Assign") namesIn(st.expr.target, names.gives);
  }
  for (const n of names.made) names.gives.add(n);
  if (known.size >= 500) known.clear();
  known.set(source, names);
  return names;
}

export interface Asked {
  questions: Map<string, Question>;
  /** What scripts are given, by name: undefined for a question without an answer. */
  values: Map<string, Answer | undefined>;
  /** What is asked, by name. */
  asks: Map<string, string>;
  /** Why scripts are not given the answer of a question, by snippet. */
  problems: Map<string, string>;
}

/** Why a name is taken on this page, or "". */
export function takenOn(snippets: readonly Snippet[], name: string): string {
  if (snippets.some((s) => s.kind === "text" && readQuestion(s.source)?.name === name)) return `Another question here is called “${name}” too.`;
  return madeOn(snippets, name);
}
const madeOn = (snippets: readonly Snippet[], name: string): string => (snippets.some((s) => s.kind !== "text" && namesOf(s.source).made.has(name)) ? `A script here makes its own “${name}”.` : "");

/** How many snippets read the answer of this question by its name, where scripts are given it. */
export const readersOf = (snippets: readonly Snippet[], { questions, problems }: Asked, id: string): number => {
  const name = problems.has(id) ? undefined : questions.get(id)?.name;
  return name ? snippets.filter((s) => s.kind !== "text" && namesOf(s.source).reads.has(name)).length : 0;
};

/** The questions of a page. An answer goes to scripts only where its name can mean nothing else on the page. */
export function askedOn(snippets: readonly Snippet[], knows: (name: string) => boolean): Asked {
  const out: Asked = { questions: new Map(), values: new Map(), asks: new Map(), problems: new Map() };
  const count = new Map<string, number>();
  for (const s of snippets) {
    const q = s.kind === "text" ? readQuestion(s.source) : null;
    if (q) { out.questions.set(s.id, q); count.set(q.name, (count.get(q.name) ?? 0) + 1); }
  }
  if (!out.questions.size) return out;
  for (const [id, q] of out.questions) {
    const problem = nameProblem(q.name, knows)
      || ((count.get(q.name) ?? 0) > 1 ? `Another question here is called “${q.name}” too.` : "")
      || madeOn(snippets, q.name);
    if (problem) out.problems.set(id, problem); else { out.values.set(q.name, q.answer); out.asks.set(q.name, q.ask); }
  }
  return out;
}

/** The snippets whose names a script reads, and through them the questions it depends on. */
const givers = (s: Snippet, snippets: readonly Snippet[]): Snippet[] =>
  snippets.filter((x) => x.kind !== "text" && x.id !== s.id && [...namesOf(x.source).gives].some((n) => namesOf(s.source).reads.has(n)));

export type Used = ReadonlyMap<string, Answer | undefined>;
/** The answers that a script's result comes from, its own and those of what it reads from other snippets. `ran`: what those had when they ran last. */
export function usedBy(s: Snippet, snippets: readonly Snippet[], { values }: Asked, ran?: (id: string) => Used | undefined): Used {
  const names = new Set<string>(), seen = new Set<string>([s.id]), todo = [s];
  if (!values.size) return new Map();
  for (let at = todo.pop(); at; at = todo.pop()) {
    for (const n of values.keys()) if (namesOf(at.source).reads.has(n)) names.add(n);
    for (const x of givers(at, snippets)) if (!seen.has(x.id)) { seen.add(x.id); todo.push(x); }
  }
  const before = ran ? givers(s, snippets).map((x) => ran(x.id)) : [];
  return new Map([...names].sort().map((n) => {
    const old = before.find((u) => u?.has(n) && u.get(n) !== values.get(n));
    return [n, old ? old.get(n) : values.get(n)];
  }));
}

/** Tells two sets of answers apart. Undefined for none. */
export const answersMark = (used: Used): string | undefined => (used.size ? sourceMark(JSON.stringify([...used].map(([n, a]) => [n, a ?? null]))) : undefined);
/** The same for all that is answered on a page. */
export const pageAnswers = (snippets: readonly Snippet[]): string | undefined =>
  answersMark(new Map(snippets.flatMap((s) => { const q = s.kind === "text" && readQuestion(s.source); return q ? [[s.id, q.answer] as [string, Answer | undefined]] : []; })));

/** What of a result was made with an answer that is not the one there is now, in words, or "". */
export function olderSaid(used: Used, { values, asks }: Asked): string {
  const old = [...used].filter(([n, a]) => !values.has(n) || values.get(n) !== a), [first] = old;
  if (!first) return "";
  const [n, was] = first, now = values.get(n);
  const then = was === undefined ? "had no answer when this ran" : `was ${said(was)} when this ran`;
  const since = !values.has(n) ? "scripts do not get it any more" : now === undefined ? "it has no answer now" : `it is ${said(now)} now`;
  return `Made with an older answer: “${asks.get(n) ?? n}” ${then}, and ${since}.${old.length > 1 ? ` ${old.length - 1} more changed too.` : ""} Run the page again to use what is there now.`;
}
/** The questions a result had no answer for, in words, or "". */
export function missingSaid(used: Used, { values, asks }: Asked): string {
  const none = [...used].flatMap(([n, a]) => (a === undefined && values.has(n) && values.get(n) === undefined ? [`“${asks.get(n)}”`] : []));
  return none.length ? `${none.join(", ")} ${none.length === 1 ? "has" : "have"} no answer yet, so this ran without ${none.length === 1 ? "it" : "them"}.` : "";
}
