// Website APIs as actions of the Browser (docs/design/website-apis.md): the person's own screens, Mini's Agent and Recipes call them. Other
// apps do not: they ask the host (`web.api`), which puts each app's reads and changes to the person and calls `API_HOST_CALL` here.
import { changeEntry, get } from "../watch/stored";
import { BROWSER, flag, ownerOf } from "../watch/limits";
import { fail, type DataCtx } from "../siteData/service";
import { hostsOf, inputLines, inputsOf, readApi, readCall, withInputs } from "./core/define";
import { shapeLine } from "./core/answer";
import { slug } from "./core/learn";
import { API_LIMITS, type ApiCall, type ApiInput, type Effect, type Shape, type SiteApi } from "./core/types";
import { newKey } from "./core/pageScript";
import { sweep } from "./place";
import { apiWords, leftAlone, serveCall, type ApiAnswer } from "./service";
import { API_KV, changeApis, readApis, readUsed, type Used } from "./store";

const RECIPES = "dev.mini.recipes";
const invalid = (message: string, detail?: Record<string, unknown>) => fail("invalid_input", message, detail);
function mine(ctx: DataCtx): { kind: "person" | "agent"; by: string } {
  const who = ownerOf(ctx);
  if (who.kind === "app" && who.appId !== RECIPES) throw fail("forbidden", "Another app calls a website API with the web.api capability, which asks the person.", { reason: "use_web_api" });
  return who.kind === "agent" ? { kind: "agent", by: "agent" } : { kind: "person", by: who.kind === "app" ? RECIPES : "person" };
}
const person = (ctx: DataCtx): void => { if (mine(ctx).kind !== "person") throw fail("forbidden", "Only the person changes website APIs."); };
const changed = async (ctx: DataCtx, id: string): Promise<void> => { await ctx.cap("web.api", "changed", { id }).catch(() => {}); };

// ------------------------------------------------------------------ what is shown

export interface ShownCall { name: string; title: string; effect: Effect; inputs: ApiInput[]; /** The names in its answer, in one line. */ answers?: string; shape?: Shape; page: string }
export interface ShownApi { id: string; uid: string; name: string; site: string; page: string; as: SiteApi["as"]; agent: boolean; calls: ShownCall[]; createdAt: number; changedAt: number }
const shownCall = (c: ApiCall): ShownCall => ({ name: c.name, title: c.title, effect: c.effect, inputs: c.inputs, ...(c.answer.shape ? { answers: shapeLine(c.answer.shape), shape: c.answer.shape } : c.answer.kind === "page" ? { answers: "{title, text}" } : {}), page: c.page });
export const shownApi = (a: SiteApi): ShownApi => ({ id: a.id, uid: a.uid, name: a.name, site: new URL(a.origin).host, page: a.calls[0]?.page ?? a.origin, as: a.as, agent: a.agent, calls: a.calls.map(shownCall), createdAt: a.createdAt, changedAt: a.changedAt });

const one = (all: readonly SiteApi[], id: unknown): SiteApi => {
  const a = typeof id === "string" ? all.find((x) => x.id === id) : undefined;
  if (!a) throw fail("not_found", all.length ? `There is no website API “${String(id).slice(0, 80)}”. There are ${all.slice(0, 20).map((x) => x.id).join(", ")}.` : "No website API is saved yet.");
  return a;
};
const callOf = (a: SiteApi, name: unknown): ApiCall => {
  const c = typeof name === "string" ? a.calls.find((x) => x.name === name) : undefined;
  if (!c) throw fail("not_found", `${a.id} has no call “${String(name).slice(0, 80)}”. It has ${a.calls.map((x) => x.name).join(", ")}.`);
  return c;
};
const text = (v: unknown, or: string, what: string, max: number): string => {
  if (v === undefined || v === null) return or;
  const s = typeof v === "string" ? v.replace(/\p{Cc}/gu, " ").replace(/\s+/g, " ").trim() : "";
  if (!s || s.length > max) throw invalid(`${what} must be 1 to ${max} characters.`);
  return s;
};

// ------------------------------------------------------------------ making one

/**
 * What the recorder made of a page, kept for an hour for a choice (../websiteApi.ts writes it). Whoever saves names a call by its number, so
 * no address and no blank ever comes from an agent.
 */
export interface Learned { id: string; at: number; by: "person" | "agent"; origin: string; as: SiteApi["as"]; engine?: string; title: string; calls: { call: ApiCall; on: string[]; cannot?: string }[] }
const HOUR = 60 * 60_000;
export interface SaveCall { learned?: unknown; call?: unknown; title?: unknown; effect?: unknown; inputs?: unknown; agent?: unknown; name?: unknown }

async function put(ctx: DataCtx, l: Learned, c: ApiCall, o: { agent?: boolean; name: string }): Promise<{ api: SiteApi; call: ApiCall; created: boolean }> {
  const host = new URL(l.origin).host, now = Date.now(), as = JSON.stringify([l.as, l.engine ?? ""]);
  const done = await changeApis(ctx, (all) => {
    const had = all.find((a) => a.origin === l.origin && JSON.stringify([a.as, a.engine ?? ""]) === as);
    let id = host;
    for (let i = 2; !had && all.some((a) => a.id === id); i++) id = `${host}-${i}`;
    const base: SiteApi = had ?? { v: 1, id, uid: newKey(), name: o.name || host, origin: l.origin, as: l.as, ...(l.engine ? { engine: l.engine } : {}), agent: false, calls: [], createdAt: now, changedAt: now };
    if (!had && all.length >= API_LIMITS.apis) throw fail("conflict", `Mini can keep ${API_LIMITS.apis} website APIs. Remove one first.`, { reason: "too_many" });
    // The same call learned once more takes the old one's place, so whoever calls it goes on with the new one.
    const names = new Set(base.calls.map((x) => x.name)), same = base.calls.find((x) => x.name === c.name && x.send.method === c.send.method && x.send.origin === c.send.origin && x.effect === c.effect);
    let name = c.name;
    for (let i = 2; !same && names.has(name); i++) name = `${c.name.slice(0, 56)}_${i}`;
    if (!same && base.calls.length >= API_LIMITS.calls) throw fail("conflict", `An API can have ${API_LIMITS.calls} calls. Remove one first.`, { reason: "too_many" });
    const call = { ...c, name }, next = readApi({ ...base, ...(o.agent === undefined ? {} : { agent: o.agent }), calls: same ? base.calls.map((x) => (x === same ? call : x)) : [...base.calls, call], changedAt: now }), kept = next?.calls.find((x) => x.name === name);
    if (!next || !kept) throw invalid("That call can’t be kept.");
    return { apis: had ? all.map((a) => (a === had ? next : a)) : [...all, next], result: { api: next, call: kept, created: !had } };
  });
  if (!done) throw fail("internal", "It could not be saved. Try again.");
  return done;
}

const REMOVED_MAX = 10;
const removed = async (ctx: DataCtx): Promise<SiteApi[]> => { const v = await get<unknown[]>(ctx, API_KV.removed); return Array.isArray(v) ? v.map(readApi).filter((a): a is SiteApi => !!a) : []; };
interface CallAsk { api?: unknown; call?: unknown; input?: unknown }

async function run(ctx: DataCtx, q: CallAsk | undefined, effect: Effect): Promise<ApiAnswer> {
  const who = mine(ctx), api = one(await readApis(ctx), q?.api), call = callOf(api, q?.call);
  if (who.kind === "agent" && !api.agent) throw fail("forbidden", `The person has not turned ${api.id} on for the Agent. They can do that under Website APIs in the Browser.`, { reason: "agent_off" });
  if (call.effect !== effect) throw invalid(effect === "read" ? `“${call.title}” changes something on the site. Use browser.siteapi.send.v1 for it.` : `“${call.title}” only reads. Use browser.siteapi.call.v1 for it.`, { reason: effect === "read" ? "changes" : "reads" });
  return serveCall(ctx, api, call, q?.input, who.by);
}

export const apiActions = {
  async "browser.siteapi.list.v1"(_input: unknown, ctx: DataCtx): Promise<{ apis: (ShownApi & { used?: Used[] })[] }> {
    const who = mine(ctx), all = (await readApis(ctx)).filter((a) => who.kind === "person" || a.agent);
    return { apis: await Promise.all(all.map(async (a) => ({ ...shownApi(a), ...(who.kind === "person" ? { used: await readUsed(ctx, a.id) } : {}) }))) };
  },

  /** A call that only reads. */
  async "browser.siteapi.call.v1"(input: CallAsk | undefined, ctx: DataCtx): Promise<ApiAnswer> { return run(ctx, input, "read"); },
  /** A call that changes something on the site. Whoever is not the person is asked about first (its side effect is `external`). */
  async "browser.siteapi.send.v1"(input: CallAsk | undefined, ctx: DataCtx): Promise<ApiAnswer> { return run(ctx, input, "change"); },

  /** Keep one of the calls that were learned on a page. */
  async "browser.siteapi.save.v1"(input: SaveCall | undefined, ctx: DataCtx): Promise<{ api: ShownApi; call: ShownCall; created: boolean }> {
    const who = mine(ctx), all = await get<Learned[]>(ctx, API_KV.learned), l = (Array.isArray(all) ? all : []).find((x) => x.id === input?.learned && x.by === who.kind && Date.now() - x.at < HOUR);
    if (!l) throw fail("not_found", "What was learned on that page is over an hour old. Use the page once more.", { reason: "learned_gone" });
    const n = typeof input?.call === "number" ? input.call : -1, found = l.calls[n], call = readCall(found?.call);
    if (!found || !call) throw invalid(`call must be a number from 0 to ${l.calls.length - 1}.`);
    if (found.cannot) throw fail("conflict", found.cannot, { reason: "cannot" });
    if (await leftAlone(ctx, { origin: l.origin, calls: [call] })) throw fail("forbidden", apiWords("blocked", { origin: l.origin } as SiteApi), { reason: "blocked" });
    if (input?.effect !== undefined && input.effect !== "read" && input.effect !== "change") throw invalid("effect must be read or change.");
    // An agent may say that a call changes something. That one only looks is for Mini's rules or the person to say.
    if (who.kind === "agent" && input?.effect === "read" && call.effect === "change") throw fail("forbidden", "Only the person can say that this call changes nothing.");
    const wanted = input?.inputs === undefined || input.inputs === null ? found.on.map((id) => ({ id })) : input.inputs;
    if (!Array.isArray(wanted) || wanted.length > API_LIMITS.inputs) throw invalid("inputs must list what can be filled in.");
    const keep = wanted.map((w) => {
      const id = typeof w === "string" ? w : (w as { id?: unknown } | null)?.id, called = typeof w === "object" && w ? (w as { name?: unknown }).name : undefined;
      if (!call.inputs.some((i) => i.id === id)) throw invalid(`There is no input “${String(id).slice(0, 60)}”. There are ${call.inputs.map((i) => i.id).join(", ") || "none"}.`);
      return { id: id as string, ...(called === undefined ? {} : { name: text(called, "", "The name of an input", API_LIMITS.name) }) };
    });
    const title = text(input?.title, call.title, "title", API_LIMITS.title), made = withInputs({ ...call, title, name: input?.title === undefined ? call.name : slug(title), effect: (input?.effect as Effect | undefined) ?? call.effect }, keep);
    const { api, call: kept, created } = await put(ctx, l, made, { name: text(input?.name, "", "name", API_LIMITS.name), ...(who.kind === "agent" ? { agent: true } : flag(input?.agent, "agent") === undefined ? {} : { agent: input?.agent === true }) });
    await changed(ctx, api.id);
    if (who.kind === "agent") await ctx.cap("notify", "toast", { text: `The Agent saved “${kept.title}” of ${api.id} as a website API.` }).catch(() => {});
    return { api: shownApi(api), call: shownCall(kept), created };
  },

  async "browser.siteapi.edit.v1"(input: { api?: unknown; name?: unknown; agent?: unknown; call?: unknown; title?: unknown; effect?: unknown; remove?: unknown } | undefined, ctx: DataCtx): Promise<{ api: ShownApi }> {
    person(ctx);
    const agent = flag(input?.agent, "agent"), gone = flag(input?.remove, "remove") === true;
    if (input?.effect !== undefined && input.effect !== "read" && input.effect !== "change") throw invalid("effect must be read or change.");
    const api = await changeApis(ctx, (all) => {
      const was = one(all, input?.api), at = input?.call === undefined ? null : callOf(was, input.call);
      const calls = !at ? was.calls : gone ? was.calls.filter((c) => c !== at) : was.calls.map((c) => (c === at ? { ...c, title: text(input?.title, c.title, "title", API_LIMITS.title), effect: (input?.effect as Effect | undefined) ?? c.effect } : c));
      if (!calls.length) throw fail("conflict", "It is the last call. Remove the whole API instead.");
      const next = readApi({ ...was, name: text(input?.name, was.name, "name", API_LIMITS.name), ...(agent === undefined ? {} : { agent }), calls, changedAt: Date.now() });
      if (!next) throw invalid("That is not something this API can be changed to.");
      return { apis: all.map((a) => (a === was ? next : a)), result: next };
    });
    if (!api) throw fail("internal", "It could not be saved. Try again.");
    await changed(ctx, api.id);
    return { api: shownApi(api) };
  },
  async "browser.siteapi.remove.v1"(input: { api?: unknown } | undefined, ctx: DataCtx): Promise<{ removed: boolean; name: string }> {
    person(ctx);
    const gone = await changeApis(ctx, (all) => { const a = one(all, input?.api); return { apis: all.filter((x) => x !== a), result: a }; });
    if (gone) { await changeEntry<SiteApi[]>(ctx, API_KV.removed, (had) => [...(Array.isArray(had) ? had : []).filter((a) => a?.id !== gone.id), gone].slice(-REMOVED_MAX)); await changed(ctx, gone.id); }
    return { removed: !!gone, name: gone?.name ?? "" };
  },
  async "browser.siteapi.undo.v1"(input: { api?: unknown } | undefined, ctx: DataCtx): Promise<{ api: ShownApi }> {
    person(ctx);
    const had = (await removed(ctx)).find((a) => a.id === input?.api);
    const api = had && (await changeApis(ctx, (all) => (all.some((a) => a.id === had.id) ? null : { apis: [...all, had], result: had })));
    if (!api) throw fail("not_found", "There is nothing to bring back.");
    await changed(ctx, api.id);
    return { api: shownApi(api) };
  },
};

// ------------------------------------------------------------------ for other apps, by way of the host

/** In no manifest, so only the host reaches it (siteData/worker.ts HOST_CALL). */
export const API_HOST_CALL = "browser.siteapi.host.v1";
/** All that a call does, in one text. What the person said yes to is this, and it is made only while it is still this. */
const howOf = (c: ApiCall): string => JSON.stringify([c.effect, c.send, c.at, c.before, c.page, c.inputs.map((i) => [i.id, i.kind, i.optional ? i.example : null])]);
type HostAsk = { op: "list" } | { op: "find"; api?: unknown; call?: unknown; input?: unknown } | { op: "call"; appId?: unknown; api?: unknown; uid?: unknown; call?: unknown; input?: unknown; how?: unknown } | { op: "sweep" };
/** What an app gets to know of an API: what it can be asked, never how it is done. */
const forHost = (a: SiteApi) => ({ id: a.id, uid: a.uid, name: a.name, site: new URL(a.origin).host, sites: hostsOf(a), calls: a.calls.map((c) => { const { page: _p, ...x } = shownCall(c); return x; }) });

export const apiHostCall = {
  async [API_HOST_CALL](ask: HostAsk | undefined, ctx: DataCtx): Promise<unknown> {
    const a = ctx.actor;
    if (ctx.task || a?.kind !== "app" || a.appId !== BROWSER) throw fail("forbidden", "Mini runs this by itself.");
    if (ask?.op === "sweep") return { held: await sweep(ctx) };
    const all = (await readApis(ctx)).filter((x) => x.as.who === "person");
    if (ask?.op === "list") return { apis: all.map(forHost) };
    if (ask?.op === "find") {
      // Said before the person is asked anything. An app that may not use the API is told none of it, not even that it is there: the host sees to
      // that, so what is wrong comes beside whose API it is.
      const api = one(all, ask.api), who = { id: api.id, uid: api.uid, name: api.name, site: new URL(api.origin).host, profile: api.as.who === "person" && !!api.as.profile };
      try {
        const call = callOf(api, ask.call);
        let input: ReturnType<typeof inputsOf>;
        try { input = inputsOf(ask.input, call); } catch (e) { throw invalid((e as Error).message); }
        return { api: { ...who, sites: hostsOf({ origin: api.origin, calls: [call] }) }, call: { how: howOf(call), name: call.name, title: call.title, effect: call.effect, sends: inputLines(call, input) } };
      } catch (e) { return { api: { ...who, sites: hostsOf(api) }, wrong: { code: (e as { code?: string }).code ?? "invalid_input", message: (e as Error).message } }; }
    }
    if (ask?.op === "call") {
      const api = one(all, ask.api), call = callOf(api, ask.call);
      if (ask.uid !== api.uid || ask.how !== howOf(call)) throw fail("conflict", `“${call.title}” was changed just now. Call it again.`, { reason: "changed_meanwhile" });
      return serveCall(ctx, api, call, ask.input, typeof ask.appId === "string" ? ask.appId : "app");
    }
    throw invalid("Not a call of Mini’s.");
  },
};
