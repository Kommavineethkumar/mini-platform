// What is different about the version on show, item by item: against the version before it, or against the board as it is now.
// Pointing at a row lights its item on the board and a press goes there. Against the board now each row can be ticked, and the
// ticked ones are what "Put back" brings back (HistoryMode.tsx). Pure view.
import { useState } from "preact/hooks";
import { Button, Checkbox, Segmented } from "@mini/kit";
import type { ShapeId } from "./model";
import { ToolIcon } from "./toolIcons";
import { KindSign } from "./VersionList";
import { CHANGE_KINDS, KIND_WORDS, SINCE_ORDER, changeLabel, shortName, type Change, type ChangeKind } from "./versionDiff";

export type Against = "step" | "since";
export interface ChangeListProps {
  against: Against;
  onAgainst: (a: Against) => void;
  changes: readonly Change[];
  /** The oldest version: there is nothing before it. */
  first: boolean;
  picked: ReadonlySet<ShapeId>;
  /** Rows can be ticked: against the board now, with the right to change it. */
  canPick: boolean;
  onPick: (ids: readonly ShapeId[], on: boolean) => void;
  lit: ShapeId | null;
  onLit: (id: ShapeId | null) => void;
  onShow: (id: ShapeId) => void;
}

/** Rows drawn for one kind before "Show all": a board can have hundreds. */
export const ROWS = 60;

export function ChangeList({ against, onAgainst, changes, first, picked, canPick, onPick, lit, onLit, onShow }: ChangeListProps) {
  const [all, setAll] = useState<ReadonlySet<ChangeKind>>(new Set());
  const since = against === "since", picking = since && canPick;
  const hint = !changes.length ? "" : picking ? "Tick what you want back as it was here. The rest of the board stays as it is." : "";
  return (
    <div class="hv-list hv-changes">
      <div class="hv-against">
        <span class="hv-label" aria-hidden="true">Compared with</span>
        <Segmented kind="choice" label="Compared with" value={against} onChange={onAgainst} items={[{ value: "step", label: "The one before" }, { value: "since", label: "The board now" }]} />
        {hint && <p>{hint}</p>}
      </div>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: the pointer leaving the list only puts out the light on the board */}
      <div class="hv-scroll" onPointerLeave={() => onLit(null)}>
        {!changes.length && (
          <p class="hv-none">{since ? "The board is as it was in this version." : first ? "This is the first version, so there is none before it. Compare it with the board now instead." : "Nothing changed from the version before."}</p>
        )}
        {(since ? SINCE_ORDER : CHANGE_KINDS).map((kind) => {
          const rows = changes.filter((c) => c.kind === kind), ids = rows.map((c) => c.id), on = ids.filter((id) => picked.has(id)).length;
          if (!rows.length) return null;
          const shown = all.has(kind) ? rows : rows.slice(0, ROWS), title = KIND_WORDS[kind][against];
          return (
            <section key={kind} aria-label={title} data-kind={kind}>
              <h3 class="hv-day"><span class="hv-sign" aria-hidden="true"><KindSign kind={kind} size={11} /></span>{title} <span class="num">{rows.length}</span>
                {picking && rows.length > 1 && <button type="button" class="hv-link" onClick={() => onPick(ids, on < rows.length)}>{on < rows.length ? "Tick all" : "Tick none"}<span class="sr-only"> in {title}</span></button>}
              </h3>
              <ul>
                {shown.map((c) => (
                  <li key={c.id} class="hv-change" data-lit={lit === c.id ? "" : undefined} data-on={picked.has(c.id) ? "" : undefined} onPointerEnter={() => onLit(c.id)}>
                    {picking && <Checkbox size="sm" checked={picked.has(c.id)} onChange={(v) => onPick([c.id], v)} label={<span class="sr-only">{changeLabel(c)}</span>} />}
                    <button type="button" onClick={() => onShow(c.id)} onFocus={() => onLit(c.id)} aria-label={`Show ${changeLabel(c)}`}>
                      <ToolIcon tool={c.shape} />
                      <span class="hv-item"><span>{shortName(c)}</span>{c.about && <small>{c.about}</small>}</span>
                    </button>
                  </li>
                ))}
              </ul>
              {shown.length < rows.length && <Button size="sm" kind="ghost" onClick={() => setAll(new Set([...all, kind]))}>Show all {rows.length}</Button>}
            </section>
          );
        })}
      </div>
    </div>
  );
}
