// What the engine does with a plan once there is one (plan first, docs/design/builder-plan-first.md): keep it with the app,
// show it to the person in plain words, plan a large change against it, and check the finished app against its DONE WHEN
// list. The meta-prompt that writes the first plan is in prompt.ts; everything here reads or extends that plan.
// Pure: no DOM, no Preact.
import { BLOCKS } from "./blocks";
import { type Minded, notesText } from "../appnotes";
import { MAX_CHANGE_PLAN_CHARS } from "./history";
import { CHANGE_MARK, clip, doneWhen, MAX_DONE_WHEN, type PlanPart, planForPeople, withAnswer } from "./planread";
import { jobsOf, jobWords } from "./jobs";
import { platformPromptLines } from "./platform";
import { EDIT_PROMPT_TOKEN_BUDGET, estimateTokens, fitBrief, type PromptMessage, stripThinking } from "./prompt";
import { TEAM_PLAN_TEXT, tablesOf } from "./records";
import { workText } from "./worked";
import { toolsOf } from "./tools";

export { clip, doneWhen, MAX_DONE_WHEN, type PlanPart, planForPeople, withAnswer };

/** The most tokens a change-planning reply may take: a few lines, never the app. */
export const CHANGE_PLAN_MAX_TOKENS = 2000;
/** The most tokens the review reply may take: one line, or a few edit blocks. */
export const REVIEW_MAX_TOKENS = 4000;
/** A change plan shorter than this says nothing the change did not. */
const CHANGE_PLAN_MIN_CHARS = 40;
/** The most later changes folded into the brief that is sent; older ones are already in the file. */
const MAX_FOLDED_CHANGES = 8;

// ---------------------------------------------------------------------------------------------------------------------
// The plan kept with the app

/** The parts of an app's history the stored plan is read from. */
export interface PlanHistory {
  turns: readonly { ask: string; plan?: string }[];
  head: number;
}

/**
 * The plan of the app as it stands at `head`: the first turn's brief, then the plan of each large change made since,
 * oldest first. Undo moves `head` back, so an undone change's plan drops out by itself. Undefined when the app was made
 * without a plan (an old draft, a small-memory model, a plan that failed).
 */
export function storedBrief(app: PlanHistory | undefined): string | undefined {
  const brief = app?.turns[0]?.plan?.trim();
  if (!app || !brief) return undefined;
  // A change made without a plan is told in the person's words: the next planner has to know what the app has become.
  const changes = app.turns
    .slice(1, app.head + 1)
    .filter((turn) => turn.plan?.trim() || (turn.ask.trim().length >= SHORT_CHANGE_CHARS && !SMALL_CHANGE.test(turn.ask) && !LOOKS.test(turn.ask)))
    .slice(-MAX_FOLDED_CHANGES)
    .map((turn) => foldedChange(turn.ask, turn.plan ?? ""));
  return [brief, ...changes].join("\n\n");
}

/** The brief with one more change folded in, as `storedBrief` will give it once the turn is kept. */
export function foldChange(brief: string, ask: string, changePlan: string): string {
  return `${brief}\n\n${foldedChange(ask, changePlan)}`;
}

function foldedChange(ask: string, plan: string): string {
  return `${CHANGE_MARK} (the person asked: ${clip(ask.replace(/\s+/g, " ").trim(), 200)})${plan.trim() ? `\n${plan.trim()}` : ""}`;
}

// ---------------------------------------------------------------------------------------------------------------------
// One question, when it truly matters

const ASK_LINE = /^\s*@@ASK[ \t]+(.+)$/m;

/**
 * The single question a planning reply asks in place of a plan, or null when it is a plan (or anything else). Only a reply
 * that starts with the marked line counts, so a plan that merely mentions a question is still a plan.
 */
export function planQuestion(reply: string): string | null {
  const text = stripThinking(reply).trim();
  if (!text.startsWith("@@ASK")) return null;
  const question = ASK_LINE.exec(text)?.[1]?.replace(/\s+/g, " ").trim() ?? "";
  return question.length >= 8 ? clip(question, 240) : null;
}

// ---------------------------------------------------------------------------------------------------------------------
// Planning a large change

const SMALL_CHANGE = /^\s*(?:please\s+)?(?:rename|recolou?r|reword|rephrase|fix|undo|revert|remove|delete|hide|move|swap|align|centre|center|resize|shrink|enlarge|tidy|polish|make\s+(?:it|the|this|that|them)\b)/i;
const LOOKS = /\b(?:fonts?|bigger|smaller|larger|wider|narrower|taller|shorter|bold|italic|padding|margin|spacing|rounded|radius|shadow|darker|lighter|brighter|typo|spelling|wording)\b/i;
export const BUILDS = /\b(?:add|adds|adding|new|create|build|include|introduce|support|keep|link|connect|split|separate|turn\s+into|show|let\s+(?:me|us|people)|allow|able\s+to|so\s+(?:that\s+)?i\s+can|i\s+want\s+to|track|keep\s+track|record|remember|calculate|sum|total|filter|sort|search|group|remind|export|import|undo|history|archive|repeat|recurring|schedule)\b/i;
const THINGS = /\b(?:view|views|page|pages|screen|screens|tab|tabs|section|sections|mode|chart|graph|report|summary|dashboard|calendar|categor(?:y|ies)|tags?|filters?|search|totals?|stats|statistics|streaks?|goals?|budgets?|reminders?|timer|form|lists?|tables?|board|column|columns|settings|history|notes?|due\s+dates?|priorit(?:y|ies)|subtasks?)\b/i;
/** A change this long describes something to work out, whatever its words. */
const LONG_CHANGE_CHARS = 120;
/** A change this short is a tweak, whatever its words. */
const SHORT_CHANGE_CHARS = 12;

/** Words that rename, take out or put together something, and what they are said of when only the page changes. */
const RESHAPES = /\b(?:rename|remove|delete|drop|replace|merge|combine|split|call)\b|\bchange\b.{1,60}\bto\b|\btake\b.{0,40}\bout\b|\bget rid of\b/i;
export const ON_PAGE = /\b(?:buttons?|headings?|headers?|titles?|labels?|captions?|placeholders?|tabs?|icons?|colou?rs?|columns?|words?|texts?)\b/i;
/** Said of records that are already there. */
const SAVED = /\b(?:already|existing|old|saved)\b.{0,20}\b(?:saved|entered|added|records?|items?|entries|data)\b/i;
/** Several records in one go: "tick several and change them together", "bulk reject". */
const IN_BULK = /\b(?:in\s+)?bulk\b|\b(?:several|multiple|many|selected|ticked)\b.{0,60}\b(?:at\s+once|together|in\s+one\s+go|change|remove|delete|move|assign|update|edit)\b|\b(?:change|remove|delete|move|assign|update|edit|tick|select)\b.{0,60}\b(?:several|multiple|many|all\s+at\s+once|in\s+one\s+go)\b/i;

/** Whether the change's words name something the app keeps: a table, a field, or a word of a choice field. */
export function namesSaved(text: string, html: string): boolean {
  const said = ` ${plainWords(text)} `;
  const has = (name: string): boolean => {
    const w = plainWords(name);
    // "Change the name to…" is said of the app itself more often than of a field.
    return w.length > 2 && w !== "name" && w !== "title" && [w, `${w}s`, `${w}es`, w.replace(/y$/, "ies")].some((form) => said.includes(` ${form} `));
  };
  return tablesOf(html).some((t) => [t.name, t.one, t.many].some(has) || t.fields.some((f) => has(f.name) || (f.options ?? []).some(has)));
}
const plainWords = (s: string): string => s.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** Whether a change reaches what the app has saved: several records at once, or something kept that is renamed or taken out. */
export function reachesSaved(text: string, html: string): boolean {
  const page = ON_PAGE.test(text) || LOOKS.test(text);
  if (IN_BULK.test(text) && !page) return true;
  return RESHAPES.test(text) && (SAVED.test(text) || (!page && (/\beverywhere\b/i.test(text) || namesSaved(text, html))));
}

/**
 * Whether a change is worth a short plan before it is made: it reads like a new feature (it says to build something: add,
 * new, track, let me…, and names a thing an app has: a view, a page, a chart, a filter…), it is long, or it is short but
 * reaches records already saved (`html`, the app's file, says what it keeps). Other renames, colours, sizes, wording and fixes
 * are small, and so is anything a few words long. A heuristic: a wrong guess costs one short turn, or skips one.
 */
export function isLargeChange(ask: string, html = ""): boolean {
  const text = ask.replace(/\s+/g, " ").trim();
  if (text.length < SHORT_CHANGE_CHARS) return false;
  if (text.length >= LONG_CHANGE_CHARS || reachesSaved(text, html)) return true;
  if (SMALL_CHANGE.test(text) || LOOKS.test(text)) return false;
  return BUILDS.test(text) && THINGS.test(text);
}

/** What an app holds today, read from its file: its views, tables, tools and jobs in one line each. "" when it has none of them. */
export function appNow(html: string): string {
  const lines: string[] = [];
  const views = [...new Set([...html.matchAll(/<section\b[^>]*\bdata-tab="([^"<>]{1,40})"/gi)].map((m) => m[1] ?? ""))];
  if (views.length > 1) lines.push(`Views: ${views.join(", ")}`);
  for (const t of tablesOf(html)) {
    const type = (f: (typeof t.fields)[number]) => `${f.name} ${f.works ? workText(f.works) : f.type}${f.required ? "!" : ""}${f.options ? ` (${f.options.join(" | ")})` : ""}${f.table ? ` to ${f.table}` : ""}`;
    lines.push(`Table ${t.name}: ${t.fields.map(type).join(", ")}`);
  }
  for (const t of toolsOf(html)) lines.push(`Tool ${t.id}: ${t.title} (${t.input.map((f) => f.name).join(", ") || "no input"}; ${t.does})`);
  for (const j of jobsOf(html)) lines.push(`Scheduled job ${j.id}: ${j.title}, ${jobWords(j.when).toLowerCase()}`);
  return lines.length > 0 ? `What the app holds now (its file; where the plan says otherwise, this is right):\n${lines.join("\n")}` : "";
}

const CHANGE_SYSTEM_PROMPT = `You are a senior product planner for Builder, the no-code app maker inside Mini, a desktop app platform. An app already exists and was built from the plan below. The person now asks for a change that adds something new. A second model will edit the app's single HTML file. It cannot ask questions and it changes only what its prompt spells out. Your job is to write a short change plan for it.

HOW TO WORK (think it through silently; write only the change plan)
1. Keep what the person said, exactly: every name, field, number and word. Answer in the language the person wrote in.
2. Fit the change into the app that exists: reuse its data, its saved keys and its screen. Say what is added and what changes; everything else stays as it is.
3. Fill in what they left out: fields and defaults, where the new control goes, what happens with empty input, zero, duplicates and deleting, and what data saved before the change looks like afterwards (old entries must keep working).
   Adding a field to a table is safe: old records have it empty. To rename one, use the new name everywhere and declare "moved": {"newName": "oldName: oldType"} in that table: Mini shows the old values under the new name, and nothing is copied. A field may take another type: values that fit it are shown, the others are kept out of sight.
   To rename a word of a choice field, keep the old word last in its list and rewrite the saved records that have it once at start; until then records with the old word show and filter like the new one.
   An app that already keeps a list under an "app:" key keeps it there, with nothing moved, unless the change is for Mini's Agent or another app to use those records. Then move them once: read the old list, add() each to the table, and remove the old key.
4. Stay inside what Mini gives an app (below); swap in the closest thing it can do for the rest, and say so.
5. Keep it small. Big rewrites are slow, so plan the one change asked for, done fully. Choose sensible defaults yourself; never leave a question open.

WHAT MINI GIVES THE APP (nothing else exists for it)
- One HTML file, plain JavaScript, charts and pictures as inline SVG or canvas.
${platformPromptLines().join("\n")}
${TEAM_PLAN_TEXT}
- Not there: accounts, sign-in, roles or records only some people may see, APIs that need a key, camera and microphone, running programs, work while the app is closed other than reminders and scheduled jobs.

TOKEN BUDGET
The editor's whole prompt (its instructions, the current file, the plan and your change plan) must fit in ${EDIT_PROMPT_TOKEN_BUDGET} tokens. Keep the change plan under 250 words; anything longer is cut from the end.

OUTPUT FORMAT (plain text, these headings, in this order; no code, no HTML, no markdown fences, nothing before or after). CHANGE, DOES and DONE WHEN are shown to the person, so write them in everyday words with no key names or code.
CHANGE: <what is added or changed, one sentence>
DATA: <new or changed tables and fields with their type, and any "app:" key; "No change" when there is none>
DOES: <what the person does and exactly what happens, with the edge cases>
JOB: <only when the change adds or changes a scheduled job, also when the plan above says there is none: its id, its times, what it reads, does and saves, and what it says when there is nothing to do; leave the line out otherwise>
DONE WHEN: <1-3 plain statements that must be true after the change, which someone could check by clicking>`;

export function changeSystemPrompt(): string {
  return CHANGE_SYSTEM_PROMPT;
}

/** Other people use the app (sayFirst.ts): the lines that say what a change means for them, said before it is made. */
export const PEOPLE_FORMAT = `PEOPLE: <1-3 short sentences, each on a line of its own, on what is different in the app for the people who use it. Say it of the app ("Each task has a due date, and late ones come first"), so that the same words can be shown to them. Name what goes away too>
RECORDS: <start with "Stays:" when everything people put in is still there and still shows, or with "Goes:" when some of it is taken out, changed or no longer shown. Then one or two short sentences: what happens to it, and what records from before the change look like>
Use everyday words in both: no field names, keys or code, and nothing about how it is made.`;

const PEOPLE_TEXT = `

OTHER PEOPLE ALREADY USE THIS APP. After DONE WHEN, write these two parts as well. They are shown before the change is made.
${PEOPLE_FORMAT}`;

/**
 * The planning turn before a large change: the plan the app was built from, then the change the person asked for. `catalog` is
 * what the app may read from other apps (`catalogText`), when the change is about any of it. `now` is what the app's file holds
 * today (`appNow`), which the plan may have fallen behind. `people`: others use the app, so the plan also says what it means for them.
 */
export function changePlanMessages(brief: string, change: string, notes?: Minded, catalog?: string, now = "", people = false): PromptMessage[] {
  const system = people ? `${CHANGE_SYSTEM_PROMPT}${PEOPLE_TEXT}` : CHANGE_SYSTEM_PROMPT;
  const asked = `${now ? `${now}\n\n` : ""}The change the person asked for:\n${change}${notesText(notes)}${catalog ? `\n\n${catalog}` : ""}\n\nWrite the change plan.`;
  const intro = "The plan the app was built from:";
  const fitted = fitBrief(brief, estimateTokens(system) + estimateTokens(intro) + estimateTokens(asked) + CHANGE_PLAN_MAX_TOKENS);
  return [
    { role: "system", content: system },
    { role: "user", content: fitted ? `${intro}\n${fitted}\n\n${asked}` : asked },
  ];
}

/** A change-planning reply as a plan the editor can read, or null when it holds none (it is an app, edits, or too short). */
export function cleanChangePlan(reply: string): string | null {
  let text = stripThinking(reply)
    .replace(/^\s*```[a-z]*\s*\n?/i, "")
    .replace(/\n?```\s*$/, "");
  const app = text.search(/@@APP|@@SAY|@@ASK|<!doctype|<html[\s>]|<<<<<<< SEARCH/i);
  if (app >= 0) text = text.slice(0, app);
  text = clip(text.trim(), MAX_CHANGE_PLAN_CHARS);
  return text.length >= CHANGE_PLAN_MIN_CHARS ? text : null;
}

// ---------------------------------------------------------------------------------------------------------------------
// Checking the app against its plan

/** The one line a review answers with when every statement holds. */
export const REVIEW_OK = "@@OK";

const REVIEW_SYSTEM_PROMPT = `You are a careful reviewer for Builder, the no-code app maker inside Mini. You are given a list of statements that must be true of an app, and the app's single HTML file. Read the code and decide, for each statement, whether a person clicking through the app would find it true.

REPLY WITH EXACTLY ONE OF THESE
- When every statement holds, one line and nothing else: ${REVIEW_OK}
- When something is missing or wrong, edit blocks that fix it and nothing else, in exactly this format:
<<<<<<< SEARCH
(exact lines copied from the file)
=======
(replacement lines)
>>>>>>> REPLACE

RULES
- Fix only what a statement needs. Do not restyle, rename, reorder or add anything that is not asked for.
- SEARCH text must match the file character for character and be unique in it; keep each block small; use several blocks. Do not rewrite the whole file. Do not write a header.
- Keep the app's rules: everything inline, no external requests, records through mini.table() as the page declares them and settings under "app:" keys, events attached in the script, every function called (${Object.keys(BLOCKS).join("(), ")}() are Mini's own and work, though the file does not define them), colours only through the CSS variables, no emoji and no alert(), the file no larger than the change needs.
- This whole prompt is kept inside a ${EDIT_PROMPT_TOKEN_BUDGET}-token budget, and your reply must be short: at most a few small edit blocks.`;

export function reviewSystemPrompt(): string {
  return REVIEW_SYSTEM_PROMPT;
}

/**
 * The review turn: the DONE WHEN statements and the current file. Null when there is nothing to check, or when the file is
 * too large for the prompt to hold its token budget (the review is then skipped; the checks and the smoke run have passed).
 */
export function reviewMessages(statements: readonly string[], html: string): PromptMessage[] | null {
  if (statements.length === 0) return null;
  const user = `These must be true of the app:\n${statements.map((s, i) => `${i + 1}. ${s}`).join("\n")}\n\nThe app's file:\n${html}\n\nReply with ${REVIEW_OK}, or with edit blocks that fix what is missing.`;
  if (estimateTokens(REVIEW_SYSTEM_PROMPT) + estimateTokens(user) > EDIT_PROMPT_TOKEN_BUDGET) return null;
  return [
    { role: "system", content: REVIEW_SYSTEM_PROMPT },
    { role: "user", content: user },
  ];
}

/** Whether a review reply says everything holds (and offers no edits). */
export function reviewHolds(reply: string): boolean {
  const text = stripThinking(reply);
  return !text.includes("<<<<<<< SEARCH") && /^\s*@@OK\b/m.test(text);
}
