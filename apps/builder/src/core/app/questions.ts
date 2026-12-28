// A question first (plan first): how much a request for a new app says, the one or two questions the planner may ask when it
// says too little, and how the answers go back with the person's words. Pure and small: the chat reads it without the prompts.

/** One question, with the answers a person can tap. No answers when the planner gave none worth tapping: then it is typed. */
export interface PlanQuestion { question: string; choices: string[] }

export const MAX_QUESTIONS = 2;
const MAX_CHOICES = 4;
const MAX_CHOICE_CHARS = 48;
const MAX_QUESTION_CHARS = 240;

// ---------------------------------------------------------------------------------------------------------------------
// How much a request says

/**
 * `clear`: it says what the app keeps or does, or names a tool everybody pictures the same way, so it is built at once.
 * `open`: the planner decides, and mostly builds. `thin`: hardly more than a subject, so the planner is told to ask unless
 * the words can only mean one app. `bare`: no subject at all ("make me an app"), so there is nothing to plan from.
 */
export type Says = "clear" | "open" | "thin" | "bare";

/** Words that say that an app is wanted, not which. */
const FILLER = new Set(`a an the and or of for to in on at by from with my our me we i i'm im it its is are be can could would should will you your please hey hi
want wants need needs like make makes making create build built design give get some something anything thing things stuff that this which where who what so just also new
app apps application applications program software tool tools-app website site page system platform solution dashboard tracker tracking track manager management manage planner planning organizer organiser organize organise maker helper help helps
simple easy nice good great best cool useful better beautiful modern small little big basic full complete quick fast one`.split(/\s+/));
/** Words that say who or where it is for. They narrow an app down, but do not say what it does. */
const WHO = new Set("team teams work office business company shop store school class family home house personal friends people everyone us myself group club department project projects startup".split(" "));

/** Tools that mean the same app to everybody. English only: in another language the planner decides. */
const KNOWN = [
  /\b(timers?|stopwatch|pomodoro|metronome|alarm clock|world clock|countdown|tally|counter)\b/,
  /\b(calculator|converter|dice|coin flip|password generator|random (name|number)( picker| generator)?)\b/,
  /\b(tic[- ]?tac[- ]?toe|noughts and crosses|chess|checkers|sudoku|minesweeper|hangman|snake|tetris|2048|solitaire|connect four|memory (card )?game)\b/,
  /\b(habit tracker|shopping list|grocery list|packing list|to[- ]?do( list| app)?|todo( list| app)?|kanban( board)?|flash ?cards?|journal|diary)\b/,
];

/** Writing with no spaces between words, with about how many characters make one. */
const UNSPACED: readonly [RegExp, number][] = [[/[\u3040-\u30ff\u3400-\u9fff]/g, 2], [/[\u0e00-\u0eff\u1000-\u109f\u1780-\u17ff]/g, 5]];

/** How many words of `text` say something about the app. */
function subjects(text: string): number {
  let count = 0, rest = text;
  for (const [marks, perWord] of UNSPACED) {
    count += Math.ceil((text.match(marks)?.length ?? 0) / perWord);
    rest = rest.replace(marks, " ");
  }
  const words = rest.match(/[\p{L}\p{N}][\p{L}\p{M}\p{N}'-]*/gu) ?? [];
  return count + words.filter((w) => !FILLER.has(w) && !WHO.has(w)).length;
}

/** `more`: what came along with the words. A list or a file to make the app from says it all; a project says what it is about. */
export function howMuchItSays(request: string, more: { material?: boolean; background?: boolean } = {}): Says {
  if (more.material) return "clear";
  const text = request.toLowerCase().replace(/’/g, "'").replace(/\s+/g, " ").trim();
  const said = subjects(text);
  if (said >= 8 || KNOWN.some((k) => k.test(text))) return "clear";
  // "Customers, orders and follow-ups": three things named are what the app keeps or shows.
  const named = text.split(/[,;:•]|\s(?:and|und|et|y|e|и)\s/).filter((p) => subjects(p) > 0).length;
  if (named >= 3 && said >= 4) return "clear";
  // "Workout log with progress chart": it says what it is and what it must have.
  const having = /\s(?:with|that|showing|including)\s(.+)$/.exec(text);
  if (having && said >= 3 && subjects(having[1]) >= (said >= 4 ? 1 : 2)) return "clear";
  if (said >= 2 || more.background) return "open";
  if (said === 1) return "thin";
  return [...text.matchAll(/[\p{L}]+/gu)].some(([w]) => WHO.has(w)) ? "thin" : "bare";
}

/** For a request with no subject at all there is nothing to plan from, so Builder asks these itself, without a model. */
export const BARE_QUESTIONS: readonly PlanQuestion[] = [
  { question: "What should the app help you with?", choices: ["Keep a list of things", "Follow something over time", "Plan work or events", "Work out a number"] },
  { question: "Who will use it?", choices: ["Just me", "My team"] },
];

// ---------------------------------------------------------------------------------------------------------------------
// Reading the questions

const tidy = (s: string): string => s.replace(/[*_`]+/g, "").replace(/\s+/g, " ").trim().replace(/^["“']+|["”']+$/g, "").trim();
const clip = (s: string, max: number): string => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);
/** The box under the question is for any other answer, so a choice that says no more than "other" is left out. */
const OTHER = /^(other|others|something else|none( of these)?|not sure|both|all( of (them|these|the above))?)\b.{0,12}$/i;

/** A `@@ASK question | answer | answer` line, or null when it asks nothing. */
function readQuestion(line: string): PlanQuestion | null {
  const [head = "", ...rest] = line.split("|");
  const question = clip(tidy(head).replace(/^\d+[.)]\s*/, ""), MAX_QUESTION_CHARS);
  if ((question.match(/[\p{L}\p{N}]/gu)?.length ?? 0) < 4) return null;
  const choices: string[] = [];
  for (const raw of rest) {
    const choice = tidy(raw.replace(/^\s*(?:[-•]|\d+[.)]|[a-d][.)])\s+/i, "")).replace(/\.$/, "");
    if (!choice || choice.length > MAX_CHOICE_CHARS || OTHER.test(choice)) continue;
    if (!choices.some((c) => c.toLowerCase() === choice.toLowerCase())) choices.push(choice);
  }
  return { question, choices: choices.length > 1 ? choices.slice(0, MAX_CHOICES) : [] };
}

/** The questions a planning reply (without its reasoning) asks in place of a plan, two at most, or none when it is a plan. */
export function readQuestions(reply: string): PlanQuestion[] {
  const text = reply.trim();
  if (!text.startsWith("@@ASK")) return [];
  const asked: PlanQuestion[] = [];
  for (const [, line] of text.matchAll(/^[ \t]*@@ASK[ \t]+(.+)$/gm)) {
    const q = readQuestion(line);
    if (q && !asked.some((a) => a.question === q.question)) asked.push(q);
    if (asked.length === MAX_QUESTIONS) break;
  }
  return asked;
}

// ---------------------------------------------------------------------------------------------------------------------
// The answers

/**
 * The answers as the lines that go under the person's first words. One question's answer stands alone. With two, each line
 * carries its question. `typed` is what they wrote instead of tapping: it answers the only question still open, or all of them.
 */
export function answerText(questions: readonly PlanQuestion[], picks: readonly (string | undefined)[], typed = ""): string {
  const said = typed.trim();
  const open = questions.filter((_, i) => !picks[i]);
  const lines = questions.map((q, i) => {
    const answer = picks[i] ?? (open.length === 1 ? said : "");
    return answer && (questions.length === 1 ? answer : `${q.question} ${answer}`);
  }).filter(Boolean);
  if (said && open.length !== 1) lines.push(said);
  return lines.join("\n");
}

/** The questions as the planner is reminded of them, so that it asks nothing more. */
export const askedText = (questions: readonly PlanQuestion[]): string => questions.map((q) => q.question).join(" ");
