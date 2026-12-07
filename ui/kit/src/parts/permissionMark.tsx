// PermissionMark: the mark a permission answer leaves behind (language.html, shared parts, "The mark left after a
// permission"). It sits on the element that asked and in the address, so the answer can be seen and changed later.
// Each state has a word and a glyph of its own shape (check, bolt, bar, cross, clock) as well as a colour, so the state is
// never colour alone. "once" is the vision's "Allow once" answer (browse.html#ask-where, the "1×" mark). A question that
// was asked and got no answer leaves no mark at all ("It will ask again"), so callers simply render nothing for it.
// Three shapes: a "pill" (glyph, word, and optionally the capability's icon, name and a detail such as "until 5 pm"); a
// `compact` pill for the address, where several answers sit side by side (icon, name and glyph drawn, the word and detail
// kept for screen readers, the full text as tooltip); and a bare round "mark" for a button that already names the
// capability, carrying the full text as its accessible name and tooltip. With `onClick` it is a native button (Enter and
// Space press it) that opens whatever changes the answer, e.g. a Popover, described with `expanded` / `haspopup`; without
// one it is not a control, so it can sit inside the button that asked. CSS in parts/permissionMark.css (.mini-perm-mark*).
import { Icon } from "../components";
import type { IconName } from "../icons";
import "./permissionMark.css";

export type PermissionState = "granted" | "once" | "limited" | "denied" | "expiring";

/** The word for each state, in the vision's words ("Allowed", "Allowed once", "Blocked"). */
export const PERMISSION_WORD: Record<PermissionState, string> = { granted: "Allowed", once: "Allowed once", limited: "Limited", denied: "Blocked", expiring: "Expiring" };

/** The glyph for each state: a different outline per state, from the kit's icon set, that stays apart at 10px. */
export const PERMISSION_GLYPH: Record<PermissionState, IconName> = { granted: "check", once: "zap", limited: "minus", denied: "x", expiring: "clock" };

/** The whole answer as one phrase: "Camera: Allowed", "Location: Expiring, in 10 min", "Blocked". */
export function permissionText(state: PermissionState, label?: string, detail?: string): string {
  const said = detail ? `${PERMISSION_WORD[state]}, ${detail}` : PERMISSION_WORD[state];
  return label ? `${label}: ${said}` : said;
}

export interface PermissionMarkProps {
  state: PermissionState;
  /** What the permission is for ("Camera", "Location"). Drawn in the pill; read out (and the tooltip) for the mark. */
  label?: string;
  /** The capability's icon, drawn before the label in the pill. */
  icon?: IconName | string;
  /** A qualifier after the word: when it expires ("in 10 min"), what is limited ("approximate only"). */
  detail?: string;
  /** "pill" (default) or the bare round "mark". */
  variant?: "pill" | "mark";
  /** Pill only: draws icon, label and glyph, and keeps the word and detail for screen readers (the address chip). */
  compact?: boolean;
  /** Makes it a button that changes the answer. */
  onClick?: (e: MouseEvent) => void;
  expanded?: boolean;
  haspopup?: "menu" | "dialog" | "listbox" | true;
  describedBy?: string;
  /** Tooltip; the mark and the compact pill default to their full text. */
  title?: string;
  /** Adds classes after the kit's own. */
  class?: string;
  tabIndex?: number;
}

export function PermissionMark({ state, label, icon, detail, variant = "pill", compact, onClick, expanded, haspopup, describedBy, title, class: extra, tabIndex }: PermissionMarkProps) {
  const cls = ["mini-perm-mark", extra].filter(Boolean).join(" ");
  const text = permissionText(state, label, detail);
  const glyph = <Icon name={PERMISSION_GLYPH[state]} size={variant === "mark" ? 10 : 12} stroke={2} />;

  if (variant === "mark") {
    const shared = { class: cls, "data-state": state, "data-variant": "mark", title: title ?? text };
    return onClick
      ? <button type="button" {...shared} aria-label={text} onClick={onClick as any} aria-expanded={expanded} aria-haspopup={haspopup} aria-describedby={describedBy} tabIndex={tabIndex}>{glyph}</button>
      : <span {...shared} role="img" aria-label={text}>{glyph}</span>;
  }

  const hidden = compact ? "sr-only" : undefined;
  const body = (
    <>
      {icon && <span class="mini-perm-icon"><Icon name={icon} size={14} /></span>}
      {label && <span class="mini-perm-label">{label}<span class="sr-only">: </span></span>}
      <span class="mini-perm-state">
        <span class="mini-perm-glyph">{glyph}</span>
        <span class={["mini-perm-word", hidden].filter(Boolean).join(" ")}>{PERMISSION_WORD[state]}</span>
      </span>
      {detail && <span class={["mini-perm-detail", hidden].filter(Boolean).join(" ")}><span class="sr-only">, </span>{detail}</span>}
    </>
  );
  const shared = { class: cls, "data-state": state, "data-variant": "pill", "data-compact": compact ? "" : undefined, title: title ?? (compact ? text : undefined) };
  return onClick
    ? <button type="button" {...shared} onClick={onClick as any} aria-expanded={expanded} aria-haspopup={haspopup} aria-describedby={describedBy} tabIndex={tabIndex}>{body}</button>
    : <span {...shared}>{body}</span>;
}
