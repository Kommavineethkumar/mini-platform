// What an installed app may use now, for the Access table on its page: one row for each access the installed version asks for
// that needs a yes, allowed or not, so what was declined in a review or revoked later stays in sight with Allow beside it.
// The answer is worked out as the host's grant check does (crates/mini-host/src/dispatch.rs `grant_constraints`): the newest
// live decision for this install, else a yes the person gave on a request. Pure: it reads, and changes nothing.
import type { Grant, Manifest, Scope } from "@mini/types";
import { CONSENT_ID } from "@mini/types/topbarActivities";
import { AUTO_GRANTED } from "../common/touchMap";

export interface AccessRow {
  /** The capability's id. */
  id: string;
  allowed: boolean;
  /** The decision that counts now; absent once it was revoked, or when it ended. */
  grant?: Grant;
  /** Every yes the app holds for it now: what Revoke takes back. */
  held: Grant[];
  /** The installed version asks for it, so it can be allowed from here. */
  asked: boolean;
}

export interface AccessApp { manifest: Pick<Manifest, "capabilities"> & { topbar?: unknown }; scope?: Scope; grants: readonly Grant[]; firstParty?: boolean }

const sameScope = (a: Scope | undefined, b: Scope | undefined): boolean => !a || !b || (a.kind === b.kind && (a.id ?? "") === (b.id ?? ""));

/** An app from outside Mini that shows alerts by itself asks for that in its review too (AK18), though it is no capability. */
const asksForAlerts = (a: AccessApp): boolean => {
  const activities = (a.manifest.topbar as { activities?: { triggers?: unknown[] }[] } | undefined)?.activities;
  return a.firstParty === false && Array.isArray(activities) && activities.some((x) => Array.isArray(x?.triggers) && x.triggers.length > 0);
};

export function accessRows(a: AccessApp, now = Date.now()): AccessRow[] {
  const asked = [...new Set(a.manifest.capabilities.map((c) => c.id as string).filter((id) => !AUTO_GRANTED.has(id)))];
  if (asksForAlerts(a)) asked.push(CONSENT_ID);
  const left = [...new Set(a.grants.map((g) => g.capability as string))].filter((id) => !asked.includes(id));
  const rows = [...asked, ...left].map((id): AccessRow => {
    const live = a.grants.filter((g) => g.capability === id && !(g.expiresAt && g.expiresAt <= now)
      && (sameScope(g.scope, a.scope) || (g.scope?.kind === "user" && g.grantedBy === "request")));
    const newest = [...live].sort((x, y) => (y.createdAt ?? 0) - (x.createdAt ?? 0));
    const grant = newest.find((g) => sameScope(g.scope, a.scope)) ?? newest[0];
    return { id, allowed: grant !== undefined && grant.decision !== "deny", grant, held: live.filter((g) => g.decision !== "deny"), asked: asked.includes(id) };
  });
  // Something the installed version no longer asks for is only worth a row while there is a yes to take back.
  return rows.filter((r) => r.asked || r.held.length > 0);
}
