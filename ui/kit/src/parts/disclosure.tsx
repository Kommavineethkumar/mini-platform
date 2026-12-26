// Disclosure: one row that shows or hides what is under it ("More options"). The header is a real <button> with
// aria-expanded and aria-controls, so Enter and Space work natively; the body is a <section> named by the button (a region) that carries `hidden`
// while closed, which keeps it out of the tab order, the accessibility tree and find-in-page. The body stays mounted
// while closed, so a field the person filled in keeps its value when the row is folded and opened again.
// Uncontrolled by default (`defaultOpen`); pass `open` to control it, and `onToggle` hears every request either way.
// The chevron is the kit's "right" icon, turned a quarter when open. CSS in disclosure.css.
// Pressed, what it opens fades in under it and what stands below slides the distance it was pushed (unfold.ts).
import type { ComponentChildren, JSX } from "preact";
import { useRef, useState } from "preact/hooks";
import { Icon, useFieldId } from "../components";
import { useUnfold } from "../unfold";
import "./disclosure.css";

export interface DisclosureProps {
  /** The row's label, e.g. "More options". */
  title: ComponentChildren;
  /** One muted line under the title. */
  sub?: ComponentChildren;
  /** Uncontrolled: whether it starts open. Default false. */
  defaultOpen?: boolean;
  /** Controlled: when given, the caller owns the state and updates it from `onToggle`. */
  open?: boolean;
  /** Called with the state the person asked for, in both modes. */
  onToggle?: (open: boolean) => void;
  /** Id of the root; the button is `<id>-btn` and the body `<id>-body`. Generated when omitted. */
  id?: string;
  class?: string;
  children?: ComponentChildren;
}

export function Disclosure({ title, sub, defaultOpen = false, open, onToggle, id, class: cls, children }: DisclosureProps): JSX.Element {
  const [own, setOwn] = useState(defaultOpen);
  const auto = useFieldId("disc");
  const base = id ?? auto;
  const controlled = open !== undefined;
  const isOpen = controlled ? open : own;
  const root = useRef<HTMLDivElement>(null);
  const pressed = useUnfold(root, isOpen);
  const toggle = () => {
    pressed();
    const next = !isOpen;
    if (!controlled) setOwn(next);
    onToggle?.(next);
  };
  return (
    <div ref={root} class={["mini-disc", cls].filter(Boolean).join(" ")} id={id} data-open={isOpen ? "true" : undefined}>
      <button type="button" class="mini-disc-head" id={`${base}-btn`} aria-expanded={isOpen} aria-controls={`${base}-body`} onClick={toggle}>
        <span class="mini-disc-chev" aria-hidden="true"><Icon name="right" size={12} /></span>
        <span class="mini-disc-text">
          <span class="mini-disc-title">{title}</span>
          {sub != null && sub !== false && sub !== "" && <span class="mini-disc-sub">{sub}</span>}
        </span>
      </button>
      <section class="mini-disc-body" id={`${base}-body`} aria-labelledby={`${base}-btn`} hidden={!isOpen}>
        {children}
      </section>
    </div>
  );
}
