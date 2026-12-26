// The recipes a team shares (../teamRecipes.ts): the Shared tab (with the results of runs, Results.tsx), the sheet that looks one over, and what a recipe's own sheet
// says and offers about it. Only shown in a team's workspace. Nothing here runs a recipe or puts one on a schedule.
import { Badge, Button, Card, Dialog, Empty, ErrorNote, Field, Icon, IconButton, Kbd, MenuItem, Sheet, Skeleton, Waiting, useListMotion, useRovingGrid } from "@mini/kit";
import { mini } from "@mini/sdk";
import type { ComponentChildren, RefObject } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { type Recipe, BOT_TRIGGER, BUILTIN } from "../core";
import { makeRecipeFile, readRecipeFile, recipeToAdd } from "../recipeFile";
import { type ConflictChoice, mergeUpstreamRecipe } from "../recipeMerge";
import { type Suggestion, hasChanges } from "../suggestions";
import type { Cover } from "../teamCover";
import type { ReadyResult } from "../teamReady";
import { type Standing, type TeamRecipe, changesIn, recipeDigest, standing, withNotesOf } from "../teamRecipes";
import { type RoutineRow, api } from "./api";
import { whenWords } from "./fresh";
import { AskedOfTeam, askMatches } from "./Asks";
import { atRisk } from "./Cover";
import { AppTiles, type CatalogueStatus, DiscussButton } from "./parts";
import { ReadyLines, type ShareRun } from "./Ready";
import { RecipeResults, ResultCards, resultMatches } from "./Results";
import { type CameIn, FilledIn, LeftOut, ReviewBody, WhatGoes, useReview } from "./RecipeFile";
import { WhoRuns, tellable, useOwnLine } from "./Runners";
import type { Discuss } from "./sharedItem";
import { RunsNote, type Say, StopSharing, SuggestDialog, Suggested, SuggestionDialog, askedOf, asksFor, suggestionLine, useTrying } from "./Suggest";
import { escapeClears } from "./slash";
import type { Team } from "./useTeam";

/** A name written from right to left leaves what comes after it in place. */
const sharedBy = (t: TeamRecipe) => <>Shared by <bdi>{t.mine ? "you" : t.by}</bdi></>;
const SHARED: CameIn = { it: "The shared recipe", any: "A shared recipe" };
/** The person's own recipe, as teammates get it. */
const YOURS: CameIn = { it: "The recipe", any: "A shared recipe", waits: "shared" };

// ---------------------------------------------------------------- the tab

/** With this many or fewer there is nothing to search. */
const FEW = 8;

export function SharedTab({ team, ready, recipes, installed, catalogue, compact, bar, onOpen, onAsk, onShareRun, onMine }: {
  team: Team; /** Results of this person that they could share. */ ready: readonly ReadyResult[]; recipes: readonly Recipe[] | null; installed: Set<string>; catalogue?: CatalogueStatus; compact: boolean;
  /** Where the search field is, for the "/" key. */
  bar: RefObject<HTMLDivElement>; onOpen: (key: string) => void; /** Look at a question, or answer it. */ onAsk: (key: string, answer?: boolean) => void; onShareRun: ShareRun; onMine: () => void;
}) {
  const [q, setQ] = useState("");
  const s = q.trim().toLowerCase();
  const shown = team.items.filter((t) => !s || `${t.opened.recipe.title} ${t.opened.recipe.description} ${t.by}`.toLowerCase().includes(s));
  const results = team.results.filter((r) => !s || resultMatches(r, s));
  const asks = team.asks.filter((a) => !s || askMatches(a, s));
  const found = shown.length + results.length + asks.length, some = team.results.length + team.asks.length > 0;
  const clear = () => { setQ(""); bar.current?.querySelector("input")?.focus({ preventScroll: true }); };
  const grid = useRovingGrid(shown.length);
  useListMotion(grid.props.ref, shown.map((t) => t.key), { view: q });

  if (team.phase === "failed") return <><ErrorNote error={`Couldn’t open what ${team.name} shares.`} /><div><Button icon="refresh" onClick={team.retry}>Try again</Button></div></>;
  if (team.phase === "opening" || recipes === null) {
    return <Waiting class="rc-grid" aria-busy="true" aria-label="Loading shared recipes">{[0, 1, 2].map((i) => <Card key={i}><Skeleton width="40%" height={12} /><div style={{ height: 10 }} /><Skeleton height={9} /><div style={{ height: 6 }} /><Skeleton width="70%" height={9} /></Card>)}</Waiting>;
  }
  const away = team.offline && <div class="rf-note quiet" role="status"><Icon name="cloudoff" size={14} /><span>You are offline, so the latest changes may be missing.</span></div>;
  if (!some && team.items.length === 0) {
    return <>
      {away}
      <Empty icon="users" title="Nothing shared yet" sub={team.canWrite
        ? `Share a recipe that works well for you, and everyone in ${team.name} can add a copy. Open one you made, then pick “Share with ${team.name}” in its More menu.`
        : `When someone in ${team.name} shares a recipe, it shows up here.`}
        action={team.canWrite ? <Button icon="wand" onClick={onMine}>Show my recipes</Button> : undefined} />
    </>;
  }
  return (
    <>
      <div ref={bar} class="rc-bar">
        <p class="rt-lead">Shared with everyone in {team.name}.{team.items.length > 0 && ` Open ${some ? "a recipe" : "one"} to see what it does before you add a copy.`}</p>
        {(q || team.items.length + team.results.length + team.asks.length > FEW) && (
          // biome-ignore lint/a11y/noStaticElementInteractions: the key is pressed in the field inside
          <div class="rc-search" onKeyDown={escapeClears(q, clear)}>
            <Field value={q} onInput={setQ} placeholder={some ? "Search what is shared" : "Search shared recipes"} icon="search" width={compact ? "100%" : 220}
              trailing={q ? <IconButton icon="x" size={12} label="Clear search" onClick={clear} /> : <span aria-hidden="true"><Kbd>/</Kbd></span>} />
          </div>
        )}
      </div>
      {away}
      <div class="sr-only" role="status">{s && found ? `${found} shared ${found === 1 ? (some ? "item" : "recipe") : some ? "items" : "recipes"} found` : ""}</div>
      {!s && <ReadyLines onTab team={team} ready={ready} onShare={onShareRun} />}
      <AskedOfTeam team={team} asks={asks} view={s} onOpen={onAsk} />
      {results.length > 0 && <ResultCards results={results} offline={team.offline} view={s} onOpen={onOpen} />}
      {some && shown.length > 0 && <div class="rc-sec-h"><h2>Recipes</h2></div>}
      {found === 0 ? <Empty icon="search" title="No matches" sub={`Nothing shared mentions “${q.trim()}”.`} action={<Button icon="x" onClick={clear}>Clear search</Button>} /> : shown.length > 0 && (
        <div {...grid.props} class="rc-grid" data-mini-region="recipe-grid" data-mini-region-label="Shared recipes">
          {shown.map((t, i) => <SharedCard key={t.key} t={t} is={standing(t, recipes, team.links)} asks={t.mine ? asksFor(team, t).length : 0} cover={team.canWrite && team.covers.some((c) => c.item === t.key && !c.mine && !c.who)} risk={team.covers.some((c) => c.item === t.key && atRisk(c))} waiting={team.offline && t.waiting} tabIndex={grid.tabIndex(i)} installed={installed} catalogue={catalogue} onOpen={() => onOpen(t.key)} />)}
        </div>
      )}
    </>
  );
}

const suggestions = (n: number): string => (n === 0 ? "" : n === 1 ? "1 suggestion" : `${n} suggestions`);

function SharedCard({ t, is, asks, cover, risk, waiting, installed, catalogue, tabIndex, onOpen }: { t: TeamRecipe; is: Standing; /** How many teammates suggest changes to it. */ asks: number; /** Does somebody ask for cover for it? */ cover: boolean; /** May nobody run it, while this person skips theirs? */ risk: boolean; waiting?: boolean; installed: Set<string>; catalogue?: CatalogueStatus; tabIndex: number; onOpen: () => void }) {
  const { recipe } = t.opened;
  const id = `shared-${t.key}-meta`;
  const newer = is.is === "added" && is.newer, suggested = suggestions(asks);
  return (
    // biome-ignore lint/a11y/useSemanticElements: the card a recipe of one's own has, with a title and lines in it
    <div data-flip-key={t.key} class="card rc-card" role="button" data-grid-cell data-grid-focus tabIndex={tabIndex} aria-label={`${recipe.title}${newer ? " (new version)" : is.is === "added" ? " (added)" : suggested && ` (${suggested})`}${cover ? " (cover asked for)" : risk ? " (check your cover)" : ""}. ${recipe.description}`} aria-describedby={id} onClick={onOpen} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onOpen(); } }}>
      <div class="top">
        <AppTiles recipe={recipe} installed={installed} catalogue={catalogue} />
        <span style={{ flex: 1 }} />
        {cover && <span class="rc-new"><Badge kind="progress">Cover asked for</Badge></span>}
        {risk && <span class="rc-new"><Badge kind="progress">Check your cover</Badge></span>}
        {suggested && <span class="rc-new"><Badge kind="progress">{suggested}</Badge></span>}
        {is.is === "added" && (newer ? <span class="rc-new"><Badge kind="progress">New version</Badge></span> : <span class="rc-kind">Added</span>)}
      </div>
      <div class="title" dir="auto">{recipe.title}</div>
      {recipe.description && <div class="desc" dir="auto">{recipe.description}</div>}
      <div class="meta" id={id}>
        <span class="rt-who"><Icon name="users" size={12} /><span title={t.by}>{sharedBy(t)}</span></span>
        {waiting && <span><Icon name="cloudoff" size={12} />Waiting for a connection</span>}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- looking one over

/** So many changes are listed before the rest is only counted. */
const CHANGES = 8;

/** A shared recipe: what it would do, and the one step that makes sense for this person next. */
export function TeamSheet({ itemKey, suggest, team, discuss, recipes, routines, ready, onHeld, onSay, onChanged, onClose, onOpen, onResult, onShareRun, onCover, onAdded, onUpdated }: {
  itemKey: string; /** Opened to suggest the changes this person made to their copy. */ suggest?: boolean; team: Team; discuss?: Discuss; recipes: readonly Recipe[]; /** Null until they are read. */ routines: readonly RoutineRow[] | null; ready: readonly ReadyResult[]; onClose: () => void;
  /** The view holds words that are not sent yet. */
  onHeld?: (held: boolean) => void; onSay: Say; onChanged: () => unknown;
  /** Open one of the person's own recipes. */
  onOpen: (id: string) => void; /** Look at a result a teammate shared. */ onResult: (key: string) => void; onShareRun: ShareRun; onCover: (copy: Recipe, c: Cover) => void; onAdded: (r: Recipe) => void;
  /** A copy now holds the newer version. `back` puts the earlier one there again. */
  onUpdated: (r: Recipe, back?: () => Promise<void>) => void;
}) {
  const live = team.items.find((t) => t.key === itemKey);
  // What is read here is what gets added: a version that arrives meanwhile is offered, never swapped in.
  const [shown, setShown] = useState(live);
  const [first] = useState(live?.digest);
  // Unless it is what the person's copy holds already: their own changes, which the author took.
  useEffect(() => {
    if (!live || live.digest === shown?.digest) return;
    const is = shown && standing(live, recipes, team.links);
    if (!is || (is.is === "added" && !is.newer)) setShown(live);
  }, [live, recipes]);
  if (!shown) return null;
  return <SharedSheet key={shown.digest} now={live ?? shown} item={live ? { ...live, opened: shown.opened, digest: shown.digest } : shown} gone={!live && team.phase === "open"} next={live && live.digest !== shown.digest ? () => setShown(live) : undefined}
    suggest={suggest && shown.digest === first} {...{ team, discuss, recipes, routines, ready, onHeld, onSay, onChanged, onClose, onOpen, onResult, onShareRun, onCover, onAdded, onUpdated }} />;
}

function SharedSheet({ item, now, gone, next, suggest, team, discuss, recipes, routines, ready, onHeld, onSay, onChanged, onClose, onOpen, onResult, onShareRun, onCover, onAdded, onUpdated }: Omit<Parameters<typeof TeamSheet>[0], "itemKey"> & { item: TeamRecipe; /** As it is shared now, for what is compared with it. */ now: TeamRecipe; gone: boolean; next?: () => void }) {
  const { opened } = item;
  const is = standing(item, recipes, team.links);
  const copy = is.is === "added" ? is.recipe : undefined;
  const link = copy && team.links[copy.id];
  const newer = is.is === "added" && is.newer;
  const adds = is.is === "other" || newer;
  // A copy's own Bots stay picked for the same steps of the newer version.
  const reviewing = useReview(opened.recipe, Object.fromEntries(opened.bots.flatMap((n) => {
    const s = copy?.steps[n], bot = s?.action === BOT_TRIGGER && s.input?.botId;
    return typeof bot === "string" ? [[n, { id: bot, title: typeof s?.input?.botTitle === "string" ? s.input.botTitle : "" }]] : [];
  })));
  const { review, bots } = reviewing;
  const { busy, trying, gone: left, clear, error } = useTrying();
  const [ask, setAsk] = useState<Ask>(null);
  const [choices, setChoices] = useState<Record<string, ConflictChoice>>({});
  const baseForMerge = link?.base ?? (is.is === "added" && !is.edited ? copy : undefined);
  const merge = useMemo(() => (newer && copy ? mergeUpstreamRecipe(baseForMerge, copy, opened.recipe, choices) : null), [newer, copy, baseForMerge, opened.recipe, choices]);
  const changes = useMemo(() => (newer && copy && merge ? changesIn(copy, merge.recipe) : []), [newer, copy, merge]);
  const mine = is.is === "yours" ? is.recipe : copy;
  const runs = mine && routines ? routines.filter((r) => r.recipeId === mine.id && r.enabled).length : 0;
  const asked = askedOf(team, item);
  const suggests = useMemo(() => !!copy && !item.mine && hasChanges(copy, now.opened.recipe, asked?.answer ? undefined : asked?.opened.recipe), [copy, now.digest, asked]) && team.canWrite && !gone;
  const [suggesting, setSuggesting] = useState(!!suggest && suggests);
  const [reading, setReading] = useState<Suggestion | null>(null);
  const twin = is.is === "other" && recipes.some((r) => r.title.trim().toLowerCase() === opened.recipe.title.toLowerCase());
  const by = item.mine ? "You" : item.by;

  const close = () => { if (!busy) onClose(); };
  const take = () => trying(async () => {
    if (typeof review === "string") return;
    const mine = recipeToAdd(opened, new Set([...recipes, ...BUILTIN].map((r) => r.id)), bots, review.apps);
    if (!copy) {
      const saved = await api.save(mine);
      // Kept either way: without the link it is only a recipe of theirs like any other.
      await team.added(item, saved).catch(() => undefined);
      if (!left()) { mini.ui.toast(`Added “${saved.title}” to your recipes`); onAdded(saved); }
      return;
    }
    const merged = mergeUpstreamRecipe(baseForMerge, copy, mine, choices).recipe;
    const { recipe: saved, back } = await api.replace({ ...withNotesOf(copy, merged), id: copy.id });
    await team.added(item, saved).catch(() => undefined);
    onUpdated(saved, back && (async () => { await back(); if (link) await team.relink(copy, link); }));
  });

  const main = is.is === "other"
    ? <><Button onClick={close} disabled={busy}>Cancel</Button><Button kind="primary" icon="plus" onClick={() => void take()} disabled={busy || gone || typeof review === "string"}>{busy ? "Adding…" : "Add to my recipes"}</Button></>
    : is.is === "yours"
      ? <><Button kind={is.changed ? undefined : "primary"} onClick={() => onOpen(is.recipe.id)}>Open my recipe</Button>{is.changed && team.canWrite && !gone && <Button kind="primary" icon="share" onClick={() => setAsk("share")}>Share the changes…</Button>}</>
      : <>{suggests && <Button onClick={() => setSuggesting(true)} disabled={busy}>Suggest changes…</Button>}<Button kind={newer ? undefined : "primary"} onClick={() => onOpen(is.recipe.id)} disabled={busy}>Open my copy</Button>{newer && <Button kind="primary" icon="refresh" onClick={() => void take()} disabled={busy || gone || typeof review === "string"}>{busy ? "Updating…" : "Update my copy"}</Button>}</>;
  return (
    <>
      <Sheet title={opened.recipe.title} sub={<>{sharedBy(item)} {whenWords(item.at, Date.now())}</>} width={540} onClose={close} label={`Shared recipe ${opened.recipe.title}`}
        footer={<div class="rc-foot">{item.mine && team.canWrite && !gone && <Button kind="ghost" onClick={() => setAsk("stop")} disabled={busy}>Stop sharing…</Button>}<div>
          {!gone && <DiscussButton discuss={discuss} />}
          {main}
        </div></div>}>
        <div class="rf">
          {opened.recipe.description && <div class="rv-text" dir="auto">{opened.recipe.description}</div>}
          {gone && <div class="rf-note" role="status"><Icon name="warn" size={14} /><span class="rt-say">{by} stopped sharing this.{copy ? " Your copy stays yours." : ""}</span></div>}
          {next && !gone && <div class="rf-note" role="status"><Icon name="warn" size={14} /><span class="rt-say">{by} shared a newer version while you were looking.</span><Button size="sm" onClick={next}>Show it</Button></div>}
          {is.is === "other" && !gone && <div class="rc-sub">Nothing is kept or run until you add it.{twin ? " You already have a recipe with this name. This one is added beside it." : ""}</div>}
          {copy && !newer && <div class="rf-note ok"><Icon name="check" size={14} /><span>You have this in your recipes{is.is === "added" && is.edited ? ", with changes of your own" : ""}.</span></div>}
          {!gone && <WhoRuns team={team} item={item} recipes={recipes} routines={routines} ready={ready.filter((r) => r.item.key === item.key)} onShareRun={onShareRun} onChanged={onChanged} onCover={onCover} />}
          {!gone && <RecipeResults team={team} from={item.key} onOpen={onResult} />}
          {!gone && <Suggested team={team} item={item} onRead={setReading} onClear={(s) => void trying(async () => {
            // Taken just as it was sent: from here on the copy is one of what is shared now.
            if (s.answer?.did === "taken" && copy && !hasChanges(copy, now.opened.recipe)) await team.added(now, copy);
            await team.withdraw(s);
          })} />}
          {is.is === "yours" && is.changed && <div class="rc-sub">Your recipe has changed since you shared it. {team.name} still sees the version below.</div>}
          {newer && !gone && (
            <section class="rc-group" aria-label="What would change in your copy">
              <div class="lbl rf-lbl">What would change in your copy</div>
              <ul class="rf-list">{changes.slice(0, CHANGES).map((c) => <li key={c} class="rv-text">{c}</li>)}{changes.length > CHANGES && <li>{changes.length - CHANGES} more</li>}</ul>
              {merge && merge.keptLocal.length > 0 && (
                <div class="rc-sub">Your changes to {merge.keptLocal.join(", ")} stay as you made them.</div>
              )}
              {merge && merge.conflicts.length > 0 && (
                <div class="rc-group" aria-label="Changes on both sides">
                  <div class="rc-sub">You and {by} both changed the same {merge.conflicts.length === 1 ? "part" : "parts"}. Choose which to keep:</div>
                  <ul class="rf-list">
                    {merge.conflicts.map((c) => (
                      <li key={c.id} class="rf-part">
                        <div class="pr-cap">{c.label}</div>
                        <div class="rc-sub rv-text">Yours: {c.mine}</div>
                        <div class="rc-sub rv-text">{by}’s: {c.theirs}</div>
                        <div style={{ display: "flex", gap: "var(--sp-15)", marginTop: "var(--sp-1)" }}>
                          <Button size="sm" kind={c.choice === "mine" ? undefined : "ghost"} aria-pressed={c.choice === "mine"} onClick={() => setChoices((prev) => ({ ...prev, [c.id]: "mine" }))}>Keep mine</Button>
                          <Button size="sm" kind={c.choice === "theirs" ? undefined : "ghost"} aria-pressed={c.choice === "theirs"} onClick={() => setChoices((prev) => ({ ...prev, [c.id]: "theirs" }))}>Use {by}’s</Button>
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              <RunsNote runs={runs} what="your copy" />
            </section>
          )}
          <ReviewBody opened={opened} reviewing={reviewing} came={item.mine ? YOURS : SHARED} pick={adds && !gone ? (...bot) => { clear(); reviewing.pick(...bot); } : undefined} />
          {error}
        </div>
      </Sheet>
      {suggesting && copy && <SuggestDialog team={team} item={now} gone={gone} copy={copy} newer={newer} onHeld={onHeld} onDone={() => setSuggesting(false)} />}
      {reading && <SuggestionDialog key={reading.id} suggestion={reading} team={team} item={now} gone={gone} own={is.is === "yours" ? is.recipe : undefined} runs={runs}
        onNewer={setReading} onSay={onSay} onChanged={onChanged} onTaken={() => { if (is.is === "yours") onOpen(is.recipe.id); }} onDone={() => setReading(null)} />}
      {is.is === "yours" && <Asked ask={ask} team={team} recipe={is.recipe} onDone={(did) => { setAsk(null); if (did) onClose(); }} />}
      {is.is !== "yours" && ask === "stop" && <StopDialog item={item} team={team} onDone={(did) => { setAsk(null); if (did) onClose(); }} />}
    </>
  );
}

// ---------------------------------------------------------------- sharing one's own

type Ask = "share" | "stop" | null;

function Asked({ ask, team, recipe, onDone }: { ask: Ask; team: Team; recipe: Recipe; onDone: (did: boolean) => void }) {
  // It leaves the list before the portal has answered: the question stays, to say so when that fails.
  const live = team.own(recipe.id), last = useRef(live);
  if (live) last.current = live;
  const item = ask === "stop" ? last.current : live;
  if (ask === "share") return <ShareDialog team={team} recipe={recipe} item={item} onDone={onDone} />;
  return ask === "stop" && item ? <StopDialog team={team} item={item} onDone={onDone} /> : null;
}

/** Everything that would go to the team, before it goes. `item`: what is shared of it now. */
function ShareDialog({ team, recipe, item, onDone }: { team: Team; recipe: Recipe; item?: TeamRecipe; onDone: (did: boolean) => void }) {
  const [keep, setKeep] = useState(() => !!item?.opened.recipe.inputs.some((i) => i.default));
  const file = useMemo(() => makeRecipeFile(recipe, { defaults: keep, reader: "adds it" }), [recipe, keep]);
  const opened = useMemo(() => { try { return { ...readRecipeFile(file.text), askedFull: false, hadHidden: false }; } catch (e) { return (e as Error).message; } }, [file]);
  const { busy, trying, error } = useTrying();
  const share = () => trying(async () => {
    await team.share(recipe, { defaults: keep });
    mini.ui.toast(team.offline ? `“${recipe.title}” will be shared with ${team.name} once you are back online` : `Shared “${recipe.title}” with ${team.name}`);
    onDone(true);
  });
  const cancel = () => { if (!busy) onDone(false); };
  const [ready, setReady] = useState(false);
  return (
    <Dialog title={item ? `Share the changes to “${recipe.title}”` : `Share “${recipe.title}” with ${team.name}`} label="Share a recipe" width={540} onClose={cancel}
      sub={`Everyone in ${team.name} can see it with your name and add a copy. Your routines, past runs and what you typed are not shared.`}
      footer={<><Button onClick={cancel} disabled={busy}>Cancel</Button><Button kind="primary" icon="share" onClick={() => void share()} disabled={busy || !ready}>{busy ? "Sharing…" : item ? "Share the changes" : "Share recipe"}</Button></>}>
      <div class="rf">
        <FilledIn recipe={recipe} keep={keep} onKeep={setKeep} label="Share these values too" sub={`Everyone in ${team.name} can read them.`} />
        <LeftOut left={file.left} />
        {typeof opened === "string" ? <ErrorNote error="This recipe can’t be shared as it is. Make its steps shorter, then try again." /> : <WhatGoes key={recipeDigest(recipe)} opened={opened} came={YOURS} onReady={setReady} />}
        {error}
      </div>
    </Dialog>
  );
}

function StopDialog({ team, item, onDone }: { team: Team; item: TeamRecipe; onDone: (did: boolean) => void }) {
  return <StopSharing team={team} title={item.opened.recipe.title} stop={() => team.stop(item)} onDone={onDone}
    sub={`It leaves the shared recipes in ${team.name}. Copies people already added stay theirs, and won’t get your later changes.`} />;
}

/** What a recipe's own sheet says of its sharing, and the rows for its More menu. All of it is null in a personal workspace. */
export function useSharing(recipe: Recipe, team: Team | null | undefined, routines: readonly RoutineRow[], onShared: (key: string, suggest?: boolean) => void): { rows?: (done: () => void) => ComponentChildren; line: ComponentChildren; dialog: ComponentChildren } {
  // A question asked in one workspace is not answered in another.
  const [asked, setAsked] = useState<{ team: string; ask: Ask } | null>(null);
  const own = useOwnLine(team);
  if (!team || recipe.builtin) return { line: null, dialog: null };
  const ask = asked?.team === team.id ? asked.ask : null;
  const setAsk = (next: Ask) => setAsked({ team: team.id, ask: next });
  const mine = team.own(recipe.id);
  const from = mine ? undefined : team.origin(recipe.id);
  const item = mine ?? from;
  const is: Standing = item ? standing(item, [recipe], team.links) : { is: "other" };
  const changed = is.is === "yours" && is.changed, newer = is.is === "added" && is.newer;
  const asks = mine ? asksFor(team, mine) : [], sent = from && askedOf(team, from);
  const suggests = !!from && team.canWrite && !sent && !newer && hasChanges(recipe, from.opened.recipe);
  // A copy just as it was added is already shared, by the one who made it.
  const shares = team.canWrite && !mine && !(is.is === "added" && !is.edited);
  const runs = item ? tellable(team, item, [recipe], routines) : "";
  const row = (icon: string, label: string, next: Ask) => (done: () => void) => <MenuItem icon={icon} onClick={() => { done(); setAsk(next); }}>{label}</MenuItem>;
  return {
    rows: (done) => <>{item && runs && <MenuItem icon="clock" onClick={() => { done(); own.ask(item, runs); }}>Tell the team I run this…</MenuItem>}{mine && team.canWrite ? row("lock", "Stop sharing…", "stop")(done) : shares && row("share", `Share with ${team.name}…`, "share")(done)}</>,
    line: item && (
      <div class="rt-line">
        <Icon name="users" size={14} />
        <span class="rt-say">{asks[0] ? (asks.length === 1 ? suggestionLine(asks[0], item, team) : `${asks.length} teammates suggested changes.`)
          : mine ? (mine.waiting && team.offline ? `Shared with ${team.name} once you are back online.` : changed ? `Shared with ${team.name}, without your latest changes.` : `Shared with ${team.name}.`)
          : sent ? suggestionLine(sent, item, team) : newer ? `${item.by} shared a newer version of this.` : `Added from ${item.by}’s shared recipe${suggests ? ", with changes of your own" : ""}.`}</span>
        {asks.length > 0 ? <Button size="sm" onClick={() => onShared(item.key)}>{asks.length === 1 ? "See the suggestion" : "See the suggestions"}</Button>
          : suggests ? <Button size="sm" onClick={() => onShared(item.key, true)}>Suggest changes…</Button>
          : changed && team.canWrite ? <Button size="sm" onClick={() => setAsk("share")}>Share the changes…</Button> : <Button size="sm" kind={newer ? undefined : "ghost"} onClick={() => onShared(item.key)}>{newer ? "See what changed" : "See what is shared"}</Button>}
      </div>
    ),
    dialog: <>{own.dialog}<Asked ask={ask} team={team} recipe={recipe} onDone={() => setAsk(null)} /></>,
  };
}

/** What a recipe's card in the gallery says of its sharing: nothing for most. */
export function sharingNote(recipe: Recipe, team: Team | null): string {
  if (!team || recipe.builtin) return "";
  const own = team.own(recipe.id);
  if (own) return suggestions(asksFor(team, own).length) || "Shared";
  const from = team.origin(recipe.id);
  if (!from) return "";
  const answer = askedOf(team, from)?.answer;
  if (answer) return `${from.by} ${answer.did === "taken" ? "took" : "declined"} your changes`;
  const is = standing(from, [recipe], team.links);
  return is.is === "added" && is.newer ? `New version from ${from.by}` : "";
}
