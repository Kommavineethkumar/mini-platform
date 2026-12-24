// Paste safety: strip control characters that would be interpreted by the shell or the terminal, and decide when a
// paste of several lines deserves a question.

/** C0 controls except tab, line feed and carriage return, plus DEL and the C1 range. ESC could end a bracketed paste early. */
// eslint-disable-next-line no-control-regex
const UNSAFE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u0080-\u009f]/g;

export function sanitizePaste(text: string): string {
  return text.replace(UNSAFE, "");
}

/** Number of lines that would be submitted: a single trailing newline does not count as an extra line. */
export function lineCount(text: string): number {
  const t = text.replace(/\r\n?/g, "\n").replace(/\n$/, "");
  return t === "" ? 0 : t.split("\n").length;
}

/**
 * Should the person be asked first? Yes for more than one line when the program has not asked for bracketed paste (a
 * plain shell then runs every line as it arrives). With bracketed paste on, shells and editors treat the text as typed
 * text, not commands, so nothing is asked.
 */
export function needsPasteConfirm(text: string, opts: { guard: boolean; bracketed: boolean }): boolean {
  return opts.guard && !opts.bracketed && lineCount(text) > 1;
}

/** The lines to show in the question: the first `max`, very long ones cut with an ellipsis, and how many more there are. */
export function pastePreview(text: string, max = 200, width = 2000): { lines: string[]; more: number } {
  const all = text.replace(/\r\n?/g, "\n").replace(/\n$/, "").split("\n");
  return { lines: all.slice(0, max).map((l) => (l.length > width ? `${l.slice(0, width)}…` : l)), more: Math.max(0, all.length - max) };
}
