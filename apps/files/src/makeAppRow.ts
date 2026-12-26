// "Make an app from this…" for the open file (Labs: Mini's `labs.makeapp`): hands what is on screen to Builder. Nothing is read for it.
import { MAKE_APP_LABEL, makeAppRequest } from "@mini/sdk";
import type { Preview, SendResult } from "./core";
import { flatRows, makeAppFrom, type ReadTable } from "./makeAppFrom";
import type { MoreRow } from "./MoreMenu";
import { pathSafety } from "./policy";
import { makeTable } from "./tables/table";

/** Plain text by its name. Anything else Files shows as text may be code or settings, which say little about an app to make. */
const PLAIN = /\.(?:txt|text|log|org|rst)$|(?:^|\/)(?:readme|todo|notes|changelog)$/i;

export interface OpenFile {
  path: string;
  preview: Preview;
  /** The words as the editor holds them, saved or not, while the file is being edited. */
  draft?: string;
  /** The table the view has read, when it read more than the preview holds (Labs: tables/). */
  table?: ReadTable;
}

const isWords = ({ path, preview: p }: OpenFile): boolean => p.kind === "markdown" || p.kind === "json" || (p.kind === "code" && p.language === "JSON") || (p.kind === "text" && PLAIN.test(path));
const wordsOf = (f: OpenFile): string => f.draft ?? f.preview.content ?? "";
/** Whether what is on screen helps to make an app: a table with something in it, or words. */
const helps = (f: OpenFile): boolean => f.table ? f.table.columns.length > 0
  : f.preview.kind === "csv" ? !!f.preview.rows?.some((r) => r.some((c) => c.trim())) : isWords(f) && /\S/.test(wordsOf(f));

function seedOf(f: OpenFile) {
  const { path, preview } = f;
  if (f.table) return makeAppFrom({ path, table: f.table });
  if (preview.kind === "csv") return makeAppFrom({ path, table: makeTable(preview.rows ?? []) });
  const text = wordsOf(f);
  if (preview.kind === "json" || preview.kind === "code") {
    const flat = flatRows(text);
    // Read as a table file is, for the kinds of its columns. Stand-in names, so that a field called "2026" is not taken for a row of data.
    const read = flat && makeTable([flat.names.map((_, i) => `c${i}`), ...flat.rows]);
    if (flat && read) return makeAppFrom({ path, table: { columns: read.columns.map((c, i) => ({ name: flat.names[i] ?? c.name, kind: c.kind })), rows: read.rows } });
  }
  return makeAppFrom({ path, text });
}

/** The menu row, or none for a file it does not help with, and for one whose contents Files keeps closed (runOn.ts). */
export function makeAppRows(f: OpenFile, host: { send(req: ReturnType<typeof makeAppRequest>): Promise<SendResult | null>; failed(text: string): void }): MoreRow[] {
  if (pathSafety(f.path).blocked || !helps(f)) return [];
  // As for a recipe, Mini says the other outcomes itself.
  const send = () => { void host.send(makeAppRequest(seedOf(f))).catch(() => host.failed("Files could not hand this over. Try again.")); };
  return [{ key: "make-app", label: MAKE_APP_LABEL, icon: "puzzle", onSelect: send }];
}
