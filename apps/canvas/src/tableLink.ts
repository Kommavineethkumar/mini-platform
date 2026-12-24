// A table of the board's, as a CSV file in the workspace (Labs, `labsOutAndBack`; docs/design/boards-out-and-back.md): made, read and changed
// through Files' own actions, and each time only because a person pressed something or came back to a board that has one. A change names
// the file as it was read, so one that was saved since, in Tables or in a spreadsheet, is refused by Files and never written over. The path is
// kept on this device alone (copies.ts).
//
// An edit that leaves the rest alone needs the file's whole text, and Files gives it with its revision when it is asked for (`source`).
// A Files from before it could answers a CSV as its first rows only. Then the text comes from the Editor's read, asked for after Files said
// which revision the file has: were it saved in between, the text would be newer than the revision, and Files would refuse the change.
import { mini } from "@mini/sdk";
import type { BoardCopy } from "./copies";
import { compareTable, editTable, firstRows, nextLines, overSticky, PLAIN_COLUMNS, readTable, TABLE_ROWS, tooLong, writeTable, type TableRead } from "./copyTable";
import { appAway, rec, sentence, type CopyWay, type OtherLook, type OtherMade, type OtherNow, type OtherWrite } from "./copyWay";
import { TABLE_WORDS } from "./copyWords";
import { otherEdits } from "./inStep";
import { inPart } from "./layPlan";

export const FILE_CREATE = "files.create.v1", FILE_READ = "files.read.v1", FILE_WRITE = "files.write.v1", TEXT_READ = "editor.read.v1";
export const FILES_APP = "dev.mini.files", EDITOR_APP = "dev.mini.editor", TABLES_APP = "dev.mini.tables";
const FILE_MS = 15_000, REVISION = /^[0-9a-f]{16}$/;
/** The largest file kept in step, in bytes: Files keeps a copy of the text before each write, of at most 1 MB with its quotes escaped. */
export const TABLE_BYTES = 900_000;
/** How many names are tried before giving up: "Launch plan.csv" to "Launch plan 40.csv". */
const NAMES = 40;
const bytes = (text: string): number => new TextEncoder().encode(text).length;

// ------------------------------------------------------------------ names

/** Names Windows keeps for devices, whatever comes after the first dot. */
const DEVICE = /^(?:con|prn|aux|nul|com\d|lpt\d)$/i;
/** A name every system takes, from what a frame or a board is called: "Launch: plan/2" is "Launch plan 2". */
export function tableName(title: string, n = 1): string {
  const plain = [...title.normalize("NFC").replace(/[\p{Cc}\p{Cf}<>:"|?*\\/]+/gu, " ").replace(/\s+/g, " ").trim().replace(/^[.\s]+/, "")].slice(0, 60).join("").replace(/[.\s]+$/, "") || "Board";
  return `${DEVICE.test(plain.split(".")[0]?.trim() ?? "") ? `${plain.split(".")[0]?.trim()} table` : plain}${n > 1 ? ` ${n}` : ""}.csv`;
}
const titleOf = (path: string): string => (path.split("/").at(-1) ?? path).replace(/\.(?:csv|tsv)$/i, "").slice(0, 200);

// ------------------------------------------------------------------ the file

const STRANGE = "Files answered something Canvas cannot read.";
const elsewhere = (workspace: string): boolean => { const now = (mini as { context?: { workspace?: unknown } }).context?.workspace; return typeof now === "string" && now !== workspace; };
const MOVED = "Another workspace is open now.";
const codeOf = (e: unknown): unknown => rec(e)?.code;

/** The file as it is now. One that is not at its path is told apart from a Files that cannot be asked, which says nothing about it. */
export async function lookAtTable(path: string, workspace: string): Promise<OtherLook> {
  if (elsewhere(workspace)) return { is: "unknown", why: MOVED };
  let asked = "Files";
  try {
    const file = rec(await mini.call<unknown>(FILE_READ, { path, maxBytes: TABLE_BYTES, trackRecent: false, source: true }, { timeoutMs: FILE_MS })), shown = rec(file?.preview);
    if (shown?.kind === "oversize") return { is: "closed", why: `The table is over ${TABLE_BYTES / 1000} KB, which is too large to keep in step with a board.` };
    if (shown?.kind === "binary") return { is: "closed", why: "The file is not text Canvas can read. In the app it comes from, save it as “CSV UTF-8”." };
    if (!shown || typeof file?.revision !== "string" || !REVISION.test(file.revision)) return { is: "unknown", why: STRANGE };
    let text = shown.source;
    if (typeof text !== "string") {
      asked = "Editor";
      text = rec(await mini.call<unknown>(TEXT_READ, { path, maxBytes: TABLE_BYTES }, { timeoutMs: FILE_MS }))?.content;
    }
    if (elsewhere(workspace)) return { is: "unknown", why: MOVED };
    return typeof text === "string" ? { is: "read", now: { ref: path, title: titleOf(path), text, stamp: file.revision } } : { is: "unknown", why: "The Editor answered something Canvas cannot read." };
  } catch (e) {
    const why = sentence(e);
    if (elsewhere(workspace)) return { is: "unknown", why: MOVED };
    if (asked === "Files" && (codeOf(e) === "not_found" ? /no longer exists/i.test(why) : /no longer exists\.$|is not a regular file\.$/i.test(why))) return { is: "gone", trash: false };
    const away = (await appAway(FILES_APP, "Files")) ?? (asked === "Editor" ? await appAway(EDITOR_APP, "Editor") : null);
    return away ? { is: "away", why: asked === "Editor" ? `This version of Files needs the Editor to read a table. ${away}` : away } : { is: "unknown", why };
  }
}

/** Makes the file at the first free name in the workspace folder. */
export async function makeTable(title: string, text: string, workspace: string): Promise<OtherMade> {
  const away = await appAway(FILES_APP, "Files"), failed = (why: string): OtherMade => ({ is: "failed", why: `No table was made. ${why}`.trim() });
  if (away) return { is: "failed", why: away };
  if (elsewhere(workspace)) return failed(MOVED);
  for (let n = 1; n <= NAMES; n++) {
    const path = tableName(title, n);
    try {
      await mini.call(FILE_CREATE, { path, content: text }, { timeoutMs: FILE_MS });
      // What it was then is in the record only to say so: before a change the file is read again.
      return { is: "made", now: { ref: path, title: titleOf(path), text, stamp: "" } };
    } catch (e) {
      if (/already exists/i.test(sentence(e))) continue;
      return failed(sentence(e));
    }
  }
  return failed(`There are ${NAMES} files called “${titleOf(tableName(title))}” already. Use another name, then try again.`);
}

/** Writes the file only if nobody changed it since `was` was read. */
export async function changeTable(was: OtherNow, text: string, workspace: string): Promise<OtherWrite> {
  const undo = (now: OtherNow) => async () => (await changeTable(now, was.text, workspace)).is === "written", next = (stamp: string): OtherWrite => { const now = { ...was, text, stamp }; return { is: "written", now, undo: undo(now) }; };
  if (elsewhere(workspace)) return { is: "failed", why: `${MOVED} The table was not changed.` };
  try {
    const answer = rec(await mini.call<unknown>(FILE_WRITE, { path: was.ref, content: text, expectedRevision: was.stamp }, { timeoutMs: FILE_MS }));
    if (typeof answer?.revision === "string" && REVISION.test(answer.revision)) return next(answer.revision);
  } catch (e) {
    const why = sentence(e);
    if (codeOf(e) === "conflict" || /changed since/i.test(why)) return { is: "changed" };
    // The answer can be lost after the file was written: it says itself whether it was.
    const now = await lookAtTable(was.ref, workspace);
    return now.is === "read" && now.now.text === text ? next(now.now.stamp) : { is: "failed", why: `The table was not changed. ${why}`.trim() };
  }
  return { is: "failed", why: STRANGE };
}

/** Shows it in Tables, or without Tables where it is in Files. */
async function openTable(path: string): Promise<string | null> {
  try {
    if (!(await appAway(TABLES_APP, "Tables"))) { mini.ui.openView({ app: TABLES_APP, view: "main", slot: "pane", params: { path } }); return null; }
    const away = await appAway(FILES_APP, "Files");
    if (away) return away;
    await mini.intents.send({ intent: "show.file", data: { path: `\${workspace}/${path}` } });
    return null;
  } catch (e) { return `The table could not be opened: ${sentence(e)}`; }
}

// ------------------------------------------------------------------ as useCopies.tsx uses it

/** A file is read into rows once for each time it was fetched, not on every change to the board. */
const parsed = new WeakMap<OtherNow, { copy: BoardCopy; table: TableRead | null }>();
function tableOf(copy: BoardCopy, now: OtherNow): TableRead | null {
  const was = parsed.get(now);
  if (was?.copy === copy) return was.table;
  const table = readTable(now.text, copy.table ?? PLAIN_COLUMNS, copy.lines, copy.frame);
  parsed.set(now, { copy, table });
  return table;
}

export const tableWay: CopyWay = {
  words: TABLE_WORDS,
  fits: (text) => bytes(text) <= TABLE_BYTES,
  write: (read, _title, frame) => writeTable(read.groups, frame),
  beside(copy, now, read, holds) {
    const table = tableOf(copy, now);
    if (!table) return { trouble: `The table has no “${copy.table?.words ?? PLAIN_COLUMNS.words}” column any more, so what changed cannot be told. Put it back, or make a new table.` };
    if (tooLong(table)) return { trouble: `The table has more than ${TABLE_ROWS.toLocaleString()} rows, which is too many to keep in step with a board.` };
    const step = inPart(compareTable(table, { base: copy.lines, read, top: copy.frame, holds, crowd: !!copy.part }), copy.part);
    return {
      step, words: [], rows: firstRows(table, 4, 3), over: (was, next) => overSticky(table, was, next), after: (picks, made) => nextLines(step, picks, made),
      edit: (picks) => { const out = editTable(table, otherEdits(step, picks)); return { text: out.text, table: out.columns }; },
    };
  },
  look: lookAtTable, make: makeTable, change: changeTable, open: openTable,
};
