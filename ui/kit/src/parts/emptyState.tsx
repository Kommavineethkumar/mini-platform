// EmptyPanel: the one empty state for a region with nothing to show, in three sizes. It consolidates the per-feature
// empties (kit-inventory-and-bypasses.md, "Empty state", 74 sites in 26 implementations: shell `lc-empty`, `pal-empty`,
// `slot-empty`, `sb-empty`; agent `ag-list-empty`; browser `dl-empty`; dashboard `empty`; terminal `studio-empty`; reader
// `empty-state`), which all draw the same parts: an icon or picture, a title, one or two lines of explanation, up to
// two actions and sometimes a line under them.
//
// Its own markup and stylesheet, built from the kit's Button, Icon and Spinner. It does not render `Empty`
// (components.tsx, also exported as `EmptyState`: one size, one action, no heading level) or `StatePanel`
// (statePanel.tsx: the full-size loading/empty/error/offline block with one action and skeleton rows while loading);
// both stay as they are. Its full size follows .mini-empty's type so old and new empties sit together. EmptyPanel adds
// compact and inline sizes, a secondary action, a picture slot, a line under the actions, a heading level, an announced
// "no matches" state and class/attribute passthrough. It takes StatePanel's kinds (and its StateAction for actions),
// so a region can say "loading" or "error" at any size; loading draws a spinner, so a full-size region that wants
// skeleton rows in the shape of its content uses StatePanel instead.
//
//   size     full (a page or pane: tile, title, body, actions, centred) · compact (a sidebar, a list, a popover: bare
//            faint icon, quieter title, small buttons) · inline (one line in a list: icon, text, small ghost actions)
//   kind     empty (default) · loading (a spinner in the icon slot, no actions) · error (alert, danger tint) · offline
//
// Screen readers. The panel's own element keeps whatever role the caller gives it (a region landmark, say); the live
// role (error: alert; loading, offline and `announce`: polite status) sits on a visually hidden node that is mounted
// empty and filled with the title and body after mount, because text already inside a new live region is not spoken.
// The actions are never inside the live node. If focus was inside the panel and the element holding it unmounts (an
// action goes away, Retry turns the panel to loading), focus parks on the title and returns to the first action when
// there is one again, so it never falls to <body>.
//
// CSS in parts/emptyState.css (.mini-empty-panel*), imported here like widgets.tsx imports widgets.css.
import { ComponentChildren, Fragment, JSX } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Icon, Spinner, useFieldId } from "../components";
import type { IconName } from "../icons";
import type { StateAction, StateKind } from "../statePanel";
import "./emptyState.css";

export type EmptySize = "full" | "compact" | "inline";

/** An action of an empty state: StatePanel's action plus what a Button can say about itself. */
export interface EmptyAction extends StateAction {
  icon?: IconName | string;
  disabled?: boolean;
  /** The action opens a dialog, menu or listbox (aria-haspopup). */
  haspopup?: "menu" | "dialog" | "listbox" | true;
}

// Same kind maps as statePanel.tsx, which does not export them yet (follow-up: export there, import here).
const ICON: Record<Exclude<StateKind, "loading">, IconName> = { empty: "box", error: "warn", offline: "cloudoff" };
const ROLE: Record<StateKind, "status" | "alert" | undefined> = { loading: "status", empty: undefined, error: "alert", offline: "status" };

export interface EmptyPanelProps {
  title: ComponentChildren;
  /** One or two lines: what is missing, or what to do. */
  body?: ComponentChildren;
  kind?: StateKind;
  size?: EmptySize;
  /** The icon in the tile. Defaults by kind; null draws none. Ignored when `art` is given or while loading. */
  icon?: IconName | string | null;
  /** A picture instead of the icon tile (an illustration, an app icon). Decorative: hidden from screen readers. */
  art?: ComponentChildren;
  /** The main action (primary button). Not shown while loading. */
  action?: EmptyAction;
  /** A second, quieter action (Clear search, Close pane). Not shown while loading. */
  secondary?: EmptyAction;
  /** Anything else for the action row, after the two buttons (a LinkButton, a Kbd hint). */
  actions?: ComponentChildren;
  /** Content under the action row (a keyboard hint, a form, a recent list). Not shown while loading. */
  children?: ComponentChildren;
  /** Make the title a heading at this level (role="heading"), for an empty page or pane. */
  level?: 1 | 2 | 3 | 4 | 5 | 6;
  /** Announce the empty state politely (role="status"): a search or filter that has just come back empty. */
  announce?: boolean;
  /** Move focus to the first action when the panel appears (use after something the person did emptied the region). */
  focusAction?: boolean;
  class?: string;
  /** Attributes for the panel's element. A role given here stays on it; the live role is on an inner node. */
  attrs?: JSX.HTMLAttributes<HTMLDivElement> & Record<string, unknown>;
}

const firstAction = (box: HTMLElement | null) => box?.querySelector<HTMLButtonElement>(".mini-empty-panel-actions button:not(:disabled)");

export function EmptyPanel(p: EmptyPanelProps) {
  const kind = p.kind ?? "empty";
  const size = p.size ?? "full";
  const loading = kind === "loading";
  const id = useFieldId("empty");
  const box = useRef<HTMLDivElement>(null);
  const titleEl = useRef<HTMLDivElement>(null);
  const textEl = useRef<HTMLDivElement>(null);

  // Read before this render commits: is focus inside the panel? If the element holding it unmounts in this render,
  // park focus on the title rather than let it fall to <body>.
  const holdsFocus = !!box.current && box.current.contains(document.activeElement);
  useLayoutEffect(() => {
    const t = titleEl.current;
    if (!holdsFocus || !t || box.current?.contains(document.activeElement)) return;
    t.tabIndex = -1;
    t.focus();
  });
  useEffect(() => {
    if (loading) return;
    if (p.focusAction || (titleEl.current && document.activeElement === titleEl.current)) firstAction(box.current)?.focus();
  }, [p.focusAction, loading]);

  // The live node: mounted empty (keyed by role, so a new role gets a new node), filled after mount.
  const live = ROLE[kind] ?? (p.announce ? "status" : undefined);
  const [said, setSaid] = useState<{ role?: string; text: string }>({ text: "" });
  useEffect(() => {
    const text = live && textEl.current
      ? [...textEl.current.children].map((c) => c.textContent?.trim()).filter(Boolean).join(" ")
      : "";
    if (said.role !== live || said.text !== text) setSaid({ role: live, text });
  });

  const small = size !== "full";
  const button = (a: EmptyAction | undefined, primary: boolean) => a && (
    <Button key={primary ? "primary" : "secondary"} kind={size === "inline" ? (primary ? "" : "ghost") : primary ? "primary" : ""}
      size={small ? "sm" : ""} icon={a.icon} onClick={a.onClick} disabled={a.disabled} haspopup={a.haspopup}>
      {a.label}
    </Button>
  );
  const hasActions = !loading && !!(p.action || p.secondary || p.actions);

  const icon = p.icon === undefined ? (loading ? null : ICON[kind]) : p.icon;
  const art = loading
    ? <span class="mini-empty-panel-art" data-spinner="" aria-hidden="true"><Spinner color="var(--muted)" /></span>
    : p.art !== undefined
      ? <span class="mini-empty-panel-art" data-picture="" aria-hidden="true">{p.art}</span>
      : icon && <span class="mini-empty-panel-art" data-icon="" aria-hidden="true"><Icon name={icon} /></span>;

  const { class: extraClass, ...attrs } = (p.attrs ?? {}) as Record<string, unknown>;
  // A pane-sized empty state given role="region" is named by its title unless the caller named it.
  const labelledBy = (attrs["aria-labelledby"] as string | undefined) ?? (attrs.role === "region" && !attrs["aria-label"] ? `${id}-t` : undefined);
  return (
    <div
      {...attrs}
      ref={box}
      class={`mini-empty-panel${p.class ? ` ${p.class}` : ""}${extraClass ? ` ${extraClass as string}` : ""}`}
      data-size={size} data-kind={kind}
      aria-labelledby={labelledBy}
    >
      {art}
      <div class="mini-empty-panel-text" ref={textEl}>
        <div class="mini-empty-panel-title" id={`${id}-t`} ref={titleEl} role={p.level ? "heading" : undefined} aria-level={p.level}
          onBlur={(e) => e.currentTarget.removeAttribute("tabindex")}>{p.title}</div>
        {p.body && <div class="mini-empty-panel-body">{p.body}</div>}
      </div>
      {live && <span key={live} class="sr-only mini-empty-panel-live" role={live}>{said.role === live ? said.text : ""}</span>}
      {hasActions && (
        <div class="mini-empty-panel-actions">
          {button(p.action, true)}
          {button(p.secondary, false)}
          {p.actions && <Fragment key="extra">{p.actions}</Fragment>}
        </div>
      )}
      {!loading && p.children && <div class="mini-empty-panel-extra">{p.children}</div>}
    </div>
  );
}
