// The update icon (AK23): beside an app's sidebar entry, launcher tile and Library card. Click updates the app (a review opens when
// the new version asks for more permission). Hover and keyboard focus show the tip; a failed try shows an error chip.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Icon, Portal } from "@mini/kit";
import { offerFor, updateFailureFor, updatingApps, startUpdate, UPDATE_TIP } from "../state/updates";
import { errorChip, iconState, REVIEW_TIP, showsUpdate, updateLabel, type UpdateOffer } from "../state/updatesModel";

/** Where the tip's centre goes so a tip `width` wide stays `pad` px inside a window `win` wide: over the button when
 *  there is room, otherwise as near to it as the window's edge allows (an icon in the sidebar's first column). */
export function tipCentre(centre: number, width: number, win: number, pad = 8): number {
  const half = width / 2;
  if (width + pad * 2 >= win) return win / 2;
  return Math.max(pad + half, Math.min(centre, win - pad - half));
}

/** Where the tip goes for the icon at `icon`: its centre and its top. Under the icon, or above it where the window ends first. */
export function tipPlace(icon: { left: number; top: number; width: number; height: number }, tip: { w: number; h: number }, win: { w: number; h: number }, gap = 6): { x: number; y: number } {
  const under = icon.top + icon.height + gap;
  return { x: tipCentre(icon.left + icon.width / 2, tip.w, win.w), y: under + tip.h + 8 > win.h ? Math.max(8, icon.top - gap - tip.h) : under };
}

/** The tip, drawn over the whole window (kit `Portal`): inside the launcher or a side bar that slides, its place would be counted from that panel, not from the window. */
function Tip({ icon, state, text, onGone }: { icon: HTMLElement; state: string; text: string; onGone: () => void }) {
  const ref = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const at = tipPlace(icon.getBoundingClientRect(), { w: el.offsetWidth, h: el.offsetHeight }, { w: window.innerWidth, h: window.innerHeight });
    el.style.left = `${at.x}px`;
    el.style.top = `${at.y}px`;
  });
  // The icon moves with its list, the tip does not: a scroll or a resize takes it away.
  useEffect(() => {
    window.addEventListener("scroll", onGone, true);
    window.addEventListener("resize", onGone);
    return () => { window.removeEventListener("scroll", onGone, true); window.removeEventListener("resize", onGone); };
  }, []);
  return <span ref={ref} class="upd-tip" role="tooltip" data-state={state}>{text}</span>;
}

export function UpdateButton({ appId, offer, class: cls = "", tabIndex, mayStart, quiet }: { appId: string; offer?: UpdateOffer; class?: string; tabIndex?: number; mayStart?: () => boolean; /** The place around it shows a failed try itself (UpdateStatus). */ quiet?: "failure" }) {
  const o = offerFor(appId, offer);
  const shown = showsUpdate(o);
  // The icon the pointer or the keyboard is on; none once it has gone, so a later update does not open a tip by itself.
  const [tip, setTip] = useState<HTMLElement | null>(null);
  useEffect(() => { if (!shown) setTip(null); }, [shown]);
  // Pressed from the keyboard: the icon lets go of the focus while it works. It gets it back after a failed try; once the
  // update is in, the app's own button beside it does.
  const busy = updatingApps.value.has(appId);
  const icon = useRef<HTMLButtonElement>(null);
  const beside = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (busy || !beside.current) return;
    const lost = !document.activeElement || document.activeElement === document.body;
    if (lost) (icon.current ?? beside.current).focus({ preventScroll: true });
    beside.current = null;
  }, [busy, shown]);
  if (!showsUpdate(o)) return null;
  const failure = updateFailureFor(appId, o);
  const state = iconState(o, busy, failure);
  // An update that asks for more is marked Needs review (amber, LIB-09): its click opens the review.
  const needs = state === "ready" && o.added.length > 0;
  const text = state === "error" ? errorChip(o, failure, o.error) : needs ? REVIEW_TIP : UPDATE_TIP;
  const press = (e: MouseEvent) => {
    e.stopPropagation();
    if (mayStart?.() === false) return;
    const el = e.currentTarget as HTMLElement;
    beside.current = e.detail === 0 && document.activeElement === el ? el.parentElement?.querySelector<HTMLElement>("button:not(.upd-btn)") ?? null : null;
    setTip(null); // a disabled button may never say that the pointer left it
    void startUpdate(appId, o, quiet ? { quiet } : {});
  };
  const show = (e: Event) => setTip(e.currentTarget as HTMLElement);
  return (
    <>
      <button ref={icon} type="button" class={`upd-btn ${cls}`} data-state={state} data-needs={needs ? "review" : undefined} data-app={appId} aria-label={state === "error" ? `${text} (${o.name}). Click to try again` : needs ? `${REVIEW_TIP}: ${o.name}` : updateLabel(o)} aria-busy={busy} disabled={busy} tabIndex={tabIndex}
        onClick={press}
        onMouseEnter={show} onMouseLeave={() => setTip(null)}
        onFocus={show} onBlur={() => setTip(null)}>
        <Icon name={state === "error" ? "warn" : "update"} size={12} stroke={1.8} />
      </button>
      {tip && <Portal><Tip icon={tip} state={state} text={text} onGone={() => setTip(null)} /></Portal>}
    </>
  );
}
