import { type BackgroundModel, type CallKind, callUsd, type NoModelReason, resolveBackground } from "./background-model";
import { BgCapReached, type BgReservation, type BgWhy, releaseBackground, reserveBackground, settleBackground } from "./background-spend";
import type { AgentSettings } from "./settings";
import type { KvStore, ModelInfo, ProviderGroup } from "./types";

/** Where the person's confirmation is kept: `{ v: 1, model }`, the resolved `provider::model` shown to them with its price when they turned the switch on. Not under `rh:` (that retention must not silently turn a confirmed switch off). */
export const BG_CONSENT_KEY = "bg:consent";
/** The model a stored confirmation names, or `undefined` for anything else. */
export function confirmedModelOf(v: unknown): string | undefined {
  if (typeof v !== "object" || v === null) return undefined;
  const r = v as { v?: unknown; model?: unknown };
  return r.v === 1 && typeof r.model === "string" && r.model !== "" ? r.model : undefined;
}

export type SkipReason = "switch_off" | "cap_off" | "not_chosen" | "no_model" | "not_confirmed" | "cap_reached" | "storage";
export interface GateDeps {
  kv: KvStore;
  now: () => number;
  settings: Pick<AgentSettings, "runHealth" | "backgroundAi" | "backgroundModel" | "backgroundDailyBudgetUsd" | "modelPrices">;
  models: readonly ModelInfo[];
  providers?: readonly ProviderGroup[];
}
export type Prepared = { ok: true; model: BackgroundModel; usd: number; reservation: BgReservation } | { ok: false; skipped: SkipReason; detail?: NoModelReason | BgWhy };
type Granted = Extract<Prepared, { ok: true }>;

/**
 * Everything a background call needs before it may go out, in order: the switch, the cap, the stored model, the resolver,
 * the person's confirmation of that model, the hold. Never auto-picks, returns one model (a refusal is a skip, never a
 * fallback to another provider), and never throws.
 */
export async function prepareBackgroundCall(deps: GateDeps, o: { kind: CallKind; overCap?: boolean }): Promise<Prepared> {
  const s = deps.settings;
  if (!s.runHealth || !s.backgroundAi) return { ok: false, skipped: "switch_off" };
  if (!(s.backgroundDailyBudgetUsd > 0)) return { ok: false, skipped: "cap_off" };
  if (s.backgroundModel === "") return { ok: false, skipped: "not_chosen" };
  const r = resolveBackground({ setting: s.backgroundModel, models: deps.models, ...(deps.providers ? { providers: deps.providers } : {}), modelPrices: s.modelPrices });
  if (r.kind === "none") return { ok: false, skipped: "no_model", detail: r.reason };
  try {
    if (confirmedModelOf(await deps.kv.get<unknown>(BG_CONSENT_KEY)) !== r.model.key) return { ok: false, skipped: "not_confirmed" };
  } catch {
    return { ok: false, skipped: "storage", detail: "unreadable" };
  }
  const usd = callUsd(r.model, o.kind);
  try {
    const reservation = await reserveBackground(deps.kv, { usd, capUsd: s.backgroundDailyBudgetUsd, now: deps.now(), ...(o.overCap ? { overCap: true } : {}) });
    return { ok: true, model: r.model, usd, reservation };
  } catch (e) {
    const why = e instanceof BgCapReached ? e.why : "unreadable";
    return { ok: false, skipped: why === "cap" ? "cap_reached" : why === "off" ? "cap_off" : "storage", detail: why };
  }
}
/** After the call: the hold becomes spend (the whole hold when the actual is unknown). */
export const finishBackgroundCall = (deps: Pick<GateDeps, "kv">, p: Granted, actualUsd?: number): Promise<boolean> => settleBackground(deps.kv, p.reservation, actualUsd);
/** The call never went out: the hold is given back. */
export const abandonBackgroundCall = (deps: Pick<GateDeps, "kv">, p: Granted): Promise<boolean> => releaseBackground(deps.kv, p.reservation);
