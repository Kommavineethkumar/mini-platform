// Labs: the little that the bar needs of What went wrong and Say what you want done before either is opened. The answers themselves
// (wrong.ts, ask.ts) come with their panels.
import type { ShellFamily } from "./find";

/** Whether a finished command is worth the question: it failed, and nobody stopped it with Ctrl+C. */
export const worthAsking = (exit: number | null | undefined): exit is number => typeof exit === "number" && exit !== 0 && exit !== 130;

/** Words on a screen that can be names of files: what a mistyped one may have meant. */
export function namesIn(text: string, limit = 2000): string[] {
  const out = new Set<string>();
  for (const w of text.split(/[\s'"“”|<>,;()]+/)) {
    if (w.length > 1 && w.length < 120 && /^[\w@.~][\w@.+/~-]*$/.test(w)) out.add(w.replace(/[.:]$/, ""));
    if (out.size >= limit) break;
  }
  return [...out];
}

/** The shell's family, for the built-in answers. */
export const familyOf = (kind: "posix" | "fish" | "powershell" | "cmd"): ShellFamily => (kind === "powershell" || kind === "cmd" ? kind : "unix");
