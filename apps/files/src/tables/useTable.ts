import { mini } from "@mini/sdk";
import { useEffect, useState } from "preact/hooks";
import { explain } from "../api";
import { parseDelimited, separatorOf, type Preview } from "../core";
import { oldText } from "../oldText";
import { pathSafety, WORKSPACE } from "../policy";
import { makeTable, MAX_ROWS, type Table } from "./table";

/** The host reads at most this much of one file at a time. */
const MAX_READ = 10 * 1024 * 1024;

export type TableRead =
  | { kind: "reading" }
  | { kind: "failed"; message: string }
  /** `note` says in words what the rows do not cover. */
  | { kind: "ready"; table: Table; note: string };

/** 03/04/2026 the way this person writes dates: is the day first? */
const dayFirst = (() => {
  try { return new Intl.DateTimeFormat().formatToParts(new Date(2026, 3, 3)).find((p) => p.type === "day" || p.type === "month")?.type === "day"; } catch { return true; }
})();
const count = (n: number): string => n.toLocaleString("en-US");

async function readTable(path: string, workspace: string | undefined): Promise<{ table: Table; note: string }> {
  const { blocked, reason } = pathSafety(path);
  if (blocked) throw new Error(reason);
  const here = () => { if (workspace !== mini.context?.workspace) throw new Error("The workspace changed. Pick the file again."); };
  here();
  // Read as bytes: a part of a long file may end in the middle of a letter.
  const read = await mini.fs.read(`${WORKSPACE}/${path}`, { encoding: "base64", offset: 0, length: MAX_READ });
  here();
  const bin = atob(read.data), bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  // A table from Excel on Windows is often no UTF-8. A letter cut at the end of a part leaves one mark, not several.
  const utf8 = new TextDecoder().decode(bytes), text = (utf8.match(/\ufffd/g)?.length ?? 0) > (read.eof === false ? 1 : 0) ? oldText(bytes) ?? utf8 : utf8;
  if (text.includes("\0")) throw new Error("This file is not a table of text.");
  const rows = parseDelimited(text, separatorOf(path, text), MAX_ROWS + 1);
  // The parser goes one row past what it is asked for when there is one.
  const part = read.eof === false;
  if (part && rows.length <= MAX_ROWS + 1) rows.pop(); // the row the read stopped in
  const cut = part || rows.length > MAX_ROWS + 1;
  const table = makeTable(rows.slice(0, MAX_ROWS + 1), dayFirst, true);
  return { table, note: cut ? `This file is long, so Files read its first ${count(table.rows.length)} rows. The totals, the order and the filter cover only those.` : "" };
}

/** The whole table of a file, as far as Files reads one. A short file is already whole in the preview, so it is not read again. */
export function useTable(path: string, preview: Preview, turn: number): TableRead {
  const [state, setState] = useState<TableRead>({ kind: "reading" });
  useEffect(() => {
    const first = preview.kind === "csv" ? preview.rows ?? [] : undefined;
    if (first && !preview.summary) { setState({ kind: "ready", table: makeTable(first, dayFirst, true), note: "" }); return; }
    let live = true;
    setState({ kind: "reading" });
    readTable(path, mini.context?.workspace).then(
      (read) => { if (live) setState({ kind: "ready", ...read }); },
      (e) => {
        if (!live) return;
        if (!first) { setState({ kind: "failed", message: explain(e) }); return; }
        const table = makeTable(first, dayFirst, true);
        setState({ kind: "ready", table, note: `The rest of the file could not be read, so the totals, the order and the filter cover only its first ${count(table.rows.length)} rows.` });
      },
    );
    return () => { live = false; };
  }, [path, preview, turn]);
  return state;
}
