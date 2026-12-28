// A record of an app the team made, in a note (docs/design/made-app-links.md): a line that is only a link to one is drawn as a card in
// Preview, with how it is now. The line stays what it is, `[Acme](mini://open?app=…&item=record:…)` or the bare link Mini copies, so an
// older Notes, an exported note and a printed one have an ordinary link. Mini reads the record for whoever reads the note, so nobody sees
// more of it than they may, and nothing read is kept or written. The rules, without a view.
import { appWords } from "@mini/types/itemDiscussion";
import { itemLink, parseItemLink } from "@mini/types/itemLink";
import { RECORD_LIMITS, type RecordCard, type RecordRef } from "@mini/types/recordCard";
import { recordOfKey } from "@mini/types/recordLinks";
import { gaps, lineFrom, type Edit } from "../insert/rules";

export interface RecordLine extends RecordRef { /** What the link calls it. Absent for a bare link. */ name?: string }
export const refKey = (r: RecordRef): string => `${r.app} ${r.key}`;
const bare = (id: string | undefined): string => (id ?? "").slice((id ?? "").lastIndexOf("/") + 1);

const NAMED = /^\[([^\]\n]*)\]\((mini:\/\/[^)\s]+)\)$/;
/** The record that this line is a link to and nothing else, when it is of this workspace; null for any other line. */
export function recordLine(line: string, workspace: string | undefined): RecordLine | null {
  const text = line.trim();
  if (!workspace || (!text.startsWith("mini://") && !text.startsWith("["))) return null;
  const m = NAMED.exec(text), l = parseItemLink(m ? m[2] : text), name = m?.[1]?.trim();
  return l && recordOfKey(l.key) && l.workspace === bare(workspace) ? { app: l.app, key: l.key, ...(name ? { name } : {}) } : null;
}

const FENCE = /^\s*(`{3,}|~{3,})/;
/** The records a note's text shows: each once, not in code, and as many as are asked about at once. */
export function recordsIn(text: string, workspace: string | undefined): RecordRef[] {
  const out = new Map<string, RecordRef>();
  let fence = "";
  if (!workspace || !text.includes("mini://")) return [];
  for (const line of text.split(/\r?\n/)) {
    const mark = FENCE.exec(line)?.[1]?.[0];
    if (mark) { fence = !fence ? mark : mark === fence ? "" : fence; continue; }
    const r = fence ? null : recordLine(line, workspace);
    if (r) out.set(refKey(r), { app: r.app, key: r.key });
    if (out.size >= RECORD_LIMITS.look) break;
  }
  return [...out.values()];
}

/** The app's own name where the record was read, else by its id. */
export const appOf = (r: RecordRef, record?: RecordCard): string => record?.appName ?? appWords(r.app);

/** The line that shows this record. In a note a whole project reads the app is named and not the record: somebody there may not be in the workspace. Nor where not everyone may see the record. */
export function lineFor(r: RecordCard, workspace: string, project: boolean): string | null {
  const link = itemLink({ app: r.app, key: r.key, workspace: bare(workspace) }), name = project || r.limited ? `A record in ${r.appName}` : r.title;
  return link && `[${name.replace(/[[\]\\`*_]/g, " ").replace(/\s+/g, " ").trim() || "Record"}](${link})`;
}
/** The line put in at the caret, on a line of its own, with the caret under it. */
export function putLine(text: string, caret: number, line: string): Edit {
  const at = Math.min(caret, text.length), ls = lineFrom(text, at), words = text.slice(ls, at).trim(), from = words ? at : ls, [before, after] = gaps(text.slice(0, from), text.slice(at)), insert = `${before}${line}${after || "\n"}`;
  return { from, to: at, insert, selFrom: from + insert.length, selTo: from + insert.length };
}
