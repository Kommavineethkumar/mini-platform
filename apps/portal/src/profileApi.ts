// Calls for profiles (docs/PORTAL_API.md, "Profiles"). `null` is a Portal that does not have them.
import { mini, toPortalError } from "./host";
import { orMissing } from "./portal";
import { normProfile, type Profile, type ProfileFields } from "./profile";

const enc = encodeURIComponent;

async function req(account: string, method: string, path: string, body?: unknown): Promise<Record<string, unknown> | null> {
  try { return (await mini.portal.request<Record<string, unknown>>(account, method, path, body)) ?? null; } catch (e) { throw toPortalError(e); }
}

/** Everybody who says something, without their `about`. A guest gets their own. */
export async function profiles(account: string, org: string): Promise<ReadonlyMap<string, Profile> | null> {
  const out = new Map<string, Profile>();
  let cursor = "";
  // One page is five hundred people; the bound only stops a Portal that never ends the list.
  for (let page = 0; page < 40; page++) {
    const r = await orMissing(req(account, "GET", `/orgs/${enc(org)}/profiles${cursor ? `?cursor=${enc(cursor)}` : ""}`));
    if (!r) return page ? out : null;
    for (const raw of Array.isArray(r.profiles) ? r.profiles : []) { const p = normProfile(raw); if (p) out.set(p.userId, p); }
    cursor = typeof r.nextCursor === "string" ? r.nextCursor : "";
    if (!cursor) break;
  }
  return out;
}

export const profile = async (account: string, org: string, user: string): Promise<Profile | null> =>
  normProfile((await orMissing(req(account, "GET", `/orgs/${enc(org)}/profiles/${enc(user)}`)))?.profile);

export const fieldsOf = (p: Profile): ProfileFields => ({ about: p.about, help: p.help, languages: p.languages, zone: p.zone, hours: p.hours });
/** The reader's own, whole. `from`: the `updatedAt` it was written from; the Portal refuses when it has changed since. */
export async function saveProfile(account: string, org: string, d: ProfileFields, from: number): Promise<Profile> {
  const p = normProfile((await req(account, "PUT", `/orgs/${enc(org)}/profile`, { ...d, from }))?.profile);
  if (!p) throw toPortalError({ code: "internal", message: "The Portal did not confirm your profile. Open it again to see what was kept." });
  return p;
}
