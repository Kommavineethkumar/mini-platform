// How a file ends its lines on the disk, and in what words that is said. No imports.

export interface Ending { crlf: number; lf: number; cr: number }

export function endingOf(text: string): Ending {
  let crlf = 0, lf = 0, cr = 0;
  for (let i = text.indexOf("\n"); i >= 0; i = text.indexOf("\n", i + 1)) if (i > 0 && text[i - 1] === "\r") crlf++; else lf++;
  for (let i = text.indexOf("\r"); i >= 0; i = text.indexOf("\r", i + 1)) if (text[i + 1] !== "\n") cr++;
  return { crlf, lf, cr };
}

export const isMixed = (e: Ending): boolean => [e.crlf, e.lf, e.cr].filter(Boolean).length > 1;
/** For the tooltip and the menu; null when every line ends as on this computer and there is nothing to say. */
export function endingWords(e: Ending | undefined, windows: boolean): string | null {
  if (!e) return null;
  if (isMixed(e)) return `Mixed line endings: ${[[e.crlf, "Windows"], [e.lf, "Unix"], [e.cr, "old Mac"]].filter(([n]) => n).map(([n, w]) => `${(n as number).toLocaleString("en-US")} ${w}`).join(", ")}`;
  if (e.crlf) return "Windows (CRLF) line endings";
  if (e.cr) return "Old Mac (CR) line endings";
  return windows && e.lf ? "Unix (LF) line endings" : null;
}
