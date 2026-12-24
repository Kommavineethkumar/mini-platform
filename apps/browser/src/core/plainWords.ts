// Words from a web page or a person on their way to a note or a board, where nothing in them may turn into markup. Pure.

// biome-ignore lint/suspicious/noControlCharactersInRegex: the rule is about control characters
export const line = (s: string): string => s.replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, " ").replace(/\s+/g, " ").trim();
/** One line for a board, which refuses control characters; what turns the reading direction round, or half a character, has no place in it either. */
export const boardLine = (s: string): string => line(s.replace(/[\p{Cc}\p{Cs}\u202a-\u202e\u2066-\u2069]/gu, " "));

/**
 * Words as Notes shows them, exactly: Notes has no way to write a mark that means itself, so a word joiner, which nobody sees, goes
 * between the marks that would begin a link, a picture, code, a tag, a to-do or bold text.
 */
export function plainInNote(s: string): string {
  const J = "\u2060";
  return s.replace(/[*_`~#[]/g, (c) => c + J).replace(/\]\(/g, `]${J}(`).replace(/:\/\//g, `:${J}//`);
}
/** An address inside the brackets of a Markdown link: nothing in it ends the link or begins other markup. */
export const noteAddress = (url: string): string => url.replace(/[\s()<>[\]"`\\*_~]/g, (c) => (c === "(" ? "%28" : c === ")" ? "%29" : c === "*" ? "%2A" : c === "_" ? "%5F" : c === "~" ? "%7E" : encodeURIComponent(c)));
