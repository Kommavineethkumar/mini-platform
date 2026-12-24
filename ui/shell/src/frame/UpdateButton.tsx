// The update icon (AK23): beside an app's sidebar entry, launcher tile and Library card. Click updates the app (a review opens when
// the new version asks for more permission). Hover and keyboard focus show the tip; a failed try shows an error chip.
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Icon } from "@mini/kit";
import { updateFailureFor, updateOffers, updatingApps, startUpdate, UPDATE_TIP } from "../state/updates";
import { errorChip, iconState, REVIEW_TIP, showsUpdate, updateLabel, type UpdateOffer } from "../state/updatesModel";

/** Where the tip's centre goes so a tip `width` wide stays `pad` px inside a window `win` wide: over the button when
 *  there is room, otherwise as near to it as the window's edge allows (an icon in the sidebar's first column). */
export function tipCentre(centre: number, width: number, win: number, pad = 8): number {
  const half = width / 2;
  if (width + pad * 2 >= win) return win / 2;
  return Math.max(pad + half, Math.min(centre, win - pad - half));
}

export function UpdateButton({ appId, offer, class: cls = "", tabIndex, mayStart, quiet }: { appId: string; offer?: UpdateOffer; class?: string; tabIndex?: number; mayStart?: () => boolean; /** The place around it shows a failed try itself (UpdateStatus). */ quiet?: "failure" }) {
  const o = offer ?? updateOffers.value[appId];
  const [tip, setTip] = useState<{ x: number; y: number } | null>(null);
  // The tip is centred on the button, then moved in from the window's edge once its width is known.
  const tipRef = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const el = tipRef.current;
    if (el && tip) el.style.left = `${tipCentre(tip.x, el.offsetWidth, window.innerWidth)}px`;
  });
  if (!showsUpdate(o)) return null;
  const busy = updatingApps.value.has(appId);
  const failure = updateFailureFor(appId, o);
  const state = iconState(o, busy, failure);
  // An update that asks for more is marked Needs review (amber, LIB-09): its click opens the review.
  const needs = state === "ready" && o.added.length > 0;
  const text = state === "error" ? errorChip(o, failure, o.error) : needs ? REVIEW_TIP : UPDATE_TIP;
  const show = (el: HTMLElement) => { const r = el.getBoundingClientRect(); setTip({ x: Math.max(8, Math.min(r.left + r.width / 2, window.innerWidth - 8)), y: r.bottom + 6 }); };
  return (
    <>
      <button type="button" class={`upd-btn ${cls}`} data-state={state} data-needs={needs ? "review" : undefined} data-app={appId} aria-label={state === "error" ? `${text} (${o.name}). Click to try again` : needs ? `${REVIEW_TIP}: ${o.name}` : updateLabel(o)} aria-busy={busy} disabled={busy} tabIndex={tabIndex}
        onClick={(e) => { e.stopPropagation(); if (mayStart?.() !== false) void startUpdate(appId, o, quiet ? { quiet } : {}); }}
        onMouseEnter={(e) => show(e.currentTarget as HTMLElement)} onMouseLeave={() => setTip(null)}
        onFocus={(e) => show(e.currentTarget as HTMLElement)} onBlur={() => setTip(null)}>
        <Icon name={state === "error" ? "warn" : "update"} size={12} stroke={1.8} />
      </button>
      {tip && <span ref={tipRef} class="upd-tip" role="tooltip" data-state={state} style={{ left: tip.x, top: tip.y }}>{text}</span>}
    </>
  );
}
