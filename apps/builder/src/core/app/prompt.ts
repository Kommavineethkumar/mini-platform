// Prompts for the html app engine (build plan §1.4). The system prompt and the edit instruction
// are the E7 probe text with only the planned changes; the text is pinned by a snapshot test, so
// change it on purpose or not at all. Only the current file ever goes back to the model, never
// older turns, which keeps every request inside a small model's memory.
// Pure: no DOM, no Preact.
import { type EditFailure, FULL_DOCUMENT_WINS_BYTES } from "./edits";
import type { AppHeader } from "./format";
import { notesText } from "../appnotes";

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

const SYSTEM_PROMPT = `You are an expert product designer and front-end engineer. You write one complete, self-contained web app as a single HTML file that runs inside Mini, a desktop app platform.

OUTPUT FORMAT
- Optionally first one line: @@SAY <one short sentence for the person about what you made or changed>
- Then the header block, exactly:
@@APP
{"name":"<2-4 words>","description":"<one sentence, under 90 characters>","icon":"<one of: check, cal, users, chart, list, note, book, star, clock, tag, folder, kanban, bell, mail, flag, zap, box>","permissions":[<zero or more of "storage.kv","notify">]}
@@END
- Then the file: start with <!doctype html>, end with </html>. No markdown fences, no explanation before or after.
- Keep the file under 16 KB. Build the 3-5 features asked for, done well; do not add extras.

HARD RULES
- Everything inline: one <style>, one <script> at the end of <body>. No external requests, no CDN, no web fonts, no images by URL, no fetch/XMLHttpRequest. Icons are small inline SVGs (stroke="currentColor", 16-20px). No emoji.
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

export const EDIT_INSTRUCTION = `Apply this change by editing the current file. Reply ONLY with edit blocks, in exactly this format, and nothing else (you may start with one @@SAY line):
<<<<<<< SEARCH
(exact lines copied from the current file)
=======
(replacement lines)
>>>>>>> REPLACE

Rules: SEARCH text must match the current file character for character and be unique in it; keep each block small (a few lines of context is enough); use several blocks; to add code, SEARCH an anchor line and repeat it in REPLACE together with the new code. Do not rewrite the whole file. Do not repeat the header.

Change: `;

export function systemPrompt(): string {
  return SYSTEM_PROMPT;
}

/** The first turn: the person's request, and their notes for the app when they keep some (App notes, Labs). */
export function createMessages(request: string, notes?: readonly string[]): PromptMessage[] {
  return [system(), { role: "user", content: request + notesText(notes) }];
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
