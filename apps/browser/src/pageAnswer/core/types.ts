// "Get one thing from a page": what an answer is. Types and limits only; docs/design/page-answers.md is the documentation.

/** One piece of an answer: words that stand on the page, and the line they stand on. All of it is a stranger's text: draw it as text. */
export interface Part {
  text: string;
  /** The page's line the words were taken from: what the person checks it by, and where the page opens. */
  line: string;
  /** The line above it, when that is what says what the words are ("Price" over "$129"). */
  label?: string;
}

/**
 * What a page came to. `found`: the parts are the answer. `none`: the page does not seem to say. `unsure`: something is there, but
 * neither Mini nor the model could tell which it is. Never a guess: `parts` is empty unless it was found.
 */
export interface PageAnswer {
  says: "found" | "none" | "unsure";
  parts: Part[];
  /** Read off the page by Mini itself, or by the person's AI service. */
  by: "mini" | "model";
  /** With `none`: the page is longer than what was read of it. */
  partly?: true;
  /** With `unsure`: the page was still filling in when its time was over. */
  late?: true;
}

/** On a schedule: tell the person each time, or only when the answer is another one. */
export type Speak = "each" | "different";

export const WANT_MAX = 300, PARTS_MAX = 8, PART_CHARS = 240, LINE_CHARS = 200;
