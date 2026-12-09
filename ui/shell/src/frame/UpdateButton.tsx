// The update icon (AK23): beside an app's sidebar entry, launcher tile and Library card. Click updates the app (a review opens when
// the new version asks for more permission). Hover and keyboard focus show the tip; a failed try shows an error chip.
import { useState } from "preact/hooks";
import { Icon } from "@mini/kit";
import { updateFailures, updateOffers, updatingApps, startUpdate, UPDATE_TIP } from "../state/updates";
import { errorChip, iconState, REVIEW_TIP, showsUpdate, updateLabel, type UpdateOffer } from "../state/updatesModel";
import { labTouch } from "../state/labs";

export function UpdateButton({ appId, offer, class: cls = "", tabIndex }: { appId: string; offer?: UpdateOffer; class?: string; tabIndex?: number }) {
  const o = offer ?? updateOffers.value[appId];
  const [tip, setTip] = useState<{ x: number; y: number } | null>(null);
  if (!showsUpdate(o)) return null;
  const busy = updatingApps.value.has(appId);
  const failure = updateFailures.value[appId];
  const state = iconState(o, busy, failure);
  // With the What it can touch lab, an update that asks for more is marked Needs review (amber): its click opens the review.
  const needs = labTouch.value && state === "ready" && o.added.length > 0;
  const text = state === "error" ? errorChip(o, failure, o.error) : needs ? REVIEW_TIP : UPDATE_TIP;
  const show = (el: HTMLElement) => { const r = el.getBoundingClientRect(); setTip({ x: Math.max(8, Math.min(r.left + r.width / 2, window.innerWidth - 8)), y: r.bottom + 6 }); };
  return (
    <>
      <button type="button" class={`upd-btn ${cls}`} data-state={state} data-needs={needs ? "review" : undefined} data-app={appId} aria-label={state === "error" ? `${text} (${o.name}). Click to try again` : needs ? `${REVIEW_TIP}: ${o.name}` : updateLabel(o)} aria-busy={busy} disabled={busy} tabIndex={tabIndex}
        onClick={(e) => { e.stopPropagation(); void startUpdate(appId, o); }}
        onMouseEnter={(e) => show(e.currentTarget as HTMLElement)} onMouseLeave={() => setTip(null)}
        onFocus={(e) => show(e.currentTarget as HTMLElement)} onBlur={() => setTip(null)}>
        <Icon name={state === "error" ? "warn" : "update"} size={12} stroke={1.8} />
      </button>
      {tip && <span class="upd-tip" role="tooltip" data-state={state} style={{ left: tip.x, top: tip.y }}>{text}</span>}
    </>
  );
}
