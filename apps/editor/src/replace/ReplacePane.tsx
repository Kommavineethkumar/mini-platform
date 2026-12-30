// Replace in every file (Labs, `labsReplaceFiles`), what Find in files shows while its Replace part is open: the field over the
// list of changes (./Sheet).
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { ComponentChild } from "preact";
import { Button, type DeskProject, Icon } from "@mini/kit";
import type { ResultTarget, SearchResult } from "../search";
import { changing, doLabel, filesWord, planFiles } from "./model";
import { type SheetGroup, SheetFoot, SheetList, SheetSummary, useSheet } from "./Sheet";
import type { ReplaceHost } from "./useReplaceFiles";

/**
 * `res`: what the search found with the files' texts, or null while it looks. `onAgain`: search once more, after a job.
 * `focusList`: a count that goes up when the arrow keys in the search field ask for the list.
 */
export function ReplacePane({ host, res, query, caseSensitive, wholeWord, regex, otherOf, focusList, onPick, onAgain, onClose, children }: {
  host: ReplaceHost;
  res: SearchResult | null;
  query: string;
  caseSensitive: boolean;
  wholeWord?: boolean;
  regex?: boolean;
  /** The other project a file is in (./desk/finding.ts). */
  otherOf?(path: string): DeskProject | null;
  focusList: number;
  onPick(target: ResultTarget): void;
  onAgain(): void;
  onClose(): void;
  /** The search's own lines (still looking, nothing found, a failure), under the field. */
  children?: ComponentChild;
}) {
  const [text, setText] = useState(host.memory.text), field = useRef<HTMLInputElement>(null);
  const plan = useMemo(() => (res ? planFiles(res.groups, res.texts ?? new Map(), query, { caseSensitive, wholeWord }, regex ? res.places ?? new Map() : undefined) : null), [res, query, caseSensitive, wholeWord, regex]);
  const groups = useMemo((): SheetGroup[] => [{ id: "found", files: plan ? changing(plan.files, text) : [] }], [plan, text]);
  const sheet = useSheet(host, groups, res), { busy, end, ending, n, total, files, showEnd, setShowEnd, list } = sheet;
  const cut = !!res?.truncated || !!plan?.cut;
  const type = (next: string) => { setText(next); host.memory.text = next; };

  // Opened from the button, the field is next; opened with the panel, the search field takes the keyboard after this.
  useEffect(() => { field.current?.focus(); }, []);
  useEffect(() => { if (focusList) list.current?.focus(); }, [focusList]);
  // Another search: its results are what matters now.
  useEffect(() => { if (res) setShowEnd(false); }, [res]);

  const fieldKeys = (e: KeyboardEvent) => {
    if (e.isComposing || e.keyCode === 229) return;
    // Enter does not replace by itself: it goes to the button, which says what would happen.
    if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); sheet.focusMain(); }
    else if (e.key === "ArrowDown") { e.preventDefault(); e.stopPropagation(); list.current?.focus(); }
  };
  const summary = !res?.groups.length || !plan ? ""
    : !plan.total ? "Only file names match, and those are not changed here."
    : !total ? "Every match already reads like this, so nothing would change."
    : `${total.toLocaleString("en-US")} ${total === 1 ? "match" : "matches"} in ${filesWord(files)}${n < total ? `, ${n.toLocaleString("en-US")} ticked` : ""}.${cut ? " Some files or matches couldn’t be included: only what is listed here is replaced." : ""}`;

  return (
    <>
      <div class="qo-in rep-in">
        <Icon name="edit" size={14} />
        <input ref={field} aria-label="Replace with" placeholder={regex ? "Replace with ($1 is what the first ( ) caught)" : "Replace with (empty removes it)"} value={text} spellcheck={false} autocomplete="off" disabled={!!busy} onKeyDown={fieldKeys} onInput={(e) => { type(e.currentTarget.value); if (showEnd) { setShowEnd(false); onAgain(); } }} />
      </div>
      {!busy && !ending && children}
      <SheetSummary sheet={sheet} all doing="Replacing">{summary}</SheetSummary>
      <SheetList sheet={sheet} next={text} doing="Replacing" label="What will be replaced" otherOf={otherOf} onPick={onPick} />
      {!busy && !ending && end?.canUndo && <div class="rep-last"><span>{end.line}</span><Button size="sm" kind="ghost" onClick={sheet.undo}>Undo</Button></div>}
      <SheetFoot sheet={sheet} label={doLabel(n, sheet.ticked.length, text)} primary={!!text} onRun={() => sheet.run(text)} onClose={onClose} />
    </>
  );
}
