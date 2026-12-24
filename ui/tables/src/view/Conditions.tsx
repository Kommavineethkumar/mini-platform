// The conditions on the rows as one quiet line over the table, in the words and the shape they have in a question: "Only
// Category is Lunch". Each can be pressed to change it, and taken away.
import { useEffect, useState } from "preact/hooks";
import { Icon, Popover } from "@mini/kit";
import { sayFilter } from "../ask";
import type { Filter, Sheet } from "../types";
import { ConditionPanel, under, usePanelWidth } from "./Choices";
import { capped } from "./words";
import "./tables.css";

export interface ConditionsProps { sheet: Sheet; only: readonly Filter[]; onOnly: (only: Filter[]) => void }

export function Conditions({ sheet, only, onOnly }: ConditionsProps) {
  const [open, setOpen] = useState<{ at: number; column: number; x: number; y: number } | null>(null), width = usePanelWidth();
  useEffect(() => setOpen(null), [sheet.columns]);
  const set = (at: number, f: Filter | null): void => { const next = [...only]; if (f) next[at] = f; else next.splice(at, 1); onOnly(next); };
  if (!only.length && !open) return null;
  const now = open ? only[open.at] : undefined, filter = open && now?.column === open.column ? now : null;
  return (
    // biome-ignore lint/a11y/useSemanticElements: a sentence whose words are buttons, not a set of form fields
    <div class="tb-only" role="group" aria-label="The rows that are kept">
      <span aria-hidden="true">Only</span>
      {only.map((f, i) => { const text = sayFilter(sheet, f); return (
        <span key={`${f.column} ${f.is}`} class="tb-cond">
          <button type="button" class="tb-word" aria-haspopup="dialog" aria-expanded={open?.at === i} aria-label={`Only where ${text}. Change this condition`} title={text} onClick={(e) => setOpen({ at: i, column: f.column, ...under(e.currentTarget) })}>{capped(text)}</button>
          <button type="button" class="tb-drop" aria-label={`Remove: ${text}`} title="Remove this condition" onClick={() => { setOpen(null); set(i, null); }}><Icon name="x" size={11} /></button>
        </span>
      ); })}
      {open && <Popover role="dialog" x={open.x} y={open.y} width={width} label={`Only where ${sheet.columns[open.column]?.name ?? ""} is`} onClose={() => setOpen(null)}>
        <ConditionPanel sheet={sheet} column={open.column} filter={filter} others={only.filter((_, i) => i !== open.at || !filter)}
          onChange={(f) => { if (filter) { set(open.at, f); if (!f) setOpen({ ...open, at: only.length - 1 }); } else if (f) { onOnly([...only, f]); setOpen({ ...open, at: only.length }); } }} />
      </Popover>}
    </div>
  );
}
