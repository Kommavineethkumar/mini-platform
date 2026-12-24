// The Recipes tab: every recipe once, grouped by the chore it does (../gallery.ts), with at most three to start with above
// them until the person knows their way. A search shows what it found in one list. The cards are one Tab stop for the arrow
// keys, over all groups, and one that changes its place travels there.
import { Badge, Icon, LinkButton, useListMotion, useRovingGrid } from "@mini/kit";
import { mini } from "@mini/sdk";
import { useEffect, useMemo, useState } from "preact/hooks";
import { type Recipe, KEY } from "../core";
import { ENOUGH_RUN, groupRecipes, missingApps, promiseOf, recipesRun, startWith, usesAgent } from "../gallery";
import { inWords, startWords } from "../routineWords";
import { needsModel } from "../needs";
import { nextRunOf } from "../skip";
import type { ActionInfo, RoutineRow } from "./api";
import { focusFell } from "./focus";
import { isNewRecipe, lastRunLine } from "./fresh";
import { AppTiles, type CatalogueStatus } from "./parts";

/** Where "Hide" is kept: Recipes' own storage on this device. */
export const START_KEY = "start-here";
/** More of one's own than this show after "Show all", so the rest of the page stays near. */
const YOURS_MAX = 8;
const YOURS_FEW = 6;

/** The recipes to start with, or none: hidden, or enough recipes run. Once gone it stays gone. */
function useStartHere(recipes: readonly Recipe[], actions: readonly ActionInfo[], routines: readonly RoutineRow[] | null) {
  const [known, setKnown] = useState<{ gone: boolean; recent: unknown } | null>(null);
  // Read again with the recipes: a run in between may have been the third.
  useEffect(() => {
    let live = true;
    void Promise.resolve().then(() => Promise.all([mini.kv.get<{ hidden?: unknown }>(START_KEY), mini.kv.get<unknown>(KEY.recent)]))
      .then(([kept, recent]) => { if (live) setKnown((was) => ({ gone: was?.gone === true || kept?.hidden === true, recent })); }, () => undefined);
    return () => { live = false; };
  }, [recipes, routines]);
  const gone = () => { setKnown((was) => ({ recent: was?.recent, gone: true })); void Promise.resolve().then(() => mini.kv.set(START_KEY, { hidden: true })).catch(() => undefined); };
  const ran = useMemo(() => recipesRun(known?.recent, routines ?? []), [known, routines]);
  const enough = known !== null && !known.gone && ran.size >= ENOUGH_RUN;
  useEffect(() => { if (enough) gone(); }, [enough]);
  const offered = useMemo(() => (known && !known.gone && routines ? startWith({ recipes, actions, routines }, ran, Date.now()) : []), [known, recipes, actions, routines, ran]);
  return { offered, hide: gone };
}

interface Section { id: string; label: string; recipes: Recipe[] }

export function Gallery({ recipes, q, searching, actions, routines, routinesOf, installed, catalogue, model = null, tz, dry, sharing, onOpen }: {
  /** All of them, or what the search found. */
  recipes: readonly Recipe[]; q: string; searching: boolean; actions: readonly ActionInfo[]; routines: readonly RoutineRow[] | null; routinesOf: ReadonlyMap<string, RoutineRow[]>;
  installed: Set<string>; catalogue?: CatalogueStatus; /** Is there a model for the agent? Null: not known. */ model?: boolean | null; tz: number; /** The recipe a dry run in the bar is about. */ dry: string | null; /** What a card says of its sharing with the team. */ sharing: (r: Recipe) => string; onOpen: (r: Recipe) => void;
}) {
  const start = useStartHere(recipes, actions, routines);
  const [allOwn, setAllOwn] = useState(false);
  const { sections, more } = useMemo(() => {
    if (searching) return { sections: [{ id: "found", label: "", recipes: [...recipes] }] as Section[], more: 0 };
    const offered = new Set(start.offered.map((r) => r.id));
    const groups: Section[] = groupRecipes(recipes.filter((r) => !offered.has(r.id)), installed);
    const own = groups.find((g) => g.id === "yours")?.recipes ?? [];
    const cut = own.length > YOURS_MAX && !allOwn && !own.slice(YOURS_FEW).some((r) => r.id === dry);
    return {
      sections: [...(start.offered.length ? [{ id: "start", label: "Start here", recipes: start.offered }] : []), ...groups.map((g) => (cut && g.id === "yours" ? { ...g, recipes: own.slice(0, YOURS_FEW) } : g))],
      more: cut ? own.length : 0,
    };
  }, [recipes, searching, start.offered, installed, allOwn, dry]);

  const shown = sections.flatMap((s) => s.recipes);
  const grid = useRovingGrid(shown.length);
  useListMotion(grid.props.ref, shown.map((r) => r.id), { view: searching ? q : "" });
  // "Hide" and "Show all" go away with the press: focus goes on in the cards.
  const toCard = (i: number) => requestAnimationFrame(() => { if (focusFell()) grid.props.ref.current?.querySelectorAll<HTMLElement>("[data-grid-focus]")[i]?.focus({ preventScroll: true }); });

  let at = 0;
  return (
    <div {...grid.props} class="rc-gal" data-mini-region="recipe-grid" data-mini-region-label="Recipes">
      {sections.map((s) => {
        const first = at;
        at += s.recipes.length;
        return (
          <section key={s.id} class={`rc-sec${s.id === "start" ? " start" : ""}`} data-one={s.recipes.length === 1 && s.id !== "start" && s.id !== "found" ? "" : undefined} aria-labelledby={s.label ? `rc-sec-${s.id}` : undefined} aria-label={s.label ? undefined : "Recipes found"}>
            {s.label && (
              <div class="rc-sec-h">
                <h2 id={`rc-sec-${s.id}`}>{s.label}</h2>
                {s.id === "start" && <LinkButton label="Hide Start here" title="Do not suggest recipes here again" onClick={() => { start.hide(); toCard(0); }}>Hide</LinkButton>}
              </div>
            )}
            <div class="rc-grid">
              {s.recipes.map((r, i) => (
                <RecipeCard key={r.id} r={r} tabIndex={grid.tabIndex(first + i)} start={s.id === "start"} routines={routinesOf.get(r.id) ?? []} installed={installed} catalogue={catalogue} noModel={needsModel(r, model)} tz={tz} dry={dry === r.id} sharing={sharing(r)} onOpen={() => onOpen(r)} />
              ))}
            </div>
            {s.id === "yours" && more > 0 && <div><LinkButton onClick={() => { setAllOwn(true); toCard(first + YOURS_FEW); }}>Show all {more} of yours</LinkButton></div>}
          </section>
        );
      })}
    </div>
  );
}

function RecipeCard({ r, routines, installed, catalogue, noModel, tz, dry, sharing, start, tabIndex, onOpen }: { r: Recipe; /** Its part for the agent has no model yet. */ noModel?: boolean; tabIndex: number; routines: RoutineRow[]; installed: Set<string>; catalogue?: CatalogueStatus; tz: number; dry?: boolean; sharing: string; /** One of the few to start with. */ start?: boolean; onOpen: () => void }) {
  const now = Date.now();
  const fresh = isNewRecipe(r, now);
  const missing = missingApps(r, installed);
  const itself = runsByItself(routines, tz, now);
  const lastRun = itself ? null : lastRunLine(routines, now);
  return (
    <div data-flip-key={r.id} class={`rc-card${dry ? " dry-mark" : ""}`} role="button" data-grid-cell data-grid-focus tabIndex={tabIndex} aria-label={`${r.title}${fresh ? " (new)" : ""}. ${r.description}`} aria-describedby={`recipe-${r.id}-meta`} onClick={onOpen} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onOpen(); } }}>
      <div class="top">
        <span class="title">{r.title}</span>
        {fresh && <span class="rc-new"><Badge kind="progress">New</Badge></span>}
        <AppTiles recipe={r} installed={installed} catalogue={catalogue} size={20} agent={false} />
      </div>
      {r.description && <div class="desc" title={r.description}>{promiseOf(r)}</div>}
      {/* Only what is worth knowing before opening it: that it runs by itself, what it still needs, or that it uses the Agent. */}
      <div class="meta" id={`recipe-${r.id}-meta`}>
        {itself && <span class="itself"><Icon name="clock" size={11} />{itself}</span>}
        {missing.length > 0 ? <span>Needs {missing.join(" and ")}</span> : noModel ? <span><Icon name="agent" size={11} />Needs a model</span> : usesAgent(r) && !itself && <span><Icon name="agent" size={11} />Uses the Agent</span>}
        {lastRun && <span title={new Date(lastRun.at).toLocaleString()}>{lastRun.text}</span>}
        {sharing && <span class="rt-who"><Icon name="users" size={11} /><span>{sharing}</span></span>}
        {start && <span class="open" aria-hidden="true">Open<Icon name="right" size={11} /></span>}
      </div>
    </div>
  );
}

/** "Runs by itself, next Friday 17:00": from the routine of this recipe that runs first. */
function runsByItself(routines: readonly RoutineRow[], tz: number, now: number): string | null {
  const on = routines.filter((r) => r.enabled).map((r) => ({ r, next: nextRunOf(r, now) })).sort((a, b) => (a.next ?? Infinity) - (b.next ?? Infinity))[0];
  if (!on) return null;
  if (on.next !== undefined) return `Runs by itself, next ${inWords(on.next, tz, now, on.r.schedule.timeZone)}`;
  const every = startWords(on.r);
  return `Runs by itself, ${every.charAt(0).toLowerCase()}${every.slice(1)}`;
}
