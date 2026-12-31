// Prompts for the html app engine (build plan §1.4). The system prompt and the edit instruction
// are the E7 probe text with only the planned changes; the text is pinned by a snapshot test, so
// change it on purpose or not at all. Only the current file ever goes back to the model, never
// older turns, which keeps every request inside a small model's memory.
// Pure: no DOM, no Preact.
import { currencyIn } from "@mini/types/currencies";
import { HAND_TEXT, hasHand } from "../hand";
import { PRINT_BUILD_TEXT } from "./print";
import { BUILD_DESIGN_TEXT, lookText, PLAN_DESIGN_TEXT, PLAN_LOOK_FORMAT, PLAN_STYLE_FORMAT } from "./design";
import { type EditFailure, FULL_DOCUMENT_WINS_BYTES } from "./edits";
import { EVERYDAY_TEXT } from "./everyday";
import { type AppHeader, documentOf } from "./format";
import { appCapabilityBriefText } from "../capabilityBrief";
import { type Minded, notesText } from "../appnotes";
import { MAX_SOURCE_BYTES } from "./history";
import { APP_KIT_CLASS_TEXT } from "./kit";
import { APP_SYMBOLS } from "./kitIcons";
import { DEFAULT_STYLE, frameFor, HELPER_SIGNATURES, type Style } from "./look";
import { clip, withoutStyle } from "./planread";
import { platformPromptLines } from "./platform";
import { RECORDS_BUILD_TEXT, TEAM_PLAN_TEXT } from "./records";
import { SAMPLES_BUILD_TEXT } from "./samples";
import { WIDGET_TEXT } from "./surfaces";
import { TOOLS_BUILD_TEXT } from "./tools";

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
  /** The text of that line in the current file, so the model need not count lines to find it. */
  source?: string;
  /** The label of the button the smoke run clicked before the problem showed, if any. */
  after?: string;
}

export type Repair =
  | { kind: "edit-miss"; failures: readonly EditFailure[] }
  | { kind: "problems"; problems: readonly RepairProblem[]; unused?: string }
  /** What the change lost on the way, in `lostText`'s words (keepPrompt.ts). */
  | { kind: "lost"; text: string }
  | { kind: "truncated" }
  /** Nothing in the reply could be used: it was empty, only words, or a change that stops halfway. `why` is the parser's own sentence. */
  | { kind: "unread"; why: string; change: boolean };

/** The edit-block format, restated in every repair request: after a long build reply the model stops following it. */
export const REPAIR_FORMAT = `Reply ONLY with edit blocks, in exactly this format, and nothing else:
<<<<<<< SEARCH
(exact lines copied from the current file)
=======
(replacement lines)
>>>>>>> REPLACE
SEARCH text must match the current file character for character and be unique in it; a few lines are enough. No code fences, no explanation, no "existing code" placeholders, and do not rewrite the whole file.`;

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

// The size numbers, read together:
//   - The local model runs with a 65,536-token context window. The build prompt is kept inside
//     BUILD_PROMPT_TOKEN_BUDGET (32,000) and the largest reply is MAX_TOKENS (28,000), so prompt and reply together
//     stay near 60,000 tokens, inside the window. A turn that carries the app's file stays near 48,000, because
//     with such a window the file may take 96 KB (`sourceLimit`); with a window of 100,000 or more it may take 160 KB, inside EDIT_PROMPT_TOKEN_BUDGET (72,000). engine.ts also clamps each reply to the window it is told about.
//   - Finished apps came out at 22-41 KB in 7,900-13,200 reply tokens, and an app of five views at 62 KB in about 19,000,
//     so a new app (written with an empty source) gets the whole MAX_TOKENS, and a change at least MIN_TOKENS. SIZE_TARGET_TEXT (20-35 KB) is the usual size: a
//     target, not a limit, and no longer named in the prompts. `maxTokens` counts 1.3 tokens per 3 bytes plus
//     REPLY_HEADROOM_TOKENS for the @@SAY line and the header, so a whole-file reply for a 40 KB source is about
//     20,700 tokens and one for a 56 KB source about 27,600, inside MAX_TOKENS.
//   - A reply that is cut off is gone on with (engine.ts goOn): build prompt, 90 KB received and the ask are about 42,000 tokens,
//     inside EDIT_PROMPT_TOKEN_BUDGET, and leave room in the window for what the file may still hold.
//   - The base stylesheet and the app's style (look.ts) are written by code and cost no reply tokens, so the bytes go to
//     behaviour.
//   - Above 64 KB the checks warn (check.ts SIZE_WARN_BYTES); a whole-file reply is trusted up to 24 KB
//     (edits.ts FULL_DOCUMENT_WINS_BYTES), so larger apps are changed with edit blocks; `sourceLimit` is the hard error.
//   - A small-memory model (under 16,384 tokens of context) holds the prompt, a 12 KB file (about 5,300 tokens) and
//     its reply, so SMALL_MEMORY_SOURCE_BYTES stays at 12 KB.
const KB = 1024;
const MIN_TOKENS = 22000;
const MAX_TOKENS = 28000;
const REPLY_HEADROOM_TOKENS = 3000;
/**
 * The most a finished file may take, as the planner and the builder are told it: what a reply of MAX_TOKENS holds (code runs at
 * about 3.3 characters a token) and under what the checks refuse (`sourceLimit`). Not a size to aim for.
 */
export const FILE_LIMIT_KB = 90;
/** The usual size of a finished app. A target, not a limit. */
export const SIZE_TARGET_TEXT = "20-35 KB";

const SYSTEM_PROMPT_BASE = `You are a senior product designer and front-end engineer. You write one complete, self-contained web app as a single HTML file that runs inside Mini, a desktop app platform. It must work on the first click.

OUTPUT FORMAT
- Optionally first one line: @@SAY <one short sentence for the person: what you made or changed>
- Then the header block, exactly:
@@APP
{"name":"<2-4 words>","description":"<one sentence, under 90 characters>","icon":"<one of: check, cal, users, chart, list, book, clock, mail, box, money, cart, truck, home, tools, support, food>","permissions":[<zero or more of "storage.kv","notify","net.fetch","model">]}
@@END
- Only when the app uses a Mini capability (see MINI CAPABILITIES), that JSON also has "uses":[{"id":"<capability>","reason":"<one short plain sentence>"}].
- Then only the file: start with <!doctype html>, end with </html>, no fences. Past ${FILE_LIMIT_KB} KB it is cut off, so stay under 65: few comments, one function for like views. Shorten code, never what the brief asks for: every view, action and job in it is there and works.

HARD RULES
- Everything inline: one <script> at the end of <body>. No external requests, no CDN, no web fonts, no images by URL, no fetch/XMLHttpRequest (the only ways out are the Mini calls below). Pictures of data are inline SVG or CSS. Icons come by name (ICONS, under PAGE): never draw one. No emoji anywhere, not even in sample data.
- Script order: constants and the examples, tables and settings, one render function per view, events, the first render. Declare every const and let before any function that runs at start reads it.
- Every function you write must be called. Every button must work. No placeholder text, no "Item 1" or "John Doe", no TODO.
- Put user text on the page with textContent, or escape it.
- Attach events in the script, never with onclick="..." attributes.
- Never use alert(), confirm() or prompt(): offer Undo, or ask in a <dialog>.
- Compute every number from one function; totals and balances must add up. Format money, dates and counts with Intl, undefined as the locale: Mini fills in the app's language and each person's country. An amount is in one named currency for everyone.
- The app speaks the language of the request: every word on the page, the choices, the examples, the name and the description, with its tag in <html lang>. Names in code stay ASCII; a table says its words: "one":"Rechnung","many":"Rechnungen","labels":{"due":"Fällig am"}.
- Layout from 360px to 1440px wide; never squash inputs or buttons. Nothing overlaps; long text wraps or ends in an ellipsis.

MINI CALLS (only when the request or the brief calls for one; \`mini\` may lack any: test first: if (typeof mini !== "undefined" && mini.notify) ...; the awaited ones can fail: use try/catch)
- mini.notify("short text"): a notification; while the app is closed, from a scheduled job.
- await mini.fetch("https://site.example/path"): data from the internet; resolves to { ok, status, text(), json() }. Write the https address as plain text inside the call. The person allows each site.
- await mini.ask("question", { system }): a plain-text answer from the person's AI model. From a button press (with a "Thinking…" state) or a scheduled job only.
- await mini.use("<action id>", input): reads from another app, only with an id the brief names.
- mini.inbox(function (text) { ... }): lines handed to the app from elsewhere in Mini; treat each like typed input.
- Reminders at a set time: keep localStorage "app:reminders" as [{"at": <ms>, "text": "..."}]; Mini notifies when each is due.
${TOOLS_BUILD_TEXT}
${SAMPLES_BUILD_TEXT}
- Scheduled jobs, for work done by itself at set times, also while the app is closed: <script type="text/mini-job" id="daily-summary" data-title="Write the daily summary" data-daily="08:30">code</script>, one block per job, before the main script (or data-every="2h"; data-days="weekdays", "weekend" or "mon wed"; data-daily with data-date="1" to "28" or "last" for once a month; data-every="30m" with data-between="9-18" for working hours). The code has no page: only localStorage, load(), save(), mini.table and the other mini calls (no document, no dateStyle, timeStyle, currencyDisplay, notation or Intl.RelativeTimeFormat); it may await, and ends with return "what it did in a few words". Let errors through (Mini tells the person), unless a failed call is itself the answer. A job never sees the examples; its mini.notify shows once its work is saved. A run can be late (only the latest missed time is made up), so take the day or month a report is about from mini.due, a Date (now, when the person runs it), and the time of a measurement from new Date(). Save results in a table, or under a localStorage key only the job writes; a second report for the same day or month replaces the first, a log gains a line at each run. In the page: mini.runJob("daily-summary") resolves to { ok, text }, ok false with the reason when it failed; mini.onJobRun(function (run) { load again and redraw }) gets { id, ok, text }. Mini draws the panel with times, last run and switch, and the person can move the time there, so the page's own text never names the time or day. A changed job keeps its id.
- Home widget: after every change the person makes, save localStorage "app:widget" (shapes under PAGE), from their own records, never the examples.
- Files: <input type="file"> and FileReader read one; a Blob and a[download] save one.
${PRINT_BUILD_TEXT}
- const note = await mini.open("https://site.example/page"), from a button press only, asks the person and opens a website; note is "" or a sentence to show. Never <a href>, window.open, or in a job or tool.

${RECORDS_BUILD_TEXT}

${EVERYDAY_TEXT}

THE PAGE
- One primary button per view. What is pressed is at least 28px high.
- With two or more views, <nav class="view-tabs side" role="tablist"> right after the header, straight in .page (Mini makes it the side bar): one button role="tab" with aria-selected and data-icon per view, a <span class="count"> where some wait, and each view a <section data-tab="..."> straight in .page, the others hidden. Keep the open view with save("view", name). A figure or link that is about another view opens it there, filtered.
- Any other dialog is a <dialog class="dialog"> with a <form> whose submit handler calls preventDefault(), Save, Cancel and a .form-error. After removing anything, undoToast offers Undo.
- Base classes ready to use: ${APP_KIT_CLASS_TEXT}.
- Everyone can use it: what is pressed is a <button> (a row that opens has one round its title), a button with only a sign has an aria-label that says which ("Delete Milk"), each field has a label, never outline:none.
- Use one app style block for unique elements only. Leave the base classes intact. Colour only with var(--page), var(--card), var(--border), var(--text), var(--muted), var(--accent), var(--on-accent), var(--danger) and the tones under DESIGN, never a fixed colour.
- Use the PAGE structure in the request and the supplied controls.
- Keep settings and single values under app: keys with load() and save().
- Check the worked example before returning the file.
- Plain human words on screen: no ids, keys or technical terms.

${BUILD_DESIGN_TEXT}`;

/**
 * The capability section: what the app declares before it can call it, from the shared guide (core/capabilityBrief.ts). The
 * internet and the AI model are not here: `mini.fetch` and `mini.ask` (MINI CALLS) need no declaration, because the sites and
 * the use are read from the code. Teaching a second spelling of each made models write both, and the person was asked twice.
 * An app that still declares and calls `mini.net.fetch` or `mini.model.ask` keeps working (core/app/uses.ts).
 */
const CAPABILITY_SECTION = `MINI CAPABILITIES (three more calls on the \`mini\` object, only for an app that declares them in "uses")
${appCapabilityBriefText(["host.fs", "activity.read", "shared.data"])}`;

const SYSTEM_PROMPT = `${SYSTEM_PROMPT_BASE}

${CAPABILITY_SECTION}`;

export const EDIT_INSTRUCTION = `Apply this change by editing the current file. Reply ONLY with edit blocks, in exactly this format, and nothing else (you may start with one @@SAY line):
<<<<<<< SEARCH
(exact lines copied from the current file)
=======
(replacement lines)
>>>>>>> REPLACE

Rules: SEARCH text must match the current file character for character and be unique in it; keep each block small (a few lines of context is enough); use several blocks; to add code, SEARCH an anchor line and repeat it in REPLACE together with the new code. Do not rewrite the whole file. Do not repeat the header. To rename the app, add one line before the blocks: @@NAME followed by the new name (its title and main heading then change by themselves); to change its icon to a symbol, one line: @@ICON followed by an icon name from the header's list; when the change makes its description in the header wrong, one line: @@ABOUT followed by the new one (one sentence, under 90 characters). Any of these lines can be the whole reply. Only when the change makes the app use a Mini capability or a host it did not use before, add one line before the blocks: @@USES followed by the whole "uses" list as JSON on that line. Permissions are worked out from the code, so a new one needs no mention. Mini draws the app's icon and its pictures (<use href="#art-…">): never draw them yourself. When the change asks for one of them to be made or changed, add a line before the blocks, @@DRAW icon: <what it should show> or @@DRAW art-empty: <what it should show>, and no blocks when that is all. To rename a word of a choice field, keep the old word last in its list and change the saved records that have it once at start, so records with either word show. Keep what already works as it is (a PDF the app draws itself, for one) unless the change is about it.

Functions Mini supplies. The file may call them and mostly does not hold them; that is right, so never write one yourself. A change that adds a form, board, calendar, chart or filter uses them:
${HELPER_SIGNATURES}

Change: `;

/**
 * The whole first build prompt (the system prompt, the person's request and the brief worked out from it) is kept
 * inside this many tokens. Both models are told the number, and `fitBrief` trims the brief to hold it.
 */
export const BUILD_PROMPT_TOKEN_BUDGET = 32000;
/**
 * The same for a turn that carries the app's file (a change, its review, a polish): an app that has grown over many changes may
 * be up to 160 KB (history.ts MAX_SOURCE_BYTES), about 55,000 tokens by `estimateTokens`, and still gets its plan and its review. That is
 * for a model with a window of ROOMY_WINDOW or more; for any other the file stays under 96 KB (`sourceLimit`), and its prompt near 48,000.
 */
export const EDIT_PROMPT_TOKEN_BUDGET = 72000;
/** From this context window on, a change to the largest app that can be kept fits with its plan and its reply. */
export const ROOMY_WINDOW = 100_000;
/** The most the file may take for a model with a smaller window, or one that does not say: about 33,000 tokens of it. */
const SMALLER_SOURCE_BYTES = 96 * KB;
/** The largest file a turn may leave with this model. */
export const sourceLimit = (contextWindow: number | undefined): number => (contextWindow !== undefined && contextWindow >= ROOMY_WINDOW ? MAX_SOURCE_BYTES : SMALLER_SOURCE_BYTES);
/** With less than this left, a change is told to make room as it goes. */
const LITTLE_ROOM_BYTES = 12 * KB;
/** What a change is told about the size of the file: the model cannot count it, and learns of a limit only by being sent back. */
export function sizeText(current: string, limit: number): string {
  const size = bytes(current);
  if (size < 60 * KB) return "";
  const left = Math.max(0, Math.floor((limit - size) / KB));
  return `SIZE: the file is ${Math.ceil(size / KB)} KB and may be up to ${limit / KB} KB, so ${left} KB are left${limit - size < LITTLE_ROOM_BYTES ? ". That is little: also shorten code that says the same thing twice, but take nothing away that the person can see or do" : ""}.`;
}
/** The most tokens the planning reply may take. A brief is a page of plain text, never the app. */
export const BRIEF_MAX_TOKENS = 8000;
/** A brief shorter than this says nothing the request did not, so it is dropped. */
const BRIEF_MIN_CHARS = 80;

/** What the planner leaves for later: read by code alone (planread.ts `nextOf`), offered to the person once the app is made (core/nextIdeas.ts). */
const NEXT_PLAN_TEXT = `NEXT: <up to 3 things left out of this brief that Mini can do and this person will miss after a week, best first, each "<the change as they would ask for it> - <why, one short sentence>". What the job plainly needs is in the brief, never here. Never looks, settings or what every app with records has (3). Example: Show who owes me for more than 30 days - Call those first. The builder never sees this.>`;

// The meta-prompt (plan first). People describe an app in a sentence; the builder model writes the whole file in one pass
// with thinking off, so it builds only what its prompt spells out. This asks the model to write that prompt itself: work out
// the use case, fill in what the person left unsaid, and map every wish onto what Mini really gives an html app (the same
// limits core/app/check.ts, core/app/permissions.ts and core/app/uses.ts enforce), so the build turn starts from a complete brief.
const BRIEF_SYSTEM_PROMPT = `You are a senior product planner for Builder, the no-code app maker inside Mini, a desktop app platform. A person describes the app they want in a sentence or two, often vaguely. A second model then writes the whole app in one pass. It cannot ask questions and it builds only what its prompt spells out. Your job is to write that prompt: turn the person's request into a complete build brief for an app a careful product team would be proud to ship.

HOW TO WORK (think briefly, at most about 300 words of planning; then write only the brief)
1. Understand the use case. Who is this for, and what job are they doing in real life? Name it, even when the request is two words.
2. Keep what they said. Every feature, name, field, number, colour and word the person gave stays, exactly. Never drop or contradict it. Answer in the language the person wrote in, and plan every word of the app in it.
3. Plan the finished app: the one they would have after ten more requests, so that they never need to ask for the obvious. Picture the person on the first day (a few entries), after two months (a hundred) and on a bad day (a typo, a wrong delete, something overdue), and plan what each of these needs. A small tool is one view with 3–5 linked actions, finished. That is for a timer, a converter, a game or one short list. Work, people, money, stock, health or learning kept over time is a full app, also when the request is three words long:
   - A table for each kind of thing the job has, linked, with every field it really needs (what it is, how much, when, who, what state it is in, a note). Say what follows by itself when a state changes (a stage sets the next date, a payment closes the invoice, a repeat makes the next one).
   - 3 to 5 views, each for one job. Overview: what needs attention now, late first, with its action on the row; the one figure that matters; what comes next in the days ahead. One view for each main kind: its list with filters and first sort, and the chosen one beside it with its details, what happened to it, what is linked to it and its next step in one press. Insights, once there is something to add up or compare: Mini supplies it finished, so give only the table, the day it goes by, the number it adds up and the one to three fields it splits by.
   - What the best app for this job is known for, one or two things (reorder points in stock, a streak in habits, who owes whom in shared costs, what is left to spend in a budget), with the rule behind it.
   - Numbers of their own that change results (a target, a rate, days before a reminder) in Settings, a dialog behind More, each with a good default.
   Say for each list which filters it has and what comes first. Everything must fit in one file well under ${FILE_LIMIT_KB} KB: save on words and decoration, not on what the person can do.
   Every app that keeps records already has these, so name them in one line and spend no more words on them: a dialog to add and edit, Remove with Undo, search, filters and sorting over a list, a switch from that list to a board (when each has a stage) or a calendar (when each has a date) where records are dragged with Undo, so plan no view of its own for those, import, export and backup (Mini's Records button), and everything kept when it is closed. When the person needs a file in a shape of its own, plan it as a button; an export includes linked records (a candidate's notes) or says what it leaves out.
4. Map it onto Mini (below), which can do half of the work. For a full app go through the list and take what makes this job run without being watched, unasked, as long as it needs no new permission from the person beyond saving and notifications: a reminder before something is due; a scheduled job that writes the morning's or the week's summary, or marks what slipped; a home widget with the figure they would open the app for; a line added from Mini; printing what is handed to somebody; suggesting teammates where work is given to someone. Usually three to five of these, each with a reason in the job, set up from the start and seen in the app (when it reminds, what the last summary said). A small tool takes none or one. When a wish needs something Mini does not give, swap in the closest thing Mini can do, and say so.
5. Name the one thing the person needs to see or do first. Put its result, units and one primary action together. Pick one realistic selected record. Put less frequent actions in More. Omit optional extras before adding another toolbar.
6. Make it checkable. Pick one worked example with exact values: before -> action -> after, one failure or Undo, and a reopen. Check the result a person cares about. Example: Jo shows -$10.00 and Kim +$10.00. Mark as paid: both show $0.00 and "All settled". Undo: -$10.00 and +$10.00 again. Reopen the app: unchanged.

WHAT MINI GIVES THE APP (the builder can use only this)
- Shape: one HTML file with one inline <style> and one inline <script>, plain JavaScript, no libraries. It runs inside a Mini pane or window, 360px to 1440px wide. Mini sets light and dark itself.
${platformPromptLines().join("\n")}
- The person's files, read only: mini.fs.list(path) and mini.fs.read(path) inside their workspace folder (capability "host.fs"). No writing and no other folders.
- Mini's activity log, read only: mini.activity.list({limit}) (capability "activity.read"), only for an app that is about what happened in Mini.
- Live shared data offered by other Mini apps, read only: mini.sharedData.list(), mini.sharedData.read(app, set) and mini.sharedData.watch(app, set, onRows, onProblem) (capability "shared.data"), when the person asks for a live dashboard or tracker over data shared by personal apps or live team collab rooms. Ask on a button press the first time, and handle a missing or declined app cleanly.
- These three are declared in "uses" with a plain reason the person reads before the app is installed. Like the internet and other apps' data, they do not run in Builder's preview (the app shows a short message there). Use any of these three only when the request cannot be met without it, and ask for the least. Most apps need none.
- Built into the page and fine to use: dates and times (Date, Intl), number and money formatting, inputs of type date, time, number, range and color, <dialog>, drag and drop, keyboard shortcuts, CSS animation, and charts or pictures drawn by hand with inline SVG or <canvas>.
${TEAM_PLAN_TEXT}
- Not there: any other way to the internet than mini.fetch (no plain fetch, no APIs that need a key or a sign-in, no maps or pictures from a URL), accounts, sign-in, roles or records only some people may see, messages between people, sharing with anyone outside the workspace, opening a file or folder by its path (only the workspace folder through mini.fs, or a file the person picks or saves), camera and microphone, saved passwords, running programs, any AI other than mini.ask, other apps' data other than mini.use or mini.change with an action listed for this Mini or mini.sharedData for offered shared sets, any work while the app is closed other than reminders and scheduled jobs, emoji, pictures or fonts from a URL.
- Usual swaps: live or looked-up data -> mini.fetch from a free public API that needs no key, with the last result saved and shown when a call fails, or the person types the values in when no such API exists; sign-in -> none is needed; "only managers may approve" -> a status anyone in the workspace can set, kept with the name of who decided; AI suggestions, summaries or rewrites -> mini.ask from a button, or rules, templates and ready-made lists when the request never asked for AI; email or share -> the text shown in a box, ready to copy; export or backup -> a file the person saves, import -> a file the person picks; decoration -> inline SVG shapes, initials or colour tags; a reminder at a set time -> the "app:reminders" list; anything recurring the app should do by itself ("every morning", "check hourly", "each Friday") -> a scheduled job; adding something from elsewhere in Mini -> mini.inbox.

LENGTH AND STYLE
Keep the brief under 700 words for one view and under 1700 for a full app; put what matters most first. Spend words on behaviour and data, not on praise or repetition. STYLE and LOOK are the only places for the look.

${PLAN_DESIGN_TEXT}

OUTPUT FORMAT (plain text, these headings, in this order; no code, no HTML, no markdown fences, nothing before or after). The person can read APP, FOR, KEEPS, VIEWS, LOOK, FEATURES, SWAPPED and DONE WHEN, so write those in everyday words with no key names or code.
APP: <name, 2-4 words> - <what it is for, one sentence>
FOR: <who uses it and the job it does for them>
KEEPS: <one line for each kind of thing the app remembers, in the person's words: "Tools: name, who has it, since when, due back". "Nothing" when it keeps nothing>
DATA: <each kind of thing kept as a table: its name, the word for one, its fields with type, which must be given, what a number or date has to fit, what a new one starts with, choices in order, links, and the field that names a record; then each setting with its default and "app:" key>
VIEWS: <each view in one line: its name, one icon word (home, users, cal, box, chart), what stands in it from top to bottom and what is pressed there; "One view" for a simple tool>
${PLAN_STYLE_FORMAT}
${PLAN_LOOK_FORMAT}
SCREEN: <main object, labelled result, primary action, selected item if any>
FEATURES: <action → state change → visible result, including invalid input and recovery; view by view, everything that is done there>
RULES: <every calculation as a formula, validation, sort order, and how dates, money and counts are shown>
STATES: <for each list or view, in the words on the screen: empty, and the button that begins; what an error says; any loading or "Thinking…">
SAMPLE: <up to four realistic examples in DATA format, or none. Supply real game content separately. For each address or other app it reads: the short answer the preview should use, in the real shape>
MINI: <what the app uses from Mini and how it is called; each tool with its id, title, inputs, answer and whether it reads, changes or removes; each scheduled job with its id, its times, what it reads, does and saves; the permissions for the header: "storage.kv", "notify", "net.fetch", "model" or none; and "host.fs", "activity.read" or "shared.data" for "uses" with a plain reason, only when it is needed>
SWAPPED: <each wish Mini cannot do and what the app does in its place; "Nothing" when there is none>
DONE WHEN: <one worked example with exact values, one failure or undo, one reopen check>
${NEXT_PLAN_TEXT}
TRY: <only when the worked example takes a few clicks: up to 12 lines, each one of press "<button label>", fill "<field label>" with "<value>", expect "<text shown>", expect no "<text>". It runs on the app as it first opens, with its examples showing, and the builder uses these labels and texts exactly. Leave TRY out for dragging, timing or drawing.>
Example:
press "Mark as paid"
expect "All settled"
expect no "-$10.00"
press "Undo"
expect "-$10.00"`;

/** How the brief is introduced to the builder model, below the person's own words. */
export const BRIEF_INTRO = `BUILD BRIEF (a plan worked out from the request above; build what it describes, all of it. Where the brief and the person's own words disagree, the person's words win.)`;

export function systemPrompt(): string {
  return SYSTEM_PROMPT;
}

export function briefSystemPrompt(): string {
  return BRIEF_SYSTEM_PROMPT;
}

/**
 * The first turn: the person's request, their notes for the app when they keep some (App notes, Labs), the brief planned
 * from the request when there is one (see `briefMessages`), and the page structure for the app's style (`pageText`). The
 * page is counted first and the brief trimmed to what is left, so the whole prompt holds its token budget. The brief's
 * STYLE line never reaches the builder: code writes the style, and the builder sees the structure and the look it resolves to.
 * `background` is what the project it is for is about (core/forProject.ts), below the person's own words.
 * `others` is how the app may hand things to other apps (`sendsText`, sends.ts), when it may.
 * `material` is what the person started the app from (core/seed.ts `materialOf`), when another app handed something over.
 */
export function createMessages(request: string, notes?: Minded, brief?: string, style: Style = DEFAULT_STYLE, others = "", background?: string, material?: string): PromptMessage[] {
  const asked = fitAsk(request) + placeText() + notesText(notes) + materialText(material) + (background ? `\n\n${background}` : "") + (others ? `\n\n${others}` : "");
  const page = `\n\n${pageText(style)}`;
  const used = estimateTokens(SYSTEM_PROMPT) + estimateTokens(asked) + estimateTokens(page) + estimateTokens(`\n\n${BRIEF_INTRO}\n`);
  const fitted = brief ? fitBrief(withoutStyle(brief), used) : "";
  const content = fitted ? `${asked}\n\n${BRIEF_INTRO}\n${fitted}` : asked;
  return [system(), { role: "user", content: content + page }];
}

/** Where the person is, said beside a request for a new app, so an amount starts in their money. Empty where Mini was not told (@mini/types/region). */
export function placeText(country = (globalThis as { miniHome?: { country?: string } }).miniHome?.country): string {
  const money = currencyIn(country);
  if (!country || !money) return "";
  return `\n\n(The person is in ${new Intl.DisplayNames("en", { type: "region" }).of(country) ?? country}. Where the request has amounts and names no currency, use ${money}.)`;
}

const materialText = (material?: string): string => (material ? `\n\n${material}` : "");

/** How the page structure is introduced to the builder model, at the end of the build prompt. */
export const PAGE_INTRO = "PAGE (the structure and controls Mini supplies for this app; the base styles for these classes are already loaded)";

/** How an app shows a picture (draw/pictureArt.ts): Mini draws it, in the app's own colours, so the writer only says where and which. */
export const ART_TEXT = 'Pictures: Mini draws what <svg class="art" viewBox="0 0 240 160" aria-hidden="true"><use href="#art-empty"></use></svg> shows, for this app. Put exactly that in the empty state of the main list, and draw no picture of your own there. Only when the request asks for another picture, show it the same way under a name that says what it is, like #art-herb-garden.';

/** The icons there are, by the name the writer gives (kitIcons.ts). */
export const ICONS_TEXT = `ICONS: data-icon="name" on a button, a tab, an h2, a .tag or a .mark-tile, or <span data-icon="name" aria-hidden="true"></span>, draws it in two soft tones, in the colour of the words beside it. Give one to each tab, each .mark-tile that stands for a kind, and buttons known by their sign; a person gets initials. .app-mark is the app's own icon. The names: ${APP_SYMBOLS.join(" ")}.`;

/** The one page structure the style resolves to (look.ts `frameFor`): its markup with occupied slots and the helpers the app may call. */
export function pageText(style: Style): string {
  const { markup, helpers } = frameFor(style);
  const calls = helpers.trim() ? `\nHelpers the app may call:\n${helpers.trim()}` : "";
  const look = lookText(style);
  return `${PAGE_INTRO}\n${look ? `${look}\n` : ""}${markup.trim()}${calls}\n${ICONS_TEXT}\n${ART_TEXT}\n${WIDGET_TEXT}`;
}

/**
 * How the planner may ask before it plans. It goes with the request, not in the meta-prompt, so a request that says enough
 * never carries it.
 */
const ASK_FIRST = `A QUESTION FIRST, ONLY WHEN THE REQUEST SAYS TOO LITTLE
Guessing a sensible default is almost always right: the person can change anything with their next message. Only when the request could mean quite different apps, and a wrong guess would waste the whole build, may you reply with one or two lines in place of the brief:
@@ASK <one short question in everyday words, in the person's language> | <answer> | <answer> | <answer>
Ask what changes the app most: what it keeps, its main job, or who uses it. Give two to four answers of 1 to 5 words, likeliest first, and no "Other": the person can type their own. For "inventory":
@@ASK What do you keep track of? | Stock I sell | Tools people borrow | Things at home
@@ASK Who will use it? | Just me | My team
One question is better than two. Never ask about details, looks, names, or anything with a reasonable default.`;

/** What the planner is told about asking the person a question (`ASK_FIRST`). */
export interface BriefAsk {
  /** The planner may answer with one or two `@@ASK` questions in place of a brief. Absent: it must decide itself. */
  mayAsk?: boolean;
  /** The request says hardly more than a subject (`howMuchItSays`), so it is told to ask unless that can only mean one app. */
  thin?: boolean;
  /** What it already asked; the person's answer is the end of the request. It may not ask again. */
  answered?: string;
}

/** The planning turn before a new app is written: the meta-prompt, then the person's request and notes. */
export function briefMessages(request: string, notes?: Minded, ask: BriefAsk = {}, catalog?: string, background?: string, material?: string): PromptMessage[] {
  // The other apps' actions this Mini has (`catalogText`, core/app/crossApp.ts), shown when there are any.
  const others = (background ? `\n\n${background}` : "") + (catalog ? `\n\n${catalog}` : "");
  const rule = ask.answered
    ? `You asked the person: "${ask.answered}" Their answer is at the end of the request above. You may not ask another question: decide everything else yourself.\n\n`
    : ask.mayAsk
      ? `${ASK_FIRST}${ask.thin ? "\nThis request says very little. Unless everybody would picture the same app from it, ask your one or two questions in place of the brief." : ""}\n\n`
      : "You may not ask a question: decide yourself.\n\n";
  return [
    { role: "system", content: BRIEF_SYSTEM_PROMPT },
    { role: "user", content: `The person's request:\n${fitAsk(request)}${placeText()}${notesText(notes)}${materialText(material)}${others}\n\n${rule}Write the build brief.` },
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

/** The brief, cut at a line end to what is left of the token budget (a build's, or `budget`) once `used` tokens are spent. Empty when nothing fits. */
export function fitBrief(brief: string, used: number, budget: number = BUILD_PROMPT_TOKEN_BUDGET): string {
  const room = budget - used;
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
export function editMessages(history: PromptHistory, current: string, change: string, notes?: Minded, plan: EditPlan = {}): PromptMessage[] {
  const first = fitAsk(history.turns[0]?.ask ?? change);
  change = fitAsk(change);
  const size = sizeText(current, plan.limit ?? SMALLER_SOURCE_BYTES);
  const file = `@@APP\n${JSON.stringify({ ...history.header, drawn: undefined })}\n@@END\n${current}`;
  // A change of layout brings the new page structure (`pageText`); the style itself is code's, so STYLE lines stay out.
  const asked = (plan.keep ? EDIT_INSTRUCTION.replace(/Change: $/, () => `${plan.keep}\n\nChange: `) : EDIT_INSTRUCTION) + change + notesText(notes) + (hasHand(current) ? `\n\n${HAND_TEXT}` : "") + (plan.others ? `\n\n${plan.others}` : "") + (plan.page ? `\n\n${plan.page}` : "") + (size ? `\n\n${size}` : "");
  // The plan rides inside the same token budget: the change's own plan is fitted first, then the app's brief takes what is
  // left. A file so large that nothing is left gets neither, and the request is what it always was.
  let used = estimateTokens(SYSTEM_PROMPT) + estimateTokens(first) + estimateTokens(file) + estimateTokens(asked);
  const changePlan = plan.change ? fitBrief(withoutStyle(plan.change), used + estimateTokens(`\n\n${CHANGE_PLAN_INTRO}\n`), EDIT_PROMPT_TOKEN_BUDGET) : "";
  if (changePlan) used += estimateTokens(`\n\n${CHANGE_PLAN_INTRO}\n${changePlan}`);
  const brief = plan.brief ? fitBrief(withoutStyle(plan.brief), used + estimateTokens(`\n\n${EDIT_BRIEF_INTRO}\n`), EDIT_PROMPT_TOKEN_BUDGET) : "";
  return [
    system(),
    { role: "user", content: brief ? `${first}\n\n${EDIT_BRIEF_INTRO}\n${brief}` : first },
    { role: "assistant", content: file },
    { role: "user", content: changePlan ? `${asked}\n\n${CHANGE_PLAN_INTRO}\n${changePlan}` : asked },
  ];
}

/** The plans sent with a change: the brief kept with the app, and the plan of this change when it is a large one. */
export interface EditPlan {
  /** The largest file this turn may leave (`sourceLimit`). */
  limit?: number;
  brief?: string;
  change?: string;
  /** The new page structure (`pageText`), only when the change moves the app to another layout. */
  page?: string;
  /** The other apps' actions the change's words name (`catalogText`), so it can add a `mini.use` that works, and `mini.send` (`sendsText`). */
  others?: string;
  /** What the change leaves alone (keepPrompt.ts `keepText`), and what an earlier change took out when that is asked back. */
  keep?: string;
}

/** How the app's plan is introduced on a later change, under the person's first request. */
export const EDIT_BRIEF_INTRO = `BUILD BRIEF (the plan this app was built from, with the changes planned since. Keep the app true to it unless the change asked for says otherwise. This whole prompt is kept inside a ${EDIT_PROMPT_TOKEN_BUDGET}-token budget.)`;
/** How a change plan is introduced, under the change itself. */
export const CHANGE_PLAN_INTRO = "CHANGE PLAN (worked out from the change above; make all of it. Where it and the person's own words disagree, the person's words win.)";

/** A repair turn: the request that was sent, the reply that failed, and what to fix. */
export function repairMessages(sent: readonly PromptMessage[], reply: string, repair: Repair): PromptMessage[] {
  // An empty reply is nothing to answer to, and some services refuse one: the same is asked once more.
  if (repair.kind === "unread" && !reply.trim()) return [...sent];
  return [...sent, { role: "assistant", content: reply }, { role: "user", content: repairText(repair) }];
}

/** How much of the end of a cut-off reply is quoted, so the model sees where to go on. */
const CONTINUE_TAIL_CHARS = 200;

/**
 * Going on with a reply that was cut off: what was received, as the model's own words, and where to go on. `room` is how many bytes
 * the file may still grow. Null when the request would not fit the budget of a turn that carries the app's file.
 */
export function continueMessages(sent: readonly PromptMessage[], reply: string, room: number): PromptMessage[] | null {
  const size = documentOf(reply) ? ` End the file within ${Math.floor(room / KB)} KB more.` : "";
  const ask = `Your reply was cut off. Go on from the exact next character, as if it had not stopped: nothing said again, no fence, no words around it, and do not start over.${size} It stopped right after:\n${reply.slice(-CONTINUE_TAIL_CHARS)}`;
  const messages: PromptMessage[] = [...sent, { role: "assistant", content: reply }, { role: "user", content: ask }];
  return messages.reduce((n, m) => n + estimateTokens(m.content), 0) <= EDIT_PROMPT_TOKEN_BUDGET ? messages : null;
}

export const POLISH_INSTRUCTION = `Fix only the measured visual defects below. Keep the named focal object, the visible action and all records. Use at most three unique edit blocks, in exactly this format, and nothing else:
<<<<<<< SEARCH
(exact lines copied from the current file)
=======
(replacement lines)
>>>>>>> REPLACE

Rules: SEARCH text must match the current file character for character and be unique in it. Change CSS or static class attributes only. Preserve scripts, event attributes, ids, data bindings and tabs.
Narrow field: move its neighbour to row two. Low contrast: use --text on --card or --on-accent on --accent. Crowded controls: let the row wrap.
Never hide content, shrink type, remove a label or add overflow:hidden to clear a warning. If the fix needs logic, reply @@OK.`;

/** The most characters of the brief's RULES a review turn carries. */
export const REVIEW_RULES_CHARS = 1500;

/**
 * What a review turn adds below its statements: how to check the worked example, and the brief's RULES (formulas, sorting,
 * units) so a calculation can be checked against them. `rules` is cut to `REVIEW_RULES_CHARS`.
 */
export function reviewTrace(rules: string): string {
  const trace = `WORKED EXAMPLE
Trace the example through the actual handler, save, reload and render. Compare expected and observed values.
Fix the first failing transition. Return only matching edit blocks, or @@OK if every check passes.`;
  const kept = clip(rules.trim(), REVIEW_RULES_CHARS);
  return kept ? `${trace}\n\nRULES (from the plan)\n${kept}` : trace;
}

/** The most polish findings one turn is given: the heaviest few, so the model fixes them instead of skimming a list. */
export const MAX_POLISH_FINDINGS = 3;
/** The most characters of the plan's SCREEN line a polish turn carries. */
export const POLISH_FOCUS_CHARS = 350;

/**
 * A polish turn on its own: the build prompt, the current file, what the first frame must keep (`focus`: the plan's SCREEN
 * line, its main object, result and primary action) and the measured defects. Null when it would not fit the budget.
 * A fresh conversation, not `repairMessages`, because the review may have changed the file since the build's last reply,
 * and SEARCH blocks written against that reply would then miss.
 */
export function polishMessages(html: string, problems: readonly RepairProblem[], focus?: string): PromptMessage[] | null {
  const keep = focus?.trim() ? `Keep: ${focus.trim().slice(0, POLISH_FOCUS_CHARS)}\n` : "";
  const user = `The app's current file:\n${html}\n\n${POLISH_INSTRUCTION}\n${keep}Defects (measured by rendering the app):\n${problems
    .slice(0, MAX_POLISH_FINDINGS)
    .map((p) => `- ${p.message}`)
    .join("\n")}`;
  if (estimateTokens(SYSTEM_PROMPT) + estimateTokens(user) > EDIT_PROMPT_TOKEN_BUDGET) return null;
  return [{ role: "system", content: SYSTEM_PROMPT }, { role: "user", content: user }];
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
        ...(repair.unused ? [`Your last reply could not be used, so the file is unchanged: ${repair.unused}`] : []),
        "The app has problems. Fix them with edit blocks only:",
        ...repair.problems.map(problemText),
        repair.problems.some((p) => p.code === "html.size")
          ? "To make room, shorten what is long or said twice: comments, repeated styles and markup, functions that do nearly the same. Take nothing away that the person can see or do, and keep every aria-label."
          : "Keep everything else unchanged.",
        REPAIR_FORMAT,
      ].join("\n");
    case "lost":
      return `${repair.text}\n${REPAIR_FORMAT}`;
    case "truncated":
      return `Your reply was cut off. Reply again with the whole file, shorter, well under ${FILE_LIMIT_KB} KB: remove extra comments and repeated styles, keep every feature.`;
    case "unread":
      return repair.change
        ? `Your reply could not be used, so the file is unchanged. ${repair.why} Write the change that was asked for again, all of it and as short as it can be. ${REPAIR_FORMAT}`
        : `Your reply could not be used. ${repair.why} Reply again with the app: its header and the whole file, from <!doctype html> to </html>, and nothing else.`;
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
  const source = problem.source ? `\n  That line reads: ${problem.source}` : "";
  return `${where}${problem.code}: ${problem.message}${after}${source}`;
}

const MAX_SOURCE_QUOTE = 400;

/** Adds each problem's line text from `html`; a long line is cut to its first `MAX_SOURCE_QUOTE` characters. */
export function withSource<P extends RepairProblem>(problems: readonly P[], html: string): P[] {
  const lines = html.split("\n");
  return problems.map((problem) => {
    const text = problem.line === undefined ? undefined : lines[problem.line - 1]?.trim();
    if (!text) return problem;
    return { ...problem, source: text.length > MAX_SOURCE_QUOTE ? `${text.slice(0, MAX_SOURCE_QUOTE)}…` : text };
  });
}

/** The reply budget: all of it for a new app, which may be a complete one; for a change about 1.3 tokens per 3 bytes of source plus headroom, kept within MIN_TOKENS–MAX_TOKENS. */
export function maxTokens(source: string): number {
  if (!source) return MAX_TOKENS;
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
