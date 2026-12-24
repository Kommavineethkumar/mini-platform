// One line of a bar list: a name, an amount and a bar as long as its share of the largest. A button when it opens something.
import type { ComponentChildren } from "preact";
import { Amount } from "./amounts";

export function BarRow({ name, note, value, of, estimated, strong, expanded, controls, onClick }: {
  name: string; note?: ComponentChildren; value: number; /** All amounts of the list. */ of: readonly number[]; estimated?: boolean; /** The one the text above speaks of. */ strong?: boolean; expanded?: boolean; controls?: string; onClick?: () => void;
}) {
  const most = Math.max(...of, 0), body = <>
    <span class="bi-bar-name">{name}{note && <span class="muted"> {note}</span>}</span>
    <Amount value={value} of={of} estimated={estimated} />
    <span class="bi-track" data-strong={strong ? "" : undefined} aria-hidden="true">{value > 0 && <span style={{ width: `${(value / most) * 100}%` }} />}</span>
  </>;
  return onClick ? <button type="button" class="bi-bar" data-col="open" aria-expanded={expanded} aria-controls={expanded ? controls : undefined} onClick={onClick}>{body}</button> : <div class="bi-bar">{body}</div>;
}
