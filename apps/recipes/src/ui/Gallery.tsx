// The Recipes tab: every recipe once, grouped by the chore it does (../gallery.ts), the first few of each in sight and the rest
// one press away (../galleryView.ts), with at most three to start with above them until the person knows their way. A search
// shows what it found in one list. The cards and the buttons under a group are one Tab stop for the arrow keys, over all groups,
// and a card that changes its place travels there.
import { Badge, Icon, LinkButton, useListMotion, useRovingGrid } from "@mini/kit";
import { mini } from "@mini/sdk";
import type { ComponentChildren } from "preact";
import { type MutableRef, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { type Recipe, KEY } from "../core";
import { ENOUGH_RUN, missingApps, promiseOf, recipesRun, startWith, usesAgent } from "../gallery";
import { type Section, allKey, awayKey, sectionsOf, timesRun } from "../galleryView";
import { inWords, startWords } from "../routineWords";
import { needsModel } from "../needs";
import { nextRunOf } from "../skip";
import type { ActionInfo, RoutineRow } from "./api";
import { bringIntoView, focusFell } from "./focus";
import { isNewRecipe, lastRunLine, whenWords } from "./fresh";
import type { Health } from "../runHealth";
import { HealthWord, RunStrip, useHealth } from "./Health";
import { AppTiles, type CatalogueStatus } from "./parts";
import { SetUpRow } from "./SetUpWeek";

/** Where "Hide" is kept: Recipes' own storage on this device. */
export const START_KEY = "start-here";

const NEVER: ReadonlyMap<string, number> = new Map();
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
  // How often each was run, as it was when the view opened: a card does not move away under the person who has just run it.
  const times = useRef<ReadonlyMap<string, number> | null>(null);
  if (known && !times.current) times.current = timesRun(known.recent);
  return { offered, hide: gone, times: times.current ?? NEVER };
}

/** What the person opened ("Show all", "3 more need Bills"), for as long as this view is there: another tab and back keeps it. */
const opened = new Set<string>();
export const forgetOpened = (): void => opened.clear();

/** How many cards stand side by side, as the style sheet lays them out (`.rc-grid`). */
const CARD_MIN = 260, CARD_GAP = 8;
const columnsIn = (width: number): number => Math.max(1, Math.floor((width + CARD_GAP) / (CARD_MIN + CARD_GAP)));

/** The groups on screen, for the menu that goes to one (GroupsMenu.tsx). */
export interface GalleryHandle { groups: () => { id: string; label: string; count: number }[]; goTo: (id: string) => void }

export function Gallery({ recipes, q, searching, title, actions, routines, routinesOf, installed, catalogue, model = null, compact = false, tz, dry, sharing, handle, onSetUp, onOpen }: {
  /** All of them, or what the search found. */
  recipes: readonly Recipe[]; q: string; searching: boolean; /** Over what a search found. */ title?: string; actions: readonly ActionInfo[]; routines: readonly RoutineRow[] | null; routinesOf: ReadonlyMap<string, RoutineRow[]>;
  installed: Set<string>; catalogue?: CatalogueStatus; /** Is there a model for the agent? Null: not known. */ model?: boolean | null; /** One card under the other. */ compact?: boolean; tz: number; /** The recipe a dry run in the bar is about. */ dry: string | null; /** What a card says of its sharing with the team. */ sharing: (r: Recipe) => string;
  handle?: MutableRef<GalleryHandle | null>; /** "Set up my week", first under Start here. */ onSetUp?: () => void; onOpen: (r: Recipe) => void;
}) {
  const start = useStartHere(recipes, actions, routines), health = useHealth(routines);
  const [wide, setWide] = useState(2);
  const columns = compact ? 1 : wide;
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set(opened));
  const toggle = (key: string) => { if (!opened.delete(key)) opened.add(key); setOpen(new Set(opened)); };
  const sections = useMemo((): Section[] => (searching ? [{ id: "found", label: title ?? "", recipes: [...recipes], count: recipes.length }] : sectionsOf(recipes, {
    installed, columns, start: start.offered, times: start.times, open, show: dry, scheduled: new Set([...routinesOf].filter(([, rows]) => rows.some((r) => r.enabled)).map(([id]) => id)),
  })), [recipes, searching, title, start.offered, start.times, installed, columns, routinesOf, open, dry]);

  const shown = sections.flatMap((s) => [...s.recipes, ...(s.away?.recipes ?? [])]);
  // The buttons under a group are cells too: the whole of it stays one Tab stop.
  const grid = useRovingGrid(shown.length + sections.reduce((n, s) => n + (s.all ? 1 : 0) + (s.away ? 1 : 0) + (onSetUp && s.id === "start" ? 1 : 0), 0));
  useListMotion(grid.props.ref, shown.map((r) => r.id), { view: searching ? q : "" });
  useLayoutEffect(() => {
    const el = grid.props.ref.current;
    if (!el) return;
    const measure = () => { if (el.clientWidth) setWide(columnsIn(el.clientWidth)); };
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    measure();
    return () => ro.disconnect();
  }, []);
  // "Show all" goes on in the first card that was not there before.
  const showAll = (s: Section) => { toggle(allKey(s.id)); requestAnimationFrame(() => sectionOf(s.id)?.querySelectorAll<HTMLElement>(".rc-card")[s.recipes.length]?.focus({ preventScroll: true })); };
  const sectionOf = (id: string) => grid.props.ref.current?.querySelector(`#rc-sec-${id}`)?.closest("section");
  // "Hide" goes away with the press: focus goes on in the cards.
  const hideStart = () => { start.hide(); requestAnimationFrame(() => { if (focusFell()) grid.props.ref.current?.querySelector<HTMLElement>("[data-grid-focus]")?.focus({ preventScroll: true }); }); };

  if (handle) handle.current = {
    groups: () => sections.filter((s) => s.label).map((s) => ({ id: s.id, label: s.label, count: s.count })),
    goTo: (id) => {
      const sec = sectionOf(id);
      sec?.querySelector<HTMLElement>("[data-grid-focus]")?.focus({ preventScroll: true });
      bringIntoView(sec);
    },
  };

  let at = 0;
  const card = (r: Recipe, s: Section) => (
    <RecipeCard key={r.id} r={r} tabIndex={grid.tabIndex(at++)} start={s.id === "start"} routines={routinesOf.get(r.id) ?? []} installed={installed} catalogue={catalogue} noModel={needsModel(r, model)} tz={tz} dry={dry === r.id} sharing={sharing(r)} health={health.get(r.id)} onOpen={() => onOpen(r)} />
  );
  return (
    <div {...grid.props} class="rc-gal" data-mini-region="recipe-grid" data-mini-region-label="Recipes">
      {sections.map((s) => {
        const all = open.has(allKey(s.id)), away = !!s.away?.recipes.length;
        return (
          <section key={s.id} class={`rc-sec${s.id === "start" ? " start" : ""}`} data-one={s.recipes.length === 1 && !s.away && !["start", "used", "found"].includes(s.id) ? "" : undefined} data-none={s.recipes.length ? undefined : ""} aria-labelledby={s.label ? `rc-sec-${s.id}` : undefined} aria-label={s.label ? undefined : "Recipes found"}>
            {s.label && (
              <div class="rc-sec-h">
                <h2 id={`rc-sec-${s.id}`}>{s.label}</h2>
                {s.id === "start" && <LinkButton label="Hide Start here" title="Do not suggest recipes here again" onClick={hideStart}>Hide</LinkButton>}
              </div>
            )}
            {onSetUp && s.id === "start" && <SetUpRow tabIndex={grid.tabIndex(at++)} onOpen={onSetUp} />}
            {s.recipes.length > 0 && <div class="rc-grid">{s.recipes.map((r) => card(r, s))}</div>}
            {(s.all || s.away) && (
              <div class="rc-sec-f">
                {s.all && <FootButton tabIndex={grid.tabIndex(at++)} open={all} label={all ? `Show fewer in ${s.label}` : `Show all ${s.all} in ${s.label}`}
                  onPress={() => (all ? toggle(allKey(s.id)) : showAll(s))}>{all ? "Show fewer" : `Show all ${s.all}`}</FootButton>}
                {s.away && <FootButton tabIndex={grid.tabIndex(at++)} open={away} controls={`rc-away-${s.id}`} onPress={() => toggle(awayKey(s.id))}>{s.away.says}</FootButton>}
              </div>
            )}
            {s.away && away && <div class="rc-grid" id={`rc-away-${s.id}`}>{s.away.recipes.map((r) => card(r, s))}</div>}
          </section>
        );
      })}
    </div>
  );
}

/** Under a group: what is not in sight. A cell of the grid, so the arrow keys come by. */
function FootButton({ open, label, controls, tabIndex, onPress, children }: { open: boolean; label?: string; controls?: string; tabIndex: number; onPress: () => void; children: ComponentChildren }) {
  return (
    <button type="button" class="rc-foldb" data-grid-cell data-grid-focus tabIndex={tabIndex} aria-label={label} aria-expanded={open} aria-controls={open ? controls : undefined} onClick={onPress}>
      {children}<Icon name={open ? "up" : "down"} size={12} />
    </button>
  );
}

function RecipeCard({ r, routines, installed, catalogue, noModel, tz, dry, sharing, start, tabIndex, health, onOpen }: { r: Recipe; /** How its last runs went. */ health?: Health; /** Its part for the agent has no model yet. */ noModel?: boolean; tabIndex: number; routines: RoutineRow[]; installed: Set<string>; catalogue?: CatalogueStatus; tz: number; dry?: boolean; sharing: string; /** One of the few to start with. */ start?: boolean; onOpen: () => void }) {
  const now = Date.now();
  const fresh = isNewRecipe(r, now);
  const missing = missingApps(r, installed);
  const itself = runsByItself(routines, tz, now);
  const ran = health?.runs[0], lastRun = itself ? null : ran ? { at: ran.at, text: `Ran ${whenWords(ran.at, now)}` } : lastRunLine(routines, now);
  return (
    <div data-flip-key={r.id} class={`rc-card${dry ? " dry-mark" : ""}`} role="button" data-grid-cell data-grid-focus tabIndex={tabIndex} aria-label={`${r.title}${fresh ? " (new)" : ""}. ${r.description}`} aria-describedby={`recipe-${r.id}-meta`} onClick={onOpen} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onOpen(); } }}>
      <div class="top">
        <span class="title">{r.title}</span>
        {fresh && <span class="rc-new"><Badge kind="progress">New</Badge></span>}
        <AppTiles recipe={r} installed={installed} catalogue={catalogue} size={20} agent={false} max={4} />
      </div>
      {r.description && <div class="desc" title={r.description}>{promiseOf(r)}</div>}
      {/* Only what is worth knowing before opening it: that it runs by itself, what it still needs, or that it uses the Agent. */}
      <div class="meta" id={`recipe-${r.id}-meta`}>
        {health && <span class="hl-card"><HealthWord health={health} /><RunStrip runs={health.runs} /></span>}
        {itself && <span class="itself"><Icon name="clock" size={12} />{itself}</span>}
        {missing.length > 0 ? <span>Needs {missing.join(" and ")}</span> : noModel ? <span><Icon name="agent" size={12} />Needs a model</span> : usesAgent(r) && !itself && <span><Icon name="agent" size={12} />Uses the Agent</span>}
        {lastRun && <span title={new Date(lastRun.at).toLocaleString()}>{lastRun.text}</span>}
        {sharing && <span class="rt-who"><Icon name="users" size={12} /><span>{sharing}</span></span>}
        {start && <span class="open" aria-hidden="true">Open<Icon name="right" size={12} /></span>}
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
