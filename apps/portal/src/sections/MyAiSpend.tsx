import { Card } from "@mini/kit";
import * as api from "../portal";
import { useResource } from "../kitx";
import { formatUsd, utilization } from "../gateway";

/** A spend bar. `level` "none" draws an empty full-width track (no limit). */
export function Meter({ pct, level, label }: { pct: number; level: string; label: string }) {
  // No limit, nothing to fill: a full bar would read as a budget all spent.
  if (level === "none") return <div class="portal-meter" data-level={level} aria-hidden="true" />;
  return <div class="portal-meter" data-level={level} role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}><span style={{ width: `${pct}%` }} /></div>;
}

/** Who can see a member's own spend, said the way the portal enforces it (members see only their own requests). */
export const MY_SPEND_PRIVACY = "Other members don't see your spend. Owners and admins see each member's monthly total.";

/**
 * A member's own AI spend (PTL-35), from the Gateway view every member can already read: what they spent through the
 * organisation's gateway today against their daily allowance. Shows nothing when the gateway is off or cannot be read.
 * The portal reports a member's own spend per day, not per month, so this says "today".
 */
export function MyAiSpend({ org }: { org: string }) {
  const res = useResource(() => api.gateway(org).catch(() => null), [org], false, ["policy"]);
  const view = res.data;
  if (!view?.gateway.enabled) return null;
  const limit = view.gateway.perMemberDailyMicros;
  const today = utilization(view.usage.myTodayMicros, limit);
  return (
    <section aria-label="My AI spend"><Card style={{ display: "flex", flexDirection: "column", gap: "var(--sp-2)" }}>
      <span class="cap">My AI spend today</span>
      <div style={{ display: "flex", alignItems: "baseline", gap: "var(--sp-15)" }}>
        <span style={{ fontSize: "var(--fs-lead)", fontWeight: "var(--fw-semibold)", fontVariantNumeric: "tabular-nums" }}>{formatUsd(view.usage.myTodayMicros)}</span>
        <span class="muted" style={{ fontSize: "var(--fs-sm)" }}>{limit > 0 ? `of ${formatUsd(limit)} a day` : "no daily limit"}</span>
      </div>
      <Meter pct={today.pct} level={today.level} label={`Your daily allowance used: ${limit > 0 ? `${today.pct}%` : "no limit"}`} />
      <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>{MY_SPEND_PRIVACY}</div>
    </Card></section>
  );
}
