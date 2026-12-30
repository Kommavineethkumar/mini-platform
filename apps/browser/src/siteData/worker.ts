// Website data as actions of the Browser (docs/design/website-data.md): the person's own screens, Mini's Agent and Recipes call them.
// Other apps do not: they ask the host (`web.data`), which lets each app at the sources the person said yes to and calls `HOST_CALL` here.
import { addressKey } from "../../../articles/src/core/url";
import { hostName } from "../watch/core/page";
import { BROWSER, flag, ownerOf, pageToWatch } from "../watch/limits";
import { changeEntry, get } from "../watch/stored";
import { bring } from "./bring";
import { filled, inputKey, inputsOf, slotsFor, slotted, withSlot, type Slot } from "./core/address";
import { lookOf } from "./core/check";
import { findSets, titleOf, type DataSet } from "./core/find";
import { readRecipe, readSource, siteOf, sitesOf, type Recipe } from "./core/source";
import { DATA_LIMITS, leastEvery, type Field, type Input, type Source, type Way } from "./core/types";
import { dataWords, fail, serve, siteFor, type DataAnswer, type DataCtx, type Wants } from "./service";
import { dropLive, keepLive, LIVE_ACTION, refreshLive, setLive, tick, TICK_ACTION } from "./live";
import { changeSources, dropKept, findLook, keepLook, newId, readKept, readSources, setName, writeKept } from "./store";

const RECIPES = "dev.mini.recipes";
const invalid = (message: string, detail?: Record<string, unknown>) => fail("invalid_input", message, detail);

/** Everyone but another app: that one asks through the host, one source at a time. Recipes runs what the person wrote. */
export function mine(ctx: DataCtx): { kind: "person" | "agent" } {
  const who = ownerOf(ctx);
  if (who.kind === "app" && who.appId !== RECIPES) throw fail("forbidden", "Another app reads website data with the web.data capability, which asks the person about each source.", { reason: "use_web_data" });
  return { kind: who.kind === "agent" ? "agent" : "person" };
}
/** What the host holds of a source is old now (crates/mini-host/src/webdata.rs). A host without website data has nothing of it. */
const changed = async (ctx: DataCtx, id: string): Promise<void> => { await ctx.cap("web.data", "changed", { id }).catch(() => {}); };
const by = (ctx: DataCtx): string => (ownerOf(ctx).kind === "agent" ? "agent" : "person");

// ------------------------------------------------------------------ what is shown of a source

export interface ShownSource {
  id: string; name: string; site: string; page: string; fields: Field[]; inputs: Input[]; one?: true; every: number; least: number;
  /** Mini's Agent may read it. */ agent: boolean;
  /** An app brought it. */ appId?: string;
  createdAt: number; changedAt: number; mendedAt?: number;
  /** There is an earlier way to go back to. */ canGoBack: boolean;
  /** The page has to be opened to be read. */ opens: boolean;
  live?: Source["live"]; shy?: true;
}
export const shown = (s: Source): ShownSource => ({
  id: s.id, name: s.name, site: siteOf(s), page: filled(s.page, Object.fromEntries(s.inputs.map((i) => [i.id, i.example]))), fields: s.fields, inputs: s.inputs, ...(s.one ? { one: true } : {}), every: s.every, least: Math.min(...s.ways.map(leastEvery)), agent: s.agent,
  ...(s.owner.kind === "app" && s.owner.appId ? { appId: s.owner.appId } : {}), createdAt: s.createdAt, changedAt: s.changedAt, ...(s.mendedAt ? { mendedAt: s.mendedAt } : {}), canGoBack: s.past.length > 0,
  opens: s.ways.every((w) => "drawn" in w && w.drawn === true), ...(s.live ? { live: s.live } : {}), ...(s.shy ? { shy: true } : {}),
});
const one = (all: readonly Source[], id: unknown): Source => {
  const s = typeof id === "string" ? all.find((x) => x.id === id) : undefined;
  if (!s) throw fail("not_found", "There is no website data with that id. It may have been removed.");
  return s;
};

export interface FoundSet { n: number; name: string; fields: Field[]; rows: DataSet["rows"]; count: number; one?: true; more?: true; /** The page is not opened to read it. */ light: boolean }
const SAMPLE = 5;
const foundSet = (s: DataSet, n: number): FoundSet => ({ n, name: s.name, fields: s.fields, rows: s.rows.slice(0, SAMPLE), count: s.rows.length, ...(s.one ? { one: true } : {}), ...(s.more ? { more: true } : {}), light: s.ways.some((w) => !("drawn" in w && w.drawn)) });

// ------------------------------------------------------------------ making one

const name = (v: unknown, or: string): string => {
  if (v === undefined || v === null) return or;
  const s = typeof v === "string" ? v.replace(/\p{Cc}/gu, " ").replace(/\s+/g, " ").trim() : "";
  if (!s || s.length > DATA_LIMITS.name) throw invalid(`name must be 1 to ${DATA_LIMITS.name} characters.`);
  return s;
};
/** The fields to keep, in the order they were named, each under its own name or a new one. */
function fieldsOf(v: unknown, set: { fields: Field[]; ways: Way[] }): { fields: Field[]; ways: Way[] } {
  if (v === undefined || v === null) return set;
  if (!Array.isArray(v) || !v.length || v.length > DATA_LIMITS.fields) throw invalid("fields must list the fields to keep.");
  const fields = v.map((x): Field => {
    const id = typeof x === "string" ? x : (x as { id?: unknown } | null)?.id, f = set.fields.find((y) => y.id === id), called = typeof x === "object" && x ? (x as { name?: unknown }).name : undefined;
    if (!f) throw invalid(`There is no field ${JSON.stringify(id)?.slice(0, 60)}. The fields are ${set.fields.map((y) => y.id).join(", ")}.`);
    return { ...f, ...(called === undefined ? {} : { name: name(called, f.name).slice(0, 60) }) };
  });
  if (new Set(fields.map((f) => f.id)).size !== fields.length) throw invalid("A field is named twice.");
  const keep = new Set(fields.map((f) => f.id)), ways = set.ways.flatMap((w): Way[] => {
    if (!("pick" in w)) return [w];
    const pick = Object.fromEntries(Object.entries(w.pick).filter(([id]) => keep.has(id)));
    return Object.keys(pick).length ? [{ ...w, pick } as Way] : [];
  });
  return { fields, ways };
}
/** The parts of the address that may be filled in, as inputs, and the source with a place for each. */
function withInputs(v: unknown, page: string, ways: Way[]): { page: string; ways: Way[]; inputs: Input[] } {
  if (v === undefined || v === null) return { page, ways, inputs: [] };
  const slots = slotsFor(page);
  if (!Array.isArray(v) || v.length > DATA_LIMITS.inputs) throw invalid("inputs must list parts of the address, as looking at the page named them.");
  let at = page, all = ways;
  const inputs = v.map((x): Input => {
    const key = typeof x === "string" ? x : (x as { key?: unknown } | null)?.key, slot = slots.find((s) => s.key === key), given = typeof x === "object" && x ? (x as { name?: unknown; choices?: unknown }) : {};
    if (!slot) throw invalid(`There is nothing to fill in called ${JSON.stringify(key)?.slice(0, 40)}.${slots.length ? ` It can be ${slots.map((s) => s.key).join(", ")}.` : ""}`);
    const label = name(given.name, slot.name).slice(0, 60), id = (label.normalize("NFKD").toLowerCase().replace(/[^a-z\d]+/g, "_").replace(/^[_\d]+|_+$/g, "") || "value").slice(0, 32);
    at = slotted(at, slot.example, id);
    all = all.map((w) => withSlot(w, slot.example, id));
    const choices = Array.isArray(given.choices) ? given.choices.filter((c): c is string => typeof c === "string" && !!c.trim()).slice(0, DATA_LIMITS.choices) : [];
    return { id, name: label, example: slot.example, ...(choices.length ? { choices: [...new Set([slot.example, ...choices])] } : {}) };
  });
  // A way whose address does not say what is asked for would bring the example's rows for every value.
  const fits = all.filter((w) => inputs.every((i) => w.url.includes(`{${i.id}}`)));
  if (!fits.length || !inputs.every((i) => at.includes(`{${i.id}}`)) || new Set(inputs.map((i) => i.id)).size !== inputs.length) throw invalid("That part of the address cannot be changed for this data: the site does not name it where the data comes from.");
  return { page: at, ways: fits, inputs };
}
const everyOf = (v: unknown, ways: readonly Way[], or: number): number => {
  const least = Math.min(...ways.map(leastEvery));
  if (v === undefined || v === null) return Math.max(least, or);
  if (typeof v !== "number" || !Number.isInteger(v) || v < 1 || v > 31 * 1440) throw invalid("every must be a whole number of minutes, from 1 to 44640.");
  return Math.max(least, v);
};
async function add(ctx: DataCtx, s: Source): Promise<{ source: Source; created: boolean }> {
  const done = await changeSources(ctx, (all) => {
    // The same rows of the same page once: a second press gives back the first.
    const twin = all.find((x) => x.owner.kind === s.owner.kind && x.owner.appId === s.owner.appId && addressKey(x.page) === addressKey(s.page) && JSON.stringify(x.ways[0]) === JSON.stringify(s.ways[0]) && JSON.stringify(x.fields) === JSON.stringify(s.fields));
    if (twin) return { sources: all, result: { source: twin, created: false } };
    if (all.length >= DATA_LIMITS.sources) throw fail("conflict", `Mini can keep ${DATA_LIMITS.sources} of these. Remove one first.`, { reason: "too_many" });
    return { sources: [...all, s], result: { source: s, created: true } };
  });
  if (!done) throw fail("internal", "It could not be saved. Try again.");
  return done;
}

export interface LookInput { url?: unknown; tabId?: unknown; private?: unknown; deep?: unknown }
export interface SaveInput { look?: unknown; set?: unknown; name?: unknown; fields?: unknown; inputs?: unknown; every?: unknown; unattended?: unknown }

/** Removed ones wait here for an Undo. */
const REMOVED = "browser.data.removed", REMOVED_MAX = 10;

export const dataActions = {
  /**
   * What data a page has, before anything is saved: each list, table or thing on it with its first rows. The page is read signed in
   * nowhere. `deep`: also open it out of sight and look at what its script brings, for a page whose data is not in its text.
   */
  async "browser.sitedata.look.v1"(input: LookInput | undefined, ctx: DataCtx): Promise<{ look: string; url: string; title: string; site: string; sets: FoundSet[]; inputs: Slot[]; deep: boolean; shy?: true; note?: string }> {
    mine(ctx);
    const url = await pageToWatch(ctx, input ?? {}), deep = flag(input?.deep, "deep") === true, byPerson = by(ctx) === "person", site = await siteFor(ctx, url, byPerson);
    if (site.rules.blocked(url)) throw fail("forbidden", dataWords("blocked"), { reason: "blocked" });
    let sets: DataSet[] = [];
    const got = await bring(site, url, deep, (b) => { sets = findSets(b); return sets.length > 0; });
    if (!got.ok) throw fail(got.problem === "only_you" ? "forbidden" : "upstream_error", dataWords(got.problem), { reason: got.problem });
    if (got.drawn || !sets.length) sets = findSets(got.brought);
    const title = titleOf(got.brought.page ?? got.brought.drawn) || hostName(url), look = { id: `l_${Math.random().toString(36).slice(2, 12)}`, at: Date.now(), url, title, by: by(ctx), sets, ...(got.shy ? { shy: true as const } : {}) };
    if (sets.length) await keepLook(ctx, look);
    return { look: look.id, url, title, site: hostName(url), sets: sets.map(foundSet), inputs: slotsFor(url), deep: got.drawn, ...(got.shy ? { shy: true } : {}), ...(sets.length ? {} : { note: got.drawn ? "Mini found no list or table on this page. What only shows after a sign-in cannot be read." : "Mini found no list or table in the page’s text. Look deeper to open it and see what its script brings." }) };
  },

  /** Save one of the sets a look found. Whoever saves names it by the look and its number, so no address and no rule comes from them. */
  async "browser.sitedata.save.v1"(input: SaveInput | undefined, ctx: DataCtx): Promise<{ source: ShownSource; created: boolean }> {
    const who = mine(ctx), look = await findLook(ctx, input?.look, who.kind);
    if (!look) throw fail("not_found", "That look at the page is over an hour old. Look at the page again.", { reason: "look_gone" });
    const set = look.sets[typeof input?.set === "number" ? input.set : 0];
    if (!set) throw invalid(`set must be a number from 0 to ${look.sets.length - 1}.`);
    const picked = fieldsOf(input?.fields, set), { page, ways, inputs } = withInputs(input?.inputs, look.url, picked.ways), now = Date.now();
    const rows = set.rows.map((r) => Object.fromEntries(picked.fields.map((f) => [f.id, r[f.id] ?? null]))), least = Math.min(...ways.map(leastEvery));
    const s: Source = {
      v: 1, id: newId(), name: name(input?.name, set.name === "List" || set.name === "Table" ? look.title.slice(0, DATA_LIMITS.name) || set.name : set.name), page, ways, fields: picked.fields, ...(set.one ? { one: true } : {}), inputs, look: lookOf(rows, picked.fields),
      every: everyOf(input?.every, ways, least <= 5 ? 15 : 60), agent: true, owner: { kind: who.kind }, past: [], createdAt: now, changedAt: now, ...(look.shy ? { shy: true } : {}),
    };
    const { source, created } = await add(ctx, s);
    // The rows it was made from are its first read, unless a look only kept some of them.
    if (created && set.rows.length < 30) await writeKept(ctx, source.id, inputKey(inputsOf(undefined, inputs)), { rows, at: look.at, changedAt: look.at, way: (ways[0] as Way).from });
    if (who.kind === "agent" && created) await ctx.cap("notify", "toast", { text: `The agent saved website data from ${siteOf(source)}.` }).catch(() => {});
    return { source: shown(source), created };
  },

  async "browser.sitedata.list.v1"(_input: unknown, ctx: DataCtx): Promise<{ sources: (ShownSource & { at?: number; count?: number; problem?: { code: string; says: string; since: number } })[] }> {
    const who = mine(ctx), all = (await readSources(ctx)).filter((s) => who.kind === "person" || (s.agent && s.owner.kind !== "app"));
    return { sources: await Promise.all(all.map(async (s) => {
      const k = await readKept(ctx, s.id, inputKey(inputsOf(undefined, s.inputs)));
      return { ...shown(s), ...(k?.at ? { at: k.at, count: k.rows.length } : {}), ...(k?.problem ? { problem: { code: k.problem.code, says: dataWords(k.problem.code), since: k.problem.since } } : {}) };
    })) };
  },

  async "browser.sitedata.read.v1"(input: { id?: unknown; input?: unknown; fresh?: unknown } | undefined, ctx: DataCtx): Promise<DataAnswer> {
    const who = mine(ctx), s = one(await readSources(ctx), input?.id);
    if (who.kind === "agent" && (!s.agent || s.owner.kind === "app")) throw fail("forbidden", "The person turned this data off for the Agent.", { reason: "agent_off" });
    const from = Date.now(), a = await serve(ctx, s, { input: input?.input, fresh: flag(input?.fresh, "fresh") === true, byPerson: who.kind === "person" && ctx.actor?.kind === "user" });
    if (a.at >= from) await changed(ctx, s.id);
    return a;
  },

  async "browser.sitedata.edit.v1"(input: { id?: unknown; name?: unknown; every?: unknown; agent?: unknown; fields?: unknown } | undefined, ctx: DataCtx): Promise<{ source: ShownSource }> {
    if (mine(ctx).kind !== "person") throw fail("forbidden", "Only the person changes saved website data.");
    const agent = flag(input?.agent, "agent");
    const source = await changeSources(ctx, (all) => {
      const was = one(all, input?.id), picked = fieldsOf(input?.fields, was), next = readSource({ ...was, ...picked, name: name(input?.name, was.name), every: everyOf(input?.every, was.ways, was.every), ...(agent === undefined ? {} : { agent }) });
      if (!next) throw invalid("That is not something this data can be changed to.");
      return { sources: all.map((x) => (x.id === was.id ? next : x)), result: next };
    });
    if (!source) throw fail("internal", "It could not be saved. Try again.");
    await keepLive(ctx, source);
    await changed(ctx, source.id);
    return { source: shown(source) };
  },

  /** The top bar's entry for one: `show` a value of it, `refresh` it, or `stop`. */
  async [LIVE_ACTION](input: { id?: unknown; do?: unknown; field?: unknown; key?: unknown } | undefined, ctx: DataCtx): Promise<{ source: ShownSource; message?: string }> {
    if (mine(ctx).kind !== "person") throw fail("forbidden", "Only the person puts website data in the top bar.");
    const s = one(await readSources(ctx), input?.id);
    if (input?.do === "refresh") { await refreshLive(ctx, s); await changed(ctx, s.id); return { source: shown(s) }; }
    if (input?.do === "stop") return { source: shown(await setLive(ctx, s.id, null)), message: `“${s.name}” is out of the top bar.` };
    if (input?.do !== "show") throw invalid("do must be show, refresh or stop.");
    if (!s.fields.some((f) => f.id === input.field)) throw invalid(`field must be one of ${s.fields.map((f) => f.id).join(", ")}.`);
    if (input.key !== undefined && (typeof input.key !== "string" || input.key.length > 200)) throw invalid("key must be the name of a row.");
    return { source: shown(await setLive(ctx, s.id, { field: input.field as string, ...(input.key ? { key: input.key as string } : {}) })) };
  },
  /** Mini runs this by itself while something is shown. */
  async [TICK_ACTION](_input: unknown, ctx: DataCtx) {
    if (ownerOf(ctx).kind !== "person") throw fail("forbidden", "Mini runs this by itself.");
    return tick(ctx);
  },

  async "browser.sitedata.remove.v1"(input: { id?: unknown } | undefined, ctx: DataCtx): Promise<{ removed: boolean; name: string }> {
    if (mine(ctx).kind !== "person") throw fail("forbidden", "Only the person removes saved website data.");
    const gone = await changeSources(ctx, (all) => { const s = one(all, input?.id); return { sources: all.filter((x) => x.id !== s.id), result: s, drop: [s.id] }; });
    if (gone) await changeEntry<Source[]>(ctx, REMOVED, (had) => [...(Array.isArray(had) ? had : []).filter((x) => x?.id !== gone.id), gone].slice(-REMOVED_MAX));
    if (gone) { await dropLive(ctx, gone); await changed(ctx, gone.id); }
    return { removed: !!gone, name: gone?.name ?? "" };
  },

  /** Take back: a removed one comes back; one that Mini or the person changed goes to how it was before. */
  async "browser.sitedata.undo.v1"(input: { id?: unknown } | undefined, ctx: DataCtx): Promise<{ source: ShownSource }> {
    if (mine(ctx).kind !== "person") throw fail("forbidden", "Only the person changes saved website data.");
    const had = (await removed(ctx)).find((x) => x.id === input?.id);
    const done = await changeSources(ctx, (all) => {
      const s = all.find((x) => x.id === input?.id);
      if (!s) { if (!had) throw fail("not_found", "There is nothing to bring back."); return { sources: [...all, had], result: { source: had, brought: true } }; }
      const [before, ...past] = s.past;
      if (!before) throw fail("conflict", "There is no earlier version of this.");
      const { mendedAt: _m, ...rest } = s, next: Source = { ...rest, ways: before.ways, fields: before.fields, look: before.look, past, changedAt: Date.now() };
      return { sources: all.map((x) => (x.id === s.id ? next : x)), result: { source: next, brought: false } };
    });
    if (!done) throw fail("internal", "It could not be saved. Try again.");
    const { source, brought } = done;
    // What is kept was read the way that was just taken back.
    if (!brought) await dropKept(ctx, source.id);
    else if (source.live) await setLive(ctx, source.id, source.live);
    await changed(ctx, source.id);
    return { source: shown(source) };
  },
};
const removed = async (ctx: DataCtx): Promise<Source[]> => { const v = await get<unknown[]>(ctx, REMOVED); return Array.isArray(v) ? v.map(readSource).filter((s): s is Source => !!s) : []; };

// ------------------------------------------------------------------ for other apps, by way of the host

/** The handler the host calls. It is in no manifest, so nobody else can: the host adds it to its own copy of the app for the call. */
export const HOST_CALL = "browser.sitedata.host.v1";
/** What an app gets to know of a source before it may read it, and all it needs to say which one it means. */
export interface HostSource { id: string; name: string; site: string; sites: string[]; page: string; fields: Field[]; inputs: Input[]; one?: true; every: number; least: number; opens: boolean }
const forHost = (s: Source): HostSource => { const x = shown(s); return { id: x.id, name: x.name, site: x.site, sites: sitesOf(s), page: x.page, fields: x.fields, inputs: x.inputs, ...(x.one ? { one: true } : {}), every: x.every, least: x.least, opens: x.opens }; };
type HostAsk =
  | { op: "list" }
  /** What an app means: a source of the person's, or one the app carries with it. */
  | { op: "find"; appId: string; source: unknown }
  /** The same as an app can carry it to another person's Mini. */
  | { op: "recipe"; appId: string; source: unknown }
  | ({ op: "read"; appId: string; source: unknown } & Wants);

/** The source an app means. One it carries is known by what is in it, so that the same app in another place finds the same one. */
async function meant(ctx: DataCtx, appId: string, v: unknown): Promise<{ s: Source; kept: boolean }> {
  const all = await readSources(ctx);
  if (typeof v === "string") return { s: one(all.filter((s) => s.owner.kind !== "app" || s.owner.appId === appId), v), kept: true };
  const r = readRecipe(v);
  if (!r) throw invalid("source is not website data as Mini writes it.", { reason: "bad_source" });
  const id = `d_a${setName(`${appId}\n${JSON.stringify([r.page, r.fields, r.inputs, r.ways])}`)}`.slice(0, 40), now = Date.now(), have = all.find((s) => s.id === id);
  if (have) return { s: have, kept: true };
  if (all.filter((x) => x.owner.appId === appId).length >= APP_SOURCES) throw fail("conflict", `An app can bring ${APP_SOURCES} of its own sources.`, { reason: "too_many" });
  return { s: { ...r, v: 1, id, agent: false, owner: { kind: "app", appId }, past: [], createdAt: now, changedAt: now }, kept: false };
}
const APP_SOURCES = 12;

export const hostCall = {
  async [HOST_CALL](ask: HostAsk | undefined, ctx: DataCtx): Promise<unknown> {
    const a = ctx.actor;
    if (ctx.task || a?.kind !== "app" || a.appId !== BROWSER) throw fail("forbidden", "Mini runs this by itself.");
    if (ask?.op === "list") return { sources: (await readSources(ctx)).filter((s) => s.owner.kind !== "app").map(forHost) };
    if (ask?.op === "find" || ask?.op === "recipe" || ask?.op === "read") {
      if (typeof ask.appId !== "string" || !ask.appId) throw invalid("appId is missing.");
      const { s, kept } = await meant(ctx, ask.appId, ask.source);
      if (ask.op === "find") return { source: forHost(s) };
      if (ask.op === "recipe") return { recipe: recipeOf(s) };
      // Kept once the person said yes to it, which the host asked before it reads.
      if (!kept) await changeSources(ctx, (all) => (all.some((x) => x.id === s.id) || all.length >= DATA_LIMITS.sources ? null : { sources: [...all, s], result: true }));
      return serve(ctx, s, { input: ask.input, fresh: ask.fresh === true, ...(typeof ask.maxAge === "number" ? { maxAge: ask.maxAge } : {}) });
    }
    throw invalid("Not a call of Mini’s.");
  },
};

/** What an app carries of a source, so that it works on another person's Mini too: where the data is and what it looks like, no rows. */
export const recipeOf = (s: Source): Recipe => ({ name: s.name, page: s.page, ways: s.ways, fields: s.fields, inputs: s.inputs, look: { ...s.look, keys: [] }, ...(s.one ? { one: true } : {}), every: s.every });
