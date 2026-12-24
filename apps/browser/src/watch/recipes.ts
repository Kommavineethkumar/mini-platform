// A watched page as what starts a recipe (docs/design/recipes-page-change.md): the Browser's part. On a match Recipes is told which
// watch it was, its name, its address and who set it up, never what the page said or what changed on it. And Recipes' own screen may
// ask which pages the person watches, to choose one. A look that an agent or a recipe asked for tells nothing (`tellRoutines`), so a
// recipe cannot start itself by it.
import { type RoutineEventPayload, tellRoutines } from "@mini/sdk/routineEvents";
import { ruleWords } from "./core/rule";
import { hostName } from "./core/page";
import type { Watch, WatchEvent } from "./core/types";
import { readWatches } from "./store";
import type { Sink, TellCtx } from "./tell";

export const PAGE_CHANGED = "browser.page.changed";
const BROWSER = "dev.mini.browser", RECIPES = "dev.mini.recipes";

const setBy = (w: Pick<Watch, "owner">): "you" | "agent" | "app" => (w.owner.kind === "person" ? "you" : w.owner.kind);

/** What to send for an event of a watch, or null when it is not one that starts a recipe. */
export function pageChanged(event: WatchEvent, watch: Watch): RoutineEventPayload | null {
  if (event.kind !== "match") return null;
  return { watchId: watch.id, title: watch.title || hostName(watch.url), url: watch.url, setBy: setBy(watch) };
}

/** A sink (tell.ts): after the event is kept, once for each match. */
export const startRecipes: Sink = async (ctx, event, watch) => {
  const payload = pageChanged(event, watch);
  if (payload) await tellRoutines(ctx as Parameters<typeof tellRoutines>[0], BROWSER, PAGE_CHANGED, payload);
};

type Caller = TellCtx & { actor?: { kind?: string; appId?: string }; task?: string };
export const watchChoices = {
  /**
   * The pages that are watched, by name and address, for the person to choose one in Recipes. Only for the person and Recipes' own
   * screen, with no agent run behind the call: everybody else has `browser.watch.list.v1`, with its question or its own watches.
   */
  async "browser.watch.choices.v1"(_input: unknown, ctx: Caller) {
    const a = ctx.actor;
    if (ctx.task || !(a?.kind === "user" || (a?.kind === "app" && (a.appId === RECIPES || a.appId === BROWSER)))) throw Object.assign(new Error("Only Recipes' own screen can ask for this. Use browser.watch.list.v1."), { code: "forbidden" });
    const watches = (await readWatches(ctx)).filter((w) => w.tell !== "off" && (w.status === "on" || w.status === "paused"));
    return {
      watches: watches.sort((x, y) => y.createdAt - x.createdAt).map((w) => ({
        id: w.id, title: w.title || hostName(w.url), url: w.url, setBy: setBy(w), looksFor: ruleWords(w.rule, w.ask),
        ...(w.once ? { once: true } : {}), ...(w.lastMatch ? { changedAt: w.lastMatch.at } : {}),
      })),
    };
  },
};
