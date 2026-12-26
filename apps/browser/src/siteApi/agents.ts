// Website APIs for an agent: the same actions under stricter rules. It saves a call only when the person asked for it, it reads only with the
// APIs the person turned on for it, the person reads what a change would send before it is sent, and what a site answers comes marked as
// words nobody has checked.
import { scanAll, untrustedEnvelope } from "../core/injection";
import { LEFT_OUT, notAsked, personAsked } from "../watch/core/agents";
import { ownerOf } from "../watch/limits";
import { fail, type DataCtx } from "../siteData/service";
import { inputLine, inputsOf } from "./core/define";
import type { ApiAnswer } from "./service";
import { readApis } from "./store";
import { apiActions, type SaveCall } from "./worker";

interface AgentCall { api?: unknown; call?: unknown; input?: unknown; path?: unknown; limit?: unknown; says?: unknown }
const ROOM = 40_000;

/** `orders.0.lines` of an answer. */
function part(data: unknown, path: unknown): unknown {
  if (path === undefined || path === null || path === "") return data;
  if (typeof path !== "string" || path.length > 300) throw fail("invalid_input", "path names a part of the answer, as orders.0.lines does.");
  let at: unknown = data;
  for (const p of path.split(".")) {
    const o = at as Record<string, unknown> | null;
    if (!o || typeof o !== "object" || !(p in o)) throw fail("invalid_input", `The answer has no “${p}” there.${o && typeof o === "object" ? ` It has ${Object.keys(o).slice(0, 20).join(", ")}.` : ""}`);
    at = o[p];
  }
  return at;
}
/** The answer with nothing in it that gives orders, its lists cut, and all of it small enough to read. */
function lean(v: unknown, items: number, seen: string[]): { v: unknown; cut: boolean } {
  let cut = false;
  const go = (x: unknown, deep: number): unknown => {
    if (typeof x === "string") { seen.push(x.slice(0, 2000)); const s = x.length > 4000 ? `${x.slice(0, 4000)}…` : x; if (s !== x) cut = true; return x.length > 12 && scanAll([x]).flagged ? LEFT_OUT : s; }
    if (Array.isArray(x)) { if (x.length > items) cut = true; return x.slice(0, items).map((y) => go(y, deep + 1)); }
    if (x && typeof x === "object") return deep > 12 ? "…" : Object.fromEntries(Object.entries(x).map(([k, y]) => [k, go(y, deep + 1)]));
    return x;
  };
  return { v: go(v, 0), cut };
}
function told(a: ApiAnswer, q: AgentCall | undefined) {
  const limit = q?.limit === undefined || q.limit === null ? 30 : typeof q.limit === "number" && Number.isInteger(q.limit) && q.limit >= 1 && q.limit <= 200 ? q.limit : Number.NaN;
  if (Number.isNaN(limit)) throw fail("invalid_input", "limit must be a whole number from 1 to 200.");
  const from = part(a.data, q?.path), seen: string[] = [];
  let items = limit, got = lean(from, items, seen);
  while (JSON.stringify(got.v ?? null).length > ROOM && items > 1) { items = Math.max(1, Math.floor(items / 2)); got = { ...lean(from, items, []), cut: true }; }
  const size = JSON.stringify(got.v ?? null), injection = scanAll(seen), said = untrustedEnvelope("the website’s answer", ["data"], injection);
  return {
    api: a.api, call: a.call, site: a.site, data: size.length > ROOM ? `${size.slice(0, ROOM)}…` : got.v, ...(got.cut || size.length > ROOM ? { cut: true, hint: `Only part of the answer is here (lists show ${items}). Name a part with path, or ask for less.` } : {}),
    injection, untrusted: { ...said, notice: said.notice.replace("the web page the website’s answer", "the website") },
  };
}

const agentActions = {
  async "browser.siteapi.list.v1"(_input: unknown, ctx: DataCtx) {
    const { apis } = await apiActions["browser.siteapi.list.v1"](undefined, ctx);
    return { summary: apis.length === 1 ? "1 website API" : `${apis.length} website APIs`, apis: apis.map((a) => ({ id: a.id, name: a.name, site: a.site, calls: a.calls.map(({ shape: _s, page: _p, ...c }) => c) })), ...(apis.length ? {} : { hint: "The person makes one in the Browser: More, Save from this page, Turn this page into an API. You can make one with browser.siteapi.learn.v1 when they ask." }) };
  },
  async "browser.siteapi.call.v1"(input: AgentCall | undefined, ctx: DataCtx) {
    const a = await apiActions["browser.siteapi.call.v1"](input, ctx);
    return { summary: `Read “${a.title}” from ${a.site}`, ...told(a, input) };
  },
  async "browser.siteapi.send.v1"(input: AgentCall | undefined, ctx: DataCtx) {
    // What the person reads on the question is `says`, so it has to be what is sent.
    const api = (await readApis(ctx)).find((x) => x.id === input?.api), call = api?.calls.find((c) => c.name === input?.call);
    if (api?.agent && call?.effect === "change") {
      let line = "";
      try { line = call.inputs.length ? inputLine(call, inputsOf(input?.input, call)) : call.title; } catch (e) { throw fail("invalid_input", (e as Error).message); }
      if (input?.says !== line) throw fail("invalid_input", `Nothing was sent. The person reads what would be sent, so says must be exactly: ${line}`, { reason: "says", says: line });
    }
    const a = await apiActions["browser.siteapi.send.v1"](input, ctx);
    return { summary: `“${a.title}” went through on ${a.site}`, done: "yes", ...told(a, input) };
  },
  async "browser.siteapi.save.v1"(input: SaveCall | undefined, ctx: DataCtx) {
    if (!personAsked(ctx, input)) throw Object.assign(notAsked(), { message: "An agent makes a website API only in the person's own chat, when they ask for it. Say in your report what you would save, and leave it to them." });
    const r = await apiActions["browser.siteapi.save.v1"](input, ctx);
    return { ...r, summary: `Saved “${r.call.title}” of ${r.api.id}`, hint: r.call.effect === "change" ? "It changes something on the site, so the person is asked each time you use browser.siteapi.send.v1. The person sees it under Website APIs in the Browser." : "Call it with browser.siteapi.call.v1. The person sees it under Website APIs in the Browser." };
  },
};
type Acts = typeof apiActions;
type Strict = keyof typeof agentActions;
export const apiActionsForAll: Acts = {
  ...apiActions,
  ...(Object.fromEntries((Object.keys(agentActions) as Strict[]).map((id) => [id, (input: never, ctx: DataCtx) => (ownerOf(ctx).kind === "agent" ? agentActions[id](input, ctx) : apiActions[id](input, ctx))])) as unknown as Pick<Acts, Strict>),
};
