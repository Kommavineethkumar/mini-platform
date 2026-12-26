// SideHead: the small heading over a group of rows in an app's side list ("Pinned", "Today", a project's name). It is plain
// words, or, with `onToggle`, a button that folds the group: the chevron shows on hover, on focus and while it is folded, and
// a folded group says how many rows it holds. `tone="attention"` is for the one group that waits on the person.
// It stands beside its rows, not around them, so a list that moves its rows (useListMotion) keeps them in one container.
import type { ComponentChildren, JSX } from "preact";
import { Icon } from "../components";
import type { IconOf } from "../icons";
import "./sideHead.css";

export interface SideHeadProps<N extends string = string> {
  title: string;
  /** A mark before the words, for a group that is a thing of its own (a project's folder). */
  icon?: IconOf<N>;
  /** How many rows it holds. Shown while it is folded, and always with `tone="attention"`. */
  count?: number;
  tone?: "attention";
  /** With `onToggle`: whether its rows are shown. */
  open?: boolean;
  onToggle?: (open: boolean) => void;
  /** After the words: a mark that something inside a folded group is new. It needs a name of its own. */
  mark?: ComponentChildren;
  class?: string;
  /** `data-*` attributes, such as the `data-flip-key` of `useListMotion`. */
  attrs?: Record<`data-${string}`, string>;
}

export function SideHead<N extends string>({ title, icon, count, tone, open = true, onToggle, mark, class: cls, attrs }: SideHeadProps<N>): JSX.Element {
  const counted = count !== undefined && (tone === "attention" || (!!onToggle && !open));
  const inside = <>
    {icon && <span class="mini-sh-icon" aria-hidden="true"><Icon name={icon} size={14} /></span>}
    <span class="mini-sh-t" title={title}>{title}</span>
    {onToggle && <span class="mini-sh-chev" aria-hidden="true"><Icon name="right" size={12} /></span>}
    {mark}
    {counted && <span class="mini-sh-n" aria-hidden="true">{count}</span>}
  </>;
  const name = ["mini-sh", onToggle && "toggle", cls].filter(Boolean).join(" ");
  return onToggle
    ? <button type="button" class={name} data-tone={tone} aria-expanded={open} aria-label={counted ? `${title}, ${count}` : undefined} onClick={() => onToggle(!open)} {...attrs}>{inside}</button>
    : <div class={name} data-tone={tone} {...attrs}>{inside}</div>;
}
