// The column at the right of the terminal that a list opens in (CommandsPanel, ProblemsPanel, SharedPanel): a heading, a close button and
// a body. In a wide window it takes the place of the Sessions list; in a narrow one it lies over the terminal (sidePanel.css).
import { IconButton, SETTLE_SM, ago, listStep, personActed, settle } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";
import "./sidePanel.css";

/** `ago` for the middle of a line: "just now", "yesterday". */
export const since = (ms: number, now: number) => ago(ms, now).replace(/^(?:Just now|Yesterday)$/, (s) => s.toLowerCase());

/** A folder or file over its rows. A long one gives up its middle: where it starts and its last two names tell it from the others. */
export function PathHead({ path, tip = path }: { path: string; tip?: string }) {
  const cut = path.lastIndexOf("/", path.lastIndexOf("/", path.length - 2) - 1);
  return <h3 class="spanel-group" title={tip}>{cut > 0 && <span class="from">{path.slice(0, cut)}</span>}<span class="end">{cut > 0 ? path.slice(cut) : path}</span></h3>;
}

/** When a panel here went last: one that comes in the same frame took its place (a runbook and the list it is in). */
let wentAt = Number.NEGATIVE_INFINITY;

/** An arrow key moved the focus, so its ring is drawn, also when the last press before it was a click in the search. */
export const BY_KEY = { focusVisible: true } as FocusOptions;

export function SidePanel(props: {
  title: string;
  /** Beside the title: a count, a place in the list. */
  note?: ComponentChildren;
  /** Buttons before Close. */
  actions?: ComponentChildren;
  /** Rows of controls that stay put while the list scrolls. */
  bar?: ComponentChildren;
  footer?: ComponentChildren;
  /** Lies over the terminal instead of beside it. */
  over: boolean;
  /** Take the keyboard on opening. */
  focus: boolean;
  /** Escape, before it closes the panel; true when it was used for something else. */
  onEscape?(): boolean;
  onClose(): void;
  children: ComponentChildren;
}) {
  const box = useRef<HTMLElement>(null);
  const body = useRef<HTMLDivElement>(null);
  // The keyboard goes where the person asked to go: the first row, or the panel itself while there is none.
  useLayoutEffect(() => { if (props.focus) (body.current?.querySelector<HTMLElement>("[data-prow][tabindex='0']") ?? box.current)?.focus({ preventScroll: true }); }, []);

  // A panel that a press opened settles in; in the place of another, only what is in it does.
  useLayoutEffect(() => {
    const el = performance.now() - wentAt < 50 ? body.current : box.current;
    if (el && personActed()) settle(el, SETTLE_SM);
    return () => { wentAt = performance.now(); };
  }, []);

  const key = (e: KeyboardEvent) => {
    if (e.defaultPrevented || e.isComposing) return;
    if (e.key === "Escape") {
      e.preventDefault(); e.stopPropagation();
      if (!e.repeat && !props.onEscape?.()) props.onClose();
      return;
    }
    // Up, Down, Home and End move between rows from a row (or its menu button); the fields keep their own keys.
    const at = (e.target as HTMLElement).closest<HTMLElement>("[data-prow], [data-prow-more]");
    if (!at || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const rows = [...(body.current?.querySelectorAll<HTMLElement>("[data-prow]") ?? [])];
    const row = at.matches("[data-prow]") ? at : at.closest(".mini-lr")?.querySelector<HTMLElement>("[data-prow]");
    const next = row ? listStep(e.key, rows.indexOf(row), rows.length) : null;
    if (next === null) return;
    e.preventDefault();
    rows[next]?.focus(BY_KEY);
  };

  return (
    <aside ref={box} class={`spanel${props.over ? " over" : ""}`} aria-label={props.title} tabIndex={-1} onKeyDown={key} data-mini-region="side-panel" data-mini-region-label={props.title}>
      <div class="spanel-head">
        <h2>{props.title}</h2>
        {props.note !== undefined && <span class={`spanel-note${/^\d+\+?$/.test(String(props.note)) ? " mini-badge" : ""}`} aria-live="polite">{props.note}</span>}
        <span class="spanel-acts">{props.actions}<IconButton icon="x" label={`Close ${props.title.toLowerCase()}`} onClick={props.onClose} /></span>
      </div>
      {props.bar}
      <div class="spanel-body" ref={body}>{props.children}</div>
      {props.footer && <div class="spanel-foot">{props.footer}</div>}
    </aside>
  );
}
