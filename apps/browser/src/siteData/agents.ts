// Website data for an agent: the same actions under stricter rules. What a site says comes marked as data that nobody has checked, words
// aimed at an AI are left out, and a source is only saved when the person asked for it in their own chat.
import { scanAll, untrustedEnvelope, type InjectionResult, type Untrusted } from "../core/injection";
import { LEFT_OUT, notAsked, personAsked } from "../watch/core/agents";
import { ownerOf } from "../watch/limits";
import type { Row } from "./core/types";
import { fail, type DataCtx } from "./service";
import { dataActions, type LookInput, type SaveInput } from "./worker";

type Marked = { injection: InjectionResult; untrusted: Untrusted };
/** The rows with nothing in them that gives orders, and Mini's word on what was in them. */
function marked<T extends object>(out: T, rows: readonly Row[], names: readonly string[], fields: string[]): T & Marked {
  const injection = scanAll([...names, ...rows.flatMap((r) => Object.values(r).filter((v): v is string => typeof v === "string"))]);
  const said = untrustedEnvelope("the website data", fields, injection);
  return { ...out, injection, untrusted: { ...said, notice: said.notice.replace("the web page the website data", "the website data") } };
}
const safe = (rows: readonly Row[]): Row[] => rows.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, typeof v === "string" && v.length > 12 && scanAll([v]).flagged ? LEFT_OUT : v])));
const number = (v: unknown, name: string, min: number, max: number, or: number): number => {
  if (v === undefined || v === null) return or;
  if (typeof v !== "number" || !Number.isInteger(v) || v < min || v > max) throw fail("invalid_input", `${name} must be a whole number from ${min} to ${max}.`);
  return v;
};
const ago = (at: number, now: number): string => { const m = Math.max(0, Math.round((now - at) / 60_000)); return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`; };

export interface AgentRead { id?: unknown; input?: unknown; fresh?: unknown; match?: unknown; limit?: unknown; offset?: unknown }

const agentActions = {
  async "browser.sitedata.look.v1"(input: LookInput | undefined, ctx: DataCtx) {
    const r = await dataActions["browser.sitedata.look.v1"](input, ctx);
    return marked({ ...r, sets: r.sets.map((s) => ({ ...s, rows: safe(s.rows) })), summary: r.sets.length ? `${r.sets.length} sets of data on ${r.site}` : `No data found on ${r.site}`, ...(r.sets.length ? { hint: "These rows answer a question now. Save a set only when the person wants to use it again, in a widget, an app or the top bar." } : {}) }, r.sets.flatMap((s) => s.rows), [r.title, ...r.sets.flatMap((s) => [s.name, ...s.fields.map((f) => f.name)])], ["title", "sets"]);
  },
  async "browser.sitedata.save.v1"(input: SaveInput | undefined, ctx: DataCtx) {
    if (!personAsked(ctx, input)) throw Object.assign(notAsked(), { message: "An agent saves website data only in the person's own chat, when they ask for it. Say in your report what you would save, and leave it to them." });
    const r = await dataActions["browser.sitedata.save.v1"](input, ctx);
    return { ...r, summary: r.created ? `Saved “${r.source.name}”` : "It was saved already", hint: "The person sees it in the Browser under Website data. It can go on the Dashboard, in the top bar, or into an app made in Builder." };
  },
  async "browser.sitedata.list.v1"(_input: unknown, ctx: DataCtx) {
    const { sources } = await dataActions["browser.sitedata.list.v1"](undefined, ctx), now = Date.now();
    return marked({ summary: sources.length === 1 ? "1 saved website data" : `${sources.length} saved website data`, sources: sources.map(({ at, ...s }) => ({ ...s, ...(at ? { read: ago(at, now) } : {}) })) }, [], sources.flatMap((s) => [s.name, ...s.fields.map((f) => f.name)]), ["sources"]);
  },
  async "browser.sitedata.read.v1"(input: AgentRead | undefined, ctx: DataCtx) {
    const limit = number(input?.limit, "limit", 1, 200, 50), offset = number(input?.offset, "offset", 0, 500, 0), want = typeof input?.match === "string" ? input.match.toLowerCase().trim() : "";
    const { rows: all, at, changedAt, ...r } = await dataActions["browser.sitedata.read.v1"]({ id: input?.id, input: input?.input, fresh: input?.fresh }, ctx), now = Date.now();
    const fits = want ? all.filter((x) => Object.values(x).some((v) => v !== null && String(v).toLowerCase().includes(want))) : all, raw = fits.slice(offset, offset + limit);
    return marked({ ...r, rows: safe(raw), count: fits.length, read: ago(at, now), sameSince: ago(changedAt, now), summary: `${fits.length} ${fits.length === 1 ? "row" : "rows"} from ${r.site}, read ${ago(at, now)}`, ...(r.stale ? { hint: `These rows are old: ${r.stale.says} Say so when you use them.` } : {}) }, raw, [r.name], ["rows", "name", "fields"]);
  },
};
type Acts = typeof dataActions;
type Strict = keyof typeof agentActions;
export const dataActionsForAll: Acts = {
  ...dataActions,
  ...(Object.fromEntries((Object.keys(agentActions) as Strict[]).map((id) => [id, (input: never, ctx: DataCtx) => (ownerOf(ctx).kind === "agent" ? agentActions[id](input, ctx) : dataActions[id](input, ctx))])) as unknown as Pick<Acts, Strict>),
};
