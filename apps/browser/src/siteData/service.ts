// What everybody who asks for website data goes through: the person's own screens, Mini's Agent, widgets, the top bar, and other apps by
// way of the host (`web.data`, crates/mini-host/src/webdata.rs). One read serves them all: what was read is kept, and the site is asked
// again only when it is older than the source or the asker allows, and never sooner than is polite.
import { problemWords } from "../watch/core/trouble";
import { HOUR, MINUTE, type ProblemCode } from "../watch/core/types";
import { blockedFor, ownerOf, withinLimits } from "../watch/limits";
import { rulesFor } from "../watch/load";
import { get, type StoreCtx } from "../watch/stored";
import type { Site } from "./bring";
import { filled, inputKey, inputsOf } from "./core/address";
import { lookOf } from "./core/check";
import { siteOf } from "./core/source";
import { DATA_LIMITS, type DataProblem, type Field, type Kept, type Row, type Source } from "./core/types";
import { keptAfter, least, readNow } from "./read";
import { changeSources, readKept, writeKept } from "./store";

export interface DataCtx extends StoreCtx { actor?: { kind?: string; appId?: string; runId?: string }; task?: string; policy?: Record<string, Record<string, unknown>>; settings?: Record<string, unknown>; log?: (...a: unknown[]) => void; context?: Record<string, unknown> }
export const fail = (code: string, message: string, detail?: Record<string, unknown>) => Object.assign(new Error(message), { code, ...(detail ? { detail } : {}) });

const WORDS: Partial<Record<DataProblem, string>> = {
  site_changed: "The site has changed, and Mini could not find this data on it any more.",
  other_money: "The site shows these prices in another currency now.",
  only_you: "The site asks programs to stay away from this page, so Mini reads it only when you press Refresh.",
  held: "Mini is waiting for a better moment to open this page.",
  no_window: "This page has to be opened to be read, and Mini has no window here.",
  too_many: "This data was asked for with many different values in an hour. Mini gives the site a rest.",
};
export const dataWords = (p: DataProblem): string => WORDS[p] ?? problemWords(p as ProblemCode);

/** One answer, as every caller gets it. */
export interface DataAnswer {
  id: string; name: string; site: string;
  /** The page a person opens to see it. */
  page: string;
  fields: Field[]; rows: Row[]; one?: true; input: Record<string, string>;
  /** When the site said so, and since when it has said the same (ms). */
  at: number; changedAt: number;
  /** Minutes until it counts as old, and until the site may be asked again. */
  every: number; least: number;
  more?: true;
  /** These rows are older than was asked for: why, and since when. */
  stale?: { code: DataProblem; says: string; since: number };
}
export interface Wants { input?: unknown; /** As new as is polite. */ fresh?: boolean; /** Minutes the rows may be old. */ maxAge?: number; /** The person pressed and waits. */ byPerson?: boolean; /** Only what is kept, however old: nothing is asked of the site. */ keptOnly?: boolean }

const answerOf = (s: Source, input: Record<string, string>, k: Kept): DataAnswer => ({
  id: s.id, name: s.name, site: siteOf(s), page: filled(s.page, input), fields: s.fields, rows: k.rows, ...(s.one ? { one: true } : {}), input,
  at: k.at, changedAt: k.changedAt, every: s.every, least: least(s, k), ...(k.more ? { more: true } : {}),
  ...(k.problem ? { stale: { code: k.problem.code, says: dataWords(k.problem.code), since: k.problem.since } } : {}),
});

/** How this caller may look at a site: the organisation's rules for who asks, and what the computer allows. */
export async function siteFor(ctx: DataCtx, url: string, byPerson: boolean): Promise<Site> {
  const who = ownerOf(ctx), rules = await rulesFor(ctx, url, blockedFor(ctx, who));
  return { ctx, rules, byPerson, within: (load) => withinLimits(ctx, "data", { byPerson }, load) };
}

/** Different values asked for in one hour: a source is no way to read a whole site through. */
async function roomFor(ctx: StoreCtx, s: Source, key: string): Promise<boolean> {
  if (key === inputKey(inputsOf(undefined, s.inputs))) return true;
  const at = `browser.data.asked.${s.id}`, hour = Math.floor(Date.now() / HOUR), had = await get<{ hour: number; keys: string[] }>(ctx, at), keys = had?.hour === hour && Array.isArray(had.keys) ? had.keys : [];
  if (keys.includes(key)) return true;
  if (keys.length >= DATA_LIMITS.setsAnHour) return false;
  await ctx.cap("storage.kv", "set", { key: at, value: { hour, keys: [...keys, key] } });
  return true;
}

/** A person who presses Refresh gets what loading the page again would show them, only not more often than this. */
const PRESS_MS = 10_000;
/** The rows of a source: from what is kept when that is new enough, else from the site. */
export async function serve(ctx: DataCtx, s: Source, wants: Wants = {}): Promise<DataAnswer> {
  let input: Record<string, string>;
  try { input = inputsOf(wants.input, s.inputs); } catch (e) { throw fail("invalid_input", (e as Error).message); }
  const key = inputKey(input), kept = await readKept(ctx, s.id, key), now = Date.now();
  const floor = least(s, kept) * MINUTE, may = wants.fresh ? (wants.byPerson ? PRESS_MS : floor) : Math.max(floor, (wants.maxAge ?? s.every) * MINUTE);
  const nothing = (code: DataProblem): never => { throw fail("upstream_error", dataWords(code), { reason: code }); };
  if (kept && !kept.problem && now - kept.at < may) return answerOf(s, input, kept);
  // The person may press again sooner, except where the site itself named the wait.
  const pressed = !!wants.byPerson && !!kept?.problem && kept.problem.code !== "slow_down" && now - kept.problem.tried > PRESS_MS;
  if (kept?.problem && now < kept.problem.next && !pressed) return kept.at ? answerOf(s, input, kept) : nothing(kept.problem.code);
  if (wants.keptOnly) return kept?.at ? answerOf(s, input, kept) : nothing("held");
  if (!(await roomFor(ctx, s, key))) return kept?.at ? answerOf(s, input, { ...kept, problem: { code: "too_many", since: now, n: 1, tried: now, next: now + HOUR } }) : nothing("too_many");
  const site = await siteFor(ctx, filled(s.page, input), !!wants.byPerson);
  if (site.rules.blocked(filled(s.page, input))) return kept?.at ? answerOf(s, input, { ...kept, problem: { code: "blocked", since: now, n: 1, tried: now, next: now + HOUR } }) : nothing("blocked");
  const like = kept?.rows.length ? kept.rows : (await readKept(ctx, s.id, inputKey(inputsOf(undefined, s.inputs))))?.rows ?? [];
  const r = await readNow(site, s, input, kept?.at ? kept : undefined, like);
  if (!r.ok) {
    // Somebody else asked at the same moment and got the rows: those stand.
    const other = await readKept(ctx, s.id, key);
    if (other && !other.problem && other.at > (kept?.at ?? 0)) return answerOf(s, input, other);
  }
  const next = keptAfter(s, kept, r, Date.now()) as Kept;
  await writeKept(ctx, s.id, key, next);
  let from = s;
  if (r.ok) from = (await settle(ctx, s, r)) ?? s;
  else ctx.log?.("website data: not read", r.problem);
  return next.at ? answerOf(from, input, next) : nothing(next.problem?.code ?? "site_changed");
}
/** What a good read taught: that the data stands somewhere else now, with the way back kept, or that the list is a shorter one. */
async function settle(ctx: StoreCtx, s: Source, r: { rows: Row[]; mended?: { ways: Source["ways"]; look: Source["look"] } }): Promise<Source | null> {
  const shorter = !s.one && s.look.few >= 10 && r.rows.length < s.look.few * 0.5;
  if (!r.mended && !shorter) return null;
  return changeSources(ctx, (all) => {
    const was = all.find((x) => x.id === s.id);
    // Somebody changed it meanwhile: what they did stands, and the next read is held against that.
    if (!was || was.changedAt !== s.changedAt) return null;
    const now = Date.now();
    const next: Source = r.mended
      ? { ...was, ways: r.mended.ways, look: r.mended.look, past: [{ at: was.changedAt, ways: was.ways, fields: was.fields, look: was.look, why: was.past.length ? "changed" as const : "made" as const }, ...was.past].slice(0, DATA_LIMITS.past), changedAt: now, mendedAt: now }
      : { ...was, look: lookOf(r.rows, was.fields, was.look) };
    return { sources: all.map((x) => (x.id === s.id ? next : x)), result: next };
  });
}
