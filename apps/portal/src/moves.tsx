// Motion for the Portal's lists and views (docs/design/design-system/motion.md): what a decision, a removal, a new entry or
// another view changed on the page. Most lists here are drawn inside a loader's callback or after an early return, where a hook cannot
// go, so the kit's hooks are worn by the element that holds the rows.
// All of it answers a press (`personActed`): nothing here moves on first paint, on a live refresh or while someone types.
import type { ComponentChildren, JSX, Ref, RefObject } from "preact";
import { useCallback, useLayoutEffect, useRef } from "preact/hooks";
import { SETTLE_SM, markActed, personActed, settle, useBump, useListMotion } from "@mini/kit";

type BoxProps = Omit<JSX.HTMLAttributes<HTMLElement>, "ref" | "rows"> & { children?: ComponentChildren };

/**
 * The element around a list whose rows can be followed: one that is decided or removed fades where it stood, the others
 * close the gap, a new one settles in. `keys` are its rows as drawn, in order.
 */
export function Rows({ as = "ul", keys, view, layout, rows = ":scope > *", within, ...rest }: BoxProps & {
  as?: "ul" | "div" | "section";
  keys: readonly string[];
  /** What the list is showing (its tab, filter or scope): other rows, so the list settles as a whole. */
  view?: string;
  /** Anything else that moves its rows: the one that is unfolded. */
  layout?: string;
  /** Which elements are the rows, when they are not its direct children. */
  rows?: string;
  /** A larger box that also holds what sits under the list, so `rows` can name it too and it follows instead of jumping. */
  within?: RefObject<HTMLElement>;
}) {
  const ref = useRef<HTMLElement>(null);
  useListMotion(within ?? ref, keys, { selector: rows, view, layout });
  const Tag = as as "div";
  return <Tag {...(rest as JSX.HTMLAttributes<HTMLDivElement>)} ref={ref as RefObject<HTMLDivElement>} />;
}

/** `Rows` around a kit Table. A table row that leaves cannot fade (out of flow its cells lose their widths); the rest close the gap. */
export function TableRows({ keys, view, under, children }: {
  keys: readonly string[]; view?: string; children?: ComponentChildren;
  /** What sits under the table and follows it: the box that holds both, and a selector for it. */
  under?: { box: RefObject<HTMLElement>; selector: string };
}) {
  return <Rows as="div" class="portal-tablerows" within={under?.box} rows={`tbody > tr${under ? `, ${under.selector}` : ""}`} keys={under ? [...keys, "under"] : keys} view={view}>{children}</Rows>;
}

/** `ref` settles when the person's press put something else in it. `shows` is empty while nothing is there yet: the first thing to arrive is not a change. */
export function useShown(ref: RefObject<HTMLElement | null>, shows: string): void {
  const last = useRef(shows);
  useLayoutEffect(() => {
    const was = last.current;
    last.current = shows;
    if (was && shows && was !== shows && ref.current && personActed()) settle(ref.current, SETTLE_SM);
  }, [shows]);
}

/**
 * The person's own action was just confirmed by the portal: what the lists show next is still the answer to their press,
 * however long the network took. Not while they are in a text field, where nothing under them may move.
 */
export function answered(): void {
  const at = document.activeElement;
  if (!(at instanceof HTMLElement) || !at.matches("input:not([type=checkbox], [type=radio]), textarea, [contenteditable]")) markActed();
}

/** The panel under a tab, a switch or a list: it stays, and settles when `shows` names another view. Drawn as a column with its parent's gap, unless `class` says otherwise. */
export function Panel({ shows, box, class: cls = "portal-view", ...rest }: BoxProps & { shows: string; box?: Ref<HTMLDivElement> }) {
  const ref = useRef<HTMLDivElement>(null);
  const set = useCallback((el: HTMLDivElement | null) => {
    ref.current = el;
    if (typeof box === "function") box(el);
    else if (box) box.current = el;
  }, [box]);
  useShown(ref, shows);
  return <div {...(rest as JSX.HTMLAttributes<HTMLDivElement>)} class={cls} ref={set} />;
}

/** `ref` settles once when it is drawn as the answer to a press: a detail opened under its row, a message just sent. */
export function useArrive(ref: RefObject<HTMLElement | null>, when = true): void {
  useLayoutEffect(() => { if (when && ref.current && personActed()) settle(ref.current, SETTLE_SM); }, []);
}

/** A box that settles in when a press opened it. */
export function Arrive(props: BoxProps) {
  const ref = useRef<HTMLDivElement>(null);
  useArrive(ref);
  return <div {...(props as JSX.HTMLAttributes<HTMLDivElement>)} ref={ref} />;
}

/** A count that pops once when it changes. */
export function Count({ n }: { n: ComponentChildren }) {
  const ref = useRef<HTMLSpanElement>(null);
  useBump(ref, n);
  return <span ref={ref} class="portal-count">{n}</span>;
}
