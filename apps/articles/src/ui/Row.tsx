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
/** A heading that sits on the title column, with something small in the quiet one. */
export function Heading({ side, title, sub, id }: { side?: ComponentChildren; title: ComponentChildren; sub?: ComponentChildren; id?: string }) {
  return (
    <div class="head">
      <div class="head-side">{side}</div>
      <div><h2 class="head-title" id={id}>{title}</h2>{sub && <span class="head-sub">{sub}</span>}</div>
    </div>
  );
}
