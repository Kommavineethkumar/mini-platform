// Round two hundred and thirty: a step as the Inspector, the run inspector and Replay show it, with every card and routing
// number the shared rule finds (core/stain-number.ts) masked before anything is cut, joined or copied for a person to read.
// Only what is shown goes through here: what a step sends, replays or undoes, and anything copied to run it again, keeps
// the value as written.
import { createContext } from "preact";
import { cardNumbersIn, digitsMasked, numberMasked, numbersMasked, routingNumbersIn } from "../core/stain-number";
import type { FanoutChild, Run, RunSummary, Step } from "../core/types";
import { plainLine } from "./agents/family";

/**
 * Whether the steps drawn below show card and routing numbers masked: on in the Inspector, the run inspector and (round two
 * hundred and thirty-six) the thread's steps (parts.tsx `StepsBlock`), off for a step row drawn outside them. A step row
 * (parts.tsx `StepRow`) reads it for its title, line, error, input and output, and a sub-agent's card for its name and report.
 */
export const NumbersMasked = createContext(false);

/** A title, a path, a file's name or a short line, with each card or routing number in it masked (`numbersMasked`). */
export const shownMasked = (text: string | undefined): string => numbersMasked(String(text ?? ""));

/**
 * Text shown line by line (a file as it was, a command's output), each line with a card or routing number's digits hidden
 * in place (`digitsMasked`), so the lines keep their length and a line that is only a number is read as one.
 */
export const linesMasked = (text: string | undefined): string => String(text ?? "").split("\n").map(digitsMasked).join("\n");

/** A digit (any script) or a separator the shared rule takes between a number's digits, fullwidth forms included. */
const NUMBER_CHAR = /[\p{Nd}\s._/\-\u2010-\u2015\u2212\uFF0D\uFF0E\uFF0F\uFF3F]/u;

/** `text` with every digit in the stretch of digits and separators at its end (or its start) hidden as `•`. */
function edgeHidden(text: string, atEnd: boolean): string {
  const chars = [...text];
  const idx = atEnd ? chars.map((_, i) => chars.length - 1 - i) : chars.map((_, i) => i);
  for (const i of idx) {
    const ch = chars[i] ?? "";
    if (!NUMBER_CHAR.test(ch)) break;
    if (/\p{Nd}/u.test(ch)) chars[i] = "•";
  }
  return chars.join("");
}

/**
 * Round two hundred and thirty-three: text read in pieces (the full output viewer's pages, a search's matching lines),
 * masked as `linesMasked` masks it, and where a piece may be cut (`start`: before its first line; `end`: after its last), the
 * digits of the run of digits and separators touching that cut are all hidden too, since a card or routing number cut in
 * two is no longer one the shared rule finds ("card 4242 4242 42" at a page's end shows as "card •••• •••• ••"). The run is
 * shown once the next piece is read and the line is whole.
 */
export function piecesMasked(text: string | undefined, cut: { start?: boolean; end?: boolean } = {}): string {
  const lines = linesMasked(text).split("\n");
  const last = lines.length - 1;
  if (cut.start) lines[0] = edgeHidden(lines[0] ?? "", false);
  if (cut.end) lines[last] = edgeHidden(lines[last] ?? "", true);
  return lines.join("\n");
}

/**
 * Round two hundred and sixty-three: the crew lead's own summary under the crew (Labs: Crew, CrewCard.tsx), as it is shown
 * where numbers are masked: each card or routing number in it masked (`numbersMasked`), and while the lead still writes it
 * (`writing`), the digits of the stretch of digits and separators it ends with hidden too, since a number half written is
 * not yet one the shared rule finds ("card 4242 4242 42" shows as "card •••• •••• ••"); they show once the next words
 * arrive and the number is whole. Markdown's marks are left as written. The summary given is never changed.
 */
export function summaryMasked(text: string, writing = false): string {
  const shown = numbersMasked(text);
  return writing ? edgeHidden(shown, true) : shown;
}

/**
 * Round two hundred and fifty-one: where in `title` a card or routing number begins that the engine's cut ran through, or -1.
 * The engine names a sub-agent's step by the task it was given, cut at seventy characters (core/loop.ts: "Sub-agent · ", a
 * role's label or "Handed to … · " before it), and the sub-agent's own run by its first sentence, cut on a word and closed
 * with "…" (core/store.ts `titleFrom`), so a number can be cut in two ("card 4242 4242 42") and its first digits are no
 * longer one the shared rule finds. `whole` is the text the title was cut from (the task as the step's input keeps it): the
 * title, less a closing "…", must end with its start (after nothing or after " · "), stop short of its end, and the rule
 * must find a card or routing number in the whole text across the place it stopped. Dates, versions, order and phone
 * numbers cut the same way are not numbers the rule finds, so they stay as written.
 */
export function cutNumberAt(title: string, whole: unknown): number {
  if (typeof whole !== "string") return -1;
  const body = title.endsWith("…") ? title.slice(0, -1) : title;
  if (!/\p{Nd}/u.test(body)) return -1;
  const norm = whole.replace(/\s+/g, " ");
  for (const w of new Set([norm, norm.trimStart()])) {
    for (let k = Math.min(body.length, w.length); k > 0; k--) {
      if (!body.endsWith(w.slice(0, k))) continue;
      const at = body.length - k;
      if (at > 0 && !body.slice(0, at).endsWith(" · ")) continue;
      if (k >= w.trimEnd().length) return -1;
      const across = [...cardNumbersIn(w), ...routingNumbersIn(w)].filter((s) => s.index < k && s.end > k).sort((a, b) => a.index - b.index)[0];
      return across ? at + across.index : -1;
    }
  }
  return -1;
}

/**
 * Round two hundred and fifty-one: a title the engine cut from `whole`, as it is shown where numbers are masked: `mask`
 * (`shownMasked` by default) over it, and, where the cut ran through a card or routing number (`cutNumberAt`), every digit
 * of the part of it left in the title hidden as `•` first and the title closed with "…", so "Sub-agent · Pay the ferry with
 * card 4242 4242 42" shows as "Sub-agent · Pay the ferry with card •••• •••• ••…", as the full output viewer hides a number
 * cut at a page's end (`piecesMasked`). What the engine stored, where it cut and the task as given are never changed.
 */
export function titleMasked(title: string, whole: unknown, mask: (text: string) => string = shownMasked): string {
  // Round two hundred and seventy-five: with no whole text at hand, a title the store closed with "…" (`titleFrom`) is
  // known to be cut, so the stretch of digits and separators that ends right at the "…" is taken as cut (`closedCutAt`).
  const from = typeof whole === "string" ? cutNumberAt(title, whole) : closedCutAt(title);
  if (from < 0) return mask(title);
  const body = title.endsWith("…") ? title.slice(0, -1) : title;
  return `${mask(`${body.slice(0, from)}${body.slice(from).replace(/\p{Nd}/gu, "•")}`).trimEnd()}…`;
}

/**
 * Round two hundred and seventy-five: where in `title`, a title closed with "…" whose whole text the view does not hold, the
 * stretch of digits and separators that ends right at the "…" begins (its first digit), or -1: none, a title not closed with
 * "…", or digits glued to a letter ("v2…"). The store closes a title with "…" only where it cut (core/store.ts `titleFrom`),
 * so such a stretch may be what the cut left of a card or routing number, and the shared rule may still read it as a whole
 * one: "4242 - 4242 - 4242 - 42…" passes as a 14-digit card and `numbersMasked` would show "•••• 4242", the last four of the
 * cut text rather than of the card. All of its digits are hidden instead, as round two hundred and sixty hides a progress
 * line's end with no run to read it against. A date or an order number at the cut is hidden too, since nothing says it is
 * not a number cut in two. What the shared rule finds in whole text is unchanged.
 */
export function closedCutAt(title: string): number {
  return title.endsWith("…") ? endDigitsAt(title.slice(0, -1)) : -1;
}

/**
 * Round two hundred and eighty-four: a message waiting in a chat's queue, as its row names it (Composer.tsx `Queue`). A bot's
 * chat queues the messages its events brought (a mail, a webhook, a hand-off), not the person's own words, so each card or
 * routing number in one is masked (`shownMasked`), and so is the one a cancel just took out of the queue; a message the person
 * wrote in their own chat (`own`) is shown as written, as their own run's title is (`runTitleOwn`). What the queue holds, sends,
 * edits and cancels is never changed.
 */
export const queuedShown = (text: string, own: boolean): string => (own ? text : shownMasked(text));

/** How the engine titles the agent's question (core/loop.ts: "Asked you: " and the prompt, cut at eighty characters). */
const ASKED = "Asked you: ";

/**
 * Round two hundred and fifty-one: a step's title as it is shown where numbers are masked. A sub-agent's or a hand-off's
 * step is titled with its task cut by the engine, so a number the cut ran through is hidden (`titleMasked`, from the task
 * its input keeps); any other step's title is `mask`ed as before. Round two hundred and fifty-four: the agent's question too
 * (read against its prompt).
 */
export function stepTitleMasked(step: Pick<Step, "title" | "input" | "subRunId" | "virtual" | "ask">, mask: (text: string) => string = shownMasked): string {
  // Round two hundred and fifty-four: the agent's question is titled "Asked you: " and its prompt cut at eighty characters
  // (core/loop.ts, the ask tool's call of `askPerson`), so a number the cut ran through is read against the prompt the step keeps.
  if (step.virtual === "ask" && step.title.startsWith(ASKED) && typeof step.ask?.prompt === "string") {
    return `${ASKED}${titleMasked(step.title.slice(ASKED.length).replace(/\s+/g, " "), step.ask.prompt, mask)}`;
  }
  if (!step.subRunId && step.virtual !== "delegate" && step.virtual !== "handoff") return mask(step.title);
  const input = step.input;
  const task = input && typeof input === "object" && !Array.isArray(input) ? (input as Record<string, unknown>).task : undefined;
  return titleMasked(step.title, task, mask);
}

/**
 * Round two hundred and sixty: a step of Replay's world (core/replay-world.ts `WorldStep`, titled by its step's title up to
 * the first " · ") as Replay's step lines name it: read against the step its run keeps (`stepTitleMasked`), so a sub-agent's
 * task or the agent's question that the engine cut part way through a card or routing number has the digits left of it
 * hidden ("Asked you: Pay the ferry with card •••• ••••…"), and any other title masked as before (`shownMasked`), as it is
 * where the step's run is not loaded. `runs` is the runs the view holds; nothing in them or in the step is changed.
 */
export function worldTitleMasked(s: { runId: string; stepId: string; title: string }, runs: unknown): string {
  const run = runs && typeof runs === "object" ? (runs as Readonly<Record<string, Partial<Pick<Run, "steps">> | undefined>>)[s.runId] : undefined;
  const step = Array.isArray(run?.steps) ? run.steps.find((x) => x?.id === s.stepId) : undefined;
  return step ? stepTitleMasked({ ...step, title: s.title }) : shownMasked(s.title);
}

const collapsed = (text: unknown): string => (typeof text === "string" ? text.replace(/\s+/g, " ").trim() : "");

/** What a reply to the agent's question can quote of the agent's own words with a digit in them: its prompts and labels. */
function askWords(ask: Step["ask"]): string[] {
  const out = new Set<string>();
  const add = (text: unknown) => {
    const t = collapsed(text);
    if (/\p{Nd}/u.test(t)) out.add(t);
  };
  add(ask?.prompt);
  for (const ch of ask?.choices ?? []) add(ch?.label);
  for (const q of ask?.questions ?? []) {
    add(q?.prompt);
    for (const ch of q?.choices ?? []) add(ch?.label);
  }
  return [...out].sort((a, b) => b.length - a.length);
}

/**
 * Round two hundred and fifty-four: the reply to the agent's question as the thread's quiet line quotes it ("You answered:
 * …", childRequests.ts `answeredLine`). The engine keeps what the person wrote, else the label of the choice they picked, cut
 * at ninety characters (core/loop.ts `askPerson`), and several questions travel back as one text that quotes each question
 * and the labels picked (AskCard.tsx `formatAnswers`, which cuts a long question at 160, 80 or 40 characters). So each piece
 * of the reply that is the agent's own words (a question, whole or as that cut it, or a choice's label) is shown with a card
 * or routing number in it masked, and the piece the cut at the end ran through has the digits left of a number it cut hidden
 * (`titleMasked`); what the person wrote themselves stays as written, as their own words do elsewhere. White space is
 * collapsed, as the line shows it; `said` is never changed.
 */
export function answerMasked(said: string, ask: Step["ask"]): string {
  const text = collapsed(said);
  const words = askWords(ask);
  if (!words.length) return text;
  const taken: { at: number; end: number; shown: string }[] = [];
  const free = (at: number, end: number) => taken.every((t) => end <= t.at || at >= t.end);
  for (const w of words) {
    const forms = [w, ...[160, 80, 40].filter((n) => w.length > n).map((n) => `${w.slice(0, n - 1)}…`)];
    for (const form of forms) {
      for (let at = text.indexOf(form); at >= 0; at = text.indexOf(form, at + 1)) {
        if (free(at, at + form.length)) taken.push({ at, end: at + form.length, shown: titleMasked(form, w) });
      }
    }
  }
  // The engine's cut at the end: the longest start of one of the agent's words that the text ends with, from the text's
  // start or after a space, read against the whole word.
  if (text.endsWith("…")) {
    const body = text.slice(0, -1);
    let best: { at: number; w: string } | undefined;
    for (const w of words) {
      for (let k = Math.min(body.length, w.length - 1); k > 0; k--) {
        const at = body.length - k;
        if (!body.endsWith(w.slice(0, k)) || (at > 0 && body[at - 1] !== " ") || !free(at, text.length)) continue;
        if (!best || at < best.at) best = { at, w };
        break;
      }
    }
    if (best) taken.push({ at: best.at, end: text.length, shown: titleMasked(text.slice(best.at), best.w) });
  }
  let out = "";
  let from = 0;
  for (const t of taken.sort((a, b) => a.at - b.at)) {
    out += text.slice(from, t.at) + t.shown;
    from = t.end;
  }
  return out + text.slice(from);
}

/** Where the engine cuts a sub-agent's progress line (core/subagents.ts `childProgressLine`). */
export const PROGRESS_CHARS = 120;

/** The runs a view holds, by id, so a line can be read against a run started below the one it names. */
export type RunsShown = Readonly<Record<string, Pick<Run, "steps"> | undefined>>;

/** What a line would say before the engine's cuts, and whether a cut the runs at hand cannot undo is still at its end. */
interface Whole { text: string; cut: boolean }

/** How the engine starts a parallel step's own line while its sub-agents work (core/loop.ts: "1 of 3 done · t1: …"). */
const PARALLEL_HEAD = /^\d+ of \d+ done · /;

/** How deep a line is read through parallel steps started inside sub-agents. */
const WHOLE_DEPTH = 8;

/**
 * Round two hundred and sixty-three: a parallel step's own line ("1 of 3 done · t1: " and the last action of the child that
 * last moved, core/loop.ts, cut at `PROGRESS_CHARS` with no mark) as the engine would write it now, before that cut: the
 * child's last action (itself a progress line cut at `PROGRESS_CHARS`) read whole from the child's own run where `runs`
 * holds it (`lineWhole`). `cut` says a cut is still at its end: the child's run is not at hand and its last action, or the
 * line itself, is as long as the cut. Undefined for a step that is not a parallel step at work.
 */
function parallelWhole(step: Pick<Step, "summary" | "children">, runs: RunsShown | undefined, depth: number): Whole | undefined {
  const said = step.summary;
  if (!said || !step.children?.length) return undefined;
  const head = PARALLEL_HEAD.exec(said)?.[0];
  if (!head) return undefined;
  const rest = said.slice(head.length);
  const kid = step.children.find((k) => typeof k.lastAction === "string" && `${k.id}: ${k.lastAction}`.startsWith(rest));
  const action = kid?.lastAction;
  if (!kid || action === undefined) return { text: said, cut: said.length >= PROGRESS_CHARS };
  const own = depth < WHOLE_DEPTH && kid.subRunId ? lineWhole(runs?.[kid.subRunId], runs, depth + 1) : undefined;
  const read = own?.text.startsWith(action) ? own : { text: action, cut: action.length >= PROGRESS_CHARS };
  return { text: `${head}${kid.id}: ${read.text}`, cut: read.cut };
}

/** A sub-agent's progress line before the engine's cuts: its last tool step's title and line, a parallel step's read whole. */
function lineWhole(run: Pick<Run, "steps"> | undefined, runs: RunsShown | undefined, depth: number): Whole | undefined {
  const last = run && Array.isArray(run.steps) ? [...run.steps].reverse().find((x) => x.kind === "tool") : undefined;
  if (!last) return undefined;
  const parallel = last.summary ? parallelWhole(last, runs, depth) : undefined;
  const said = parallel?.text ?? last.summary;
  return { text: `${last.title}${said ? ` · ${said}` : ""}`.replace(/\s+/g, " "), cut: !!parallel?.cut };
}

/**
 * Round two hundred and sixty: a sub-agent's progress line as the engine would write it from `run` now, before its cut: its
 * last tool step's title and line, white space collapsed (core/subagents.ts `childProgressLine`, which cuts this at
 * `PROGRESS_CHARS`; a test holds the two alike). Undefined when the run is not loaded or has no tool step yet. Round two
 * hundred and sixty-three: where that step is a parallel step at work, its own line ("1 of 3 done · t1: …", which the engine
 * cuts at `PROGRESS_CHARS` too) is read whole, from the child's own run where `runs` holds it.
 */
export function progressWhole(run: Pick<Run, "steps"> | undefined, runs?: RunsShown): string | undefined {
  return lineWhole(run, runs, 0)?.text;
}

/** The stretch of digits and separators a line ends with, and where it starts. */
const END_RUN = /[\p{Nd}\s._/\-\u2010-\u2015\u2212\uFF0D\uFF0E\uFF0F\uFF3F]+$/u;

/** Where the first digit of the stretch of digits and separators `text` ends with is, unless glued to a letter; else -1. */
function endDigitsAt(text: string): number {
  const end = END_RUN.exec(text);
  const first = end ? end.index + end[0].search(/\p{Nd}/u) : -1;
  return end && first >= end.index && !/\p{L}$/u.test(text.slice(0, first)) ? first : -1;
}

/** Text that is only digits and separators (or nothing). */
const END_ONLY = /^[\p{Nd}\s._/\-\u2010-\u2015\u2212\uFF0D\uFF0E\uFF0F\uFF3F]*$/u;

/**
 * Round two hundred and sixty: a sub-agent's progress line (core/subagents.ts `childProgressLine`, the step's line while it
 * works and a parallel child's last action) with the digits the engine's cut left of a card or routing number hidden and the
 * line closed with "…", or undefined when no cut ran through one. The engine cuts the line at `PROGRESS_CHARS` with no mark,
 * so "Fill the form · typed card 4242 4242 42" is no longer a number the shared rule finds. Where the sub-agent's run is
 * loaded and the line is the start of what the engine would write from it now (`progressWhole`), the line is read against
 * that (`cutNumberAt`), so a date, a version or an order number cut the same way stays as written; where it is not (the run
 * is not read yet, or has moved on), a line as long as the cut is taken as cut, and the digits of the stretch of digits and
 * separators it ends with are all hidden, unless glued to a letter, as the full output viewer hides a number cut at a page's
 * end (`piecesMasked`). Round two hundred and sixty-three: where the run's last step is a parallel step at work, its own
 * line is read whole through `runs` (`progressWhole`), and where it still ends in a cut the runs at hand cannot undo, a number
 * running from this line's end to that cut is taken as cut. Nothing else is masked here: the caller masks the rest. The line
 * given is never changed.
 */
export function progressCut(line: string, run?: Pick<Run, "steps">, runs?: RunsShown): string | undefined {
  if (!/\p{Nd}/u.test(line)) return undefined;
  return digitsCutFrom(line, cutFrom(line, lineWhole(run, runs, 0)));
}

/** `line` with every digit from `from` on hidden as `•` and closed with "…", or undefined when `from` is -1. */
const digitsCutFrom = (line: string, from: number): string | undefined =>
  from < 0 ? undefined : `${`${line.slice(0, from)}${line.slice(from).replace(/\p{Nd}/gu, "•")}`.trimEnd()}…`;

/**
 * Where in `line`, a line the engine cut at `PROGRESS_CHARS` with no mark, a card or routing number begins that the cut ran
 * through, or -1. Read against `whole` (what it would say before the cut) where `line` is its start (`cutNumberAt`); where
 * `whole` itself still ends in a cut the runs at hand cannot undo (round two hundred and sixty-three) and only digits and
 * separators lie between this line's end and that cut, or where there is no `whole` to read and the line is as long as the
 * cut, the stretch of digits and separators the line ends with is taken as cut, unless glued to a letter.
 */
function cutFrom(line: string, whole: Whole | undefined): number {
  const endFrom = (): number => endDigitsAt(line);
  if (!whole?.text.startsWith(line)) return line.length >= PROGRESS_CHARS ? endFrom() : -1;
  const from = cutNumberAt(line, whole.text);
  return from < 0 && whole.cut && END_ONLY.test(whole.text.slice(line.length)) ? endFrom() : from;
}

/**
 * Round two hundred and sixty-three: a parallel step's own line while its sub-agents work ("1 of 2 done · t1: " and the last
 * action of the child that last moved, core/loop.ts, cut at `PROGRESS_CHARS` with no mark), with the digits that cut left of
 * a card or routing number hidden and the line closed with "…", or undefined when the cut ran through none. It is read
 * against the step's own children, each child's last action read whole from its run where `runs` holds it
 * (`parallelWhole`), so a date or an order number cut the same way stays as written. The step is never changed.
 */
export function parallelCut(step: Pick<Step, "summary" | "children">, runs?: RunsShown): string | undefined {
  const said = step.summary;
  if (!said || !/\p{Nd}/u.test(said)) return undefined;
  const whole = parallelWhole(step, runs, 0);
  return whole ? digitsCutFrom(said, cutFrom(said, whole)) : undefined;
}

/**
 * Round two hundred and sixty-three: the line a piece of the Agents list shows while it works with no progress line of its
 * own yet (a background helper, or a child before its first move), which family.ts writes from its own run's last tool
 * step ("title: line", made plain): where that step is a parallel step at work whose own line the engine cut through a card
 * or routing number (`parallelCut`), the same line with those digits hidden, made plain the same way; else undefined.
 */
function ownLineCut(preview: string, run: Pick<Run, "steps"> | undefined, runs: RunsShown | undefined): string | undefined {
  const last = run && Array.isArray(run.steps) ? [...run.steps].reverse().find((x) => x.kind === "tool") : undefined;
  if (!last?.summary || !last.children?.length || plainLine(`${last.title}: ${last.summary}`) !== preview) return undefined;
  const cut = parallelCut(last, runs);
  return cut === undefined ? undefined : plainLine(`${last.title}: ${cut}`);
}

/** A sub-agent's progress line as it is shown where numbers are masked: `progressCut`, then `mask` (`shownMasked`). */
export const progressMasked = (line: string, run?: Pick<Run, "steps">, mask: (text: string) => string = shownMasked, runs?: RunsShown): string => mask(progressCut(line, run, runs) ?? line);

/**
 * Round two hundred and thirty-nine: a parallel fan-out's child (or a crew member, Labs: Crew) as its card shows it where
 * numbers are masked: a copy with its task, report and last action masked (`numbersMasked`), so a card number in them is
 * masked before the card cuts the task to a title or the report to a few lines. The child given is never changed, and the
 * task the child was sent and its stored report stay as written. `run` is the child's own run, when it is loaded.
 */
export function childMasked<T extends Pick<FanoutChild, "task" | "title" | "summary" | "lastAction">>(child: T, run?: Pick<Run, "steps">): T {
  return {
    ...child,
    task: numbersMasked(child.task),
    ...(child.title === undefined ? {} : { title: numbersMasked(child.title) }),
    ...(child.summary === undefined ? {} : { summary: numbersMasked(child.summary) }),
    // Round two hundred and sixty: its last action is the engine's progress line, cut at 120 characters, so a number the
    // cut ran through is hidden too, read against the child's own run where it is loaded (`progressCut`).
    ...(child.lastAction === undefined ? {} : { lastAction: progressMasked(child.lastAction, run, numbersMasked) }),
  };
}

/**
 * Round two hundred and forty-two: a sub-agent as the Agents list and the strip above the composer show it (a piece of a
 * run's family, agents/family.ts `AgentNode`): a copy with the task it was given and its one-line preview (its last action
 * while going, its report or error once it ended) masked (`numbersMasked`), as a fan-out's child card shows the same child
 * (`childMasked`). Its name, ids, state and children are kept; the piece given is never changed, and the task the sub-agent
 * was sent, its report and its run stay as written. `run` is the piece's own run (`runId`), when it is loaded.
 */
export function agentMasked<T extends { task: string; title?: string; preview?: string; live?: string }>(node: T, run?: Pick<Run, "steps">, runs?: RunsShown): T {
  // Round two hundred and sixty: while it works, its preview is the engine's progress line (`live`), cut at 120 characters,
  // so a number the cut ran through is hidden too, read against its own run where it is loaded (`progressCut`), before the
  // line is made plain as the list shows it.
  const cut = node.preview !== undefined && node.live !== undefined ? progressCut(node.live, run, runs) : undefined;
  // Round two hundred and sixty-three: with no progress line yet, a piece working through a parallel step shows that step's
  // own line, so a number its cut ran through is hidden too, read against the step's children (`ownLineCut`).
  const own = node.preview !== undefined && node.live === undefined ? ownLineCut(node.preview, run, runs) : undefined;
  const preview = cut !== undefined ? plainLine(cut) : own ?? node.preview;
  return {
    ...node,
    task: numbersMasked(node.task),
    ...(node.title === undefined ? {} : { title: numbersMasked(node.title) }),
    ...(preview === undefined ? {} : { preview: numbersMasked(preview) }),
  };
}

const plain = (v: object) => {
  const p = Object.getPrototypeOf(v);
  return p === Object.prototype || p === null;
};

/**
 * A step's input or output as it is shown: a copy with every string masked (`numbersMasked`) and every whole number that is a
 * card or routing number written masked (`numberMasked`), at any depth, keys kept. The value given is never changed.
 */
export function valueMasked(value: unknown, depth = 0): unknown {
  if (typeof value === "string") return numbersMasked(value);
  if (typeof value === "number" && Number.isInteger(value)) return numberMasked(String(value)) ?? value;
  if (depth > 32 || !value || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map((v) => valueMasked(v, depth + 1));
  if (!plain(value)) return value;
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, valueMasked(v, depth + 1)]));
}

/**
 * Round two hundred and seventy-five: whether a run's title is the person's own words: a run they started by typing (not
 * from another app, and naming no other starter, as bot.ts `runStartedBy` reads "Asked by you"). A run a mail, a task, a
 * hand-off, a trigger or another app started is titled with words the person did not type (core/loop.ts: `titleFrom`).
 */
export const runTitleOwn = (r: Pick<RunSummary, "origin" | "triggerSource">): boolean => r.origin !== "worker" && !r.triggerSource?.trim();

/**
 * Round two hundred and seventy-five: a run's title as the Tasks page shows it. The person's own run keeps its title as
 * written (`runTitleOwn`), as the bar's strip keeps it; any other run's title is read against the text it was cut from where
 * the view holds it (`whole`: the run's own prompt, `titleMasked`), so a card or routing number in it is masked and the
 * digits a cut left of one are hidden; with no prompt at hand, a title closed with "…" hides the digits at its cut
 * (`closedCutAt`). The run and its title are never changed.
 */
export function runTitleShown(r: Pick<RunSummary, "title" | "origin" | "triggerSource">, whole?: unknown): string {
  return runTitleOwn(r) ? r.title : titleMasked(r.title, whole);
}

/** How much of a run's error its summary keeps (core/store.ts `runSummary`: `error.slice(0, 500)`, with no mark). */
export const RUN_ERROR_CHARS = 500;

/**
 * Round two hundred and seventy-five: a failed run's error (the host's or an app's words) as the Tasks page shows it, with
 * each card or routing number masked (`shownMasked`). A run's summary keeps the first `RUN_ERROR_CHARS` of its error with no
 * mark, so where it is that long it may be cut through a number: where the view holds the whole error (`whole`, the run's own
 * record) the number across the cut is found there, and where it does not, the stretch of digits and separators the error
 * ends with is taken as cut, unless glued to a letter; either way the digits from that number's start are hidden and the
 * error is closed with "…". Anyone's run: an error is never the person's own words. The error given is never changed.
 */
export function runErrorShown(error: string, whole?: unknown): string {
  if (error.length < RUN_ERROR_CHARS) return shownMasked(error);
  let from: number;
  if (typeof whole === "string" && whole.length > error.length && whole.startsWith(error)) {
    const L = error.length;
    const across = [...cardNumbersIn(whole), ...routingNumbersIn(whole)].filter((s) => s.index < L && s.end > L).sort((a, b) => a.index - b.index)[0];
    from = across ? across.index : -1;
  } else from = typeof whole === "string" && whole === error ? -1 : endDigitsAt(error);
  return shownMasked(digitsCutFrom(error, from) ?? error);
}
