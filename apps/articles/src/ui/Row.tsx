// The one row of every list: a quiet column on the left (age, or a picture), and beside it a title in the reading face that
// carries the weight. The title is the button; it covers the row.
import type { ComponentChildren } from "preact";

export interface RowProps {
  /** keyOf(reading), or "site:<id>": what the keyboard and the list's light look for. */
  id: string;
  side?: ComponentChildren;
  title: ComponentChildren;
  /** Goes under the title. */
  children?: ComponentChildren;
  current?: boolean;
  dim?: boolean;
  /** Beside the row's words, outside its button. */
  end?: ComponentChildren;
  onOpen: () => void;
}
export function Row({ id, side, title, children, current, dim, end, onOpen }: RowProps) {
  return (
    <li class="row" data-flip-key={id} data-dim={dim ? "" : undefined}>
      <div class="row-side">{side}</div>
      <div class="row-main">
        <button type="button" class="row-hit" data-row={id} aria-current={current ? "true" : undefined} onClick={onOpen}>
          <span class="row-title" dir="auto">{title}</span>
        </button>
        {children}
      </div>
      {end}
    </li>
  );
}
/** For all that stands under a heading. Like a row's own menu it is no Tab stop: a list stays one, and a key does the same (Shortcuts.tsx). */
export const HeadButton = ({ label, children, onClick }: { label: string; children: string; onClick: () => void }) => <button type="button" class="head-do" tabIndex={-1} aria-label={label} onClick={onClick}>{children}</button>;
/** A heading that sits on the title column, with something small in the quiet one. */
export function Heading({ side, title, sub, id, onOpen, end }: { side?: ComponentChildren; title: ComponentChildren; sub?: ComponentChildren; id?: string; /** A press on the title leads somewhere. */ onOpen?: () => void; /** What can be done with all that stands under it. */ end?: ComponentChildren }) {
  return (
    <div class="head">
      <div class="head-side">{side}</div>
      <div><h2 class="head-title" id={id}>{onOpen ? <button type="button" class="head-open" tabIndex={-1} onClick={onOpen}>{title}</button> : title}</h2>{sub && <span class="head-sub">{sub}</span>}</div>
      {end}
    </div>
  );
}
