import type { ComponentChildren, JSX } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { AppIcon, Icon, Spinner } from "@mini/kit";
import type { ConnState, Via } from "../client";
import type { RemoteAppDescriptor } from "../protocol";
import { iconDataUrl } from "../model";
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

export function connLabel(via: Via, conn: ConnState): string {
  const where = via === "relay" ? "Relay" : via === "direct" ? "Direct" : "Mini";
  if (conn === "live") return `${where} · Live`;
  if (conn === "reconnecting") return "Reconnecting…";
  if (conn === "connecting") return "Connecting…";
  if (conn === "unpaired") return "Not paired";
  return "Offline";
}

export function ConnPill({ via, conn }: { via: Via; conn: ConnState }) {
  return (
    <span class={`conn conn-${conn}`} role="status" aria-live="polite">
      <span class="conn-dot" aria-hidden="true" />
      {connLabel(via, conn)}
    </span>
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
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } };
    const down = (e: MouseEvent) => {
      const el = ref.current;
      const t = e.target as Node | null;
      if (el && t && !el.contains(t) && !(t as HTMLElement).closest?.("[data-panel-toggle]")) onClose();
    };
    document.addEventListener("keydown", key);
    document.addEventListener("mousedown", down);
    const first = ref.current?.querySelector<HTMLElement>("button, input, select, textarea");
    first?.focus({ preventScroll: true });
    return () => { document.removeEventListener("keydown", key); document.removeEventListener("mousedown", down); };
  }, [onClose]);
  return <div ref={ref} class={`panel ${cls}`} role="dialog" aria-label={label}>{children}</div>;
}

/** Arrow keys, Home and End move focus between the buttons of a horizontal strip. */
export function stripKeys(e: JSX.TargetedKeyboardEvent<HTMLElement>) {
  if (!["ArrowRight", "ArrowLeft", "Home", "End"].includes(e.key)) return;
  const items = [...e.currentTarget.querySelectorAll<HTMLElement>("button:not([disabled])")];
  if (!items.length) return;
  const i = items.indexOf(document.activeElement as HTMLElement);
  const next = e.key === "Home" ? 0 : e.key === "End" ? items.length - 1 : e.key === "ArrowRight" ? Math.min(items.length - 1, i + 1) : Math.max(0, i - 1);
  e.preventDefault();
  items[next]?.focus();
  items[next]?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
}

export const riskKind = (r: string) => (r === "high" ? "danger" : r === "medium" ? "warn" : "neutral") as "danger" | "warn" | "neutral";
