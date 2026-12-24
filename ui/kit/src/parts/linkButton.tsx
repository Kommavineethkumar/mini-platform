// LinkButton and ButtonLink: the two halves of "a button that looks like a link, and an anchor that looks like a button".
//
// LinkButton: an action that reads as a link ("Open in Requests", "Show all", "Check receipt"). It is a <button>, never an
// <a>: it does something in place. It renders the same <button> as the kit's Button (`btn` class, type="button" default,
// aria-label / title / aria-pressed / -expanded / -haspopup / -describedby, the kit focus ring and disabled handling), and adds
// aria-current, which Button does not forward (both take `busy` as aria-busy); linkButton.css undoes the push-button surface (pill, shadow,
// min-width, press scale) and draws the link. Replaces the per-app `lnk`, `link`, `linkbtn`, `portal-linkbtn` classes
// (kit-inventory-and-bypasses.md, "Link-style button", 49 raw sites).
//
//   tone       accent (default, --link) · muted (secondary action, --muted → --ink on hover) · danger (Delete, Discard)
//              · inherit (takes the surrounding text colour: a banner, a warning line)
//   size       sm (default, --fs-sm, as most call sites) · md (--fs-body) · inline (takes the sentence's font and sits on its
//              baseline with no minimum height; a <button> is always an atomic inline box, so a long label wraps inside its
//              own box, not across the sentence's lines. Text that must flow as part of a sentence is an <a href>.)
//   underline  always (default; muted defaults to hover) · hover. A link that sits in running text keeps "always", so it is
//              told apart by more than colour (WCAG 1.4.1).
//   pressed / current  the on state (a "Bots only" toggle, the selected row's link) reads as ink, semibold, no underline:
//              weight and the line change as well as the colour, so on and off differ by more than colour in every tone.
//
// ButtonLink: navigation drawn as a push button ("Join", "Open" in a field): an <a href> with the kit's `btn` kind and size
// classes, the kit focus ring, and rel="noopener noreferrer" whenever it opens a new browsing context. Replaces hand-written
// `<a class="btn ghost sm" href target="_blank">` (apps/teamboard fields, apps/schedule join).
//
// Later move into components.tsx: Button grows `kind="link"` (the LinkButton look, with tone / underline) plus `current` and
// `busy` (aria-current, aria-busy), and an `href` prop that renders the same classes on an <a> (this file's ButtonLink).
//
// The stylesheet is imported here, like widgets.tsx imports widgets.css, so any bundle that renders either part carries it.
import type { ComponentChildren, JSX } from "preact";
import { Icon } from "../components";
import type { IconOf } from "../icons";
import "./linkButton.css";

export type LinkButtonTone = "accent" | "muted" | "danger" | "inherit";
export type LinkButtonSize = "sm" | "md" | "inline";
export type LinkButtonUnderline = "always" | "hover";
type AriaCurrent = boolean | "page" | "step" | "location" | "date" | "time";

export interface LinkButtonProps<N extends string = string> {
  children?: ComponentChildren;
  tone?: LinkButtonTone;
  size?: LinkButtonSize;
  /** Defaults to "hover" for the muted tone and "always" for the others. */
  underline?: LinkButtonUnderline;
  /** Leading icon. */
  icon?: IconOf<N>;
  /** Trailing icon (an arrow out, a chevron). Decorative, like the leading one. */
  trailingIcon?: IconOf<N>;
  /** Accessible name when the visible text alone is ambiguous ("Open" → "Open trace of sub-agent 3"). */
  label?: string;
  title?: string;
  onClick?: (e: MouseEvent) => void;
  disabled?: boolean;
  type?: "button" | "submit";
  /** A toggle link ("Bots only"): sets aria-pressed and draws the on state. */
  pressed?: boolean;
  /** The current item in a set (the selected work order's link): sets aria-current and draws the on state. */
  current?: AriaCurrent;
  /** Work in flight ("Opening…"): sets aria-busy. */
  busy?: boolean;
  /** A disclosure link ("Show 4 more", "Details"): sets aria-expanded. */
  expanded?: boolean;
  haspopup?: "menu" | "dialog" | "listbox" | true;
  describedBy?: string;
  tabIndex?: number;
  class?: string;
  style?: JSX.CSSProperties;
}

const ICON_PX = 14;

/** The full class list LinkButton renders (`btn` included, so a raw element carrying it matches every `.btn.mini-linkbtn` rule). */
export function linkButtonClass(tone: LinkButtonTone = "accent", size: LinkButtonSize = "sm", underline?: LinkButtonUnderline, extra?: string): string {
  const ul = underline ?? (tone === "muted" ? "hover" : "always");
  return ["btn", "mini-linkbtn", `mini-linkbtn-${tone}`, `mini-linkbtn-${size}`, `mini-linkbtn-ul-${ul}`, extra].filter(Boolean).join(" ");
}

export function LinkButton<N extends string>(props: LinkButtonProps<N>) {
  const { tone, size, underline, icon, trailingIcon, class: extra } = props;
  // The icon classes key the inline size's margins on which side of the text an icon sits, not on element order.
  const cls = linkButtonClass(tone, size, underline, [icon && "mini-linkbtn-lead", trailingIcon && "mini-linkbtn-trail", extra].filter(Boolean).join(" "));
  return (
    <button type={props.type ?? "button"} class={cls} aria-label={props.label} title={props.title} onClick={props.onClick as any} disabled={props.disabled} style={props.style} tabIndex={props.tabIndex}
      aria-pressed={props.pressed} aria-current={props.current || undefined} aria-busy={props.busy || undefined} aria-expanded={props.expanded} aria-haspopup={props.haspopup} aria-describedby={props.describedBy}>
      {icon && <Icon name={icon} size={ICON_PX} />}
      {props.children}
      {trailingIcon && <Icon name={trailingIcon} size={ICON_PX} />}
    </button>
  );
}

export interface ButtonLinkProps<N extends string = string> {
  href: string;
  children?: ComponentChildren;
  kind?: "" | "primary" | "ghost" | "danger";
  size?: "" | "sm" | "lg";
  /** Leading icon. */
  icon?: IconOf<N>;
  /** Accessible name when the visible text alone is ambiguous ("Open" → "Open the linked document"). */
  label?: string;
  title?: string;
  target?: string;
  /** Extra rel tokens; "noopener noreferrer" is always added when target is "_blank". */
  rel?: string;
  download?: boolean | string;
  /** Renders the anchor without href and with aria-disabled, so it is neither followed nor in the Tab order. */
  disabled?: boolean;
  current?: AriaCurrent;
  onClick?: (e: MouseEvent) => void;
  describedBy?: string;
  tabIndex?: number;
  class?: string;
  style?: JSX.CSSProperties;
}

/** rel for an anchor: the caller's tokens, plus noopener and noreferrer when it opens a new browsing context. */
export function linkRel(target?: string, rel?: string): string | undefined {
  const tokens = (rel ?? "").split(/\s+/).filter(Boolean);
  if (target === "_blank") for (const t of ["noopener", "noreferrer"]) if (!tokens.includes(t)) tokens.push(t);
  return tokens.length ? tokens.join(" ") : undefined;
}

export function ButtonLink<N extends string>(props: ButtonLinkProps<N>) {
  const cls = ["btn", "mini-btnlink", props.kind, props.size, props.class].filter(Boolean).join(" ");
  return (
    <a href={props.disabled ? undefined : props.href} class={cls} aria-label={props.label} title={props.title} target={props.disabled ? undefined : props.target} rel={linkRel(props.target, props.rel)}
      download={props.disabled ? undefined : props.download} aria-disabled={props.disabled || undefined} aria-current={props.current || undefined} aria-describedby={props.describedBy}
      onClick={props.disabled ? undefined : (props.onClick as any)} tabIndex={props.disabled ? undefined : props.tabIndex} style={props.style}>
      {props.icon && <Icon name={props.icon} size={ICON_PX} />}
      {props.children}
    </a>
  );
}
