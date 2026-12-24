// What "Save to Notes" hands to Notes' own sheet: how the run went, and the table or the end of its output, as Markdown. Secrets are
// covered here whatever the settings say; the person reads it there before anything is saved. Pure: no DOM, no SDK.
import type { CmdEntry } from "../cmdLog";
import { COVERED, draftOfCommand, linesLeftOut, runWord } from "../commandShare";
import { took } from "../cmdStatus";
import { basename } from "../sessions";
import { clockWords, commandLine, coverTable, coveredWords, dayWords, markdownOf } from "./tableFile";
import type { RunTable } from "./runTable";

export const NOTE_ROWS = 100;
export const NOTE_LINES = 200;
/** Of these characters Notes shows the sheet at once, and a note stays one that can be read. */
const NOTE_CHARS = 60_000;
const TITLE_MAX = 120;

export interface RunNote { title: string; text: string }

/** "Done in 12s on Dec 24, 3:14 PM, in shop" */
export function howItEnded(e: Pick<CmdEntry, "exit" | "running" | "startedAt" | "endedAt" | "cwd">): string {
  const ran = e.startedAt !== null && e.endedAt !== null ? e.endedAt - e.startedAt : null, folder = e.cwd && basename(e.cwd);
  const time = ran === null ? "" : e.exit === 0 ? ` in ${took(ran)}` : ` after ${took(ran)}`;
  return `${runWord({ exit: e.exit, took: ran, ...(e.running ? { running: true as const } : {}) })}${e.exit ? ` with exit code ${e.exit}` : ""}${time}`
    + `${e.endedAt === null ? "" : ` on ${dayWords(e.endedAt)}, ${clockWords(e.endedAt)}`}${folder ? `, in ${folder}` : ""}`;
}

const fenced = (text: string, lang = ""): string => {
  const fence = "`".repeat(Math.max(3, ...[...text.matchAll(/`+/g)].map((m) => m[0].length + 1)));
  return `${fence}${lang}\n${text}\n${fence}`;
};
const count = (text: string): number => text.split(COVERED).length - 1;

export function noteOf(e: CmdEntry, out: { text: string; cut: boolean } | null, table: RunTable | null, now: number): RunNote {
  const draft = draftOfCommand(e, out, now), line = commandLine(e), command = draft.command ?? "";
  const title = !line ? "A command in Terminal" : line.length > TITLE_MAX ? `${line.slice(0, TITLE_MAX - 1).trimEnd()}…` : line;
  const said = [howItEnded(e)];
  let covered = count(command), body: string;
  if (table) {
    const shown = coverTable({ ...table, rows: table.rows.slice(0, NOTE_ROWS) }), left = table.rows.length - NOTE_ROWS;
    covered += shown.covered;
    body = markdownOf(shown.table, NOTE_ROWS) + (left > 0 ? `\n\n${left.toLocaleString("en-US")} more ${left === 1 ? "row was" : "rows were"} left out.` : "");
    if (body.length > NOTE_CHARS * 1.5) return noteOf(e, out, null, now); // a few cells hold whole documents: the output reads better
  } else if (!draft.output.trim()) body = draft.gone === "all" ? "Its output is no longer in the terminal." : "It printed nothing.";
  else {
    const lines = draft.output.split("\n");
    let from = Math.max(0, lines.length - NOTE_LINES), text = lines.slice(from).join("\n");
    while (text.length > NOTE_CHARS && from < lines.length - 1) text = lines.slice(++from).join("\n");
    covered += count(text);
    const left = draft.left + from;
    body = `${left > 0 ? `${linesLeftOut(left)}.\n\n` : draft.gone === "start" ? "The first lines had scrolled out of the terminal.\n\n" : ""}${fenced(text.slice(-NOTE_CHARS))}`;
  }
  const words = coveredWords(covered);
  if (words) said.push(words);
  // The title has room for one short line.
  const whole = line && (command.trim().includes("\n") || line.length > TITLE_MAX) ? `\n\n${fenced(command.trim(), "sh")}` : "";
  return { title, text: `${said.join(". ")}.${whole}\n\n${body}` };
}
