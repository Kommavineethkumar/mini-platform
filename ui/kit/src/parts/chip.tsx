// Chip: a short, compact label that may also be a toggle, an action or a removable token. Replaces the per-app chip
// classes (`tb-chip`, `cat-chip`, `tag-pill`, `opt`, `hero-chip`, `portal-chip-x`, `img-chip`, … — kit-inventory-and-bypasses.md,
// "Chip/tag": 76 class uses, 26 implementations, 47 raw buttons). `Pill` stays the read-only status badge; Chip is the one
// people press, filter with, or remove. It builds on the kit's `.chip` class (tokens.css: cursor, user-select, focus ring,
// forced-colours border) and chip.css draws the rest from tokens only.
//
//   static     no onClick, no pressed, no onRemove: a <span>, sized by its text (no hit-target minimum).
//   toggle     `pressed` (true / false) → <button aria-pressed>; pressed shows a check (before the icon, when there is one),
//              so the state is never colour alone. `onClick` flips it (the caller owns the state). A toned chip keeps its
//              wash when pressed and gains an inner edge in its ink.
//   action     `onClick` without `pressed` → a plain <button> (a backlink, a slash-command suggestion). `expanded` and
//              `haspopup` describe one that opens a menu or a dialog, as on Button.
//   removable  `onRemove` adds a trailing × button named `removeLabel` (default "Remove <text>", the text read from the
//              children). Delete or Backspace on the chip (or on ×) removes it as well; focus then moves to the nearest
//              focusable control after the chip in its row (a later chip, the token field's input), else before it, else
//              to the ChipGroup.
//   tone       neutral (default) · ok · agent · warn · danger · progress · private: the status washes, as Pill.
//   size       md (default) · sm (smaller type and padding). Interactive chips of both sizes and the × are --hit-sm, which
//              density and a coarse pointer resize, so compact keeps it crisp and a finger gets a full target.
//   slots      `icon` (a kit icon name) or `lead` (anything: an avatar, a thumbnail), `count` (a trailing number, which rolls
//              to its new value after a press: roll.tsx).
//
// ChipGroup is the row: role="group" with a name, wrapping, with the kit's gap.
import type { ComponentChildren, JSX } from "preact";
import { useRef } from "preact/hooks";
import { Icon } from "../components";
import { focusPlace, giveBack } from "../focusPlace";
import type { IconOf } from "../icons";
import { menuState } from "../popup";
import { RollingTally } from "../roll";
import "./chip.css";

export type ChipTone = "neutral" | "ok" | "agent" | "warn" | "danger" | "progress" | "private";
export type ChipSize = "sm" | "md";

const ICON_PX: Record<ChipSize, number> = { sm: 11, md: 12 };
const FOCUSABLE = [
  "button:not(:disabled)", "[href]", "input:not(:disabled):not([type='hidden'])", "textarea:not(:disabled)", "select:not(:disabled)",
  "[contenteditable='true']", "[contenteditable='']", "[tabindex]:not([tabindex='-1'])",
].join(", ");

/** Where focus goes when `chip` is removed: the first focusable control after it in its row (the next chip, a token field's
 *  input), else the nearest one before it, else the row itself (ChipGroup takes script focus), so it never drops to <body>. */
function neighbour(chip: HTMLElement | null): HTMLElement | null {
  if (!chip) return null;
  const pick = (el: Element): HTMLElement | null =>
    el instanceof HTMLElement && el.matches(FOCUSABLE) ? el : el.querySelector<HTMLElement>(FOCUSABLE);
  for (let el = chip.nextElementSibling; el; el = el.nextElementSibling) { const hit = pick(el); if (hit) return hit; }
  for (let el = chip.previousElementSibling; el; el = el.previousElementSibling) { const hit = pick(el); if (hit) return hit; }
  return chip.parentElement?.closest<HTMLElement>(".mini-chips") ?? null;
}

/** The plain text of a chip's children (strings and numbers, through arrays and elements), for the × button's default name. */
function textOf(node: ComponentChildren): string {
  if (node === null || node === undefined || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  const v = node as { type?: unknown; props?: { children?: ComponentChildren } };
  return typeof v.type === "string" ? textOf(v.props?.children) : "";
}

/**
 * A chip. Static when it has no `onClick`, `pressed` or `onRemove`; a toggle (`aria-pressed`) when `pressed` is a boolean;
 * removable with `onRemove`. `label` is the accessible name when the visible text is not enough (an icon-only chip): on a
 * button it is `aria-label`; on a static chip it is read from a visually hidden span and the visible body is hidden from
 * the accessibility tree, so the chip is read once, by its label. `class` adds classes after the kit's own.
 */
export function Chip<N extends string>(props: { children?: ComponentChildren; tone?: ChipTone; size?: ChipSize; icon?: IconOf<N>; lead?: ComponentChildren; count?: ComponentChildren; pressed?: boolean; expanded?: boolean; haspopup?: "menu" | "dialog" | "listbox" | true; onClick?: (e: MouseEvent) => void; onRemove?: () => void; removeLabel?: string; label?: string; title?: string; disabled?: boolean; describedBy?: string; id?: string; class?: string; style?: JSX.CSSProperties; tabIndex?: number }) {
  const { children, tone = "neutral", size = "md", icon, lead, count, pressed, onClick, onRemove, disabled } = props;
  const ref = useRef<HTMLElement>(null);
  const interactive = onClick !== undefined || pressed !== undefined;
  const text = textOf(children).trim() || props.label;
  const removeLabel = props.removeLabel ?? (text ? `Remove ${text}` : "Remove");
  const cls = ["chip", "mini-chip", props.class].filter(Boolean).join(" ");
  const iconPx = ICON_PX[size];

  const remove = () => {
    if (disabled || !onRemove) return;
    const chip = ref.current;
    const next = neighbour(chip);
    const place = chip?.contains(document.activeElement) ? focusPlace(document.activeElement) : null;
    onRemove();
    // The caller drops the chip on its next render; focus moves on only once it is gone (a confirm may keep it).
    // One that leaves later (the server had to agree) takes the keyboard with it unless its neighbour gets it then.
    setTimeout(() => {
      if (chip && !chip.isConnected) { if (next?.isConnected) next.focus(); }
      else if (place && document.activeElement === place.el) giveBack(place);
    }, 0);
  };
  const keys = (e: KeyboardEvent) => {
    if (!onRemove || (e.key !== "Delete" && e.key !== "Backspace")) return;
    e.preventDefault();
    remove();
  };

  const body = (
    <>
      {lead}
      {pressed && <Icon name="check" size={iconPx} />}
      {icon && <Icon name={icon} size={iconPx} />}
      {children !== undefined && <span class="mini-chip-t">{children}</span>}
      {typeof count === "number" || typeof count === "string" ? <RollingTally class="num mini-chip-n" value={count} /> : count !== undefined && <span class="num mini-chip-n">{count}</span>}
    </>
  );
  // A static body named by `label`: the label is read, the visible text is not (it would be read twice).
  const staticBody = props.label ? <><span class="mini-chip-v" aria-hidden="true">{body}</span><span class="sr-only">{props.label}</span></> : body;
  const data = { "data-tone": tone === "neutral" ? undefined : tone, "data-size": size === "md" ? undefined : size };

  if (onRemove) {
    return (
      <span ref={ref as any} id={props.id} class={cls} title={props.title} style={props.style} {...data} data-removable="" data-pressed={pressed ? "" : undefined} data-disabled={disabled ? "" : undefined}>
        {interactive ? (
          <button type="button" class="mini-chip-body mini-chip-main" aria-label={props.label} aria-pressed={pressed} aria-expanded={menuState(props.expanded, props.haspopup)} aria-haspopup={props.haspopup} aria-describedby={props.describedBy} disabled={disabled} tabIndex={props.tabIndex} onClick={onClick as any} onKeyDown={keys}>{body}</button>
        ) : (
          <span class="mini-chip-body" aria-describedby={props.describedBy}>{staticBody}</span>
        )}
        <button type="button" class="mini-chip-x" aria-label={removeLabel} title={removeLabel} disabled={disabled} tabIndex={props.tabIndex} onClick={remove} onKeyDown={keys}>
          <Icon name="x" size={iconPx - 1} />
        </button>
      </span>
    );
  }
  if (interactive) {
    return (
      <button ref={ref as any} type="button" id={props.id} class={cls} title={props.title} style={props.style} {...data} aria-label={props.label} aria-pressed={pressed} aria-expanded={menuState(props.expanded, props.haspopup)} aria-haspopup={props.haspopup} aria-describedby={props.describedBy} disabled={disabled} tabIndex={props.tabIndex} onClick={onClick as any}>{body}</button>
    );
  }
  return (
    <span ref={ref as any} id={props.id} class={cls} title={props.title} style={props.style} {...data} aria-describedby={props.describedBy} data-static="" data-disabled={disabled ? "" : undefined}>{staticBody}</span>
  );
}

/** A row of chips: a named group that wraps. Name it with `label`, or with `labelledBy` when a visible heading says it. It
 *  takes focus from script only (tabindex -1), as the last place focus lands when a removal leaves no control to move to. */
export function ChipGroup({ children, label, labelledBy, id, class: extra }: { children?: ComponentChildren; label?: string; labelledBy?: string; id?: string; class?: string }) {
  return <div role="group" id={id} tabIndex={-1} aria-label={label} aria-labelledby={labelledBy} class={["mini-chips", extra].filter(Boolean).join(" ")}>{children}</div>;
}
