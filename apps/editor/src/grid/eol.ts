// "Tables as a grid" (Labs): the part of it a Save needs, kept apart so the grid itself loads only with the first table.
// No imports.

export const isGridPath = (name: string): boolean => /\.(csv|tsv)$/i.test(name);

/**
 * The editor's document knows only "\n", so a file with "\r\n" would be written back with other bytes than it had. `disk` is
 * the file as it was just read, `next` the text to write: lines at both ends that did not change keep their own ending, and a
 * line in between gets the ending its kind has in this file (a break inside quotes and one between rows can differ).
 * `table`: whether quotes hold cells together, as in a table; in any other file a line is a line.
 */
export function keepLineEndings(disk: string, next: string, table = true): string {
  if (!disk.includes("\r")) return next;
  const lines = (s: string): { text: string[]; end: string[]; inside: boolean[] } => {
    const text: string[] = [], end: string[] = [], inside: boolean[] = [];
    let p = 0, quoted = false;
    for (const m of s.matchAll(table ? /"|\r\n?|\n/g : /\r\n?|\n/g)) {
      if (m[0] === '"') { quoted = !quoted; continue; }
      text.push(s.slice(p, m.index)); end.push(m[0]); inside.push(quoted);
      p = m.index + m[0].length;
    }
    text.push(s.slice(p)); end.push(""); inside.push(false);
    return { text, end, inside };
  };
  const was = lines(disk), now = lines(next), a = was.text.length, b = now.text.length;
  const most = (inside: boolean): string | null => {
    let crlf = 0, lf = 0, cr = 0;
    was.end.forEach((e, i) => { if (was.inside[i] !== inside) return; if (e === "\r\n") crlf++; else if (e === "\n") lf++; else if (e === "\r") cr++; });
    return crlf + lf + cr === 0 ? null : crlf >= lf && crlf >= cr ? "\r\n" : lf >= cr ? "\n" : "\r";
  };
  const row = most(false) ?? "\n", inner = most(true) ?? "\n";
  let head = 0;
  while (head < Math.min(a, b) - 1 && was.text[head] === now.text[head]) head++;
  let tail = 0;
  while (tail < Math.min(a, b) - 1 - head && was.text[a - 1 - tail] === now.text[b - 1 - tail]) tail++;
  let out = "";
  for (let i = 0; i < b; i++) {
    out += now.text[i];
    if (i === b - 1) break;
    // The change can start or end in the middle of a line, so the line at each edge keeps its own ending too.
    const own = i <= head && i < a - 1 ? was.end[i] : b - 1 - i <= tail && a - 1 - (b - 1 - i) >= 0 ? was.end[a - 1 - (b - 1 - i)] : undefined;
    const end = own || (now.inside[i] ? inner : row);
    // An empty line after a lone "\r": its "\n" would join that one, and the line would be gone.
    out += end === "\n" && out.endsWith("\r") ? "\r\n" : end;
  }
  return out;
}

/**
 * Any file as a Save writes it: untouched text goes back byte for byte, `eol` (from the project's `.editorconfig`) is for a
 * file that was edited, and without one each line keeps the ending it had.
 */
export function endingsForSave(disk: string, next: string, eol?: string): string {
  if (disk === next || disk.replace(/\r\n?/g, "\n") === next) return disk;
  return eol ? (eol === "\n" ? next : next.replaceAll("\n", eol)) : keepLineEndings(disk, next, false);
}
