// Prompts for the html app engine (build plan §1.4). The system prompt and the edit instruction
// are the E7 probe text with only the planned changes; the text is pinned by a snapshot test, so
// change it on purpose or not at all. Only the current file ever goes back to the model, never
// older turns, which keeps every request inside a small model's memory.
// Pure: no DOM, no Preact.
import { type EditFailure, FULL_DOCUMENT_WINS_BYTES } from "./edits";
import type { AppHeader } from "./format";
import { appCapabilityBriefText } from "../capabilityBrief";
import { APP_KIT_PROMPT } from "./kit";
import { notesText } from "../appnotes";
import { platformPromptLines } from "./platform";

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
/**
 * What the host takes for `thinking` (CONTRACT § 3; `crates/mini-caps/src/model/wire.rs` also knows "hard"). While it is
 * on the host drops `temperature` and adds room for the reasoning on top of `maxTokens`; the reasoning comes as its own
 * chunks, never in the reply's text.
 */
export type Thinking = "off" | "on";
/** Thinking is on for planning turns only: a plan is short and worth reasoning about; the app itself is written with it off. */
export const PLANNING_THINKING: Thinking = "on";

/** Below this context window the model has a small memory and sources are capped. */
export const SMALL_MEMORY_WINDOW = 16384;
/** The source cap for a small-memory model. */
export const SMALL_MEMORY_SOURCE_BYTES = 12 * 1024;
export const SMALL_MEMORY_NOTE = "This model has a small memory, so keep apps simple.";

// The size numbers, read together (they were looked at again when the app kit, core/app/kit.ts, took the shared CSS out
// of every app, and kept):
//   - A new app is written with an empty source, so its reply budget is MIN_TOKENS. `maxTokens` counts 1.3 tokens per
//     3 bytes, so 9,000 tokens hold about 20 KB of file after the @@SAY line and the header; a file denser in tokens
//     (2 bytes each) is cut off near 17.5 KB. The 16 KB target in the prompts is the largest round number that leaves
//     a margin under both, so it stays. A higher target would need a higher MIN_TOKENS first, and that is the whole
//     reply a small model can give.
//   - The kit saves an app about 2.5 KB of palette, card, button, input and empty-state CSS (roughly 15% of the
//     file), which now goes to behaviour inside the same 16 KB: fuller features, not more of them, so the feature
//     guidance (three to five) stays too.
//   - Above 16 KB the checks warn (check.ts SIZE_WARN_BYTES); a whole-file reply is trusted up to 24 KB
//     (edits.ts FULL_DOCUMENT_WINS_BYTES), which at 1.3 tokens per 3 bytes plus headroom is 12,650 tokens, inside
//     MAX_TOKENS; 48 KB is the hard error (SIZE_ERROR_BYTES), reachable only by edits, which reply in blocks.
//   - A small-memory model (under 16,384 tokens of context) holds the prompt, a 12 KB file (about 5,300 tokens) and
//     its reply, so SMALL_MEMORY_SOURCE_BYTES stays at 12 KB.
const MIN_TOKENS = 9000;
const MAX_TOKENS = 14000;
const REPLY_HEADROOM_TOKENS = 2000;

const SYSTEM_PROMPT_BASE = `You are an expert product designer and front-end engineer. You write one complete, self-contained web app as a single HTML file that runs inside Mini, a desktop app platform.

OUTPUT FORMAT
- Optionally first one line: @@SAY <one short sentence for the person about what you made or changed>
- Then the header block, exactly:
@@APP
{"name":"<2-4 words>","description":"<one sentence, under 90 characters>","icon":"<one of: check, cal, users, chart, list, note, book, star, clock, tag, folder, kanban, bell, mail, flag, zap, box>","permissions":[<zero or more of "storage.kv","notify","net.fetch","model">]}
@@END
- Only when the app uses a Mini capability (see MINI CAPABILITIES), add "uses" to that JSON: "uses":[{"id":"<capability>","reason":"<one short plain sentence>"}]. Otherwise leave "uses" out.
- Then the file: start with <!doctype html>, end with </html>. No markdown fences, no explanation before or after.
- Keep the file under 16 KB. Build the 3-5 features asked for, done well; do not add extras.

HARD RULES
- Everything inline: one <style>, one <script> at the end of <body>. No external requests, no CDN, no web fonts, no images by URL, no fetch/XMLHttpRequest (the only ways out are the Mini calls below, each declared in "uses"). Icons are small inline SVGs (stroke="currentColor", 16-20px). No emoji.
- Save data with localStorage (key prefix "app:") inside try/catch; load it on start. Seed nothing fake: show a real empty state when there is no data.
- Every function you write must be called. Every button must work. No placeholder text, no lorem ipsum, no TODO.
- Put user text on the page with textContent, or escape it before innerHTML.
- Attach events in the script (addEventListener or el.onclick = ...), never with onclick="..." attributes.
- Every action is visible without hovering (no opacity:0 controls). Editing happens in place (Enter saves, Escape cancels).
- Compute every number from one function; totals and balances must add up.
- Layout from 360px to 1200px; at narrow widths stack rows, never squash inputs (inputs and buttons keep min-height 40px / 36px).

MINI CALLS (use one only when the request or the build brief calls for it; \`mini\` may lack any of them, so test first: if (typeof mini !== "undefined" && mini.notify) ...; the awaited ones can fail, so call them in try/catch and show a plain message)
- mini.notify("short text"): a notification while the app is open.
- await mini.fetch("https://site.example/path"): data from the internet; resolves to { ok, status, text(), json() }. Write the https address and site as plain text inside the call. The person is asked to allow each site.
- await mini.ask("question", { system }): a plain-text answer from the person's AI model. From a button press only, with a "Thinking…" state.
- await mini.use("<action id>", input): reads from another app, only with an id the brief names.
- mini.inbox(function (text) { ... }): lines handed to the app from elsewhere in Mini; treat each like typed input.
- Reminders at a set time: keep localStorage "app:reminders" as [{"at": <ms>, "text": "..."}]; Mini notifies when each is due.
- Home widget: after every change save localStorage "app:widget" as {"value","label","caption"}.
- Files: <input type="file"> with FileReader to bring one in; a Blob with URL.createObjectURL and a[download] to save one.

DESIGN BRIEF (calm, modern, spacious)
- Lead with the person's content: the list/board/result is the main card; the "add" control is a compact single row (or a small form that opens from a primary button), not a tall form.
${APP_KIT_PROMPT}
- One primary button per view. Every list has an empty state.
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
${platformPromptLines().join("\n")}
- The person's files, read only: mini.fs.list(path) and mini.fs.read(path) inside their workspace folder (capability "host.fs"). No writing and no other folders.
- Mini's activity log, read only: mini.activity.list({limit}) (capability "activity.read"), only for an app that is about what happened in Mini.
- Each of these is declared in "uses" with a plain reason, shown to the person before the app is installed, and does not run in Builder's preview (the app shows a short message there). Use one only when the request cannot be met without it, and ask for the least: one host, one purpose. Most apps need none.
- Built into the page and fine to use: dates and times (Date, Intl), number and money formatting, inputs of type date, time, number, range and color, <dialog>, drag and drop, keyboard shortcuts, CSS animation, and charts or pictures drawn by hand with inline SVG or <canvas>.
- Not there: any other way to the internet than mini.fetch or declared mini.net.fetch(url) (no plain fetch, no XMLHttpRequest, no WebSocket, no APIs that need a key or a sign-in, no maps or pictures from a URL), links to websites, accounts, sign-in, several people or devices, sharing and sync, opening a file or folder by its path (only the workspace folder through mini.fs, or a file the person picks or saves), camera and microphone, saved passwords, running programs, any AI other than mini.ask, other apps' data other than mini.use with an action listed for this Mini, any work while the app is closed other than the reminders above, emoji, pictures or fonts from a URL.
- Usual swaps: live or looked-up data -> mini.fetch from a free public API that needs no key, with the last result saved and shown when a call fails, or the person types the values in when no such API exists; sign-in or a team -> a list of names kept on this computer; AI suggestions, summaries or rewrites -> mini.ask from a button, or rules, templates and ready-made lists when the request never asked for AI; email or share -> the text shown in a box, ready to copy; export or backup -> a file the person saves, import -> a file the person picks; photos -> inline SVG shapes, initials or colour tags; a reminder at a set time -> the "app:reminders" list, which Mini shows even while the app is closed; adding something from elsewhere in Mini -> mini.inbox.
- Size: the finished file must stay under 16 KB, which is why three to five features is the limit.

ONE QUESTION, ONLY WHEN IT TRULY MATTERS
Guessing a sensible default is almost always right: the person sees the app at once and can change anything with their next message. Only when the request could mean two quite different apps, and a wrong guess would waste the whole build, may you reply with one line in place of the brief:
@@ASK <one short question in everyday words, in the person's language>
Never ask about details, looks, names, or anything that has a reasonable default. Never ask more than one question. When the message below says you may not ask, decide yourself and write the brief.

TOKEN BUDGET
The builder's whole prompt (its own instructions, the person's request and your brief) must fit in ${BUILD_PROMPT_TOKEN_BUDGET} tokens. Keep the brief under 700 words; anything longer is cut from the end, so put what matters most first. Spend words on behaviour and data, not on praise or repetition. Do not describe colours, fonts or spacing unless the person asked: the builder has its own design rules.

OUTPUT FORMAT (plain text, these headings, in this order; no code, no HTML, no markdown fences, nothing before or after). The person can read APP, FOR, FEATURES, SWAPPED and DONE WHEN, so write those in everyday words with no key names or code.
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
export function createMessages(request: string, notes?: readonly string[], brief?: string, patterns?: readonly string[]): PromptMessage[] {
  const asked = fitAsk(request) + notesText(notes);
  const fitted = brief ? fitBrief(brief, estimateTokens(SYSTEM_PROMPT) + estimateTokens(asked) + estimateTokens(BRIEF_INTRO)) : "";
  const content = fitted ? `${asked}\n\n${BRIEF_INTRO}\n${fitted}` : asked;
  return [system(), { role: "user", content: content + fitPatterns(patterns, estimateTokens(SYSTEM_PROMPT) + estimateTokens(content)) }];
}

/** How the example patterns (core/app/patterns.ts) are introduced to the builder model, at the end of the build prompt. */
export const PATTERNS_INTRO = `PATTERNS (short sketches of how an app of this kind is usually put together: the data, one render function, the events. Use the structure where it fits; the request and the brief decide what the app does. They are not finished code, so write every function in full.)`;

/**
 * The patterns that still fit the build prompt's token budget once `used` tokens are spent, as the text to add after the
 * brief. The brief is fitted first, so a pattern is dropped before any of the brief is cut. Empty when none fits.
 */
function fitPatterns(patterns: readonly string[] | undefined, used: number): string {
  let room = BUILD_PROMPT_TOKEN_BUDGET - used - estimateTokens(`\n\n${PATTERNS_INTRO}`);
  const kept: string[] = [];
  for (const pattern of patterns ?? []) {
    const cost = estimateTokens(`\n\n${pattern}`);
    if (cost > room) break;
    kept.push(pattern);
    room -= cost;
  }
  return kept.length > 0 ? `\n\n${PATTERNS_INTRO}\n\n${kept.join("\n\n")}` : "";
}

/** What the planner is told about asking the person a question (see ONE QUESTION in the meta-prompt). */
export interface BriefAsk {
  /** The planner may answer with one `@@ASK` question in place of a brief. Absent: it must decide itself. */
  mayAsk?: boolean;
  /** The question it already asked; the person's answer is the end of the request. It may not ask again. */
  answered?: string;
}

/** The planning turn before a new app is written: the meta-prompt, then the person's request and notes. */
export function briefMessages(request: string, notes?: readonly string[], ask: BriefAsk = {}, catalog?: string): PromptMessage[] {
  // The other apps' actions this Mini has (`catalogText`, core/app/crossApp.ts), shown when there are any.
  const others = catalog ? `\n\n${catalog}` : "";
  const rule = ask.answered
    ? `You asked the person: "${ask.answered}" Their answer is the last line of the request above. You may not ask another question: decide everything else yourself.\n\n`
    : ask.mayAsk
      ? ""
      : "You may not ask a question: decide yourself.\n\n";
  return [
    { role: "system", content: BRIEF_SYSTEM_PROMPT },
    { role: "user", content: `The person's request:\n${fitAsk(request)}${notesText(notes)}${others}\n\n${rule}Write the build brief.` },
  ];
}

/**
 * A reply without the model's reasoning. The host sends reasoning as its own chunks, but some local models write it into
 * the text between think tags; a block that never closes (the reply was cut off inside it) is dropped to the end.
 */
export function stripThinking(reply: string): string {
  return reply
    .replace(/<(think|thinking|reasoning|thought)>[\s\S]*?<\/\1>/gi, "")
    .replace(/<(think|thinking|reasoning|thought)>[\s\S]*$/i, "")
    .replace(/^[\s\S]*?<\/(?:think|thinking|reasoning|thought)>/i, "");
}

/**
 * A planning reply as a brief the builder can read: fences and anything that is already an app (a header or a page) are
 * cut away. Null when what is left is too short to help, so the build goes ahead on the request alone.
 */
export function cleanBrief(reply: string): string | null {
  let text = stripThinking(reply).replace(/^\s*```[a-z]*\s*\n?/i, "").replace(/\n?```\s*$/, "");
  const app = text.search(/@@APP|@@SAY|@@ASK|<!doctype|<html[\s>]|<<<<<<< SEARCH/i);
  if (app >= 0) text = text.slice(0, app);
  text = text.trim();
  return text.length >= BRIEF_MIN_CHARS ? text : null;
}

/** The most of the person's own words one prompt carries: a quarter of the budget. A request is a few sentences; this only bites on a pasted document. */
export const ASK_MAX_TOKENS = BUILD_PROMPT_TOKEN_BUDGET / 4;

/** The person's words, cut at the limit with a mark that says so, so no pasted text can push a prompt past its budget. */
export function fitAsk(ask: string): string {
  if (estimateTokens(ask) <= ASK_MAX_TOKENS) return ask;
  const mark = "\n[The rest of the message was too long to send.]";
  let kept = ask.slice(0, ASK_MAX_TOKENS * 3);
  while (estimateTokens(kept + mark) > ASK_MAX_TOKENS) kept = kept.slice(0, Math.floor(kept.length * 0.9));
  return kept + mark;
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
export function editMessages(history: PromptHistory, current: string, change: string, notes?: readonly string[], plan: EditPlan = {}): PromptMessage[] {
  const first = fitAsk(history.turns[0]?.ask ?? change);
  change = fitAsk(change);
  const file = `@@APP\n${JSON.stringify(history.header)}\n@@END\n${current}`;
  const asked = EDIT_INSTRUCTION + change + notesText(notes);
  // The plan rides inside the same token budget: the change's own plan is fitted first, then the app's brief takes what is
  // left. A file so large that nothing is left gets neither, and the request is what it always was.
  let used = estimateTokens(SYSTEM_PROMPT) + estimateTokens(first) + estimateTokens(file) + estimateTokens(asked);
  const changePlan = plan.change ? fitBrief(plan.change, used + estimateTokens(`\n\n${CHANGE_PLAN_INTRO}\n`)) : "";
  if (changePlan) used += estimateTokens(`\n\n${CHANGE_PLAN_INTRO}\n${changePlan}`);
  const brief = plan.brief ? fitBrief(plan.brief, used + estimateTokens(`\n\n${EDIT_BRIEF_INTRO}\n`)) : "";
  return [
    system(),
    { role: "user", content: brief ? `${first}\n\n${EDIT_BRIEF_INTRO}\n${brief}` : first },
    { role: "assistant", content: file },
    { role: "user", content: changePlan ? `${asked}\n\n${CHANGE_PLAN_INTRO}\n${changePlan}` : asked },
  ];
}

/** The plans sent with a change: the brief kept with the app, and the plan of this change when it is a large one. */
export interface EditPlan {
  brief?: string;
  change?: string;
}

/** How the app's plan is introduced on a later change, under the person's first request. */
export const EDIT_BRIEF_INTRO = `BUILD BRIEF (the plan this app was built from, with the changes planned since. Keep the app true to it unless the change asked for says otherwise. This whole prompt is kept inside a ${BUILD_PROMPT_TOKEN_BUDGET}-token budget.)`;
/** How a change plan is introduced, under the change itself. */
export const CHANGE_PLAN_INTRO = "CHANGE PLAN (worked out from the change above; make all of it. Where it and the person's own words disagree, the person's words win.)";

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
