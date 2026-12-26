// Motion for the Portal's lists and views (docs/design/design-system/motion.md): what a decision, a removal, a new entry or
// another view changed on the page. Most lists here are drawn inside a loader's callback or after an early return, where a hook cannot
// go, so the kit's hooks are worn by the element that holds the rows.
// All of it answers a press (`personActed`): nothing here moves on first paint, on a live refresh or while someone types. What a
// teammate or the portal changed by itself fades in where it stands and moves nothing (`useFades`, `Unread`).
import type { ComponentChildren, JSX, Ref, RefObject } from "preact";
import { useCallback, useLayoutEffect, useRef } from "preact/hooks";
import { Badge, SETTLE_SM, arrive, bump, markActed, personActed, settle, useBump, useListMotion, useMakesRoom } from "@mini/kit";

type BoxProps = Omit<JSX.HTMLAttributes<HTMLElement>, "ref" | "rows"> & { children?: ComponentChildren };

/**
 * A part of a page that a press shows, takes away or replaces: a field a choice asks for, a form behind a button, the button that
 * saves. `shows` names what it holds ("" is nothing). What appears fades in, and what stands under it slides the distance it was
 * pushed. It draws no box of its own, so it adds no gap while it is empty. Put one inside another only when the inner one's change
 * is not the outer one's.
 */
export function Reveal({ shows, children }: { shows: string; children?: ComponentChildren }) {
  const ref = useRef<HTMLDivElement>(null);
  useMakesRoom(ref, shows);
  return <div ref={ref} class="portal-reveal">{children}</div>;
}

/**
 * The element around a list whose rows can be followed: one that is decided or removed fades where it stood, the others
 * close the gap, a new one settles in, and what stands under the list follows. `keys` are its rows as drawn, in order.
 */
export function Rows({ as = "ul", keys, view, layout, rows = ":scope > *", ...rest }: BoxProps & {
  as?: "ul" | "div" | "section";
  keys: readonly string[];
  /** What the list is showing (its tab, filter or scope): other rows, so the list settles as a whole. */
  view?: string;
  /** Anything else that moves its rows: the one that is unfolded. */
  layout?: string;
  /** Which elements are the rows, when they are not its direct children. */
  rows?: string;
}) {
  const ref = useRef<HTMLElement>(null);
  useListMotion(ref, keys, { selector: rows, view, layout });
  const Tag = as as "div";
  return <Tag role={as === "ul" ? "list" : undefined} {...(rest as JSX.HTMLAttributes<HTMLDivElement>)} ref={ref as RefObject<HTMLDivElement>} />;
}

/** A plain list drawn without its bullets: WebKit no longer calls that a list, so it says so itself. `Rows` does too. */
export function List(props: JSX.HTMLAttributes<HTMLUListElement>) {
  // biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none
  return <ul role="list" {...props} />;
}

/** `Rows` around a kit Table. `lead`: the first column takes the room the others leave, and cuts a long name with an ellipsis. */
export function TableRows({ keys, view, lead, children }: { keys: readonly string[]; view?: string; lead?: boolean; children?: ComponentChildren }) {
  return <Rows as="div" class={`portal-tablerows${lead ? " pt-lead-col" : ""}`} rows="tbody > tr" keys={keys} view={view}>{children}</Rows>;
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

/** What `parts` names in `ref`, or `ref` itself, fades in where it stands when `says` changed: something that came by itself. Not on first paint, and not when it went. */
export function useFades(ref: RefObject<HTMLElement | null>, says: string, parts?: string): void {
  const last = useRef(says);
  useLayoutEffect(() => {
    const was = last.current;
    last.current = says;
    if (!says || was === says || !ref.current) return;
    for (const el of parts ? ref.current.querySelectorAll<HTMLElement>(parts) : [ref.current]) arrive(el);
  }, [says]);
}

/** How many messages are unread: the badge fades in with the first one, and its number pops when another comes. Reading them takes it away at once. */
export function Unread({ n }: { n: number }) {
  const ref = useRef<HTMLSpanElement>(null), last = useRef(n);
  useLayoutEffect(() => {
    const was = last.current;
    last.current = n;
    if (n > was && ref.current) { if (was) bump(ref.current); else arrive(ref.current); }
  }, [n]);
  return n > 0 ? <span ref={ref} class="portal-count"><Badge kind="progress">{n}</Badge></span> : null;
}

/** A count that pops once when it changes. */
export function Count({ n }: { n: ComponentChildren }) {
  const ref = useRef<HTMLSpanElement>(null);
  useBump(ref, n);
  return <span ref={ref} class="portal-count">{n}</span>;
}
