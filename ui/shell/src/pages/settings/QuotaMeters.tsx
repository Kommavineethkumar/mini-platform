// The account quota of one agent provider as meters: a bar, the numbers as text, and a countdown to each reset.
import type { JSX } from "preact";
import { ProgressLine } from "@mini/kit";
import type { AcpRegistration } from "../../api/client";
import { useNow } from "../common/hooks";
import { ageText, meterView, quotaReading, type QuotaTone } from "./quotaMeter";

const TONE_COLOR: Record<QuotaTone, string> = { ok: "var(--ok)", warn: "var(--warn)", danger: "var(--danger)" };
const NOTE: JSX.CSSProperties = { fontSize: "var(--fs-sm)", color: "var(--muted)" };

/** Draws nothing when the registration has no reading. `refreshing`: a check of this registration is in flight. */
export function QuotaMeters({ row, refreshing }: { row: AcpRegistration; refreshing: boolean }) {
  // The countdowns and the reading's age move on their own, without a host call.
  const now = useNow(30_000);
  const reading = quotaReading(row, now);
  if (!reading) return null;
  const failed = !!row.checkError && row.checkError.at > reading.at;
  return <div role="group" aria-label={`${row.name} quota`} data-quota={row.id}
    style={{ display: "grid", gap: "var(--sp-2)", margin: "0 0 var(--sp-3)" }}>
    {reading.windows.map((window, index) => {
      const view = meterView(window, now);
      const used = Math.round(view.usedPercent);
      const reset = view.resetPassed ? (refreshing ? "reset passed, refreshing…" : "reset passed") : view.countdown;
      const detail = [reset, view.pace === "ahead" && "ahead of even pace"].filter(Boolean).join(" · ");
      return <div key={index} data-quota-window style={{ display: "grid", gap: "var(--sp-1)" }}>
        <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", gap: "var(--sp-2)", fontSize: "var(--fs-sm)" }}>
          <span>{view.label}</span>
          <span>{used}% used · {100 - used}% left</span>
        </div>
        <ProgressLine value={view.usedPercent / 100} color={TONE_COLOR[view.tone]} label={`${view.label} used`} />
        {detail && <div style={NOTE}>{detail}</div>}
      </div>;
    })}
    <div style={NOTE}>Read {ageText(reading.at, now)}{reading.stale && " · may be out of date"}{failed && " · last refresh failed"}</div>
  </div>;
}
