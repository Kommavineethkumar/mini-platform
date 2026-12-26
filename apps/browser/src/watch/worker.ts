// The page watcher's actions, answered by the Browser's headless worker, so all of it works with no Browser view open.
// What each takes and answers is documented in docs/design/page-watch.md; the deciding is core/step.ts, the reading load.ts.
import { admit, dayOf, emptyLedger, finished, started, type Conditions, type Ledger, type Power } from "../core/backgroundLimits";
import { readPartRef, type PartRef } from "../core/pagePart";
import { onNeverList, readNeverList, NEVER_KV_KEY } from "../core/lookAgain";
import { blockedBy, parsePolicy } from "../core/orgRules";
import { KV, type Tab, type TabsState } from "../core/types";
import type { ParsedPost } from "../../../articles/src/core/feed";
import { carriesSignIn } from "@mini/types/pageAddress";
import { quietUntil, readPrefs } from "../core/updateSummary";
import { atOf, everyOf, everyWords, isDue, tickMinutes } from "./core/cadence";
import { lasting, readingProblem } from "./core/health";
import { answerOf, question, SYSTEM } from "./core/meaning";
import { clean, hostName, watchUrl } from "./core/page";
import { samePart } from "./core/part";
import { readTableRef, sameTable, type TableRef } from "./table/ref";
import { forgetTable, startTable, type StartedTable, tableCheck, type TableLink, tableOf as fileOf, tableWords, tellTables } from "./table/link";
import { goesOn, judge, ruleOf, ruleWords, type Verdict } from "./core/rule";
import { isShopRule, judgeShop, readChoice, readPoints, readShopText, sells, shopNow } from "./core/shop";
import { ended, failed, look, settle, type Settled } from "./core/step";
import { APART, noticed, problemWords, seenWords, troubleOf, worthNotice, type Seen, type Trouble, type Waits } from "./core/trouble";
import { ASK_MAX, ASKS_A_DAY, CHECKS_KEPT, DAY, DAYS_MAX, DEFAULT_DAYS, REF_MAX, TITLE_MAX, WATCHES_MAX, type Check, type Memory, type ProblemCode, type Watch, tellsPerson, type WatchEvent, type Reading, type Rule, type ShopState, type WatchOwner } from "./core/types";
import { plansOn } from "../shop/core/plans";
import { settleAnswer } from "../pageAnswer/core/step";
import { enoughFor as drawnFor, kept, readFor, whole, type Reader } from "../pageAnswer/read";
import { type Also, fromLook, loadPage, type Blocked, type Loaded, type Ways } from "./load";
import { loadPosts, postsHere } from "./posts/load";
import { knownOf } from "./posts/posts";
import { knownBefore, settlePosts } from "./posts/step";
import { forgetLog, logCheck, tellLogs } from "./log/log";
import { changeWatches, get, mendTimes, readChecks, readEvents, readMemory, readPrices, readWatches, saveCheck, sound, WATCH_KV } from "./store";
import { isActionOf, notifyTrouble, tellSinks, type TellCtx } from "./tell";
import { everyTime } from "./news";
import { readUpdates, setSeen, silentUntil, tellBack, tellPerson, UPDATES_ACTION } from "./updates";
import { publishUpdates } from "./updatesSidebar";

export interface Ctx extends TellCtx { actor?: { kind?: string; appId?: string }; task?: string; settings?: Record<string, unknown>; /** The organisation's published policy, by area. */ policy?: Record<string, Record<string, unknown>> }

const BROWSER = "dev.mini.browser", DASHBOARD = "dev.mini.dashboard";
export const TICK_ID = "watch.tick", TICK_ACTION = "browser.watch.tick.v1";
/** One tick stops starting checks after this; what is left is still due at the next. */
const TICK_MS = 100_000, MODEL_MS = 45_000;
/** This many sites that did not answer, and none that did: the connection is gone. */
const LOST = 3;

const fail = (code: string, message: string, detail?: Record<string, unknown>) => Object.assign(new Error(message), { code, ...(detail ? { detail } : {}) });
const invalid = (message: string, detail?: Record<string, unknown>) => fail("invalid_input", message, detail);
const newId = () => `w_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

// ------------------------------------------------------------------ who asks

/** The person (Mini, or the Browser's own view and timer), an agent (also one behind an app's call), or another app. */
export function ownerOf(ctx: Ctx): WatchOwner {
  const a = ctx.actor;
  if (ctx.task || a?.kind === "agent" || a?.kind === "external") return { kind: "agent" };
  return a?.kind === "app" && a.appId !== BROWSER ? { kind: "app", appId: a.appId ?? "" } : { kind: "person" };
}
/** An app sees the watches it made and no others: what a person waits for is nobody else's business. */
const visible = (w: Watch, who: WatchOwner): boolean => who.kind !== "app" || w.owner.appId === who.appId;
const ownOne = (watches: readonly Watch[], id: unknown, who: WatchOwner): Watch => {
  const w = typeof id === "string" ? watches.find((x) => x.id === id && visible(x, who)) : undefined;
  if (!w) throw fail("not_found", "This page is not being watched.");
  return w;
};

// ------------------------------------------------------------------ what is asked for

export interface WatchInput {
  url?: unknown; ask?: unknown; title?: unknown; every?: unknown; at?: unknown; once?: unknown; days?: unknown;
  tell?: unknown; answer?: unknown; allowModel?: unknown; ref?: unknown; call?: unknown; private?: unknown; tabId?: unknown; check?: unknown; part?: unknown; table?: unknown; shop?: unknown;
}
const textOf = (v: unknown, name: string, max: number): string => {
  if (v === undefined || v === null) return "";
  if (typeof v !== "string" || v.length > max * 4) throw invalid(`${name} must be text of at most ${max} characters.`);
  const s = clean(v);
  if (s.length > max) throw invalid(`${name} must be text of at most ${max} characters.`);
  return s;
};
/** `answer`: the words name the one thing wanted from the page, brought each time or only when it is another one. */
const ruleFor = (ask: string, answer: unknown): Rule => {
  if (answer === undefined || answer === null) return ruleOf(ask);
  if (answer !== "each" && answer !== "different") throw invalid('answer must be "each" or "different".');
  if (!ask) throw invalid("ask must say what you want from the page.");
  return { kind: "answer", speak: answer };
};
const flag = (v: unknown, name: string): boolean | undefined => { if (v === undefined || v === null) return undefined; if (typeof v !== "boolean") throw invalid(`${name} must be true or false.`); return v; };

/** The part of the page to watch: undefined when it is not spoken of, null for the whole page. */
function partOf(v: unknown): PartRef | null | undefined {
  if (v === undefined || v === null) return v;
  const part = readPartRef(v);
  if (!part) throw invalid("part must be a part of a page as Mini's picker describes it.", { reason: "bad_part" });
  return part;
}

/** The table to keep up to date. Only the person sets that up, from the page in front of them. */
function tableOf(v: unknown, who: WatchOwner): TableRef | undefined {
  if (v === undefined || v === null) return undefined;
  if (who.kind !== "person") throw fail("forbidden", "Only the person can have a table kept up to date.");
  const table = readTableRef(v);
  if (!table) throw invalid("table must be a table of a page as Mini reads it.", { reason: "bad_table" });
  return table;
}

/** The parts of a watch the caller chose, checked. Only what was given is in it. */
function chosen(input: WatchInput, own = false): Partial<Pick<Watch, "ask" | "title" | "every" | "at" | "once" | "tell" | "allowModel" | "ref">> & { days?: number } {
  const out: ReturnType<typeof chosen> = {};
  if (input.ask !== undefined) out.ask = textOf(input.ask, "ask", ASK_MAX);
  if (input.title !== undefined) out.title = textOf(input.title, "title", TITLE_MAX);
  if (input.ref !== undefined) out.ref = textOf(input.ref, "ref", REF_MAX);
  if (input.every !== undefined) {
    const every = everyOf(input.every);
    if (every === null) throw invalid('every must be "hour", "day", "week", "month", a time such as "30m" or "6h", or minutes, from 15 minutes to 31 days.');
    out.every = every;
  }
  if (input.at !== undefined && input.at !== null) {
    const at = atOf(input.at);
    if (!at) throw invalid('at must be a time of day such as "08:00".');
    out.at = at;
  }
  const once = flag(input.once, "once"), allow = flag(input.allowModel, "allowModel");
  if (once !== undefined) out.once = once;
  if (allow !== undefined) out.allowModel = allow;
  if (input.tell !== undefined) { if (input.tell !== "summary" && input.tell !== "notice" && input.tell !== "quiet" && !(input.tell === "off" && own)) throw invalid('tell must be "summary", "notice" or "quiet".'); out.tell = input.tell; }
  if (input.days !== undefined) { if (typeof input.days !== "number" || !Number.isInteger(input.days) || input.days < 1 || input.days > DAYS_MAX) throw invalid(`days must be a whole number from 1 to ${DAYS_MAX}.`); out.days = input.days; }
  return out;
}

/** Which size, or which of the page's numbers, a price is meant to be. Undefined when nothing was said, `{}` to take it back. */
function choiceOf(input: WatchInput | undefined): ShopState | undefined {
  if (input?.shop === undefined) return undefined;
  const choice = input.shop === null ? {} : readChoice(input.shop);
  if (!choice) throw invalid("shop must be { size } with the size as the shop writes it, or { pick } as Mini's price reader gives it.");
  return choice;
}

/** A page Mini may look at by itself: public, not on the list of sites whose pages Mini never keeps, and not from a private tab. */
export async function pageToWatch(ctx: Ctx, input: WatchInput): Promise<string> {
  if (flag(input.private, "private")) throw fail("forbidden", "Pages in private tabs are never watched.", { reason: "private" });
  if (input.tabId !== undefined) {
    // A private tab is not in the list the worker can read. One it does not find is refused as if it were private.
    const tab = typeof input.tabId === "string" ? await tabOf(ctx, input.tabId) : undefined;
    if (!tab || tab.private) throw fail("forbidden", "Pages in private tabs are never watched.", { reason: "private" });
  }
  const url = watchUrl(input.url);
  if (!url) throw invalid("url must be the address of a page on the public web.", { reason: "not_public" });
  if (carriesSignIn(url)) throw invalid("This link may hold a sign-in code, so Mini does not keep it. Open it instead.", { reason: "sign_in_link" });
  if (onNeverList(url, readNeverList(await get(ctx, NEVER_KV_KEY).catch(() => undefined)))) throw fail("forbidden", "Mini never keeps pages from this site, so it cannot watch them.", { reason: "never_kept" });
  return url;
}
async function tabOf(ctx: Ctx, id: string): Promise<Tab | undefined> {
  const root = await get<TabsState & { shards?: number }>(ctx, KV.tabs), found = root?.tabs?.find((t) => t.id === id);
  if (found || !root?.shards) return found;
  const shards = await Promise.all(Array.from({ length: Math.min(root.shards, 32) }, (_, i) => get<TabsState>(ctx, `${KV.tabs}.shard.${i + 1}`).catch(() => undefined)));
  return shards.flatMap((s) => s?.tabs ?? []).find((t) => t.id === id);
}

export const modelReady = async (ctx: Ctx): Promise<boolean> => {
  try { return ((await ctx.cap("model", "models", {}))?.models?.length ?? 0) > 0; } catch { return false; }
};
/** Words only a model can check need the person's yes: the page's text leaves for the service they chose. */
function needYes(w: Pick<Watch, "rule" | "allowModel" | "ask" | "part">): void {
  if (w.rule.kind === "meaning" && !w.allowModel) throw invalid("Mini needs your AI service to understand this. Say yes to that, or put the exact words to look for in quotes.", { reason: "needs_model", means: ruleWords(w.rule, w.ask, !!w.part) });
}

// ------------------------------------------------------------------ what is answered

/** A watch as every action gives it: the stored one, with the sentences a screen needs. `title` and `quote` are the page's words. */
export type ShownWatch = Watch & { means: string; when: string; problemSays?: string; trouble?: Trouble; /** The file its table is kept in, and what stands in the way. Only for the person. */ file?: TableLink } & Seen;
export const shown = (w: Watch, waits?: Waits): ShownWatch => ({ ...w, ...seenWords(w, Date.now(), waits), title: w.title || hostName(w.url), means: w.table ? tableWords(w.table) : ruleWords(w.rule, w.ask, !!w.part), when: everyWords(w.every, w.at), ...(w.problem ? { problemSays: problemWords(w.problem.code), trouble: troubleOf(w.problem, w.url) } : {}) });

/** When the person last heard that pages cannot be checked, and why due checks wait. */
interface TroubleState { at?: number; waits?: Waits }
const troubleState = async (ctx: Ctx): Promise<TroubleState> => (await get<TroubleState>(ctx, WATCH_KV.trouble).catch(() => undefined)) ?? {};

// ------------------------------------------------------------------ the schedule

/** One entry of the host's scheduler for all watches, there only while something is watched. Written only when it has to change. */
async function syncSchedule(ctx: Ctx, watches: readonly Watch[], behind = false): Promise<void> {
  const every = tickMinutes(watches, behind);
  const held = ((await ctx.cap("schedule", "list", {}))?.schedules as { id?: string; enabled?: boolean; spec?: { kind?: string; minutes?: number } }[] | undefined)?.find((s) => s.id === TICK_ID);
  if (every === null) { if (held) await ctx.cap("schedule", "remove", { id: TICK_ID }); return; }
  if (held?.enabled && held.spec?.kind === "every" && held.spec.minutes === every) return;
  await ctx.cap("schedule", "set", { id: TICK_ID, action: TICK_ACTION, every: `${every}m`, enabled: true, label: "Check the pages you watch" });
}

/** Free memory, a busy processor, the battery and "Pause background work" (core/backgroundLimits.ts). An older Mini cannot say: nothing waits then. */
const conditions = async (ctx: Ctx): Promise<Conditions> => ((await ctx.cap("host.webview", "conditions", {}).catch(() => null)) as Conditions | null) ?? {};

// ------------------------------------------------------------------ one check

export async function askModel(ctx: Ctx, text: string, system = SYSTEM, maxTokens = 300): Promise<unknown> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    // No tools and nothing of the person's but the sentence they wrote for this.
    return await Promise.race([
      ctx.cap("model", "complete", { task: "watch", system, messages: [{ role: "user", content: text }], maxTokens, stream: false }),
      new Promise((_, reject) => { timer = setTimeout(() => reject(fail("timeout", "The model did not answer.")), MODEL_MS); }),
    ]);
  } finally { clearTimeout(timer); }
}

const plansOf = ({ url, title, lines, data, shop }: Reading) => plansOn({ url, title, lines, data, ...shop });

/** The person's model as the reader of an answer, `left` times at most. */
export const readerOf = (ctx: Ctx, allowed: boolean, left: number): Reader => ({ left, may: async () => allowed && (await modelReady(ctx)), ask: (system, text) => askModel(ctx, text, system, 900) });

/** One look of a watch that brings an answer. */
async function answerCheck(ctx: Ctx, w: Watch, memory: Memory | undefined, read: Reading, o: { took(): { now: number; ms: number }; day: string; asked: number; tomorrow: number }): Promise<{ watch: Watch; s: Settled }> {
  const page = whole(read), part = kept(page), seen = look(w, memory, part);
  if (seen.problem) return { watch: w, s: failed(w, seen.problem, { ...o.took(), ...(seen.to ? { to: seen.to } : {}) }) };
  if (seen.less) return { watch: w, s: settle(w, seen, page, null, o.took()) };
  const home = seen.home ? { ...part, url: seen.home } : part;
  // The very same page says the very same thing. Of a very long one only the start is remembered, so it is read again.
  if (part === page && w.answer && w.answer.says !== "unsure" && seen.diff && !seen.diff.added.length && !seen.diff.gone.length) return { watch: w, s: settleAnswer(w, home, w.answer, o.took()) };
  const got = await readFor(w.ask, page, readerOf(ctx, w.allowModel, ASKS_A_DAY - o.asked), w.answer);
  const watch = got.asks ? { ...w, asked: { day: o.day, n: o.asked + got.asks } } : w;
  if ("answer" in got) return { watch, s: settleAnswer(watch, home, got.answer, o.took()) };
  return { watch, s: got.problem === "enough" ? settle(watch, seen, page, null, { ...o.took(), tomorrow: o.tomorrow }) : failed(watch, got.problem, o.took()) };
}

/** A price that a script draws is not in the page's own text: then the page is worth opening. */
const enoughFor = (rule: Rule, held: ShopState | undefined): { enough?: (r: Reading) => boolean } => (isShopRule(rule) ? { enough: (r) => !shopNow(r, rule, held).problem } : {});

/** What the form says of the posts a page lists: how many, and the newest by name. */
const postsNow = (posts: readonly ParsedPost[]): { n: number; newest: string[] } => ({ n: posts.length, newest: knownOf(posts.slice(0, 3)).map((k) => k.title) });

/** A page that sells something and shows no price: its own script may still draw it. */
const priceless = (p: Reading): boolean => { const r = readShopText(p); return sells(r) && !r.price && !r.choices.length && r.stock.state !== "out"; };

/** Most sites of one list that an engine takes. A longer one still counts in full for every address Mini asks for itself. */
const SITES_MAX = 2000;
/** Whether the organisation's rules keep Mini from a page. Asked of the address, and again of the one the page ended up at. */
export function blockedFor(ctx: Pick<Ctx, "policy">, who: WatchOwner): Blocked {
  const policy = parsePolicy({ policy: ctx.policy });
  const agent = who.kind === "agent", sites = policy.blockedDomains.flatMap((d) => { const site = d.split("/")[0]; return site ? [site] : []; }).slice(0, SITES_MAX);
  // An engine takes no `only` to mean anywhere, so a list where nothing is understood names a site that is none.
  const only = !agent ? [] : policy.agentDomains.length ? policy.agentDomains.slice(0, SITES_MAX) : policy.agentUnread ? ["none.invalid"] : [];
  return Object.assign((url: string) => !!blockedBy(url, { agent }, policy), { held: { ...(sites.length ? { sites } : {}), ...(only.length ? { only } : {}), ...(policy.httpsOnly ? { httpsOnly: true as const } : {}) } });
}

/** How a watch reads its page: the whole of it as text, one part or table of it, as a shop's, or once it is drawn. */
const waysOf = (w: Watch): Ways => ({ ...(w.via ? { via: w.via } : {}), ...(w.table ? { table: w.table } : w.part ? { part: w.part } : {}), ...(w.rule.kind === "answer" ? { drawn: drawnFor(w.ask) } : enoughFor(w.rule, w.shop)) });
/** What the other watches of a page need of it when it is opened. */
const alsoOf = (others: readonly Watch[]): Also => { const drawn = others.filter((x) => x.via === "page"); return { shop: drawn.some((x) => isShopRule(x.rule) && !x.part), parts: drawn.some((x) => !!x.part) }; };

type Ran = { watch: Watch; check: Check; events: WatchEvent[] };
/** A look that brought no answer, not saved yet: whether the site or the connection failed is known once others were asked. */
type NoAnswer = { before: Watch; settled: Settled };
const NO_ANSWER: ReadonlySet<ProblemCode> = new Set<ProblemCode>(["offline", "no_site", "slow"]);
/** Problems that say nothing about the connection either way. */
const NOT_ASKED: ReadonlySet<ProblemCode> = new Set<ProblemCode>(["blocked", "not_allowed", "not_public", "never_kept", "mini_error"]);

async function save(ctx: Ctx, before: Watch, s: Settled): Promise<Ran | null> {
  const saved = await saveCheck(ctx, before, s);
  return saved && { watch: saved.watch, check: s.check, events: saved.events };
}

/** Read the page and judge it. A check that breaks is a failed one like any other: a watch never stays due without a word. */
async function runCheck(ctx: Ctx, w: Watch, allowed: { loadMs: number; loadBytes: number }, o: { waiting: boolean; power?: Power }): Promise<{ settled: Settled; page?: Loaded; bytes: number }> {
  const from = Date.now(), blocked = blockedFor(ctx, w.owner);
  if (blocked(w.url)) return { settled: failed(w, "blocked", { now: from, ms: 0 }), bytes: 0 };
  if (listsPosts(w)) return postsCheck(ctx, w, allowed, { ...o, from, blocked });
  const also = alsoOf(await samePage(ctx, w));
  const [memory, page] = await Promise.all([readMemory(ctx, w.id), loadPage(ctx, w.url, { ...waysOf(w), allowed, waiting: o.waiting, blocked, also }).catch((e): Loaded => {
    ctx.log?.("page watch: a page could not be read", String((e as { code?: string })?.code ?? "error"));
    return { ok: false, problem: "mini_error", bytes: 0 };
  })]);
  return { settled: await judged(ctx, w, memory, page, { from, ...(o.power ? { power: o.power } : {}) }), page, bytes: page.bytes };
}
/** New posts of a whole site or page are read in a way of their own (posts/). A part of a page that a person picked is compared like any other. */
const listsPosts = (w: Pick<Watch, "rule" | "part">): boolean => w.rule.kind === "posts" && !w.part;
async function postsCheck(ctx: Ctx, w: Watch, allowed: { loadMs: number; loadBytes: number }, o: { waiting: boolean; power?: Power; from: number; blocked: Blocked }): Promise<{ settled: Settled; bytes: number }> {
  const memory = await readMemory(ctx, w.id), { etag: _e, modified: _m, ...place } = w.posts ?? { from: "page" as const };
  // Without what was known, "nothing is different" would say nothing.
  const was = w.posts && (memory?.posts ? w.posts : place);
  const before = knownBefore(w, memory);
  const got = await loadPosts(ctx, w.url, { ...(was ? { was } : {}), ...(before ? { before } : {}), allowed, waiting: o.waiting, blocked: o.blocked }).catch((e) => {
    ctx.log?.("page watch: posts could not be read", String((e as { code?: string })?.code ?? "error"));
    return { ok: false as const, problem: "mini_error" as const, bytes: 0 };
  });
  const took = { now: Date.now(), ms: Date.now() - o.from, ...(o.power ? { power: o.power } : {}) };
  return { settled: got.ok ? settlePosts(w, memory, got, took) : failed(w, got.problem, { ...took, ...("retryAfter" in got && got.retryAfter ? { retryAfter: got.retryAfter } : {}) }), bytes: got.bytes };
}
/** What a page that was loaded means for one watch. */
async function judged(ctx: Ctx, w: Watch, memory: Memory | undefined, page: Loaded, o: { from: number; power?: Power }): Promise<Settled> {
  const blocked = blockedFor(ctx, w.owner);
  const took = () => ({ now: Date.now(), ms: Date.now() - o.from, ...(o.power ? { power: o.power } : {}) });
  let watch = w, s: Settled;
  if (!page.ok) s = failed(w, page.problem, { ...took(), ...(page.retryAfter ? { retryAfter: page.retryAfter } : {}) });
  else if (blocked(page.reading.url)) s = failed(w, "blocked", took());
  else {
    const day = dayOf(Date.now()), asked = w.asked?.day === day ? w.asked.n : 0;
    const d = new Date(Date.now()), tomorrow = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, 0, 5).getTime();
    const seen = w.rule.kind === "answer" ? {} : look(w, memory, page.reading);
    if (w.rule.kind === "answer") ({ s } = await answerCheck(ctx, w, memory, page.reading, { took, day, asked, tomorrow }));
    else if (seen.problem) s = failed(w, seen.problem, { ...took(), ...(seen.to ? { to: seen.to } : {}) });
    else if (seen.less || seen.verdict) s = settle(w, seen, page.reading, seen.verdict ?? null, took());
    else {
      if (!w.allowModel || !(await modelReady(ctx))) s = failed(w, "no_model", took());
      else if (asked >= ASKS_A_DAY) s = settle(w, seen, page.reading, null, { ...took(), tomorrow });
      else {
        watch = { ...w, asked: { day, n: asked + 1 } };
        const { text, sent } = question(w.ask, page.reading, seen.diff, day);
        let verdict: Verdict | undefined;
        try { verdict = answerOf(await askModel(ctx, text), page.reading, seen.diff, sent); } catch (e) { ctx.log?.("page watch: model", String((e as { code?: string })?.code ?? "error")); }
        s = verdict ? settle(watch, seen, page.reading, verdict, took()) : failed(watch, "model_failed", took());
      }
    }
  }
  return s;
}

/** Load a page within what background pages may cost, and count it. `held` says until when it has to wait. */
export async function withinLimits<T>(ctx: Ctx, id: string, ask: { dueAt?: number; byPerson: boolean }, load: (allowed: { loadMs: number; loadBytes: number }, computer: Conditions) => Promise<{ out: T; bytes: number }>): Promise<{ out: T } | { held: number; why: Waits }> {
  const computer = await conditions(ctx);
  const now = Date.now(), ledger = (await get<Ledger>(ctx, WATCH_KV.ledger)) ?? emptyLedger(now);
  const may = admit(ledger, { dueAt: ask.dueAt ?? now, byPerson: ask.byPerson }, now, computer);
  if (!may.go) return { held: may.retryAt, why: may.why };
  await ctx.cap("storage.kv", "set", { key: WATCH_KV.ledger, value: started(ledger, id, now) });
  let bytes: number | undefined;
  try {
    const r = await load(may, computer);
    bytes = r.bytes;
    return { out: r.out };
  } finally {
    const held = (await get<Ledger>(ctx, WATCH_KV.ledger).catch(() => undefined)) ?? emptyLedger(Date.now());
    await ctx.cap("storage.kv", "set", { key: WATCH_KV.ledger, value: finished(held, id, Date.now(), bytes) }).catch(() => {});
  }
}
type Looked = { settled: Settled; page?: Loaded };
/** The last page that was read, for the watches of the same page that take the same look (`catchUp`). */
let lastLook: { id: string; url: string; at: number; page: Loaded } | undefined;
async function lookAt(ctx: Ctx, w: Watch, byPerson: boolean): Promise<Looked | { held: number; why: Waits }> {
  const r = await withinLimits(ctx, w.id, { ...(w.nextAt ? { dueAt: w.nextAt } : {}), byPerson }, async (allowed, { power, online }) => {
    const { bytes, ...out } = await runCheck(ctx, w, allowed, { waiting: byPerson, ...(power ? { power } : {}) }), { check, watch } = out.settled;
    // Pressed without a connection: that is what failed, not the site.
    if (online === false && watch.problem && NO_ANSWER.has(watch.problem.code)) out.settled = failed(w, "no_connection", { now: check.at, ms: check.ms });
    return { out, bytes };
  });
  if ("held" in r) return r;
  lastLook = r.out.page?.ok ? { id: w.id, url: w.url, at: Date.now(), page: r.out.page } : undefined;
  return r.out;
}
/** Two looks this near are one look: a page that is away until it changes comes back only when two agree. */
const APART_MS = 55_000;
/** The other watches of the page `w` watches that can go by the same look. New posts are read in a way of their own, often from a feed. */
const samePage = async (ctx: Ctx, w: Watch): Promise<Watch[]> => (listsPosts(w) ? [] : (await readWatches(ctx)).filter((x) => x.id !== w.id && x.url === w.url && x.status === "on" && !listsPosts(x)));
/** Saves what a page that was loaded for another watch means for this one. Null: it needs a look of its own. Telling the person is the caller's. */
async function alsoFor(ctx: Ctx, w: Watch, page: Loaded): Promise<Ran | null> {
  const own = page.ok && page.look && !blockedFor(ctx, w.owner)(w.url) ? fromLook(page.look, waysOf(w)) : null;
  // What was read in another way is not compared.
  if (!own || (w.via && w.via !== own.reading.via)) return null;
  const ran = await save(ctx, w, await judged(ctx, w, await readMemory(ctx, w.id), own, { from: Date.now() }));
  if (!ran) return null;
  await tellSinks(ctx, ran.events, ran.watch);
  await keepUp(ctx, ran, own);
  return ran;
}
/** After a check is saved: its row for the log, and its table for Tables. True: the person is to be told of what stands in the way. */
async function keepUp(ctx: Ctx, ran: Ran, page: Loaded | undefined): Promise<boolean> {
  const log = await logCheck(ctx, ran.watch, ran.check), table = ran.watch.table ? await tableCheck(ctx, ran.watch, ran.check, page?.ok ? page.table : undefined) : false;
  return log || table;
}
/** One look serves every watch of the page that is due, and a page that is away until it changes: the site is asked once. Answers what they found. */
async function shareLook(ctx: Ctx, w: Watch, page: Loaded | undefined): Promise<Ran[]> {
  const out: Ran[] = [];
  if (!page?.ok) return out;
  for (const x of await samePage(ctx, w)) {
    const now = Date.now(), takes = x.tell === "off" ? now - (x.lastAt ?? 0) >= APART_MS : isDue(x, now);
    const ran = takes ? await alsoFor(ctx, x, page) : null;
    if (ran) out.push(ran);
  }
  return out;
}
/**
 * A page that was away is back because it changed: what the person watches of that page is looked at too, by the same look where it can be,
 * also when its time has not come. So it does not find the same change later as news of its own, and what they waited for is said with it.
 * An answer they want every time keeps to its times. Telling is the caller's (`tellDue`). False: one of them has to wait for another page.
 */
export async function catchUp(ctx: Ctx, w: Watch): Promise<boolean> {
  const page = lastLook?.url === w.url && Date.now() - lastLook.at < 2 * APART_MS ? lastLook.page : undefined;
  let all = true;
  const take = async (x: Watch): Promise<Ran | null> => {
    const ran = page && (await alsoFor(ctx, x, page));
    if (ran) return ran;
    const r = await checkOne(ctx, x);
    if ("held" in r) { all = false; return null; }
    if (r.ran) { await tellSinks(ctx, r.ran.events, r.ran.watch); await keepUp(ctx, r.ran, r.page); }
    return r.ran;
  };
  const watches = (await readWatches(ctx)).filter((x) => x.id !== w.id && x.url === w.url && x.status === "on" && tellsPerson(x) && !everyTime(x));
  for (const x of watches.filter((x) => (x.lastOkAt ?? 0) < (w.lastOkAt ?? 0) - APART_MS)) {
    const ran = await take(x);
    // It wants a second look before it believes this one. Two looks have agreed already.
    if (ran?.check.result === "again" && ran.watch.confirm) await take(ran.watch);
  }
  if (watches.length) await syncSchedule(ctx, await readWatches(ctx));
  return all;
}
const heldNow = (retryAt: number) => fail("conflict", "Mini is busy with other pages. Try again in a moment.", { reason: "held", retryAt });

/** When the person's quiet hours end, if they are on now. */
const quietNow = (ctx: Ctx): number | null => quietUntil(Date.now(), readPrefs(ctx.settings).quiet);
/** The sidebar, the schedule and what the person is told follow every change to the watches. Failing to tell must not lose the change itself: the next look tells. */
async function follow(ctx: Ctx): Promise<void> {
  await publishUpdates(ctx).catch((e) => ctx.log?.("page watch: the sidebar was not brought in step", String((e as { code?: string })?.code ?? "error")));
  await tellDue(ctx).catch((e) => ctx.log?.("page watch: telling failed", String((e as { code?: string })?.code ?? "error")));
}
/** Pages that cannot be checked and logs that cannot go on are told of when the quiet ends, not the next time one of them happens to be looked at. */
export async function tellDue(ctx: Ctx) {
  const quiet = quietNow(ctx), wakes = quiet !== null && (await inTrouble(ctx, await troubleState(ctx))).length ? [quiet] : [];
  const logs = await tellLogs(ctx, await readWatches(ctx), () => silentUntil(ctx)).catch((e) => { ctx.log?.("page watch: telling of a log failed", String((e as { code?: string })?.code ?? "error")); return null; });
  if (logs !== null) wakes.push(logs);
  const tables = await tellTables(ctx, await readWatches(ctx), () => silentUntil(ctx)).catch((e) => { ctx.log?.("page watch: telling of a table failed", String((e as { code?: string })?.code ?? "error")); return null; });
  if (tables !== null) wakes.push(tables);
  // First, so that a page that is back is told of by that, and not again as a watched one.
  const back = await tellBack(ctx, (id) => tabOf(ctx, id)).catch((e) => { ctx.log?.("page watch: telling of a page that is back failed", String((e as { code?: string })?.code ?? "error")); return null; });
  if (back !== null) wakes.push(back);
  return tellPerson(ctx, wakes.length ? Math.min(...wakes) : null);
}
/** Mini itself: its schedule, or the person in the Browser's own view. */
export function onlyMini(ctx: Ctx): void {
  const a = ctx.actor;
  if (ctx.task || !(a?.kind === "system" || a?.kind === "user" || (a?.kind === "app" && a.appId === BROWSER))) throw fail("forbidden", "Mini runs this by itself.");
}
async function checkOne(ctx: Ctx, w: Watch): Promise<{ ran: Ran | null; page?: Loaded } | { held: number }> {
  const s = await lookAt(ctx, w, true);
  return "held" in s ? s : { ran: await save(ctx, w, s.settled), ...(s.page ? { page: s.page } : {}) };
}

async function inTrouble(ctx: Ctx, was: TroubleState, now = Date.now()): Promise<Watch[]> {
  if (was.at !== undefined && now >= was.at && now - was.at < APART) return [];
  const due = (await readWatches(ctx)).filter((w) => worthNotice(w, now));
  if (!due.some((w) => w.problem?.code === "never_kept")) return due;
  // A site the person has since put on the list Mini never keeps pages of is not spoken of, as in watch/updates.ts.
  const hosts = readNeverList(await get(ctx, NEVER_KV_KEY).catch(() => undefined));
  return due.filter((w) => !onNeverList(w.url, hosts));
}
/** Tell of pages that cannot be checked, all in one notice and never in quiet hours, and remember who was named. */
async function tellTrouble(ctx: Ctx, waits: Waits | undefined): Promise<void> {
  const now = Date.now(), was = await troubleState(ctx);
  const names = quietNow(ctx) !== null ? [] : await inTrouble(ctx, was, now);
  if (names.length) {
    await notifyTrouble(ctx, names);
    const ids = new Set(names.map((w) => w.id));
    await changeWatches(ctx, (watches) => ({ watches: watches.map((w) => (ids.has(w.id) && w.problem ? { ...w, noticed: noticed(w, now) } : w)), result: true }));
  }
  const next: TroubleState = { ...(names.length ? { at: now } : was.at !== undefined ? { at: was.at } : {}), ...(waits ? { waits } : {}) };
  if (next.at !== was.at || next.waits !== was.waits) await ctx.cap("storage.kv", "set", { key: WATCH_KV.trouble, value: next });
}

// ------------------------------------------------------------------ the actions

export const watchActions = {
  /**
   * What Mini makes of the words, before anything is set up. `quietUntil`: when the person's quiet hours end if they are on now, so an app
   * that tells of its own watches can keep to them. Here and not with the list, which holds private content: another app's background run
   * would raise a question to the person each time it read that.
   */
  async "browser.watch.plan.v1"(input: { ask?: unknown; part?: unknown } | undefined, ctx: Ctx) {
    const ask = textOf(input?.ask, "ask", ASK_MAX), rule = ruleOf(ask), needsModel = rule.kind === "meaning";
    return { rule, means: ruleWords(rule, ask, !!input?.part), needsModel, modelReady: needsModel ? await modelReady(ctx) : null, quietUntil: quietNow(ctx) };
  },

  /**
   * What a check would find on the page now, before anything is set up: the same reading, the same rules. Nothing is kept of it. The
   * person's own form gets the page's lines too, so that it can answer as they type without asking the site again.
   */
  async "browser.watch.try.v1"(input: WatchInput | undefined, ctx: Ctx) {
    const who = ownerOf(ctx), { ask = "", allowModel = false } = chosen(input ?? {}), url = await pageToWatch(ctx, input ?? {}), rule = ruleOf(ask), choice = choiceOf(input), blocked = blockedFor(ctx, who);
    needYes({ rule, ask, allowModel });
    if (blocked(url)) return { means: ruleWords(rule, ask), title: "", met: null, problem: { code: "blocked" as const, says: problemWords("blocked"), lasting: true } };
    if (rule.kind === "posts") {
      const got = await withinLimits(ctx, "try", { byPerson: true }, async (allowed) => { const out = await loadPosts(ctx, url, { allowed, blocked, waiting: true }); return { out, bytes: out.bytes }; });
      if ("held" in got) throw heldNow(got.held);
      const says = { means: ruleWords(rule, ask), title: "", met: null as boolean | null };
      if (!got.out.ok) return { ...says, problem: { code: got.out.problem, says: problemWords(got.out.problem), lasting: lasting(got.out.problem) } };
      return { ...says, title: got.out.title || hostName(url), met: false, posts: postsNow(got.out.posts) };
    }
    const r = await withinLimits(ctx, "try", { byPerson: true }, async (allowed) => { const page = await loadPage(ctx, url, { allowed, blocked, html: who.kind === "person", enough: (p) => (isShopRule(rule) ? !shopNow(p, rule, choice).problem : !priceless(p)) }); return { out: page, bytes: page.bytes }; });
    if ("held" in r) throw heldNow(r.held);
    const answer = { means: ruleWords(rule, ask), title: "", met: null as boolean | null };
    const trouble = (code: ProblemCode) => ({ ...answer, problem: { code, says: problemWords(code), lasting: lasting(code) } });
    if (!r.out.ok) return trouble(r.out.problem);
    const page = r.out.reading, seen = blocked(page.url) ? "blocked" : readingProblem(page, url);
    if (seen) return trouble(seen);
    let verdict: Verdict;
    if (isShopRule(rule)) {
      // With several prices an agent or an app gets them too, and says with `shop` which one it means.
      const now = shopNow(page, rule, choice), { name, price, why, choices, sizes, stock } = readShopText(page, choice?.pick), cost = now.price ?? price;
      const shop = { name, ...(cost ? { price: cost } : {}), ...(why ? { why } : {}), choices, stock: now.stock, sizes, ...(stock.left ? { left: stock.left } : {}) };
      return { ...(now.problem ? trouble(now.problem) : { ...answer, met: judgeShop(rule, now, choice).met }), title: page.title || hostName(url), shop };
    }
    if (rule.kind !== "meaning" && rule.kind !== "answer") verdict = judge(rule, page, undefined);
    else {
      if (!(await modelReady(ctx))) return trouble("no_model");
      const { text, sent } = question(ask, page, undefined, dayOf(Date.now()));
      try { verdict = answerOf(await askModel(ctx, text), page, undefined, sent); } catch (e) { ctx.log?.("page watch: model", String((e as { code?: string })?.code ?? "error")); return trouble("model_failed"); }
    }
    // Whether the page lists posts, for the form to offer them.
    const listed = who.kind === "person" && r.out.html ? postsHere(r.out.html, page.url) : null;
    return {
      ...answer, title: page.title || hostName(url), met: verdict.met, ...(verdict.met && verdict.quote ? { quote: verdict.quote } : {}),
      ...(who.kind === "person" ? { page: { url: page.url, title: page.title, lines: page.lines, extra: page.extra, data: page.data, ...(page.shop ? { shop: page.shop } : {}), ...(listed ? { posts: postsNow(listed.posts) } : {}) } } : {}),
    };
  },

  async "browser.watch.create.v1"(input: WatchInput | undefined, ctx: Ctx) {
    const who = ownerOf(ctx), given = chosen(input ?? {}, who.kind === "person"), url = await pageToWatch(ctx, input ?? {}), now = Date.now();
    const ask = given.ask ?? "", rule = ruleFor(ask, input?.answer), every = given.every ?? 60, choice = choiceOf(input), table = tableOf(input?.table, who), part = table ? undefined : partOf(input?.part) ?? undefined;
    let call: string | undefined;
    if (input?.call !== undefined) {
      if (who.kind !== "app" || typeof input.call !== "string" || !(await isActionOf(ctx, input.call, who.appId ?? ""))) throw invalid("call must be an action of the app that makes the watch.");
      call = input.call;
    }
    const watch: Watch = {
      id: newId(), url, title: given.title ?? "", ask, rule, ...(part ? { part } : {}), ...(table ? { table } : {}), every, ...(given.at && every >= 1440 ? { at: given.at } : {}),
      once: rule.kind === "answer" ? false : given.once ?? !goesOn(rule), tell: given.tell ?? "summary", allowModel: given.allowModel ?? false,
      owner: who, ...(given.ref ? { ref: given.ref } : {}), ...(call ? { call } : {}),
      status: "on", createdAt: now, updatedAt: now, until: now + (given.days ?? DEFAULT_DAYS) * DAY, nextAt: now, fails: 0, matches: 0,
      ...(isShopRule(rule) && choice ? { shop: choice } : {}),
    };
    needYes(watch);
    // The same page, words and maker once: a second press gives back the first watch.
    const made = await changeWatches(ctx, (watches) => {
      const twin = watches.find((w) => w.status !== "ended" && w.status !== "done" && w.url === url && w.ask === ask && (w.rule.kind === "answer") === (rule.kind === "answer") && samePart(w.part, part) && sameTable(w.table, table) && w.ref === watch.ref && w.shop?.size === watch.shop?.size && w.owner.kind === who.kind && w.owner.appId === who.appId);
      if (twin) return { watches, result: { watch: twin, created: false } };
      if (watches.length >= WATCHES_MAX) throw fail("conflict", `Mini can watch ${WATCHES_MAX} pages at a time. Remove one first.`, { reason: "too_many" });
      return { watches: [...watches, watch], result: { watch, created: true } };
    });
    if (!made) throw fail("internal", "The watch could not be saved.");
    await syncSchedule(ctx, await readWatches(ctx));
    // The first look says whether it is so already, and what cannot be read is known while the person is still there.
    const first = made.created && flag(input?.check, "check") !== false ? await checkOne(ctx, made.watch).catch(() => null) : null;
    const ran = first && "ran" in first ? first.ran : null;
    const latest = ran?.watch ?? made.watch;
    await follow(ctx);
    return { watch: shown(latest), created: made.created, ...(ran ? { check: ran.check } : {}), alreadyTrue: !goesOn(latest.rule) && latest.rule.kind !== "answer" && latest.met === true };
  },

  /**
   * "Keep it up to date": a table of the page in front of the person becomes a CSV file in Tables that follows the page
   * (docs/design/page-tables.md). The page is looked at first as every later check will, signed in nowhere, so a table that only the
   * person can see is known at once, and nothing is left behind of it. Tables is asked to make the file by the same `table/link.ts`.
   */
  async "browser.table.keep.v1"(input: (WatchInput & { take?: unknown }) | undefined, ctx: Ctx): Promise<StartedTable & { watch?: ShownWatch }> {
    if (ownerOf(ctx).kind !== "person") throw fail("forbidden", "Only the person can have a table kept up to date.");
    if (!tableOf(input?.table, ownerOf(ctx))) throw invalid("table must be a table of a page as Mini reads it.", { reason: "bad_table" });
    const { url, title, tabId, every, at } = input ?? {}, made = await watchActions["browser.watch.create.v1"]({ url, title, tabId, table: input?.table, every: every ?? "day", at, private: input?.private, days: DAYS_MAX, tell: "summary" }, ctx);
    const id = made.watch.id, drop = () => watchActions["browser.watch.remove.v1"]({ id }, ctx);
    // Set up before: the look is only made again when the first one was never finished.
    const watch = made.created ? made.watch : ownOne(await readWatches(ctx), id, ownerOf(ctx));
    const had = made.created ? null : await startTable(ctx, watch, null, []);
    if (had) return { ...had, watch: shown(watch) };
    if (!made.created) await checkOne(ctx, watch);
    const page = lastLook?.id === id ? lastLook.page : undefined, now = (await readWatches(ctx)).find((w) => w.id === id);
    if (!page?.ok || !page.table || !now) {
      const code = now?.problem?.code;
      await drop();
      return { path: "", words: code === "table_gone" || code === "sign_in" ? "Mini opens the page by itself, without your sign-in, and this table isn’t there then." : code ? problemWords(code) : "Mini is busy with other pages. Try again in a moment." };
    }
    const started = await startTable(ctx, now, page.table, input?.take);
    if (!started?.path) { await drop(); return started ?? { path: "", words: "Tables could not make it. Try again." }; }
    return { ...started, watch: shown(now) };
  },

  async "browser.watch.edit.v1"(input: (WatchInput & { id?: unknown }) | undefined, ctx: Ctx) {
    const who = ownerOf(ctx), given = chosen(input ?? {}), choice = choiceOf(input), part = partOf(input?.part);
    ownOne(await readWatches(ctx), input?.id, who);
    const url = input?.url === undefined ? undefined : await pageToWatch(ctx, input);
    const out = await changeWatches(ctx, (watches) => {
      const was = ownOne(watches, input?.id, who), now = Date.now(), { days, at, ...rest } = given;
      // How the person is told says nothing about the page: no new look, and one that is done stays done.
      if (rest.tell && !url && input?.at === undefined && !days && Object.keys(rest).length === 1) {
        const told: Watch = { ...was, tell: rest.tell };
        return { watches: watches.map((w) => (w.id === was.id ? told : w)), result: told };
      }
      const every = rest.every ?? was.every, { at: _at, ...base } = was, keepAt = input?.at === undefined ? was.at : at;
      let next: Watch = { ...base, ...rest, every, ...(keepAt && every >= 1440 ? { at: keepAt } : {}), updatedAt: now, ...(url ? { url } : {}), ...(days ? { until: now + days * DAY } : {}) };
      const brings = was.rule.kind === "answer", rule = ruleFor(next.ask, input?.answer ?? (was.rule.kind === "answer" ? was.rule.speak : undefined));
      // The same page at the address it moved to goes on with its history; another page starts one.
      const other = next.url !== was.url, moved = other && was.problem?.code === "moved" && was.problem.to !== undefined && watchUrl(was.problem.to) === next.url && part === undefined && !was.part;
      const words = next.ask !== was.ask || brings !== (rule.kind === "answer");
      if (rule.kind === "answer") { next.rule = rule; next.once = false; }
      // Another page has none of the parts of the last one. Its table is looked for: the list of the next month has another address.
      if (part && next.table) throw invalid("This watch keeps a table up to date.", { reason: "has_table" });
      if (part !== undefined || other) { const { part: _p, ...whole } = next; next = { ...whole, ...(part ? { part } : {}) }; }
      const parted = !samePart(next.part, was.part);
      if (other || words || choice || parted) {
        // Another question starts from a first look again: what held for the old one says nothing about it.
        const { met: _m, confirm: _c, problem: _p, noticed: _n, gap: _g, lastMatch: _l, answer: _a, posts: _po, via, ...fresh } = next;
        // A size or a number the person pointed at holds for other words about the same page. The price a drop counts from starts again.
        const { shop: _sh, ...plain } = fresh, { size, pick } = choice ?? (other || parted ? {} : was.shop ?? {}), shop: ShopState = { ...(size ? { size } : {}), ...(pick ? { pick } : {}) };
        // How the page has to be read was found out for the part it had.
        next = { ...plain, ...(isShopRule(rule) && (size || pick) ? { shop } : {}), rule, fails: 0, ...(via && !parted ? { via } : {}), ...(other && rest.title === undefined ? { title: "" } : {}) };
        if (rest.once === undefined && rule.kind !== was.rule.kind) next.once = !goesOn(rule) && rule.kind !== "answer";
      }
      needYes(next);
      if (was.status === "done" || was.status === "ended") next = { ...next, status: "on", until: Math.max(next.until, now + (days ?? DEFAULT_DAYS) * DAY) };
      if (next.status === "on") next.nextAt = now;
      return { watches: watches.map((w) => (w.id === was.id ? next : w)), result: next, ...(moved ? { anew: [was.id] } : other || !samePart(next.part, was.part) ? { drop: [was.id] } : brings !== (rule.kind === "answer") ? { forget: [was.id] } : {}) };
    });
    if (!out) throw fail("not_found", "This page is not being watched.");
    await syncSchedule(ctx, await readWatches(ctx));
    await follow(ctx);
    return { watch: shown(out) };
  },

  async "browser.watch.pause.v1"(input: { id?: unknown; paused?: unknown } | undefined, ctx: Ctx) {
    const who = ownerOf(ctx), paused = flag(input?.paused, "paused") ?? true;
    const out = await changeWatches(ctx, (watches) => {
      const was = ownOne(watches, input?.id, who), now = Date.now();
      if (paused ? was.status !== "on" : was.status === "on") return { watches, result: was };
      const next: Watch = paused ? { ...was, status: "paused", nextAt: null, updatedAt: now } : { ...was, status: "on", nextAt: now, updatedAt: now, until: was.until > now ? was.until : now + DEFAULT_DAYS * DAY };
      return { watches: watches.map((w) => (w.id === was.id ? next : w)), result: next };
    });
    if (!out) throw fail("not_found", "This page is not being watched.");
    await syncSchedule(ctx, await readWatches(ctx));
    await follow(ctx);
    return { watch: shown(out) };
  },

  async "browser.watch.remove.v1"(input: { id?: unknown } | undefined, ctx: Ctx) {
    const who = ownerOf(ctx);
    const removed = await changeWatches(ctx, (watches) => {
      const w = typeof input?.id === "string" ? watches.find((x) => x.id === input.id && visible(x, who)) : undefined;
      return w ? { watches: watches.filter((x) => x.id !== w.id), result: true, drop: [w.id] } : null;
    });
    if (removed) { await forgetLog(ctx, String(input?.id)); await forgetTable(ctx, String(input?.id)); await syncSchedule(ctx, await readWatches(ctx)); await follow(ctx); }
    return { removed: removed === true };
  },

  /** Undo of a removal: the watch as the list showed it, with its last checks. Only the person's, so that no caller writes one by hand. */
  async "browser.watch.restore.v1"(input: { watch?: unknown; checks?: unknown; prices?: unknown } | undefined, ctx: Ctx) {
    if (ownerOf(ctx).kind !== "person") throw fail("forbidden", "Only the person can put a watch back.");
    const was = sound(input?.watch as Watch), url = watchUrl(was?.url);
    if (!was || !url || !/^w_[a-z0-9]{6,40}$/.test(was.id) || !["on", "paused", "done", "ended"].includes(was.status)) throw invalid("watch must be a watch that was removed.");
    const { means: _m, when: _w, problemSays: _p, trouble: _t, checkedSays: _c, note: _n, file: _f, ...kept } = was as ShownWatch, now = Date.now();
    const back: Watch = { ...kept, url, updatedAt: now, nextAt: kept.status === "on" ? now : null };
    const out = await changeWatches(ctx, (watches) => {
      if (watches.some((w) => w.id === back.id)) return { watches, result: false };
      if (watches.length >= WATCHES_MAX) throw fail("conflict", `Mini can watch ${WATCHES_MAX} pages at a time. Remove one first.`, { reason: "too_many" });
      return { watches: [...watches, back], result: true };
    });
    if (out && Array.isArray(input?.checks)) await ctx.cap("storage.kv", "set", { key: WATCH_KV.checks(back.id), value: input.checks.slice(0, CHECKS_KEPT).reverse() });
    const prices = out ? readPoints(input?.prices) : [];
    if (prices.length) await ctx.cap("storage.kv", "set", { key: WATCH_KV.prices(back.id), value: prices });
    if (out) await syncSchedule(ctx, await readWatches(ctx));
    return { restored: out === true };
  },

  /** Every watch the caller may see, or those of one page, one `ref` or one id. The ones that need the person first, then the newest. */
  async "browser.watch.list.v1"(input: { id?: unknown; url?: unknown; ref?: unknown } | undefined, ctx: Ctx) {
    const who = ownerOf(ctx), url = input?.url === undefined ? undefined : watchUrl(input.url);
    const { waits } = await troubleState(ctx);
    const watches = (await readWatches(ctx)).filter((w) => visible(w, who) && (w.tell !== "off" || w.id === input?.id || (!!w.ref && w.ref === input?.ref)) && (input?.id === undefined || w.id === input.id) && (url === undefined || w.url === url) && (input?.ref === undefined || w.ref === input.ref));
    const files = new Map(who.kind === "person" ? await Promise.all(watches.filter((w) => w.table).map(async (w) => [w.id, await fileOf(ctx, w.id)] as const)) : []);
    return { watches: watches.sort((a, b) => Number(!!b.problem?.told) - Number(!!a.problem?.told) || b.createdAt - a.createdAt).map((w) => { const file = files.get(w.id); return { ...shown(w, waits), ...(file ? { file } : {}) }; }) };
  },

  /**
   * How watches stand, with no word of a page, no name and no address. `browser.watch.list.v1` holds what the person looks at, so Mini asks
   * them before another app gets it (`reads: "sealed"`): an app that follows its own watches in the background uses this and its `call`.
   */
  async "browser.watch.state.v1"(input: { ref?: unknown } | undefined, ctx: Ctx) {
    const who = ownerOf(ctx);
    return { watches: (await readWatches(ctx)).filter((w) => visible(w, who) && (w.tell !== "off" || (!!w.ref && w.ref === input?.ref)) && (input?.ref === undefined || w.ref === input.ref)).map((w) => ({
      id: w.id, ...(w.ref ? { ref: w.ref } : {}), status: w.status, every: w.every, ...(w.lastAt ? { lastAt: w.lastAt } : {}), ...(w.lastOkAt ? { lastOkAt: w.lastOkAt } : {}),
      ...(w.lastMatch ? { matchedAt: w.lastMatch.at } : {}), ...(w.problem ? { problem: w.problem.code } : {}),
    })) };
  },

  /** Look now. It counts like any check: a match is told, and the next one is counted from here. */
  async "browser.watch.check.v1"(input: { id?: unknown } | undefined, ctx: Ctx) {
    const w = ownOne(await readWatches(ctx), input?.id, ownerOf(ctx)), r = await checkOne(ctx, w);
    if ("held" in r) throw heldNow(r.held);
    if (!r.ran) throw fail("conflict", "This watch was changed while Mini looked. Try again.", { reason: "changed" });
    // An answer the person asked for again, just now, is given back here: no notice says it a second time.
    if (w.rule.kind === "answer" && ownerOf(ctx).kind === "person") await setSeen(ctx, [w.id], true).catch(() => {});
    const also = await shareLook(ctx, r.ran.watch, r.page);
    await follow(ctx);
    await tellSinks(ctx, r.ran.events, r.ran.watch);
    if (await keepUp(ctx, r.ran, r.page)) await follow(ctx);
    if (r.ran.watch.table || also.length || r.ran.watch.status !== w.status) await syncSchedule(ctx, await readWatches(ctx));
    return { watch: shown(r.ran.watch), check: r.ran.check };
  },

  /** The kept checks of one watch, newest first, and how its price has moved, oldest first. */
  async "browser.watch.results.v1"(input: { id?: unknown; limit?: unknown } | undefined, ctx: Ctx) {
    const w = ownOne(await readWatches(ctx), input?.id, ownerOf(ctx)), limit = limitOf(input?.limit, 20);
    const [checks, prices] = await Promise.all([readChecks(ctx, w.id), readPrices(ctx, w.id)]);
    return { watch: shown(w), checks: checks.slice(-limit).reverse(), ...(prices.length ? { prices } : {}) };
  },

  /** What watches had to say, oldest first, after the event numbered `after`. `next` is what to ask with next time. */
  async "browser.watch.events.v1"(input: { after?: unknown; limit?: unknown; kind?: unknown } | undefined, ctx: Ctx) {
    const who = ownerOf(ctx), after = typeof input?.after === "number" && input.after >= 0 ? input.after : 0, limit = limitOf(input?.limit, 50);
    const all = (await readEvents(ctx)).filter((e) => e.seq > after && (who.kind !== "app" || e.watch.appId === who.appId) && (input?.kind === undefined || e.kind === input.kind));
    // Without a place to go on from, the newest are the ones that matter.
    const events = after ? all.slice(0, limit) : all.slice(-limit);
    return { events, next: events[events.length - 1]?.seq ?? after, more: all.length > events.length };
  },

  /** Every price on a public page and how often it is paid (../shop/core/plans.ts), for an app that follows a price page. Nothing is kept. */
  async "browser.prices.read.v1"(input: { url?: unknown } | undefined, ctx: Ctx) {
    const who = ownerOf(ctx), blocked = blockedFor(ctx, who), url = await pageToWatch(ctx, { url: input?.url });
    const cannot = (problem: ProblemCode) => fail("unavailable", problemWords(problem), { reason: problem });
    if (blocked(url)) throw cannot("blocked");
    // Sent on to a site that is not allowed: what came is not read, and the page is not opened for more.
    const r = await withinLimits(ctx, "prices", { byPerson: who.kind === "person" }, async (allowed) => { const page = await loadPage(ctx, url, { allowed, waiting: who.kind === "person", blocked, enough: (p) => plansOf(p).length > 0 }); return { out: page, bytes: page.bytes }; });
    if ("held" in r) throw heldNow(r.held);
    if (!r.out.ok) throw cannot(r.out.problem);
    const problem = blocked(r.out.reading.url) ? "blocked" : readingProblem(r.out.reading, url);
    if (problem) throw cannot(problem);
    return { title: r.out.reading.title, prices: plansOf(r.out.reading) };
  },

  /** The host calls it on the schedule: every watch that is due, one page at a time, within what background pages may cost. */
  async [TICK_ACTION](_input: unknown, ctx: Ctx) {
    onlyMini(ctx);
    const from = Date.now();
    await mendTimes(ctx, from);
    // Those whose last day passed end first, and say so.
    await changeWatches(ctx, (watches) => {
      const over = watches.filter((w) => w.status === "on" && w.until <= from).map((w) => ended(w, from));
      return over.length ? { watches: watches.map((w) => over.find((o) => o.watch.id === w.id)?.watch ?? w), result: over.length, events: over.filter((o) => o.watch.tell !== "off").map((o) => o.event) } : null;
    });
    const due = (await readWatches(ctx)).filter((w) => isDue(w, from)).sort((x, y) => (x.nextAt ?? 0) - (y.nextAt ?? 0));
    let checked = 0, matched = 0, last = "", answered = false, waits: Waits | undefined;
    const silent: NoAnswer[] = [], hosts = new Set<string>(), served = new Set<string>();
    const done = async (before: Watch, s: Settled, page?: Loaded) => {
      const ran = await save(ctx, before, s);
      if (!ran) return;
      if (ran.check.result === "match") matched++;
      await tellSinks(ctx, ran.events, ran.watch);
      await keepUp(ctx, ran, page);
    };
    try {
      for (const w of due) {
        if (served.has(w.id)) { checked++; continue; }
        // Three sites and no answer: the rest would only wait for nothing too.
        if (Date.now() - from > TICK_MS || (!answered && hosts.size >= LOST)) break;
        const host = hostName(w.url);
        if (host === last) await new Promise<void>((done) => setTimeout(done, 1500)); // two pages of one site are not asked for in one breath
        last = host;
        try {
          const l = await lookAt(ctx, w, false);
          if ("held" in l) { waits = l.why; break; } // what is due stays due
          const s = l.settled;
          checked++;
          const code = s.watch.problem?.code;
          if (code && NO_ANSWER.has(code) && !answered) { silent.push({ before: w, settled: s }); hosts.add(host); continue; }
          answered ||= !code || !NOT_ASKED.has(code);
          if (answered) for (const x of silent.splice(0)) await done(x.before, x.settled);
          await done(w, s, l.page);
          for (const x of await shareLook(ctx, w, l.page)) { served.add(x.watch.id); if (x.check.result === "match") matched++; }
        } catch (e) { ctx.log?.("page watch: a check failed", String((e as { code?: string })?.code ?? "error")); }
      }
      // Two sites or more, and not one answered: the connection is what failed. None of them has a mark against it.
      const lost = !answered && hosts.size > 1;
      for (const { before, settled } of silent) await done(before, lost ? failed(before, "no_connection", { now: settled.check.at, ms: settled.check.ms }) : settled);
    } finally {
      // After all of them, so what matched in one go is one notice.
      await tellTrouble(ctx, waits).catch(() => {});
      await follow(ctx);
      await syncSchedule(ctx, await readWatches(ctx), checked < due.length).catch(() => {});
    }
    return { checked, matched, waiting: Math.max(0, due.length - checked), ...(due.length ? {} : { nothingToDo: true }) };
  },

  /** Pages with news the person has not looked at, one row a page, the newest first. What Mini's screens show and the summary counts. */
  async "browser.watch.updates.v1"(_input: unknown, ctx: Ctx) {
    const who = ownerOf(ctx);
    return { updates: (await readUpdates(ctx)).filter((u) => who.kind !== "app" || u.appId === who.appId) };
  },

  /** The person looked at these pages' news, or at all of it. `seen: false` puts it back. Looked at in one place is looked at everywhere. */
  async "browser.watch.seen.v1"(input: { ids?: unknown; seen?: unknown; upTo?: unknown } | undefined, ctx: Ctx) {
    const ids = input?.ids, upTo = input?.upTo;
    if (ids !== undefined && (!Array.isArray(ids) || ids.length > WATCHES_MAX || ids.some((x) => typeof x !== "string"))) throw invalid(`ids must be a list of at most ${WATCHES_MAX} watches.`);
    if (upTo !== undefined && !(typeof upTo === "number" && Number.isFinite(upTo) && upTo > 0)) throw invalid("upTo must be a time in milliseconds.");
    // An agent reading a page is not the person looking at it. A press on the Page updates widget comes through the Dashboard, which draws it.
    const pressed = !ctx.task && ctx.actor?.kind === "app" && ctx.actor.appId === DASHBOARD;
    if (!pressed && ownerOf(ctx).kind !== "person") throw fail("forbidden", "Only the person can say that they have looked.");
    const known = (await readWatches(ctx)).map((w) => w.id), changed = await setSeen(ctx, ids ? known.filter((id) => ids.includes(id)) : known, flag(input?.seen, "seen") ?? true, upTo);
    await follow(ctx);
    return { changed };
  },

  /** The host calls it when a notice may be due: the summary's time, the end of quiet hours. The view calls it after a change of the times. */
  async [UPDATES_ACTION](_input: unknown, ctx: Ctx) {
    onlyMini(ctx);
    await tellTrouble(ctx, (await troubleState(ctx)).waits).catch(() => {});
    return tellDue(ctx);
  },
};

function limitOf(v: unknown, fallback: number): number {
  if (v === undefined || v === null) return fallback;
  if (typeof v !== "number" || !Number.isInteger(v) || v < 1 || v > 100) throw invalid("limit must be a whole number from 1 to 100.");
  return v;
}
