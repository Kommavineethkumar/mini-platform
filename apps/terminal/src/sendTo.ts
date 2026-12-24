// "Send to…": the selected output, or what the last command printed, as a Markdown block for an app the person picks. Values that
// look like a secret are covered first, by the same rules that cover them on screen (secretCover.ts), and long output is cut to its
// end, where a command says how it went; both are said in the text. Nothing else goes along: not the command, the folder's path,
// the environment or the rest of the screen.
import type { Terminal } from "@xterm/xterm";
import { sendBlock, sendTextRequest, sendTitle } from "@mini/sdk/sendTo";
import { type Range, coverLines, goingOn, insideKey, keyRow, startsInKey } from "./secretCover";
import { type SessionView, rowName } from "./sessions";

/** The most output one send carries. */
export const SEND_LINES = 300;
export const SEND_CHARS = 40_000;
export const COVERED = "[covered]";
/** A private key whose first line is above the selection is looked for this far up. */
const KEY_ROWS = 200;

/** The whole lines a selection was made in, so a value is known by its name even when only the value was selected. */
export interface Around {
  full: string[];
  /** Where in the first line the selection starts. */
  at: number;
  /** Does the first line belong to a private key that began above it? */
  inKey?: boolean;
  cols?: number;
}

/** The lines around the terminal's selection, or undefined when it has none. */
export function aroundSelection(term: Pick<Terminal, "buffer" | "cols" | "getSelectionPosition">): Around | undefined {
  const pos = term.getSelectionPosition();
  if (!pos) return undefined;
  const b = term.buffer.active;
  const text = (row: number) => b.getLine(row)?.translateToString(!b.getLine(row + 1)?.isWrapped) ?? "";
  let first = pos.start.y, last = pos.end.y;
  let at = (b.getLine(first)?.translateToString(false, 0, pos.start.x) ?? "").length;
  while (first > 0 && b.getLine(first)?.isWrapped) at += text(--first).length;
  while (b.getLine(last + 1)?.isWrapped) last++;
  const full: string[] = [];
  for (let row = first; row <= last; row++) {
    if (row > first && b.getLine(row)?.isWrapped) full.push((full.pop() ?? "") + text(row));
    else full.push(text(row));
  }
  let inKey = startsInKey(full);
  for (let row = first - 1; !inKey && keyRow(full[0] ?? "") && row >= 0 && first - row <= KEY_ROWS; row--) {
    if (insideKey(text(row), false)) inKey = true;
    else if (!keyRow(text(row))) break;
  }
  return { full, at, inKey, cols: term.cols };
}

/** The text with what looks like a secret covered, and whether anything was. */
export function coverText(text: string, around?: Around): { text: string; covered: boolean } {
  const lines = text.split("\n");
  // A block selection's lines are not the lines they were cut from.
  const same = !!around && lines.every((l, i) => !!around.full[i]?.startsWith(l.trimEnd(), i ? 0 : around.at));
  const base = around && same ? around.full : lines;
  const ranges = coverLines(base, around?.inKey ?? startsInKey(base));
  // A value that fills its line to the edge goes on in the next one: programs break long lines themselves.
  if (around?.cols) for (const [i, line] of base.entries()) {
    const last = ranges[i]?.at(-1), below = base[i + 1];
    if (last && below !== undefined && last[1] >= line.length && line.length % around.cols === 0) ranges[i + 1] = goingOn(below, ranges[i + 1] ?? []);
  }
  // There a value may be cut from its name: where the lines it came from hold one, the whole selected line is covered.
  if (around && !same) coverLines(around.full, around.inKey).forEach((r, i) => { const l = lines[i]; if (r.length && l) ranges[i] = [[0, l.length]]; });
  const out: string[] = [];
  let covered = false;
  for (const [i, line] of lines.entries()) {
    const off = i || !same ? 0 : around?.at ?? 0;
    let said = "", from = 0;
    for (const [a, z] of (ranges[i] ?? []).map(([a, z]): Range => [Math.max(0, a - off), Math.min(line.length, z - off)])) {
      if (z <= a) continue;
      said += line.slice(from, a) + COVERED;
      from = z;
      covered = true;
    }
    said += line.slice(from);
    if (said.trim() !== COVERED || out.at(-1)?.trim() !== COVERED) out.push(said); // a private key is one cover, not one a line
  }
  return { text: out.join("\n"), covered };
}

/** The end of the output, and how many lines before it were left out. */
export function endOf(text: string): { text: string; left: number } {
  const lines = text.replace(/\s+$/, "").replace(/^(?:[ \t]*\n)+/, "").split("\n");
  let from = Math.max(0, lines.length - SEND_LINES), size = 0;
  for (let i = lines.length - 1; i >= from; i--) {
    size += (lines[i]?.length ?? 0) + 1;
    if (size > SEND_CHARS) { from = Math.min(i + 1, lines.length - 1); break; }
  }
  return { text: lines.slice(from).join("\n").slice(-SEND_CHARS), left: from };
}

/** The request for this output, or null when there is none. `exit`: how the command that printed all of it ended. */
export function outputRequest(o: { text: string; around?: Around; view?: SessionView; session: string; exit?: number | null }) {
  const cover = coverText(o.text, o.around), end = endOf(cover.text);
  if (!end.text.trim()) return null;
  const notes = [
    end.left ? `The first ${end.left.toLocaleString("en-US")} ${end.left === 1 ? "line was" : "lines were"} left out.` : "",
    cover.covered ? "What looked like a secret was covered." : "",
    o.exit ? `The command ended with exit code ${o.exit}.` : "",
  ].filter(Boolean).join(" ");
  return sendTextRequest({
    text: [sendBlock(end.text), notes].filter(Boolean).join("\n\n"),
    title: sendTitle(`Output from ${o.view ? rowName(o.view) : "the terminal"}`),
    back: { view: "main", params: { sessionId: o.session, seam: true } },
  });
}
