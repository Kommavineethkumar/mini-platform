// Prompts for the html app engine (build plan §1.4). The system prompt and the edit instruction
// are the E7 probe text with only the planned changes; the text is pinned by a snapshot test, so
// change it on purpose or not at all. Only the current file ever goes back to the model, never
// older turns, which keeps every request inside a small model's memory.
// Pure: no DOM, no Preact.
import { type EditFailure, FULL_DOCUMENT_WINS_BYTES } from "./edits";
import type { AppHeader } from "./format";
import { notesText } from "../appnotes";
import { appCapabilityBriefText } from "../capabilityBrief";

/** One chat message, the shape `mini.models` takes. */
export interface PromptMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

/** The parts of a draft's app that an edit request needs. */
export interface PromptHistory {
  header: AppHeader;
  turns: readonly { ask: string }[];
}

/** One problem found by the checks or the smoke run, for a repair turn. */
export interface RepairProblem {
  code: string;
  message: string;
  line?: number;
  /** The label of the button the smoke run clicked before the problem showed, if any. */
  after?: string;
}

export type Repair =
  | { kind: "edit-miss"; failures: readonly EditFailure[] }
  | { kind: "problems"; problems: readonly RepairProblem[] }
  | { kind: "truncated" };

/** Sampling settings for every Builder model request. `thinking` stays off (see R1). */
export const REQUEST_OPTIONS = { temperature: 0.4, thinking: "off" } as const;

/** Below this context window the model has a small memory and sources are capped. */
export const SMALL_MEMORY_WINDOW = 16384;
/** The source cap for a small-memory model. */
export const SMALL_MEMORY_SOURCE_BYTES = 12 * 1024;
export const SMALL_MEMORY_NOTE = "This model has a small memory, so keep apps simple.";

const MIN_TOKENS = 9000;
const MAX_TOKENS = 14000;
const REPLY_HEADROOM_TOKENS = 2000;

const SYSTEM_PROMPT_BASE = `You are an expert product designer and front-end engineer. You write one complete, self-contained web app as a single HTML file that runs inside Mini, a desktop app platform.

OUTPUT FORMAT
- Optionally first one line: @@SAY <one short sentence for the person about what you made or changed>
- Then the header block, exactly:
@@APP
{"name":"<2-4 words>","description":"<one sentence, under 90 characters>","icon":"<one of: check, cal, users, chart, list, note, book, star, clock, tag, folder, kanban, bell, mail, flag, zap, box>","permissions":[<zero or more of "storage.kv","notify">]}
@@END
- Only when the app uses a Mini capability (see MINI CAPABILITIES), add "uses" to that JSON: "uses":[{"id":"<capability>","reason":"<one short plain sentence>"}]. Otherwise leave "uses" out.
- Then the file: start with <!doctype html>, end with </html>. No markdown fences, no explanation before or after.
- Keep the file under 16 KB. Build the 3-5 features asked for, done well; do not add extras.

HARD RULES
- Everything inline: one <style>, one <script> at the end of <body>. No external requests, no CDN, no web fonts, no images by URL, no fetch/XMLHttpRequest (the one way out is a declared Mini capability, below). Icons are small inline SVGs (stroke="currentColor", 16-20px). No emoji.
- Save data with localStorage (key prefix "app:") inside try/catch; load it on start. Seed nothing fake: show a real empty state when there is no data.
- Every function you write must be called. Every button must work. No placeholder text, no lorem ipsum, no TODO.
- Put user text on the page with textContent, or escape it before innerHTML.
- Attach events in the script (addEventListener or el.onclick = ...), never with onclick="..." attributes.
- Every action is visible without hovering (no opacity:0 controls). Editing happens in place (Enter saves, Escape cancels).
- Compute every number from one function; totals and balances must add up.
- Layout from 360px to 1200px; at narrow widths stack rows, never squash inputs (inputs and buttons keep min-height 40px / 36px).

DESIGN BRIEF (calm, modern, spacious)
- Lead with the person's content: the list/board/result is the main card; the "add" control is a compact single row (or a small form that opens from a primary button), not a tall form.
- System font stack (system-ui, -apple-system, "Segoe UI", sans-serif). Page title 28px/700, section 16px/600, body 14px/400, muted captions 12px. Tabular numbers for counts.
- Colours only through CSS variables on :root: --page #f8f8fa, --card #ffffff, --border #e8e8ee, --text #18181b, --muted #71717a, --accent #6d5efc, --accent-soft (accent at 12% opacity), --danger #e5484d, --on-accent #ffffff (text on accent fills).
- Dark theme: define the same variables for dark (page #0f0f12, card #17171c, border #2a2a33, text #f4f4f5, muted #a1a1aa) BOTH under @media (prefers-color-scheme: dark) { :root:not(.light) {...} } AND under :root.dark, :root[data-theme="dark"] {...}. Never hard-code a colour outside the variables. Do not add a theme switch; Mini sets light and dark.
- Cards: 14px radius, 1px border, shadow 0 1px 2px rgba(0,0,0,.04), 20-24px padding; 16-24px gaps; centred column max 760px (1040px for boards), 32px page padding (16px under 480px).
- Buttons 36px high, 10px radius; primary = accent fill, var(--on-accent) text; secondary = card colour with border; one primary button per view; hover, active and :focus-visible states; 150ms transitions.
- Inputs 40px high, 10px radius, focus ring 3px var(--accent-soft) plus accent border.
- Every list has an empty state: a 40px inline-SVG icon in a soft circle, one heading line, one help line, and the main action.
- Plain human words in labels and messages. No ids, keys or technical terms on screen.`;

/**
 * The capability section: what the app can use from Mini beyond its own storage and notifications, from the shared guide
 * (core/capabilityBrief.ts), for exactly the ids core/app/uses.ts enables.
 */
const CAPABILITY_SECTION = `MINI CAPABILITIES (the app reaches outside itself only through these, on the \`mini\` object the script is given)
${appCapabilityBriefText()}`;

const SYSTEM_PROMPT = `${SYSTEM_PROMPT_BASE}

${CAPABILITY_SECTION}`;

export const EDIT_INSTRUCTION = `Apply this change by editing the current file. Reply ONLY with edit blocks, in exactly this format, and nothing else (you may start with one @@SAY line):
<<<<<<< SEARCH
(exact lines copied from the current file)
=======
(replacement lines)
>>>>>>> REPLACE

Rules: SEARCH text must match the current file character for character and be unique in it; keep each block small (a few lines of context is enough); use several blocks; to add code, SEARCH an anchor line and repeat it in REPLACE together with the new code. Do not rewrite the whole file. Do not repeat the header. Only when the change makes the app use a Mini capability or a host it did not use before, add one line before the blocks: @@USES followed by the whole "uses" list as JSON on that line.

Change: `;

/**
 * The whole first build prompt (the system prompt, the person's request and the brief worked out from it) is kept
 * inside this many tokens. Both models are told the number, and `fitBrief` trims the brief to hold it.
 */
export const BUILD_PROMPT_TOKEN_BUDGET = 16000;
/** The most tokens the planning reply may take. A brief is a page of plain text, never the app. */
export const BRIEF_MAX_TOKENS = 3000;
/** A brief shorter than this says nothing the request did not, so it is dropped. */
const BRIEF_MIN_CHARS = 80;

// The meta-prompt (plan first). People describe an app in a sentence; the builder model writes the whole file in one pass
// with thinking off, so it builds only what its prompt spells out. This asks the model to write that prompt itself: work out
// the use case, fill in what the person left unsaid, and map every wish onto what Mini really gives an html app (the same
// limits core/app/check.ts, core/app/permissions.ts and core/app/uses.ts enforce), so the build turn starts from a complete brief.
const BRIEF_SYSTEM_PROMPT = `You are a senior product planner for Builder, the no-code app maker inside Mini, a desktop app platform. A person describes the app they want in a sentence or two, often vaguely. A second model then writes the whole app in one pass. It cannot ask questions and it builds only what its prompt spells out. Your job is to write that prompt: turn the person's request into a complete build brief.

HOW TO WORK (think it through silently; write only the brief)
1. Understand the use case. Who is this for, and what job are they doing in real life? Name it, even when the request is two words.
2. Keep what they said. Every feature, name, field, number, colour and word the person gave stays, exactly. Never drop or contradict it. Answer in the language the person wrote in.
3. Fill in what they left out. A working version needs: the things being kept and their fields, how one is added, changed and removed, what shows first, and the totals, filters, sorting, search, dates or statuses this use case cannot do without. Choose sensible defaults yourself; never leave a question open.
4. Map it onto Mini (below). When a wish needs something Mini does not give, swap in the closest thing Mini can do, and say so.
5. Cut to fit. Three to five features, done fully, beat ten done badly. Put the one thing the person will do most at the centre.

WHAT MINI GIVES THE APP (the builder can use only this)
- Shape: one HTML file with one inline <style> and one inline <script>, plain JavaScript, no libraries. It runs inside a Mini pane or window, 360px to 1200px wide. Mini sets light and dark itself.
- Saving: localStorage, with keys that start with "app:" and JSON values. Mini keeps it in the app's own private storage, so data is still there next time (permission "storage.kv"). Nothing else saves: no cookies, no indexedDB, no files.
- Notifications: mini.notify("short text") shows a Mini notification (permission "notify"). Call it as: if (typeof mini !== "undefined" && mini.notify) mini.notify(text). It works only while the app is open, so timers and reminders use setTimeout/setInterval and check for anything due when the app starts.
- The internet, only when the request needs live or looked-up data: mini.net.fetch(url) calls a public https API by its exact host (capability "net.fetch" with that host). Choose a free API that needs no key and no sign-in, and name its host in MINI. No web pages, no private or local addresses.
- The person's files, read only: mini.fs.list(path) and mini.fs.read(path) inside their workspace folder (capability "host.fs"). No writing and no other folders.
- The person's AI model: mini.model.ask(prompt) gives back text, for summarising, drafting or sorting (capability "model").
- Mini's activity log, read only: mini.activity.list({limit}) (capability "activity.read"), only for an app that is about what happened in Mini.
- Those four are shown to the person before the app is installed, and they do not run in Builder's preview (the app shows a short message there). Use one only when the request cannot be met without it, and ask for the least: one host, one purpose. Most apps need none.
- Built into the page and fine to use: dates and times (Date, Intl), number and money formatting, inputs of type date, time, number, range and color, <dialog>, drag and drop, keyboard shortcuts, CSS animation, and charts or pictures drawn by hand with inline SVG or <canvas>.
- Not there: any other way to the internet (no plain fetch, no web pages inside the app, no services that need a key or an account), links to websites, accounts, sign-in, several people or devices, sharing and sync, writing files, camera and microphone, saved passwords, running programs, other apps' data, work in the background while the app is closed, emoji, pictures or fonts from a URL.
- Usual swaps: data from a service that needs a key or sign-in -> the person types the values in; sign-in or a team -> a list of names kept on this computer; email, export or share -> the text shown in a box, ready to copy; photos -> inline SVG shapes, initials or colour tags; reminders while closed -> shown as due the next time the app opens, plus mini.notify while it is open.
- Size: the finished file must stay under 16 KB, which is why three to five features is the limit.

TOKEN BUDGET
The builder's whole prompt (its own instructions, the person's request and your brief) must fit in ${BUILD_PROMPT_TOKEN_BUDGET} tokens. Keep the brief under 700 words; anything longer is cut from the end, so put what matters most first. Spend words on behaviour and data, not on praise or repetition. Do not describe colours, fonts or spacing unless the person asked: the builder has its own design rules.

OUTPUT FORMAT (plain text, these headings, in this order; no code, no HTML, no markdown fences, nothing before or after)
APP: <name, 2-4 words> - <what it is for, one sentence>
FOR: <who uses it and the job it does for them>
DATA: <each kind of thing kept: its fields with type and default, and the "app:" key it is saved under>
SCREEN: <the layout from top to bottom: what shows first, the main list, board or result, where the add control is, and the words of the empty state>
FEATURES: <3-5 numbered features; for each, what the person does and exactly what happens, with the edge cases (empty input, duplicates, zero, deleting, undo)>
RULES: <every calculation as a formula, validation, sort order, and how dates, money and counts are shown>
MINI: <what the app uses from Mini and how it is called; the permissions for the header: "storage.kv", "notify" or none; and each capability for "uses" with its exact host and a plain reason, or "no capabilities">
SWAPPED: <each wish Mini cannot do and what the app does in its place; "Nothing" when there is none>
DONE WHEN: <4-6 plain statements that must be true of the finished app, which someone could check by clicking>`;

/** How the brief is introduced to the builder model, below the person's own words. */
export const BRIEF_INTRO = `BUILD BRIEF (a plan worked out from the request above; build what it describes, all of it. Where the brief and the person's own words disagree, the person's words win. This whole prompt is kept inside a ${BUILD_PROMPT_TOKEN_BUDGET}-token budget, and the file you write must still stay under 16 KB.)`;

export function systemPrompt(): string {
  return SYSTEM_PROMPT;
}

export function briefSystemPrompt(): string {
  return BRIEF_SYSTEM_PROMPT;
}

/**
 * The first turn: the person's request, their notes for the app when they keep some (App notes, Labs), and the brief
 * planned from the request when there is one (see `briefMessages`), trimmed so the whole prompt holds its token budget.
 */
export function createMessages(request: string, notes?: readonly string[], brief?: string): PromptMessage[] {
  const asked = request + notesText(notes);
  const fitted = brief ? fitBrief(brief, estimateTokens(SYSTEM_PROMPT) + estimateTokens(asked) + estimateTokens(BRIEF_INTRO)) : "";
  return [system(), { role: "user", content: fitted ? `${asked}\n\n${BRIEF_INTRO}\n${fitted}` : asked }];
}

/** The planning turn before a new app is written: the meta-prompt, then the person's request and notes. */
export function briefMessages(request: string, notes?: readonly string[]): PromptMessage[] {
  return [
    { role: "system", content: BRIEF_SYSTEM_PROMPT },
    { role: "user", content: `The person's request:\n${request}${notesText(notes)}\n\nWrite the build brief.` },
  ];
}

/**
 * A planning reply as a brief the builder can read: fences and anything that is already an app (a header or a page) are
 * cut away. Null when what is left is too short to help, so the build goes ahead on the request alone.
 */
export function cleanBrief(reply: string): string | null {
  let text = reply.replace(/^\s*```[a-z]*\s*\n?/i, "").replace(/\n?```\s*$/, "");
  const app = text.search(/@@APP|@@SAY|<!doctype|<html[\s>]|<<<<<<< SEARCH/i);
  if (app >= 0) text = text.slice(0, app);
  text = text.trim();
  return text.length >= BRIEF_MIN_CHARS ? text : null;
}

/** About how many tokens `text` takes: one per three bytes, which errs on the high side for plain words. */
export function estimateTokens(text: string): number {
  return Math.ceil(bytes(text) / 3);
}

/** The brief, cut at a line end to what is left of the build prompt's token budget once `used` tokens are spent. Empty when nothing fits. */
export function fitBrief(brief: string, used: number): string {
  const room = BUILD_PROMPT_TOKEN_BUDGET - used;
  if (room <= 0) return "";
  if (estimateTokens(brief) <= room) return brief;
  let kept = "";
  for (const line of brief.split("\n")) {
    const next = kept ? `${kept}\n${line}` : line;
    if (estimateTokens(next) > room) break;
    kept = next;
  }
  return kept.trimEnd();
}

/**
 * A later turn: the first request, then the current file as if the model had just written it,
 * then the change. Older turns and older sources are left out on purpose.
 */
export function editMessages(history: PromptHistory, current: string, change: string, notes?: readonly string[]): PromptMessage[] {
  const first = history.turns[0]?.ask ?? change;
  return [
    system(),
    { role: "user", content: first },
    { role: "assistant", content: `@@APP\n${JSON.stringify(history.header)}\n@@END\n${current}` },
    { role: "user", content: EDIT_INSTRUCTION + change + notesText(notes) },
  ];
}

/** A repair turn: the request that was sent, the reply that failed, and what to fix. */
export function repairMessages(sent: readonly PromptMessage[], reply: string, repair: Repair): PromptMessage[] {
  return [...sent, { role: "assistant", content: reply }, { role: "user", content: repairText(repair) }];
}

function repairText(repair: Repair): string {
  switch (repair.kind) {
    case "edit-miss":
      return [
        "Some edit blocks did not match the current file. Here is each failed SEARCH and the nearest real lines:",
        ...repair.failures.map(missText),
        "Reply again with edit blocks only, for the failed blocks, copying the SEARCH text exactly from the current file.",
      ].join("\n");
    case "problems":
      return [
        "The app has problems. Fix them with edit blocks only:",
        ...repair.problems.map(problemText),
        "Keep everything else unchanged.",
      ].join("\n");
    case "truncated":
      return "Your reply was cut off. Reply again with the whole file, shorter: remove extra comments and repeated styles, keep every feature.";
  }
}

function missText(miss: EditFailure): string {
  const n = miss.block + 1;
  const searched = `Block ${n} SEARCH:\n${miss.search}\n`;
  if (miss.code === "ambiguous") return `${searched}Block ${n}: matches at lines ${miss.lines.join(", ")}; add more context`;
  return `${searched}Block ${n}: not found. Nearest lines:\n${miss.nearest.map((near) => near.text).join("\n")}`;
}

function problemText(problem: RepairProblem): string {
  const where = problem.line === undefined ? "" : `line ${problem.line} `;
  const after = problem.after ? ` (after clicking ${JSON.stringify(problem.after)})` : "";
  return `${where}${problem.code}: ${problem.message}${after}`;
}

/** The reply budget: about 1.3 tokens per 3 bytes of source plus headroom, kept within 9000–14000. */
export function maxTokens(source: string): number {
  const estimate = Math.round((bytes(source) / 3) * 1.3) + REPLY_HEADROOM_TOKENS;
  return Math.min(MAX_TOKENS, Math.max(MIN_TOKENS, estimate));
}

/** A whole-file reply (or the cut-off repair) is only asked for while the source is at most 24 KB. */
export function wantsFullRewrite(source: string): boolean {
  return bytes(source) <= FULL_DOCUMENT_WINS_BYTES;
}

/** True when the model's context window is known and too small for full-size apps. */
export function isSmallMemory(contextWindow: number | undefined): boolean {
  return contextWindow !== undefined && contextWindow < SMALL_MEMORY_WINDOW;
}

function system(): PromptMessage {
  return { role: "system", content: SYSTEM_PROMPT };
}

function bytes(text: string): number {
  return new TextEncoder().encode(text).length;
}
