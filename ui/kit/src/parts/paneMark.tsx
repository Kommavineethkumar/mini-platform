// The pane mark: a small chip in a pane header saying what the pane is doing right now (language.html, shared parts).
// Colour of the dot is who owns the pane (you, the agent, a guest; private is a lock, not a colour); a ring round it is how
// much it needs you (lit, dimmed, held with a count, waiting with an amber halo). Owner and state are also always in words,
// visible and read out, so neither rests on colour. "Needs you" is announced through a live region that is always present.
// Without `dot` it is a plain address chip ("tideline.example") that can hold a PermissionMark as children.
// PanePositionMark is the sibling glyph (Components.dc.html, "Pane mark glyphs"): which slot of the window a row's app is
// in (left, middle, right, or the dock), for sidebar rows. CSS in paneMark.css (.mini-pane-mark*, .mini-pane-pos*).
import type { ComponentChildren, JSX } from "preact";
import { Icon } from "../components";
import "./paneMark.css";

export type PaneMarkOwner = "you" | "agent" | "guest" | "private";
export type PaneMarkState = "lit" | "dim" | "held" | "wait";

export const PANE_MARK_OWNERS: readonly PaneMarkOwner[] = ["you", "agent", "guest", "private"];
export const PANE_MARK_STATES: readonly PaneMarkState[] = ["lit", "dim", "held", "wait"];

const OWNER_WORDS: Record<PaneMarkOwner, string> = { you: "yours", agent: "agent", guest: "guest", private: "private" };
const STATE_WORDS: Record<PaneMarkState, string> = { lit: "", dim: "can wait", held: "held", wait: "needs you" };
const NEEDS_YOU = STATE_WORDS.wait;

export interface PaneMarkProps {
  /** What the pane is: "Notes", "Browser", "Terminal" (or, without a dot, an address). */
  label: string;
  /** Who it belongs to. Default "you". */
  owner?: PaneMarkOwner;
  /** How much it needs you. Default "lit". */
  state?: PaneMarkState;
  /** The visible second half ("yours", "agent working", "guest codex-bridge"). Defaults from owner and state. */
  detail?: string;
  /** Items held back while state is "held"; shown as "N held". Held shows a count, never a pulse. */
  count?: number;
  /** false: no owner dot and no owner words, for an address chip; the detail shows only when given. Default true. */
  dot?: boolean;
  /** Drawn after the text, e.g. a PermissionMark in an address chip. */
  children?: ComponentChildren;
  /** Makes the mark a button (open the pane's activity, answer the wait), described with `expanded` / `haspopup`. */
  onClick?: (e: JSX.TargetedMouseEvent<HTMLButtonElement>) => void;
  expanded?: boolean;
  haspopup?: "menu" | "dialog" | "listbox" | true;
  describedBy?: string;
  /** Tooltip; defaults to the visible text, so an ellipsised chip can still be read in full. */
  title?: string;
  /** Adds classes after the kit's own. */
  class?: string;
  id?: string;
  tabIndex?: number;
}

type TextProps = Pick<PaneMarkProps, "label" | "owner" | "state" | "detail" | "count" | "dot">;

/** The owner word, unless the owner is you (the default) or the label already says it ("Agent · needs you"). */
function visibleOwner(owner: PaneMarkOwner, label = ""): string {
  if (owner === "you" || label.toLowerCase().includes(owner)) return "";
  return OWNER_WORDS[owner];
}

/** The text after the "·". Lit: the caller's detail, else the owner word. Otherwise the state in words ("3 held", "can wait",
 *  "needs you"), after the owner word when the owner is not you, so a held or waiting mark still shows whose pane it is.
 *  A caller's detail is kept as is, but a waiting mark always says "needs you". Without a dot: the caller's detail or "". */
export function paneMarkDetail({ label, owner = "you", state = "lit", detail, count, dot = true }: Partial<TextProps>): string {
  if (!dot) return detail ?? "";
  if (detail) return state === "wait" && !detail.includes(NEEDS_YOU) ? `${detail} · ${NEEDS_YOU}` : detail;
  if (state === "lit") return OWNER_WORDS[owner];
  const said = state === "held" && count && count > 0 ? `${count} held` : STATE_WORDS[state];
  const who = visibleOwner(owner, label);
  return who ? `${who} · ${said}` : said;
}

/** The full sentence a screen reader hears: owner and attention are not left to colour alone. */
export function paneMarkName(p: TextProps): string {
  const owner = p.owner ?? "you";
  const detail = paneMarkDetail(p);
  const parts = [p.label];
  if (detail) parts.push(detail.replace(/ · /g, ", "));
  if (p.dot === false) return parts.join(", ");
  const said = detail.toLowerCase();
  if (owner === "you" ? !said.includes("yours") : !said.includes(owner)) parts.push(owner === "you" ? "yours" : `${owner} pane`);
  return parts.join(", ");
}

export function PaneMark(props: PaneMarkProps) {
  const { label, owner = "you", state = "lit", dot = true, children, onClick, expanded, haspopup, describedBy, id, tabIndex } = props;
  const detail = paneMarkDetail(props);
  const name = paneMarkName(props);
  const cls = props.class ? `mini-pane-mark ${props.class}` : "mini-pane-mark";
  const visible = detail ? `${label} · ${detail}` : label;
  const shared = { id, class: cls, "data-owner": dot ? owner : undefined, "data-state": state, title: props.title ?? visible };
  const body = (
    <>
      {dot && (owner === "private"
        ? <span class="mini-pane-mark-dot mini-pane-mark-lock" aria-hidden="true"><Icon name="lock" size={10} stroke={1.8} /></span>
        : <span class="mini-pane-mark-dot" aria-hidden="true" />)}
      <span class="mini-pane-mark-text" aria-hidden="true">
        {label}{detail && <span class="mini-pane-mark-detail"> · {detail}</span>}
      </span>
      <span class="sr-only">{name}</span>
      {children != null && <span class="mini-pane-mark-end">{children}</span>}
    </>
  );
  // One polite region per mark, present from the first render and empty until the mark waits, so the change into "wait"
  // is spoken. It sits beside the chip, not in it, so it never joins a button's name; only the waiting word is ever in it.
  const live = <span class="sr-only" role="status" aria-live="polite" aria-atomic="true">{state === "wait" ? `${label}, ${NEEDS_YOU}` : ""}</span>;
  const chip = onClick
    ? <button type="button" {...shared} onClick={onClick} aria-expanded={expanded} aria-haspopup={haspopup} aria-describedby={describedBy} tabIndex={tabIndex}>{body}</button>
    : <span {...shared}>{body}</span>;
  return <>{chip}{live}</>;
}

export type PanePosition = "left" | "middle" | "right" | "dock";
export const PANE_POSITIONS: readonly PanePosition[] = ["left", "middle", "right", "dock"];

export interface PanePositionMarkProps {
  /** Which slot the app is in. */
  position: PanePosition;
  /** How many side-by-side panes the window has (1 to 3); drawn as dividers. Default 2, or 3 for "middle". */
  panes?: number;
  /** The row's app is in the focused pane: the glyph takes the accent. */
  focused?: boolean;
  /** Adds classes after the kit's own. */
  class?: string;
}

/** The accessible name and tooltip: "In left pane", "In the dock". */
export function panePositionName(position: PanePosition): string {
  return position === "dock" ? "In the dock" : `In ${position} pane`;
}

// The sidebar's 14 × 11 window outline (sidebar-mocks.html pmark): dividers between panes and the occupied slot filled.
export function PanePositionMark({ position, panes, focused, class: extra }: PanePositionMarkProps) {
  const cls = ["mini-pane-pos", extra].filter(Boolean).join(" ");
  const n = position === "dock" ? 1 : Math.min(3, Math.max(position === "middle" ? 3 : 2, panes ?? 2));
  const i = position === "left" ? 0 : position === "middle" ? 1 : n - 1;
  const cw = 13 / n;
  const w = panePositionName(position);
  const dividers = [];
  for (let k = 1; k < n; k++) dividers.push(<path key={k} d={`M${(0.5 + cw * k).toFixed(2)} .5v10`} />);
  const slot = position === "dock"
    ? <rect class="mini-pane-pos-slot" x="1.9" y="6.6" width="10.2" height="2.6" rx="1" />
    : <rect class="mini-pane-pos-slot" x={(0.5 + cw * i + 1.4).toFixed(2)} y="2.4" width={(cw - 2.8).toFixed(2)} height="6.2" rx="1" />;
  return (
    <span class={cls} data-position={position} data-focused={focused ? "" : undefined} role="img" aria-label={w} title={w}>
      <svg width="14" height="11" viewBox="0 0 14 11" fill="none" stroke="currentColor" aria-hidden="true">
        <rect x=".5" y=".5" width="13" height="10" rx="2.2" />
        {dividers}
        {slot}
      </svg>
    </span>
  );
}
