import type { ComponentChildren, JSX } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { AppIcon, Banner, Button, ConnectionPill, Icon, Spinner, ago, useBump, useExit, useFocusScope } from "@mini/kit";
import type { ConnState, Via } from "../client";
import type { RemoteAppDescriptor } from "../protocol";
import { connExplain, iconDataUrl, pillState } from "../model";
import type { Feedback } from "./state";

/** An app's icon: its inline SVG as an image (never as markup), else its icon URL inside Mini, else a kit icon. */
export function AppGlyph({ app, size = 16, via }: { app: Pick<RemoteAppDescriptor, "iconSvg" | "iconUrl" | "name"> | null | undefined; size?: number; via?: Via }) {
  const src = iconDataUrl(app?.iconSvg);
  const mono = !!app?.iconSvg && app.iconSvg.includes("currentColor") && !/Gradient/i.test(app.iconSvg);
  if (src) return <img class="app-glyph" data-mono={mono ? "true" : undefined} src={src} width={size} height={size} alt="" aria-hidden="true" draggable={false} />;
  if (app?.iconUrl && via === "mini" && /^(https?:)?\/\//.test(app.iconUrl)) return <AppIcon src={app.iconUrl} size={size} fallback="box" />;
  return <Icon name="box" size={size} />;
}

/** Spinner while running, a check after, a warning on failure, else the given icon. */
export function FeedbackIcon({ state, icon, size = 14 }: { state?: Feedback; icon?: string; size?: number }) {
  if (state === "run") return <Spinner size={size - 3} color="currentColor" />;
  if (state === "ok") return <span class="fb-ok"><Icon name="check" size={size} /></span>;
  if (state === "err") return <span class="fb-err"><Icon name="warn" size={size} /></span>;
  return icon ? <Icon name={icon} size={size} /> : null;
}

/**
 * The same for a button that has words and no picture. The spinner and the tick stand over the words, which keep their room, so the
 * button does not grow under the pointer and push the ones beside it. The words stay the button's name.
 */
export function FeedbackOver({ state }: { state?: Feedback }) {
  return state ? <span class="fb-over" aria-hidden="true"><FeedbackIcon state={state} /></span> : null;
}

/** How many wait for the person: it pops once when that changes, so the eye finds it. */
export function Pops({ n, class: cls = "num" }: { n: number; class?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  useBump(ref, n);
  return <span ref={ref} class={cls}>{n}</span>;
}

const whereLabel = (via: Via) => (via === "relay" ? "Relay" : via === "direct" ? "Direct" : "Mini");

/** The connection, always one glyph, one word and one colour (the kit's pill); on a live link the way it is connected is named beside it. */
export function ConnPill({ via, conn }: { via: Via; conn: ConnState }) {
  return (
    <span class="conn-wrap">
      <ConnectionPill state={pillState(conn)} label={whereLabel(via)} />
      {conn === "live" && <span class="conn-via muted" aria-hidden="true">{whereLabel(via)}</span>}
    </span>
  );
}

/** Under the bar while the link is not live: what is happening, what to do, and a Retry once it has failed. */
export function ConnBanner({ conn, detail, onRetry }: { conn: ConnState; detail?: string; onRetry: () => void }) {
  const say = connExplain(conn, detail);
  if (!say) return null;
  return (
    <Banner layout="bleed" role="status" tone={conn === "offline" ? "danger" : conn === "live" ? "info" : "warn"} title={`${say.title}.`}
      action={conn === "offline" ? <Button size="sm" icon="refresh" onClick={onRetry}>Retry</Button> : undefined}>
      {say.message}
    </Banner>
  );
}

/** A re-render every `ms` while `on` (countdowns, expiry timers). */
export function useNow(on: boolean, ms = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!on) return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [on, ms]);
  return now;
}

/** A panel anchored under (or, in the strip, replacing) the bar. Escape and an outside press close it. */
export function Panel({ label, onClose, children, class: cls = "" }: { label: string; onClose: () => void; children?: ComponentChildren; class?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useExit(ref);
  // Tab goes round in it: past its end it went on behind the panel, which stayed open over the page.
  useFocusScope(ref, { trap: true, autofocus: false, restore: false });
  // A layout effect: the keys are handled from the moment the panel is on screen (a passive effect runs a frame later, and a quick Escape would be lost).
  useLayoutEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } };
    const down = (e: MouseEvent) => {
      const el = ref.current;
      const t = e.target as Node | null;
      if (el && t && !el.contains(t) && !(t as HTMLElement).closest?.("[data-panel-toggle]")) onClose();
    };
    document.addEventListener("keydown", key);
    document.addEventListener("mousedown", down);
    const back = document.activeElement as HTMLElement | null, box = ref.current;
    const first = box?.querySelector<HTMLElement>("button, input, select, textarea");
    first?.focus({ preventScroll: true });
    // Closed while focus was inside it: focus goes back to the control that opened it.
    return () => { const now = document.activeElement; if (back?.isConnected && document.hasFocus() && (!now || now === document.body || box?.contains(now))) back.focus({ preventScroll: true });
      document.removeEventListener("keydown", key); document.removeEventListener("mousedown", down); };
  }, [onClose]);
  useHoldFocus(ref);
  return <div ref={ref} class={`panel ${cls}`} role="dialog" aria-label={label} tabIndex={-1}>{children}</div>;
}

/** Nothing on this page has the keyboard, though the page itself does. */
export const focusFree = (): boolean => { const at = document.activeElement; return document.hasFocus() && (!at || at === document.body); };

/**
 * A control that went with its own press (a request that was answered) hands the keyboard to the section it was in, else to
 * `box`, so Tab goes on from there. Never to the next request's button, which a held Enter would answer too. `box` is there
 * from the first render, and the component that calls this draws again when what it holds changes.
 */
export function useHoldFocus(box: { readonly current: HTMLElement | null }) {
  const was = useRef<{ el: Element; section: HTMLElement | null } | null>(null);
  useLayoutEffect(() => {
    const el = box.current;
    const note = (at: EventTarget | null) => { if (at instanceof Element) was.current = { el: at, section: at.closest<HTMLElement>("section") }; };
    const on = (e: FocusEvent) => note(e.target);
    if (el?.contains(document.activeElement)) note(document.activeElement);
    el?.addEventListener("focusin", on);
    return () => el?.removeEventListener("focusin", on);
  }, []);
  useLayoutEffect(() => {
    const at = was.current;
    if (!at || at.el.isConnected || !focusFree()) return;
    was.current = null;
    const to = at.section?.isConnected ? at.section : box.current;
    if (to && !to.hasAttribute("tabindex")) to.tabIndex = -1;
    to?.focus({ preventScroll: true });
  });
}

/** Arrow keys, Home and End move focus between the buttons of a horizontal strip. */
export function stripKeys(e: JSX.TargetedKeyboardEvent<HTMLElement>) {
  if (!["ArrowRight", "ArrowLeft", "Home", "End"].includes(e.key) || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.isComposing) return;
  // In a field (an answer typed in the strip) they move the caret.
  if ((e.target as Element).closest("input, textarea, select")) return;
  const items = [...e.currentTarget.querySelectorAll<HTMLElement>("button:not([disabled])")];
  if (!items.length) return;
  const i = items.indexOf(document.activeElement as HTMLElement);
  const next = e.key === "Home" ? 0 : e.key === "End" ? items.length - 1 : e.key === "ArrowRight" ? Math.min(items.length - 1, i + 1) : Math.max(0, i - 1);
  e.preventDefault();
  items[next]?.focus();
  items[next]?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
}

/** A word the computer sends as a code ("running", "high") at the start of a line or a badge: "Running", "High". */
export const sentence = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** `ago` in the middle of a line: "seen just now". */
export const agoWithin = (at: number) => ago(at).replace(/^Just/, "just");

export const riskKind = (r: string) => (r === "high" ? "danger" : r === "medium" ? "warn" : "neutral") as "danger" | "warn" | "neutral";
