// "Move and split parts of a note" (labs): the small mark beside a heading in Preview, and what a folded one holds.
import type { ComponentChildren } from "preact";
import { Icon } from "@mini/kit";
import type { FoldView } from "./folds";
import "./parts.css";

export const foldId = (line: number): string => `heading-${line}`;

export function FoldMark({ line, fold, view, children }: { line: number; fold: NonNullable<ReturnType<FoldView["at"]>>; view: FoldView; children: ComponentChildren }) {
  return (
    <>
      <button type="button" class="fold-mark" aria-expanded={!fold.folded} aria-label={`What is under ${fold.title}`} title={fold.folded ? "Unfold" : "Fold"} onClick={() => view.toggle(line)}><Icon name={fold.folded ? "right" : "down"} size={14} /></button>
      <span id={foldId(line)}>{children}</span>
      {fold.folded && <span class="fold-holds">{fold.holds}</span>}
    </>
  );
}
