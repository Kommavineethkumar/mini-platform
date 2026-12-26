// The vibe check where somebody shares an app or lets one in (docs/design/builder-styles.md). The Portal says what a place asks for
// and holds a share until it has it; this only asks, and has the app read (`POST /api/v1/vibe/check`). No DOM here.
import type { VibeResult, VibeRule } from "@mini/types/vibe";
import { readVibe } from "@mini/types/vibe";
import { api } from "../../api/client";
import type { SharedPackage, SharePlace } from "./shareModel";

/** What a place asks for before an app is shared there. */
export interface PlaceAsks { check: VibeRule; /** The person can clear an app there. */ decides: boolean }
const OFF: PlaceAsks = { check: { mode: "off" }, decides: false };
const MODES = ["off", "maker", "admin", "bot"] as const;

/** Nothing is asked by a Portal from before the vibe check, or by one that can't say. It holds the share by itself then. */
export async function placeAsks(place: SharePlace): Promise<PlaceAsks> {
  const r = await api.portal<{ check?: { mode?: unknown; bot?: unknown; botName?: unknown; whenClear?: unknown; mustPass?: unknown }; decides?: unknown }>(place.account, "GET", `vibe?scopeKind=${place.kind}&scopeId=${encodeURIComponent(place.id)}`).catch(() => undefined);
  const mode = MODES.find((m) => m === r?.check?.mode);
  if (!mode || mode === "off") return OFF;
  return { check: { mode, ...(typeof r?.check?.botName === "string" && r.check.botName ? { botName: r.check.botName } : {}), ...(r?.check?.whenClear === "publish" ? { whenClear: "publish" as const } : {}), ...(r?.check?.mustPass === true ? { mustPass: true as const } : {}) }, decides: r?.decides === true };
}

/** Whether the person's own look at the check is what the place waits for. Elsewhere somebody else looks too. */
export const myWord = (asks: PlaceAsks): boolean => asks.check.mode === "maker" || (asks.check.mode !== "off" && asks.decides);

/** Has the package in hand read against the style of the place. */
export async function checkPackage(pkg: Pick<SharedPackage, "base64">, place: SharePlace): Promise<VibeResult> {
  const r = await api.vibeCheck({ account: place.account, scope: { kind: place.kind, id: place.id }, pkg: pkg.base64 });
  return readVibe(r?.result) ?? NOTHING;
}
const NOTHING: VibeResult = { verdict: "unchecked", style: { id: "", name: "" }, items: [], reason: "The check gave no answer." };

/** Has an app that waits read here, and keeps the answer beside the request, where the other admins see it too. */
export async function checkWaiting(account: string, l: { id: string; packageId: string; version: string; scopeKind: string; scopeId?: string | null }): Promise<unknown> {
  const r = await api.vibeCheck({ account, scope: { kind: l.scopeKind, id: l.scopeId ?? "" }, listing: { packageId: l.packageId, version: l.version } });
  const said = await api.portal<{ listing?: { vibe?: unknown } }>(account, "POST", `listings/${encodeURIComponent(l.id)}/vibe`, { as: "admin", sha256: r.sha256, result: r.result });
  return said?.listing?.vibe;
}

/** Who looks at the app before anyone gets it, for somebody whose own word is not enough. */
export const whoLooks = (asks: PlaceAsks, place: Pick<SharePlace, "workspaceName">): string =>
  asks.check.mode === "bot"
    ? `${asks.check.botName || "A bot"} checks how it looks and reads first${asks.check.whenClear === "publish" ? ", and shares it when that is clear" : `, and an admin of ${place.workspaceName} says yes`}.${asks.check.mustPass ? " What does not pass comes back to you." : ""}`
    : `An admin of ${place.workspaceName} checks how it looks and reads before anyone gets it.`;
