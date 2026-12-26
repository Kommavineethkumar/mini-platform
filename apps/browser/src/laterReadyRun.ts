// "A few pages ready" as it runs, in the Browser's worker, so with no Browser open too. What is chosen and when is core/laterReady.ts.
//
// Before the time, the words of the chosen pages that have none here are fetched, one page after another, as a page watch reads a page:
// through its ledger and its limits (watch/load.ts, core/backgroundLimits.ts), signed in nowhere, silent, and closed at once. What is
// kept is the same saved copy that "Read page later" makes of an open tab. A page that cannot be read that way is passed over for one
// whose words are here, so every page on the list opens at once, with the network off too.
import { aboutChoices, aboutOf, aboutPicked, aboutQuestion, ABOUT_SYSTEM } from "./core/laterAbout";
import { laterCopyKey, readLaterCopy, type LaterCopy } from "./core/laterCopy";
import { choosePages, clockSays, isQuiet, mayOffer, mayTryAgain, packRows, packWords, passTime, putPack, readReady, readyAt, READY_AGAIN_MS, swapPick, tidyReady, toldPack, type Cannot, type LaterReady, type ReadyPick } from "./core/laterReady";
import { copiesToDrop, laterOver, laterTitle, readLaterList, setLaterCopy, setLaterMinutes, type LaterItem, type LaterList } from "./core/readLater";
import { KV } from "./core/types";
import { copyOfHtml } from "./laterWords";
import { lasting, readingProblem } from "./watch/core/health";
import { wordsOn } from "./watch/core/page";
import type { ProblemCode } from "./watch/core/types";
import { loadPage } from "./watch/load";
import { get } from "./watch/store";
import { silentUntil, wakeAt } from "./watch/updates";
import { askModel, blockedFor, modelReady, onlyMini, ownerOf, withinLimits, type Ctx } from "./watch/worker";
import { carriesSignIn } from "@mini/types/pageAddress";

export const READY_ACTION = "browser.readLater.ready.v1", READY_ID = "later.ready";
const ENTRY = { id: READY_ID, action: READY_ACTION, label: "Get a few saved pages ready to read" };
const MIN = 60_000, DAY = 24 * 60 * MIN, TRIES = 12;
/** One run starts no other page after this long; what is left is for the next minute. */
const RUN_MS = 100_000, LOOK_MS = 1_000;
/** Pages tried in one run, however many of them cannot be read. */
const LOADS_MAX = 8;
/** How long a page that could not be read is left alone. One that is gone is not asked for again. */
const AGAIN: Record<Cannot, number> = { gone: 3650 * DAY, closed: 30 * DAY, failed: 6 * 60 * MIN };
const UNREACHED: ReadonlySet<ProblemCode> = new Set<ProblemCode>(["no_connection", "offline", "no_site", "slow"]);
const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));
const wrap = (v: unknown) => (v === undefined ? { present: false } : { present: true, value: v });

// ---------------------------------------------------------------- what is kept

async function changeKey<T>(ctx: Ctx, key: string, read: (raw: unknown) => T | null | undefined, fn: (now: T) => T, over: (raw: unknown, next: T) => T = (_raw, next) => next): Promise<T | null> {
  for (let i = 0; i < TRIES; i++) {
    const raw = await get<unknown>(ctx, key), now = read(raw);
    if (!now) return null;
    const next = fn(now);
    if (next === now || (await ctx.cap("storage.kv", "compareExchangeMany", { checks: { [key]: wrap(raw) }, entries: { [key]: over(raw, next) } }))?.swapped) return next;
  }
  throw Object.assign(new Error("That kept changing. Try again."), { code: "conflict" });
}
const changeReady = (ctx: Ctx, fn: (s: LaterReady) => LaterReady) => changeKey(ctx, KV.laterReady, readReady, fn);
const changeList = (ctx: Ctx, fn: (s: LaterList) => LaterList) => changeKey(ctx, KV.readLater, readLaterList, fn, laterOver);
const readList = async (ctx: Ctx): Promise<LaterList> => readLaterList(await get<unknown>(ctx, KV.readLater)) ?? { v: 1, items: [] };

/** Keep a page's words beside its row, as the Browser's view does (../readLater.ts `keepWords`). False when there is no room, or no row any more. */
async function keepCopy(ctx: Ctx, x: LaterItem, copy: LaterCopy, minutes: number): Promise<boolean> {
  if (!copiesToDrop(await readList(ctx), x.id)) return false;
  await ctx.cap("storage.kv", "set", { key: laterCopyKey(x.id), value: copy });
  let kept = false, drop: string[] = [];
  await changeList(ctx, (s) => {
    const there = s.items.some((i) => i.id === x.id), out = there ? copiesToDrop(s, x.id) : null;
    kept = !!out;
    drop = out ?? [];
    if (!out) return s;
    const next = setLaterMinutes(setLaterCopy(out.reduce((l, id) => setLaterCopy(l, id, null), s), x.id, copy.savedAt), x.url, minutes), title = laterTitle(copy.title, x.url);
    // A link that was saved without being opened has no name yet.
    return title ? { v: 1, items: next.items.map((i) => (i.id === x.id && !i.title ? { ...i, title } : i)) } : next;
  });
  for (const id of kept ? drop : [x.id]) await ctx.cap("storage.kv", "delete", { key: laterCopyKey(id) }).catch(() => {});
  return kept;
}

// ---------------------------------------------------------------- loading

type Got = { ok: true } | { ok: false; why: Cannot; unreached: boolean } | { held: number };

/** Read one page out of sight and keep its words. */
async function fetchWords(ctx: Ctx, x: LaterItem, byPerson: boolean): Promise<Got> {
  const cannot = (why: Cannot, unreached = false): Got => ({ ok: false, why, unreached });
  // Its address would sign somebody in, or do something, by being opened.
  if (carriesSignIn(x.url)) return cannot("closed");
  const blocked = blockedFor(ctx, ownerOf(ctx));
  if (blocked(x.url)) return cannot("closed");
  const r = await withinLimits(ctx, `later.${x.id}`, { byPerson }, async (allowed) => {
    const page = await loadPage(ctx, x.url, { allowed, waiting: byPerson, blocked, html: true, drawn: (p) => wordsOn(p.lines, 100) >= 80 });
    return { out: page, bytes: page.bytes };
  });
  if ("held" in r) return { held: r.held };
  const problem = r.out.ok ? (blocked(r.out.reading.url) ? "blocked" : readingProblem(r.out.reading, x.url)) : r.out.problem;
  if (problem) return cannot(problem === "gone" ? "gone" : lasting(problem) || problem === "empty" ? "closed" : "failed", UNREACHED.has(problem));
  const got = r.out.ok && r.out.html ? copyOfHtml(r.out.html, x.url, r.out.reading.url, Date.now()) : null;
  if (!got) return cannot("closed"); // no article on it: a video, a map, a page that is only a form
  return (await keepCopy(ctx, x, got.copy, got.minutes)) ? { ok: true } : cannot("failed");
}

/** Pages whose words are here, chosen again each time one of them turns out not to be readable. `again`: more could be had later. */
async function gather(ctx: Ctx, s: LaterReady, n: number, o: { byPerson: boolean; load: boolean; not?: ReadonlySet<string>; beside?: LaterItem[] }): Promise<{ picks: ReadyPick[]; again: number | null }> {
  const from = Date.now(), not = new Set(o.not);
  let again: number | null = null, loads = 0, lost = 0, load = o.load;
  for (;;) {
    const now = Date.now(), list = await readList(ctx), picks = choosePages(mayOffer(list, s, now, { words: !load, not }), n, now, o.beside);
    const x = picks.map((p) => list.items.find((i) => i.id === p.id)).find((i) => i && !i.copyAt);
    if (!x) return { picks, again };
    if (loads >= LOADS_MAX || now - from > RUN_MS) { load = false; again = now + MIN; continue; }
    const got = await fetchWords(ctx, x, o.byPerson);
    if ("held" in got) {
      // Another background page is open: it is closed within half a minute. Anything else that holds pages back lasts longer.
      if (got.held - Date.now() <= 5_000 && Date.now() - from < RUN_MS) { await wait(LOOK_MS); continue; }
      load = false; again = got.held; continue;
    }
    loads++;
    if (got.ok) { lost = 0; continue; }
    not.add(x.id);
    lost = got.unreached ? lost + 1 : 0;
    // Two sites in a row that do not answer: the network is gone, and says nothing about these pages.
    if (lost >= 2) { load = false; again = Date.now() + READY_AGAIN_MS; continue; }
    if (got.unreached) again = Date.now() + READY_AGAIN_MS;
    else await changeReady(ctx, (st) => ({ ...st, cannot: { ...st.cannot, [x.id]: { why: got.why, until: Date.now() + AGAIN[got.why] } } }));
  }
}

/** With what each page is about, from the words kept here. */
async function described(ctx: Ctx, s: LaterReady, picks: readonly ReadyPick[]): Promise<ReadyPick[]> {
  const list = await readList(ctx), reads = s.model === true && (await modelReady(ctx)), out: ReadyPick[] = [];
  for (const p of picks) {
    const copy = readLaterCopy(await get<unknown>(ctx, laterCopyKey(p.id)));
    if (!copy) { await changeList(ctx, (l) => setLaterCopy(l, p.id, null)); continue; } // its words are gone: it is not ready
    const title = copy.title || list.items.find((x) => x.id === p.id)?.title || "", choices = reads ? aboutChoices(copy.blocks, title) : [];
    const picked = choices.length > 1 ? await askModel(ctx, aboutQuestion(title, choices), ABOUT_SYSTEM, 60).then((a) => aboutPicked(a, choices), () => "") : "";
    const about = picked || aboutOf(copy.blocks, title);
    out.push({ ...p, ...(about ? { about } : {}) });
  }
  return out;
}

// ---------------------------------------------------------------- the run

async function tell(ctx: Ctx, s: LaterReady): Promise<number | null> {
  if (!s.pack?.tell) return null;
  const silent = await silentUntil(ctx);
  if (silent !== null) return silent;
  const at = s.pack.at;
  let mine = false;
  // Kept as told first: said twice is worse than not said.
  const now = await changeReady(ctx, (st) => { mine = !!st.pack?.tell && st.pack.at === at; return mine ? toldPack(st) : st; });
  const rows = packRows(now, await readList(ctx)).map((r) => r.item);
  if (mine && rows.length) await ctx.cap("notify", "toast", { text: `Your reading is ready: ${packWords(rows)}`, action: "Show", view: { appId: "dev.mini.browser", viewId: "main", params: { readLater: true } }, deliver: true });
  return null;
}

async function run(ctx: Ctx): Promise<{ ready: number }> {
  let s = await changeReady(ctx, (x) => x);
  if (!s) { await wakeAt(ctx, null, ENTRY); return { ready: 0 }; }
  const clock = clockSays(s, Date.now());
  let next: number | null = null;
  if (clock.is === "missed") s = await changeReady(ctx, (st) => (st.day === s?.day ? passTime(st, Date.now()) : st));
  else if (clock.is !== "wait") {
    const { day } = s, { picks, again } = await gather(ctx, s, s.count, { byPerson: false, load: !isQuiet(s) });
    if (clock.is === "load" && Date.now() < readyAt(s)) next = again === null ? readyAt(s) : Math.min(Math.max(again, Date.now() + MIN), readyAt(s));
    // Nothing at all yet, and the network may come back: a while later, as long as the time still counts.
    else if (!picks.length && again !== null && mayTryAgain(s, Date.now())) next = Math.max(again, Date.now() + READY_AGAIN_MS);
    else {
      const ready = await described(ctx, s, picks), list = await readList(ctx);
      s = await changeReady(ctx, (st) => (st.day === day ? tidyReady(putPack(st, ready, Date.now(), false), list, Date.now()) : st));
    }
  }
  if (!s) { await wakeAt(ctx, null, ENTRY); return { ready: 0 }; }
  const said = await tell(ctx, s);
  if (next === null) { const c = clockSays(s, Date.now()); next = c.is === "wait" ? c.at : Date.now() + MIN; }
  await wakeAt(ctx, said === null ? next : Math.min(said, next), ENTRY);
  return { ready: s.pack?.picks.length ?? 0 };
}

/** One at a time: the clock and the view may both ask. */
let running: Promise<unknown> = Promise.resolve();
const inTurn = <T>(fn: () => Promise<T>): Promise<T> => { const out = running.then(fn, fn); running = out.catch(() => {}); return out; };

export const laterReadyActions = {
  async [READY_ACTION](input: { do?: unknown; id?: unknown } | undefined, ctx: Ctx) {
    onlyMini(ctx);
    if (input?.do === "now") return inTurn(async () => {
      const s = await changeReady(ctx, (x) => x);
      if (!s) return { ready: 0 };
      // The pages that are there now are left for other ones.
      const { picks } = await gather(ctx, s, s.count, { byPerson: true, load: true, not: new Set(s.pack?.picks.map((p) => p.id)) }), ready = await described(ctx, s, picks);
      await changeReady(ctx, (st) => putPack(st, ready, Date.now(), true));
      return { ready: ready.length };
    });
    if (input?.do === "swap" && typeof input.id === "string") { const { id } = input; return inTurn(async () => {
      const s = await changeReady(ctx, (x) => x), list = await readList(ctx), here = s?.pack?.picks ?? [];
      if (!s || !here.some((p) => p.id === id)) return { ready: 0 };
      const beside = list.items.filter((x) => x.id !== id && here.some((p) => p.id === x.id)), not = new Set(here.map((p) => p.id));
      // One whose words are here comes at once; only without any is a page loaded while the person waits.
      let { picks } = await gather(ctx, s, 1, { byPerson: true, load: false, not, beside });
      if (!picks.length) ({ picks } = await gather(ctx, s, 1, { byPerson: true, load: true, not, beside }));
      const [to] = await described(ctx, s, picks);
      if (to) await changeReady(ctx, (st) => swapPick(st, id, to, Date.now()));
      return { ready: to ? 1 : 0 };
    }); }
    return inTurn(() => run(ctx));
  },
};
