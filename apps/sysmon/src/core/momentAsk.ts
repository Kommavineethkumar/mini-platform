// A press on a notice about a limit opens Diagnostics at that moment of "Over time". View params only, and only a time and one of
// the three figures.
import type { Metric } from "../timeline/read";

export interface MomentAsk { what: Metric; at: number }

/** A fresh object for each hand-off that asks for it (so asking again shows it again), or null. */
export function momentAskFrom(params: unknown): MomentAsk | null {
  const p = params as { show?: unknown; what?: unknown; at?: unknown } | null | undefined, at = Number(p?.at);
  return p?.show === "moment" && (p.what === "mem" || p.what === "cpu" || p.what === "disk") && Number.isFinite(at) && at > 0 ? { what: p.what, at } : null;
}
