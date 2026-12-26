// Banner: a strip that says something about the region it sits in: a warning above a form, an info line over a list, a
// failed save with Retry, "Offline. 3 edits waiting" under a toolbar. Replaces the per-app `notice`, `banner`, `conn-banner`,
// `sf-banner`, `pal-lock-banner`, `ap-banner` strips (kit-inventory-and-bypasses.md, "Banner / Notice", 31 sites).
// The kit's ErrorNote stays the one-line danger message under a field or a run; Banner is the general part (tones, a
// title, an action, dismiss, two layouts). StatePanel is for a whole region that has no content yet; Toast for news that
// is not tied to a place on the page.
//
//   tone    info (default) · ok · warn · danger. Each has a glyph of its own shape (info circle, check, triangle,
//           octagon) as well as its colour, and warn/danger also say their tone in words to a screen reader, so the
//           tone is never colour alone (WCAG 1.4.1).
//           The octagon is the kit's "danger" icon (icons.ts), shared with FailureCard. Known mismatch: ErrorNote
//           (components.tsx) still draws danger with the warn triangle.
//   role    chosen by tone: danger is assertive (announced at once); info, ok and warn are polite. The live region is
//           the text only (not the glyph or the buttons), stays the same element for the banner's life (a tone change
//           changes its politeness, never its role), and is mounted empty and filled after the first paint, because
//           screen readers announce text added to a live region that exists, and often miss one inserted with its text.
//           `role="note"` makes a banner that is part of the page from the start (a truncated preview, a read-only
//           snapshot) static: no live region, so it is not announced as news.
//   layout  inline (default): a rounded card inside the content, title on its own line above the body.
//           bleed: edge to edge under a toolbar or pane header, square, with a hairline below; title and body run on as one
//           sentence ("Offline. 2 edits waiting. They merge when you reconnect."), as in the mini-vision screens.
//   action  a slot for one or two small kit Buttons (Retry, Compare, Create page / Not now).
//   onDismiss  shows an "x" IconButton; Escape with focus inside the banner dismisses it too. When focus is inside, it is
//           moved before the caller removes the banner: to `returnFocus()`, else the next focusable thing after the banner
//           (the previous one at the end of its scope), else the banner's parent, so it never falls to <body>.
//   attrs   merged, not overwritten: its class joins the kit's, its onKeyDown runs before Escape, its id, role and
//           aria-label apply when the props do not set them, and its ref is called with the root like `bannerRef`.
//
//   leaving a press on one of its buttons that takes it away lets it fade where it stood, and what was under it comes up into the
//           room (`useClosesUp`, unfold.ts), as a row that leaves a list does. One that goes by itself is simply gone.
//
// CSS in parts/banner.css (.mini-banner*); colours are the --{tone}-ink and --{tone}-wash tokens.
import type { ComponentChildren, JSX, Ref } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { IconButton, Icon } from "../components";
import type { IconName, IconOf } from "../icons";
import { useClosesUp } from "../unfold";
import "./banner.css";

export type BannerTone = "info" | "ok" | "warn" | "danger";
export type BannerLayout = "inline" | "bleed";
export type BannerRole = "status" | "alert" | "note";


const GLYPH: Record<Exclude<BannerTone, "danger">, IconName> = { info: "info", ok: "check", warn: "warn" };
const ROLE: Record<BannerTone, BannerRole> = { info: "status", ok: "status", warn: "status", danger: "alert" };
/** Said before the text to a screen reader. info and ok carry no word: their text says it. */
const TONE_WORD: Record<BannerTone, string> = { info: "", ok: "", warn: "Warning", danger: "Error" };
const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

function assignRef<T>(ref: Ref<T> | undefined, value: T | null) {
  if (typeof ref === "function") ref(value);
  else if (ref) ref.current = value;
}

/** Where focus goes when the banner it is in goes away: the next focusable thing after it, else the one before it
 *  (both within the dialog it sits in, if any), else its parent, made focusable from script only. */
function focusAfter(el: HTMLElement): HTMLElement | null {
  const scope = el.parentElement?.closest<HTMLElement>('dialog,[role="dialog"],[role="alertdialog"]') ?? el.ownerDocument;
  const all = [...scope.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((x) => !el.contains(x) && !x.closest("[hidden],[inert]"));
  const next = all.find((x) => el.compareDocumentPosition(x) & Node.DOCUMENT_POSITION_FOLLOWING);
  const prev = all.filter((x) => el.compareDocumentPosition(x) & Node.DOCUMENT_POSITION_PRECEDING).pop();
  const hit = next ?? prev;
  if (hit) return hit;
  const host = el.parentElement;
  if (host && !host.hasAttribute("tabindex")) host.tabIndex = -1;
  return host;
}

export interface BannerProps<N extends string = string> {
  tone?: BannerTone;
  /** A short bold lead ("Two versions disagree."). */
  title?: ComponentChildren;
  /** The explanation: a sentence, or a list. */
  children?: ComponentChildren;
  /** One or two small kit Buttons. */
  action?: ComponentChildren;
  /** Shows a dismiss button (and Escape inside the banner) that calls this. The caller removes the banner. */
  onDismiss?: () => void;
  /** Where focus goes on dismiss when it was inside the banner. Defaults to the next focusable thing after the banner. */
  returnFocus?: () => HTMLElement | null | undefined;
  /** The dismiss button's accessible name. */
  dismissLabel?: string;
  layout?: BannerLayout;
  /** Replaces the tone's glyph (clock for "Pausing", lock for "Mini is locked", cloudoff for offline). */
  icon?: IconOf<N>;
  /** Overrides the politeness the tone picks; "note" for a banner that is static page content (no live region). */
  role?: BannerRole;
  /** The word a screen reader hears before the text; "" for none. Defaults to Warning / Error for warn / danger. */
  toneLabel?: string;
  id?: string;
  /** Added after the kit's own classes. */
  class?: string;
  /** An accessible name for the banner (it becomes a named group), when the title alone does not say what it is about. */
  label?: string;
  /** The root element. */
  bannerRef?: Ref<HTMLDivElement>;
  /** Extra attributes for the root (data-* hooks for tests and the region map, tabIndex); merged, see the header. */
  attrs?: JSX.HTMLAttributes<HTMLDivElement> & Record<string, unknown>;
}

export function Banner<N extends string>({ tone = "info", title, children, action, onDismiss, returnFocus, dismissLabel = "Dismiss", layout = "inline", icon, role, toneLabel, id, class: cls, label, bannerRef, attrs }: BannerProps<N>) {
  const { class: extraClass, onKeyDown: userKeyDown, id: attrId, role: attrRole, "aria-label": attrLabel, ref: attrRef, ...rest } = (attrs ?? {}) as Record<string, unknown>;
  const root = useRef<HTMLDivElement | null>(null);
  const kind = role ?? ROLE[tone];
  const live = kind !== "note";
  // A live banner mounts its region empty and fills it after the first paint (see the header).
  const [filled, setFilled] = useState(!live);
  useEffect(() => { if (!filled) setFilled(true); }, []);
  const closing = useClosesUp(root);
  const word = toneLabel ?? TONE_WORD[tone];
  const name = label ?? (attrLabel as string | undefined);

  const dismiss = () => {
    const el = root.current;
    closing();
    if (el?.contains(el.ownerDocument.activeElement)) (returnFocus?.() ?? focusAfter(el))?.focus();
    onDismiss?.();
  };
  const onKeyDown = (e: KeyboardEvent) => {
    (userKeyDown as ((e: KeyboardEvent) => void) | undefined)?.(e);
    if (!onDismiss || e.key !== "Escape" || e.defaultPrevented) return;
    e.preventDefault();
    e.stopPropagation();
    dismiss();
  };
  return (
    <div {...rest} ref={(node) => { root.current = node; assignRef(bannerRef, node); assignRef(attrRef as Ref<HTMLDivElement> | undefined, node); }}
      id={id ?? (attrId as string | undefined)} class={["mini-banner", cls, extraClass as string | undefined].filter(Boolean).join(" ")}
      role={kind === "note" ? "note" : (attrRole as JSX.AriaRole | undefined) ?? (name ? "group" : undefined)} aria-label={name}
      data-tone={tone} data-layout={layout} data-controls={action || onDismiss ? "" : undefined} onKeyDown={onKeyDown} onClickCapture={closing}>
      <span class="mini-banner-glyph">
        {icon ? <Icon name={icon} size={14} /> : tone !== "danger" ? <Icon name={GLYPH[tone]} size={14} />
          : <Icon name="danger" size={14} />}
      </span>
      <div class="mini-banner-text" aria-live={live ? (kind === "alert" ? "assertive" : "polite") : undefined} aria-atomic={live ? "true" : undefined}>
        {filled && word && <span class="sr-only">{word}: </span>}
        {filled && title != null && title !== false && <strong class="mini-banner-title">{title}</strong>}
        {filled && children != null && children !== false && <div class="mini-banner-body">{children}</div>}
      </div>
      {action && <div class="mini-banner-actions">{action}</div>}
      {onDismiss && <span class="mini-banner-dismiss"><IconButton icon="x" label={dismissLabel} size={12} onClick={dismiss} /></span>}
    </div>
  );
}
