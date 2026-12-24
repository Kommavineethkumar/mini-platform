// Where a shared chat's work stands: its checklist as it was, one line an item. A picture of it, with nothing to press.
import { Icon } from "@mini/kit";
import type { StandItem } from "../../core/team/shared";

const SPOKEN: Record<StandItem["state"], string> = { done: "Done", now: "In progress", left: "To do", stuck: "Blocked" };

export function Stands({ items }: { items: readonly StandItem[] }) {
  return <ul class="tc-stands">{items.map((i, n) => <li key={n} class={i.state}>
    <span class="tc-box" aria-hidden="true">{i.state === "done" ? <Icon name="check" size={10} /> : i.state === "stuck" ? <Icon name="warn" size={10} /> : null}</span>
    <span>{i.text}
      {i.state === "now" || i.state === "stuck" ? <small>{SPOKEN[i.state]}{i.why ? `: ${i.why}` : ""}</small> : <span class="visually-hidden"> ({SPOKEN[i.state]})</span>}
    </span>
  </li>)}</ul>;
}
