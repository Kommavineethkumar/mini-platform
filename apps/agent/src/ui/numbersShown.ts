// Round two hundred and thirty: a step as the Inspector, the run inspector and Replay show it, with every card and routing
// number the shared rule finds (core/stain-number.ts) masked before anything is cut, joined or copied for a person to read.
// Only what is shown goes through here: what a step sends, replays or undoes, and anything copied to run it again, keeps
// the value as written.
import { createContext } from "preact";
import { cardNumbersIn, digitsMasked, numberMasked, numbersMasked, routingNumbersIn } from "../core/stain-number";
import type { FanoutChild, Step } from "../core/types";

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
  const from = cutNumberAt(title, whole);
  if (from < 0) return mask(title);
  const body = title.endsWith("…") ? title.slice(0, -1) : title;
  return `${mask(`${body.slice(0, from)}${body.slice(from).replace(/\p{Nd}/gu, "•")}`).trimEnd()}…`;
}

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

/**
 * Round two hundred and thirty-nine: a parallel fan-out's child (or a crew member, Labs: Crew) as its card shows it where
 * numbers are masked: a copy with its task, report and last action masked (`numbersMasked`), so a card number in them is
 * masked before the card cuts the task to a title or the report to a few lines. The child given is never changed, and the
 * task the child was sent and its stored report stay as written.
 */
export function childMasked<T extends Pick<FanoutChild, "task" | "summary" | "lastAction">>(child: T): T {
  return {
    ...child,
    task: numbersMasked(child.task),
    ...(child.summary === undefined ? {} : { summary: numbersMasked(child.summary) }),
    ...(child.lastAction === undefined ? {} : { lastAction: numbersMasked(child.lastAction) }),
  };
}

/**
 * Round two hundred and forty-two: a sub-agent as the Agents list and the strip above the composer show it (a piece of a
 * run's family, agents/family.ts `AgentNode`): a copy with the task it was given and its one-line preview (its last action
 * while going, its report or error once it ended) masked (`numbersMasked`), as a fan-out's child card shows the same child
 * (`childMasked`). Its name, ids, state and children are kept; the piece given is never changed, and the task the sub-agent
 * was sent, its report and its run stay as written.
 */
export function agentMasked<T extends { task: string; preview?: string }>(node: T): T {
  return {
    ...node,
    task: numbersMasked(node.task),
    ...(node.preview === undefined ? {} : { preview: numbersMasked(node.preview) }),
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
