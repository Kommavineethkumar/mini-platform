// A watched page as what starts a recipe (docs/design/recipes-page-change.md): the Browser's part. On a match Recipes is told which
// watch it was, its name, its address and who set it up. What the page said goes along only when a routine for this page uses it, which
// the person ticks in Recipes: the Browser asks first (`recipes.events.wanted.v1`), so otherwise the words never leave it. And Recipes'
// own screen may ask which pages the person watches, to choose one. A look that an agent or a recipe asked for tells nothing
// (`tellRoutines`), so a recipe cannot start itself by it.
import { type RoutineEventPayload, startsRoutines, tellRoutines } from "@mini/sdk/routineEvents";
import { answerWords } from "../pageAnswer/core/answer";
import { dayIn } from "./core/dayIn";
import { clean, cut, hostName } from "./core/page";
import { ruleWords } from "./core/rule";
import { priceWords } from "./core/shop";
import type { Watch, WatchEvent } from "./core/types";
import { readEvents, readWatches } from "./store";
import type { Sink, TellCtx } from "./tell";

export const PAGE_CHANGED = "browser.page.changed";
const BROWSER = "dev.mini.browser", RECIPES = "dev.mini.recipes", WANTED = "recipes.events.wanted.v1";

const setBy = (w: Pick<Watch, "owner">): "you" | "agent" | "app" => (w.owner.kind === "person" ? "you" : w.owner.kind);

/** What to send for an event of a watch, or null when it is not one that starts a recipe. */
export function pageChanged(event: WatchEvent, watch: Watch): RoutineEventPayload | null {
  if (event.kind !== "match") return null;
  return { watchId: watch.id, title: watch.title || hostName(watch.url), url: watch.url, setBy: setBy(watch) };
}

/** The most of the page's words a recipe is given: a line of a note, the name of a task. */
export const WORDS_MAX = 200;
/** The most lines a recipe is given of new posts, the one kind there may be many of: the last one then says how many were left out. An event keeps the first few of every other change (`LINES_TOLD`). */
export const LINES_MAX = 12;
/**
 * What changed, for a recipe that may use it: what is new (`news`), what stood there before (`was`), the price, and the day that the
 * new words name; and line by line, one under the other, what is new on the page (`added`), what is gone from it (`removed`), and both
 * with a word before each that says which (`lines`). All of it is the page's own text or taken from it: Recipes makes plain words of it and never follows it.
 */
export interface PageWords { news: string; was?: string; price?: string; date?: string; added?: string; removed?: string; lines: string }
function changedLines(e: WatchEvent, w: Pick<Watch, "rule">, news: string, was: string): Pick<PageWords, "added" | "removed" | "lines"> {
  // A price, a stock and an answer are one thing that was another before; the lines of their page say less than that.
  if (e.answer || w.rule.kind === "price" || w.rule.kind === "stock") return { lines: `New: ${news}${was ? `\nBefore: ${was}` : ""}` };
  const tidy = (all: readonly string[] | undefined): string[] => (all ?? []).map((l) => cut(clean(l), WORDS_MAX)).filter(Boolean);
  const all = tidy(e.posts ? e.posts.list.map((p) => p.title) : e.added), gone = e.posts ? [] : tidy(e.gone), added = all.slice(0, LINES_MAX);
  const more = all.length > added.length ? [`and ${all.length - added.length} more`] : [];
  const lines = [...added.map((l) => `New: ${l}`), ...more, ...gone.map((l) => `Gone: ${l}`)];
  return { ...(added.length ? { added: [...added, ...more].join("\n") } : {}), ...(gone.length ? { removed: gone.join("\n") } : {}), lines: lines.join("\n") || (e.quote ? `New: ${news}` : news) };
}
export function pageWords(e: WatchEvent, w: Pick<Watch, "rule">, now: number): PageWords {
  const line = (all: readonly (string | undefined)[] | undefined): string => cut(clean((all ?? []).filter(Boolean).join(" · ")), WORDS_MAX);
  const price = e.price ? priceWords(e.price) : "", gone = line(e.gone);
  const news = e.answer ? line(answerWords(e.answer).split("\n")) : w.rule.kind === "stock" ? line(["It can be bought now", price]) : price && w.rule.kind === "price" ? price
    : e.posts ? line(e.posts.list.map((p) => p.title)) : line(e.added) || line([e.quote]) || (gone ? cut(`Gone: ${gone}`, WORDS_MAX) : "The page changed");
  const was = e.answer ? (e.was ? line(answerWords(e.was).split("\n")) : "") : e.price?.was !== undefined ? priceWords({ ...e.price, n: e.price.was }) : line(e.added) ? gone : "";
  const date = dayIn([news, ...(e.added ?? []), e.quote ?? ""].join("\n"), now);
  return { news, ...(was ? { was } : {}), ...(price ? { price } : {}), ...(date ? { date } : {}), ...changedLines(e, w, news, was) };
}

/** Does a routine that is on use what this page says? Recipes answers with the watches, "*" for any the person set up. No answer is a no. */
async function wordsWanted(ctx: TellCtx, watch: Watch): Promise<boolean> {
  if (!ctx.invoke) return false;
  try {
    const list = (await ctx.cap("actions.invoke", "list", {}))?.actions as { id?: unknown; appId?: unknown }[] | undefined;
    if (!list?.some((a) => a.id === WANTED && a.appId === RECIPES)) return false;
    const { pageWords: of } = ((await ctx.invoke(WANTED, {})) ?? {}) as { pageWords?: unknown };
    return Array.isArray(of) && (of.includes(watch.id) || (of.includes("*") && watch.owner.kind === "person"));
  } catch { return false; }
}

/** A sink (tell.ts): after the event is kept, once for each match. */
export const startRecipes: Sink = async (ctx, event, watch) => {
  const payload = pageChanged(event, watch), told = ctx as Parameters<typeof tellRoutines>[0];
  if (!payload || !startsRoutines(told, BROWSER)) return;
  await tellRoutines(told, BROWSER, PAGE_CHANGED, (await wordsWanted(ctx, watch)) ? { ...payload, ...pageWords(event, watch, Date.now()) } : payload);
};

type Caller = TellCtx & { actor?: { kind?: string; appId?: string }; task?: string };
export const watchChoices = {
  /**
   * The pages that are watched, by name and address, for the person to choose one in Recipes. Only for the person and Recipes' own
   * screen, with no agent run behind the call: everybody else has `browser.watch.list.v1`, with its question or its own watches.
   * With `words`, also what each last said when it had news, to show what a recipe would do with it.
   */
  async "browser.watch.choices.v1"(input: { words?: boolean } | undefined, ctx: Caller) {
    const a = ctx.actor;
    if (ctx.task || !(a?.kind === "user" || (a?.kind === "app" && (a.appId === RECIPES || a.appId === BROWSER)))) throw Object.assign(new Error("Only Recipes' own screen can ask for this. Use browser.watch.list.v1."), { code: "forbidden" });
    const watches = (await readWatches(ctx)).filter((w) => w.tell !== "off" && (w.status === "on" || w.status === "paused"));
    const events = input?.words === true ? await readEvents(ctx) : [];
    const last = (w: Watch) => { const e = events.filter((x) => x.kind === "match" && x.watch.id === w.id).at(-1); return e && { last: pageWords(e, w, Date.now()) }; };
    return {
      watches: watches.sort((x, y) => y.createdAt - x.createdAt).map((w) => ({
        id: w.id, title: w.title || hostName(w.url), url: w.url, setBy: setBy(w), looksFor: ruleWords(w.rule, w.ask),
        ...(w.once ? { once: true } : {}), ...(w.lastMatch ? { changedAt: w.lastMatch.at } : {}), ...last(w),
      })),
    };
  },
};
