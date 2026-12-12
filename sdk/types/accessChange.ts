// Told it lost access (What it can touch, labs; CONTRACT § 5, "Told when its access changes"). The hub's installed map says
// "Click a lit area to revoke it. It takes effect now; the app is told it lost access." Until now a revoke took effect on the
// host but the app heard nothing: its next call simply failed. When the person revokes a lit area (or puts one back) from
// the map, the shell now tells that app's open views: shell → app `command access.changed {lost, back}`, capability ids only.
// The SDK answers it by itself with `{told: true}` and fires `mini.on("access")`, so an app can stop or grey out what it no
// longer may do. An app on an older SDK answers `not_found`, and the shell then says nothing about telling it.
//
// Only words: nothing is granted, widened, revoked or put back by this message, and it carries no grant ids, limits or who
// else holds what. Shared by the SDK, which hears it, and the shell, which sends it.

/** Shell → app: what this app can no longer reach, and what it can reach again. */
export const ACCESS_CHANGED = "access.changed";

/** The most capability ids one message names on each side. */
export const ACCESS_MAX = 64;

export interface AccessChange {
  /** Capability ids the app can no longer reach (`net.fetch`, `host.fs`). */
  lost: string[];
  /** Capability ids it can reach again (a put-back). */
  back: string[];
}

export interface AccessAnswer { told: boolean }

/** A capability id: letters, digits and `_ - : .`, starting with a letter, at most 80 long. */
const CAP_ID = /^[A-Za-z][A-Za-z0-9_:.-]{0,79}$/;

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

function ids(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  for (const x of v) {
    if (typeof x !== "string" || !CAP_ID.test(x) || out.includes(x)) continue;
    out.push(x);
    if (out.length >= ACCESS_MAX) break;
  }
  return out;
}

/**
 * The change checked: well-formed ids once each, at most `ACCESS_MAX` a side. An id on both sides says nothing for sure, so
 * it is left out of both. Undefined when nothing is left.
 */
export function accessChange(lost: unknown, back: unknown): AccessChange | undefined {
  const l = ids(lost), b = ids(back);
  const both = new Set(l.filter((id) => b.includes(id)));
  const change = { lost: l.filter((id) => !both.has(id)), back: b.filter((id) => !both.has(id)) };
  return change.lost.length || change.back.length ? change : undefined;
}

/** The command's args as the app reads them. Undefined when they are not well formed or name nothing. */
export function parseAccessChange(v: unknown): AccessChange | undefined {
  return isObj(v) ? accessChange(v.lost, v.back) : undefined;
}

/** Anything but `told: true` reads as not told (an older SDK's `not_found`, a timeout, a closed view). */
export function parseAccessAnswer(v: unknown): AccessAnswer {
  return { told: isObj(v) && v.told === true };
}
