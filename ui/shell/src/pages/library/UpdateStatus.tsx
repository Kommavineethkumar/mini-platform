// LIB-08: what an update is doing, in words on the Library card and the Updates row (portal.html, flow LIB-08). The update
// icon still carries the click and its tip; this line adds what the icon alone cannot say: "Updating Terminal Buddy to
// 1.0.0…" while it runs, a visible "Update failed · Retry" with "You are still on 0.9.2." after a failed try, and an
// "Updated" mark for a while after it worked. Retry is the same one-click update as the icon.
import { Badge } from "@mini/kit";
import { recentUpdates, startUpdate, updateFailureFor, updateOffers, updatingApps } from "../../state/updates";
import { updateStatus, type UpdateOffer } from "../../state/updatesModel";

export function UpdateStatus({ appId, name, offer, now = Date.now(), mayStart }: { appId: string; name: string; offer?: UpdateOffer; now?: number; mayStart?: () => boolean }) {
  const o = offer ?? updateOffers.value[appId];
  const busy = updatingApps.value.has(appId);
  const v = updateStatus({ name, offer: o, busy, failure: updateFailureFor(appId, o), recent: recentUpdates.value[appId], now });
  if (!v) return null;
  if (v.state === "busy") {
    return <div class="upd-status" data-state="busy" data-testid="update-status" role="status"><span class="muted">{v.text}</span></div>;
  }
  if (v.state === "failed") {
    return (
      <div class="upd-status" data-state="failed" data-testid="update-status">
        <button type="button" class="upd-retry" aria-label={`Retry updating ${name}`} disabled={busy}
          onClick={(e) => { e.stopPropagation(); if (o && mayStart?.() !== false) void startUpdate(appId, o, { quiet: "failure" }); }}>{v.pill}</button>
        <span class="upd-still" role="status">{[v.why, v.still].filter(Boolean).join(" ")}</span>
      </div>
    );
  }
  return (
    <div class="upd-status" data-state="updated" data-testid="update-status" role="status">
      <Badge kind="ok">{v.badge}</Badge><span class="muted num">{v.text}</span>
    </div>
  );
}
