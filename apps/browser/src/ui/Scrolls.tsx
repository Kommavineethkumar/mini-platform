// A box that scrolls by itself and holds nothing to press (a teammate's words, a long address) is a stop for the keyboard while there is
// more in it than shows: not every engine makes it one, and the rest was out of reach of the keys.
import type { ComponentChildren, RefObject } from "preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";

/** Whether `el` holds more than it shows. `of`: what is in it. */
export function useScrolls(el: RefObject<HTMLElement>, of: unknown): boolean {
  const [scrolls, setScrolls] = useState(false);
  useLayoutEffect(() => {
    const box = el.current;
    if (!box) return;
    const look = () => setScrolls(box.scrollHeight > box.clientHeight + 1);
    look();
    if (typeof ResizeObserver === "undefined") return;
    const seen = new ResizeObserver(look);
    seen.observe(box);
    return () => seen.disconnect();
  }, [of]);
  return scrolls;
}

/** `label` names the box; a list keeps its name when it does not scroll too. `of`: what is in it, so it is measured again when that changes. */
export function Scrolls({ as: Tag = "div", label, of, class: cls, title, children }: { as?: "div" | "blockquote" | "ul"; label: string; of: unknown; class: string; title?: string; children: ComponentChildren }) {
  const el = useRef<HTMLElement>(null), scrolls = useScrolls(el, of), list = Tag === "ul";
  return <Tag ref={el as never} class={cls} title={title} dir={Tag === "blockquote" ? "auto" : undefined} tabIndex={scrolls ? 0 : undefined}
    role={scrolls && !list ? "group" : undefined} aria-label={scrolls || list ? label : undefined}>{children}</Tag>;
}

/** The address of the page a dialog is about: whole, so what goes to others can be read. */
export const PageAddress = ({ url }: { url: string }) => <Scrolls class="tp-url muted" label="Address" of={url} title={url}><span class="sr-only">Address: </span>{url}</Scrolls>;
