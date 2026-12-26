// What everybody who calls a website API goes through: the person's own screens, Mini's Agent, and other apps by way of the host (`web.api`,
// crates/mini-host/src/webapi.rs). What is asked before a call is theirs; this keeps what no yes changes: the sites that are left alone, how
// often one is asked, and that a change is sent once and what came of it is said as it is.
import { NEVER_KV_KEY, onNeverList, readNeverList } from "../core/neverList";
import { MINUTE } from "../watch/core/types";
import { blockedFor, ownerOf } from "../watch/limits";
import { get, type StoreCtx } from "../watch/stored";
import { fail, type DataCtx } from "../siteData/service";
import { answered, type Answered } from "./core/answer";
import { inputsOf } from "./core/define";
import { API_LIMITS, type ApiCall, type ApiProblem, type Done, type Effect, type SiteApi } from "./core/types";
import { callFrom, elsewhere, sweep } from "./place";
import { API_KV, noteUsed } from "./store";

const hostOf = (api: SiteApi): string => new URL(api.origin).host;
export function apiWords(p: ApiProblem, api: SiteApi, says?: string): string {
  const site = hostOf(api), said = says ? ` It said: “${says}”` : "";
  switch (p) {
    case "signed_out": return `You are signed out of ${site}. Open it in the Browser, sign in, and try again.`;
    case "site_changed": return `${site} no longer works the way Mini learned it.${says ? ` ${says}` : ""} Use the page once more and save this call again.`;
    case "refused": return `${site} did not accept this.${said}`;
    case "slow_down": return `${site} is being asked too often. Wait a little.`;
    case "site_error": return `${site} had a problem of its own.${said}`;
    case "slow": return `${site} took too long.`;
    case "offline": return "This computer is offline.";
    case "no_window": return "Mini has no window here to open the site in. It works in the Mini app on a computer.";
    case "blocked": return `Mini does not call ${site}: your organization blocks it, or it is a mail, bank or sign-in site, or one on your own list of sites Mini never keeps.`;
    case "too_large": return `What ${site} answered is too large for Mini to pass on.`;
    default: return "Something went wrong.";
  }
}
const MAYBE = " It may have gone through all the same: look at the site before you try again.", DID = " The change itself went through.";

/** Why no API is made of a site, or called. */
export async function leftAlone(ctx: DataCtx, api: Pick<SiteApi, "origin"> & { calls?: readonly ApiCall[] }): Promise<boolean> {
  const never = readNeverList(await get(ctx, NEVER_KV_KEY).catch(() => undefined)), blocked = blockedFor(ctx, ownerOf(ctx));
  return [api.origin, ...(api.calls ?? []).flatMap((c) => [c.send.origin, ...c.before.map((b) => b.send.origin)])].some((o) => onNeverList(`${o}/`, never) || blocked(`${o}/`));
}

const knownOrigin = (call: ApiCall, api: SiteApi, url: string): boolean => { try { return [api.origin, call.send.origin].includes(new URL(url).origin); } catch { return true; } };

/** Everybody's calls to one site share a minute's allowance: an API is no way to run at a site. */
async function room(ctx: StoreCtx, api: SiteApi): Promise<boolean> {
  const minute = Math.floor(Date.now() / MINUTE), had = await get<{ minute: number; n: number }>(ctx, API_KV.asked(hostOf(api))), n = had?.minute === minute ? had.n : 0;
  if (n >= API_LIMITS.aMinute) return false;
  await ctx.cap("storage.kv", "set", { key: API_KV.asked(hostOf(api)), value: { minute, n: n + 1 } });
  return true;
}

/** One answer, as every caller gets it. */
export interface ApiAnswer { api: string; call: string; title: string; site: string; effect: Effect; data: unknown; at: number; ms: number }

export async function serveCall(ctx: DataCtx, api: SiteApi, call: ApiCall, given: unknown, by: string): Promise<ApiAnswer> {
  let input: ReturnType<typeof inputsOf>;
  try { input = inputsOf(given, call); } catch (e) { throw fail("invalid_input", (e as Error).message); }
  const from = Date.now(), no = (problem: ApiProblem, done: Done, more: { says?: string; status?: number; data?: unknown; retryAfter?: number } = {}) => {
    const words = apiWords(problem, api, more.says) + (done === "unknown" ? MAYBE : done === "yes" && call.effect === "change" ? DID : "");
    return fail(problem === "blocked" ? "forbidden" : problem === "slow_down" ? "rate_limited" : "upstream_error", words, { reason: problem, ...(call.effect === "change" ? { done } : {}), ...(more.says ? { says: more.says } : {}), ...(more.status ? { status: more.status } : {}), ...(more.retryAfter ? { retryAfter: more.retryAfter } : {}), ...(more.data !== undefined ? { data: more.data } : {}) });
  };
  if (await leftAlone(ctx, { origin: api.origin, calls: [call] })) throw no("blocked", "no");
  if (!(await room(ctx, api))) throw no("slow_down", "no");
  const blocked = blockedFor(ctx, ownerOf(ctx));
  let a: Answered | null = null;
  for (let turn = 0; turn < 2; turn++) {
    const r = await callFrom(ctx, api, call, input, blocked, turn > 0);
    if ("none" in r) { a = { ok: false, problem: r.none, done: "no" }; break; }
    if (r.said.moved) { a = { ok: false, problem: "signed_out", done: "no" }; break; }
    a = answered(r.said, call.answer, call.effect);
    // The answer came from a site that Mini leaves alone, or that the organisation blocks: it goes to nobody.
    if (r.said.url && !knownOrigin(call, api, r.said.url) && (await leftAlone(ctx, { origin: new URL(r.said.url).origin }))) { a = { ok: false, problem: "blocked", done: call.effect === "change" ? "unknown" : "no" }; break; }
    if (a.ok || !r.again || a.done !== "no") {
      // The page led somewhere else than where it stood when this was learned, and what it kept is gone: most often to where one signs in.
      if (!a.ok && a.problem === "site_changed" && r.said.lost !== undefined && !call.light && elsewhere(r.at, call.page)) a = { ...a, problem: "signed_out" };
      break;
    }
    // Refused, or a value was gone, on a page that was open for a while: its token may be old. Nothing was done, so once more from a new one.
    // A change goes out again only when the site itself turned it down for that, or when it never went out.
    const unsent = !r.said.sent && !r.said.status && r.said.lost !== undefined, old = !r.said.moved_on && [401, 403, 419].includes(r.said.status ?? 0);
    if (call.effect === "change" ? !unsent && !old : a.problem !== "signed_out" && a.status !== 403 && a.problem !== "site_changed" && !r.said.unsure) break;
  }
  await waits(ctx);
  const how = a?.ok ? "ok" : a?.done === "unknown" ? "unknown" : "failed";
  await noteUsed(ctx, api.id, { at: from, call: call.name, by, how }).catch(() => {});
  if (!a?.ok) { ctx.log?.("website api: no answer", api.id, call.name, a?.problem); throw no(a?.problem ?? "unknown", a?.done ?? "no", a ?? {}); }
  return { api: api.id, call: call.name, title: call.title, site: hostOf(api), effect: call.effect, data: a.data, at: from, ms: Date.now() - from };
}

/** The page is held for the next call, and somebody has to close it: the host does. One that can't is not left with an open page. */
async function waits(ctx: StoreCtx): Promise<void> {
  try { if (!(await ctx.cap("web.api", "held", {}))?.ok) throw new Error("not held"); } catch { await sweep(ctx, Date.now(), true).catch(() => 0); }
}
