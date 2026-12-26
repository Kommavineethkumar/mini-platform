// Calls for thanks (docs/PORTAL_API.md, "Thanks"). `null` is a Portal that does not have them.
import { mini, toPortalError } from "./host";
import { orMissing } from "./portal";
import { parseThanks, type Thanked, type ThanksInput } from "./thanks";

const enc = encodeURIComponent;
async function req(account: string, method: string, path: string, body?: unknown): Promise<Record<string, unknown> | null> {
  try { return (await mini.portal.request<Record<string, unknown>>(account, method, path, body)) ?? null; } catch (e) { throw toPortalError(e); }
}
const at = (org: string, id?: string) => `/orgs/${enc(org)}/thanks${id ? `/${enc(id)}` : ""}`;
const one = (r: Record<string, unknown> | null): Thanked => {
  const t = parseThanks(r?.thanks);
  if (!t) throw toPortalError({ code: "internal", message: "The Portal did not confirm that. Open Thanks to see what is there." });
  return t;
};

export interface ThanksPage { rows: Thanked[]; more: boolean; canGive: boolean }
export interface ThanksFilter { /** Only those that thank this person. */ user?: string; workspace?: string }
export async function thanks(account: string, org: string, q: ThanksFilter & { before?: string; limit?: number }): Promise<ThanksPage | null> {
  const ask = Object.entries(q).flatMap(([k, v]) => (v ? [`${k}=${enc(String(v))}`] : [])).join("&");
  const r = await orMissing(req(account, "GET", `${at(org)}${ask ? `?${ask}` : ""}`));
  return r ? { rows: (Array.isArray(r.thanks) ? r.thanks : []).flatMap((x) => parseThanks(x) ?? []), more: r.more === true, canGive: r.canGive === true } : null;
}
export const giveThanks = async (account: string, org: string, input: ThanksInput, clientId: string): Promise<Thanked> => {
  const { seenBy, ...rest } = input;
  return one(await req(account, "POST", at(org), { ...rest, seenBy, clientId }));
};
export const takeBackThanks = async (account: string, org: string, id: string): Promise<void> => { await req(account, "DELETE", at(org, id)); };
/** Takes it off the reader's own profile, or puts it back. */
export const onOwnProfile = async (account: string, org: string, id: string, on: boolean): Promise<Thanked> => one(await req(account, "POST", `${at(org, id)}/profile`, { on }));
