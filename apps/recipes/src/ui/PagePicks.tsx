// The ready-made recipes for a page the person watches (../ready/pages.ts), above the others when a recipe is chosen for it. Under each
// stands what it would write, from what the page last said. One whose app is not here says so, with the way to get it.
import { Button, Icon } from "@mini/kit";
import { useEffect, useState } from "preact/hooks";
import { type Recipe, appInfo, deviceTzOffset } from "../core";
import type { WatchRef, WatchedPage } from "../pageChange";
import { PAGE_PICKS, type PagePick, pickLine } from "../ready/pages";
import { type ActionInfo, type RoutineRow, openLibrary } from "./api";
import { watchedPages } from "./pageWatches";
import { AppTiles, type CatalogueStatus } from "./parts";

export function PagePicks({ watch, actions, catalogue, installed, recipes, routines, onPick, onOpen }: {
  watch: WatchRef; actions: readonly Pick<ActionInfo, "id">[]; catalogue?: CatalogueStatus | undefined; installed: Set<string>; recipes: readonly Recipe[]; routines: readonly RoutineRow[];
  onPick: (p: PagePick) => void; /** The routine that does this for the page already. */ onOpen: (r: RoutineRow) => void;
}) {
  const [page, setPage] = useState<WatchedPage | null | undefined>();
  useEffect(() => { let live = true; void watchedPages(true).then((all) => { if (live) setPage(all?.find((p) => p.id === watch.id) ?? null); }); return () => { live = false; }; }, [watch.id]);
  const now = Date.now(), tz = deviceTzOffset(), here = new Set(actions.map((a) => a.id));
  const onFor = (p: PagePick) => routines.find((r) => r.recipeId === p.id && r.watch?.id === watch.id), allOn = PAGE_PICKS.every(onFor);
  return (
    <section class="pk-ready" aria-labelledby="pk-ready-h">
      <div class="rc-sec-h"><h2 id="pk-ready-h">Ready-made</h2></div>
      <p class="rc-sub" role="status">{allOn ? "All of these are set up for this page." : page === undefined ? "Looking at what the page last said…" : page?.last ? "Under each is what it would have done with the page’s last change." : "This page has not changed yet, so under each is an example."}</p>
      <ul class="pk" aria-label="Ready-made for this page">
        {PAGE_PICKS.map((p) => {
          const missing = catalogue === "checked" && p.recipe.actions.some((a) => !here.has(a)), app = appInfo(p.app).name;
          const on = onFor(p);
          const kept = recipes.find((r) => r.id === p.id), title = kept?.title ?? p.recipe.title;
          if (missing) return (
            <li key={p.id} class="pk-row pk-gone">
              <span class="pk-what"><span class="pk-t">{title}</span><span class="pk-d">{`Needs ${app}, which is not installed or is off here.`}</span></span>
              <Button size="sm" onClick={() => openLibrary(p.app)}>{`Get ${app}`}</Button>
            </li>
          );
          return (
            <li key={p.id}>
              <button type="button" class="pk-row" onClick={() => (on ? onOpen(on) : onPick(p))}>
                <span class="pk-what"><span class="pk-t">{title}</span>
                  <span class="pk-d pk-say" dir="auto">{on ? (on.enabled ? "It does this already. Open it to change it." : "It is set up, and turned off. Open it to turn it on.") : page === undefined ? "\u00a0" : pickLine(p, page ?? { title: watch.title, url: "" }, now, tz, kept)}</span></span>
                <AppTiles recipe={p.recipe} installed={installed} catalogue={catalogue} size={20} />
                <Icon name="right" size={14} />
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
