// Round two hundred and thirty: a step as the Inspector, the run inspector and Replay show it, with every card and routing
// number the shared rule finds (core/stain-number.ts) masked before anything is cut, joined or copied for a person to read.
// Only what is shown goes through here: what a step sends, replays or undoes, and anything copied to run it again, keeps
// the value as written.
import { createContext } from "preact";
import { digitsMasked, numberMasked, numbersMasked } from "../core/stain-number";
import type { FanoutChild } from "../core/types";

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
