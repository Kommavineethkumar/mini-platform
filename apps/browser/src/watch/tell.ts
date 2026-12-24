// What happens when a watch has something to say: a notice for the person, then every sink in SINKS, in order.
//
// The event is already kept (store.ts) when these run, so a sink that fails or is cut short loses nothing: whoever reads
// `browser.watch.events.v1` still finds it. To make something else happen on a match (a recipe, a row in a table, a tab that comes
// back), add a sink here, in a file of its own. A sink gets the page's own words as data and must treat them so.
import { cut, hostName } from "./core/page";
import { shopNotice } from "./core/shop";
import { troubleNotice } from "./core/trouble";
import type { Watch, WatchEvent } from "./core/types";
import { startRecipes } from "./recipes";

export interface TellCtx {
  cap(capability: string, op: string, args?: Record<string, unknown>): Promise<any>;
  invoke?(action: string, input?: unknown): Promise<unknown>;
  log?(...a: unknown[]): void;
}
export type Sink = (ctx: TellCtx, event: WatchEvent, watch: Watch) => Promise<void>;

const BROWSER = "dev.mini.browser", SINK_MS = 5000;

/** "Tickets now says “On sale”." The page's words stand in quotes, short, so they never read as Mini's own. */
export function noticeText(e: WatchEvent, w: Pick<Watch, "rule">): string {
  const page = cut(e.watch.title || hostName(e.watch.url), 60), name = e.watch.part ? `${cut(e.watch.part, 40)} on ${page}` : page, quote = e.quote ? `“${cut(e.quote.replace(/[“”]/g, '"'), 90)}”` : "";
  if (w.rule.kind === "says") return w.rule.not ? `${name} no longer says “${w.rule.words}”.` : `${name} now says ${quote || `“${w.rule.words}”`}.`;
  const was = e.watch.part && e.gone?.length === 1 && e.added?.length === 1 ? e.gone[0] : undefined;
  if (w.rule.kind === "change" && was && quote && was.length <= 60) return `${name} changed from “${was.replace(/[“”]/g, '"')}” to ${quote}.`;
  if (w.rule.kind === "price" || w.rule.kind === "stock") return shopNotice(name, w.rule, e.price);
  if (w.rule.kind === "change") return quote ? `${name} changed: ${quote}` : `${name} changed.`;
  return quote ? `${name}: ${quote}` : `${name} has what you were waiting for.`;
}

/** One notice for all that matched in one go: a night of checks is one line in the morning, not ten. */
export async function notify(ctx: TellCtx, matched: readonly { event: WatchEvent; watch: Watch }[]): Promise<void> {
  const first = matched[0];
  if (!first) return;
  const { event, watch } = first, one = matched.length === 1;
  const text = one ? noticeText(event, watch) : `${matched.length} pages you watch have news: ${matched.slice(0, 3).map((m) => cut(m.watch.title || hostName(m.watch.url), 30)).join(", ")}${matched.length > 3 ? " and more" : ""}.`;
  const params = { url: event.watch.url, ...(one && event.quote ? { quote: event.quote.replace(/^…|…$/g, "") } : {}) };
  await ctx.cap("notify", "toast", { text, action: "Open", view: { appId: BROWSER, viewId: "main", params }, deliver: true });
}

/** One notice for every page that cannot be checked. It opens the page when it is about one. */
export async function notifyTrouble(ctx: TellCtx, watches: readonly Watch[]): Promise<void> {
  const first = watches[0];
  if (!first) return;
  await ctx.cap("notify", "toast", { text: troubleNotice(watches), action: "Open", view: { appId: BROWSER, viewId: "main", params: watches.length === 1 ? { url: first.url } : {} }, deliver: true });
}

/**
 * The app that made the watch runs its own action (`call`). Only one of its own: the host's list says whose an action is, so an app
 * cannot have the Browser run somebody else's.
 */
const callMaker: Sink = async (ctx, event, watch) => {
  if (event.kind !== "match" || !watch.call || !watch.owner.appId || !ctx.invoke) return;
  if (await isActionOf(ctx, watch.call, watch.owner.appId)) await ctx.invoke(watch.call, { event });
};
export async function isActionOf(ctx: TellCtx, action: string, appId: string): Promise<boolean> {
  const list = (await ctx.cap("actions.invoke", "list", {}))?.actions as { id?: unknown; appId?: unknown }[] | undefined;
  return !!list?.some((a) => a.id === action && a.appId === appId);
}

export const SINKS: readonly Sink[] = [callMaker, startRecipes];

export async function tellSinks(ctx: TellCtx, events: readonly WatchEvent[], watch: Watch, sinks: readonly Sink[] = SINKS): Promise<void> {
  for (const event of events) for (const sink of sinks) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([sink(ctx, event, watch), new Promise<void>((done) => { timer = setTimeout(done, SINK_MS); })]);
    } catch (e) { ctx.log?.("page watch: a sink failed", String((e as Error)?.message ?? e)); } finally { clearTimeout(timer); }
  }
}
