// ListRow: the one row of every list in Mini (sidebar items, menubar rows, portal rows, picker options, settings lists).
// A leading slot (an icon or an avatar), a title with an optional second line, trailing meta text and a trailing slot.
// It renders as a button (onClick), a link (href) or a plain element carrying a role the parent list manages
// (option, menuitem, row, treeitem, ...). The kit's MenuItem (`.mi`) stays the row of a Popover menu: it is drawn with the
// system-accent hover menus use, while ListRow is the quiet list row (hover wash, selection wash). The kit's Listbox draws
// its own options; a custom listbox can now build its options from ListRow role="option".
// Height follows the density tokens (--row; --menu-row and --hit-lg for the small and large sizes), so compact density and
// a finger both resize it. Title, sub and meta truncate on one line unless `wrap`. CSS in listRow.css (.mini-lr*).
// Any other HTML attribute (data-*, draggable and the drag handlers, onContextMenu, aria-keyshortcuts, ...) and `rowRef`
// go to the interactive element. Secondary buttons (close, snooze, more) go in `actions`: they are drawn in the row but
// rendered beside the interactive element, never inside it.
import type { ComponentChildren, JSX, Ref } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";
import { Icon } from "../components";
import type { IconOf } from "../icons";
import "./listRow.css";

export type ListRowSize = "sm" | "md" | "lg";
/** Roles whose selection is announced with aria-selected. */
const SELECTABLE_ROLES = new Set(["option", "row", "gridcell", "tab", "treeitem"]);
/** Roles whose `selected` is announced with aria-checked (ARIA requires it on them). Other roles get aria-current. */
const CHECKABLE_ROLES = new Set(["menuitemradio", "menuitemcheckbox", "radio", "checkbox", "switch"]);
/** Roles that make a non-native element actionable: they get Enter/Space activation and the hover wash. */
const ACTION_ROLES = new Set(["option", "menuitem", "menuitemradio", "menuitemcheckbox", "radio", "checkbox", "switch", "tab", "treeitem",
  "gridcell", "row", "button", "link"]);
/** Roles an <a href> may carry (ARIA in HTML). With one of these, `href` renders a link that carries the role. */
const LINK_ROLES = new Set(["link", "menuitem", "menuitemradio", "menuitemcheckbox", "option", "radio", "checkbox", "switch", "tab", "treeitem"]);

interface ListRowOwnProps<N extends string = string> {
  /** The row's name. Truncates on one line unless `wrap`. */
  title: ComponentChildren;
  /** A second, muted line under the title. */
  sub?: ComponentChildren;
  /** Leading slot (avatar, tile, checkbox mark). Wins over `icon`. */
  lead?: ComponentChildren;
  /** Shorthand for a leading kit Icon. */
  icon?: IconOf<N>;
  /** Trailing muted text: a count, a time, a shortcut. */
  meta?: ComponentChildren;
  /** Trailing slot after `meta` (badge, chevron). It sits inside the row's button or link: no buttons here, use `actions`. */
  trail?: ComponentChildren;
  /** Secondary buttons (IconButton close, snooze, more). Rendered after the interactive element, as its sibling, inside a
   *  `.mini-lr` box that carries the wash; shown on hover, focus or selection where there is a pointer, always on touch.
   *  For button and link rows (sidebar entries); an option of a listbox cannot hold buttons. */
  actions?: ComponentChildren;
  /** Makes the row a link. Ignored while `disabled`. With a role, only roles an <a> may carry (menuitem*, option, tab,
   *  treeitem, radio, checkbox, switch) keep it; a row or gridcell is not a link and drops it. */
  href?: string;
  target?: string;
  rel?: string;
  /** Makes the row a button (unless `href` or a non-button `role` is given). */
  onClick?: (e: JSX.TargetedMouseEvent<HTMLElement> | JSX.TargetedKeyboardEvent<HTMLElement>) => void;
  /** A role the parent list manages ("option", "menuitem", "row", ...). Renders a div; Enter and Space call onClick. */
  role?: JSX.AriaRole;
  /** Chosen. aria-selected for option/row/tab/treeitem/gridcell, aria-checked for menuitemradio/menuitemcheckbox/radio/
   *  checkbox/switch (always present on those, "false" when not chosen), aria-current (see `current`) otherwise. */
  selected?: boolean;
  /** aria-current value when `selected` on a button, link or plain row. Default "true"; "page" for navigation. */
  current?: "page" | "step" | "location" | "date" | "time" | "true";
  /** The keyboard cursor of a list that keeps DOM focus elsewhere (aria-activedescendant): drawn like focus. Pass it
   *  (true or false) to every row of such a list: a press on the row then does not take focus from the list's input. */
  active?: boolean;
  disabled?: boolean;
  /** Destructive: the title and lead in the danger ink. */
  danger?: boolean;
  size?: ListRowSize;
  /** Let title and sub wrap instead of truncating. */
  wrap?: boolean;
  /** Nesting depth (0 = top). Indents the row by --sp-3 per level; on role="treeitem" it also sets aria-level (level + 1). */
  level?: number;
  /** Native tooltip (the title prop is the row's text). Without one, a title that is cut shows whole on hover. */
  tip?: string;
  /** On the outer `.mini-lr` box (the wrapper when `actions` is set). */
  class?: string;
  style?: string | JSX.CSSProperties;
  tabIndex?: number;
  /** The interactive element (the div, button or link carrying the role), not the `actions` wrapper. */
  rowRef?: Ref<HTMLElement>;
  onKeyDown?: (e: JSX.TargetedKeyboardEvent<HTMLElement>) => void;
  onMouseDown?: (e: JSX.TargetedMouseEvent<HTMLElement>) => void;
}

export type ListRowProps<N extends string = string> = ListRowOwnProps<N> & Omit<JSX.HTMLAttributes<HTMLElement>, keyof ListRowOwnProps | "ref" | "children" | "checked">;

/** What the row is rendered as, from its props: a link, a native button, or a div with a role (or none). */
export function listRowKind(p: Pick<ListRowProps, "href" | "role" | "onClick" | "disabled">): "a" | "button" | "div" {
  if (p.href !== undefined && (p.role === undefined || LINK_ROLES.has(p.role))) return "a";
  if (p.role !== undefined && p.role !== "button") return "div";
  return p.onClick || p.role === "button" ? "button" : "div";
}

const present = (v: ComponentChildren) => v !== undefined && v !== null && v !== false;

export function ListRow<N extends string>(props: ListRowProps<N>) {
  const { title, sub, lead, icon, meta, trail, actions, href, target, rel, onClick, role, selected, current, active, disabled, danger,
    size = "md", wrap, level, tip, class: extraClass, style, tabIndex, rowRef, onKeyDown, onMouseDown, ...rest } = props;
  const kind = listRowKind(props);
  const actionable = kind !== "div" || (role !== undefined && ACTION_ROLES.has(role));
  const selectable = role !== undefined && SELECTABLE_ROLES.has(role);
  const checkable = role !== undefined && CHECKABLE_ROLES.has(role);
  // A role its list manages (not a plain link or button) is out of the Tab order unless the list gives it a tabindex.
  const managedTab = role !== undefined && role !== "link" && role !== "button" && actionable ? (tabIndex ?? -1) : tabIndex;
  const boxed = present(actions);

  const activate = (e: JSX.TargetedMouseEvent<HTMLElement> | JSX.TargetedKeyboardEvent<HTMLElement>) => {
    if (disabled) { e.preventDefault(); return; }
    onClick?.(e);
  };
  const keyDown = (e: JSX.TargetedKeyboardEvent<HTMLElement>) => {
    onKeyDown?.(e);
    if (e.defaultPrevented || kind !== "div" || !actionable || e.target !== e.currentTarget) return;
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); activate(e); }
  };
  // In an aria-activedescendant list (the caller passes `active`), focus stays on the list's input: a press must not move it.
  const mouseDown = (e: JSX.TargetedMouseEvent<HTMLElement>) => {
    onMouseDown?.(e);
    if (active !== undefined) e.preventDefault();
  };

  // A name that is cut shows whole on hover (cutTip.ts). On the name and not on the row, where a screen reader read it out a
  // second time after the row's own words.
  const cutTip = tip === undefined && !wrap && typeof title === "string" ? "" : undefined;
  const nameSpan = useRef<HTMLSpanElement>(null);
  // The lazy tooltip owns a DOM-only title. Retire it when the name or its eligibility changes;
  // the next actual hover can measure the new text. Do not move focus or measure the list eagerly.
  useLayoutEffect(() => { nameSpan.current?.removeAttribute("title"); }, [title, cutTip]);
  const leadNode = lead ?? (icon ? <Icon name={icon} /> : null);
  const cls = ["mini-lr", extraClass].filter(Boolean).join(" ");
  // The indent is a custom property read by listRow.css, so the spacing stays a token.
  const rowStyle = level === undefined ? style
    : typeof style === "string" ? `${style};--lr-level:${level}` : { ...style, "--lr-level": String(level) };
  // Visual state: on the row itself, or on the `.mini-lr` box around it when there are actions.
  const state = {
    "data-size": size === "md" ? undefined : size,
    "data-selected": selected ? "" : undefined,
    "data-active": active ? "" : undefined,
    "data-danger": danger ? "" : undefined,
    "data-wrap": wrap ? "" : undefined,
    "data-two": present(sub) ? "" : undefined,
    "data-interactive": actionable && !disabled ? "" : undefined,
  };
  const shared = {
    ...rest,
    ...(boxed ? {} : state),
    ref: rowRef,
    class: boxed ? "mini-lr-main" : cls,
    style: rowStyle,
    title: tip,
    "aria-selected": selectable ? (selected ? "true" : "false") : undefined,
    "aria-checked": checkable ? (selected ? "true" : "false") : undefined,
    "aria-current": !selectable && !checkable && selected ? (current ?? "true") : undefined,
    "aria-disabled": disabled && kind !== "button" ? "true" : undefined,
    "aria-level": rest["aria-level"] ?? (role === "treeitem" && level !== undefined ? level + 1 : undefined),
    onKeyDown: keyDown,
    onMouseDown: mouseDown,
  } as Record<string, unknown>;

  const body = (
    <>
      {leadNode && <span class="mini-lr-lead" aria-hidden={icon && !lead ? "true" : undefined}>{leadNode}</span>}
      <span class="mini-lr-body">
        <span ref={nameSpan} class="mini-lr-title" dir="auto" data-cut-tip={cutTip}>{title}</span>
        {state["data-two"] !== undefined && <span class="mini-lr-sub" dir="auto">{sub}</span>}
      </span>
      {present(meta) && <span class="mini-lr-meta">{meta}</span>}
      {trail && <span class="mini-lr-trail">{trail}</span>}
    </>
  );

  let row: JSX.Element;
  if (kind === "a") {
    // A disabled link has no href, so it cannot be followed or focused by Tab. Without href an <a> is generic and
    // aria-disabled on it is ignored, so it keeps role="link" to be announced as a dimmed link.
    row = (
      <a {...shared} role={role ?? (disabled ? "link" : undefined)} href={disabled ? undefined : href} target={disabled ? undefined : target}
        rel={rel ?? (target === "_blank" ? "noopener noreferrer" : undefined)} tabIndex={disabled ? -1 : managedTab}
        onClick={activate as JSX.MouseEventHandler<HTMLAnchorElement>}>{body}</a>
    );
  } else if (kind === "button") {
    row = (
      <button {...shared} type="button" disabled={disabled} tabIndex={tabIndex}
        onClick={activate as JSX.MouseEventHandler<HTMLButtonElement>}>{body}</button>
    );
  } else {
    // A role row: focus belongs to its list (roving tabindex or aria-activedescendant), so it is reachable by script, not by Tab.
    // The handler is only attached when `role` is an interactive role (ACTION_ROLES), and `shared.onKeyDown` gives it Enter
    // and Space; biome cannot see either through the variable role and the spread.
    row = (
      // biome-ignore lint/a11y/noStaticElementInteractions: onClick only with an interactive role, see above
      // biome-ignore lint/a11y/useKeyWithClickEvents: keyDown (in shared) activates on Enter and Space
      <div {...shared} role={role} tabIndex={managedTab}
        onClick={actionable ? activate as JSX.MouseEventHandler<HTMLDivElement> : undefined}>{body}</div>
    );
  }
  if (!boxed) return row;
  // The box draws the row (wash, selection, cursor, height); the interactive element stretches across it and the actions
  // are its siblings, so no button is nested in a button or link.
  return (
    <div class={cls} data-actions="" {...state}>
      {row}
      <span class="mini-lr-actions">{actions}</span>
    </div>
  );
}
