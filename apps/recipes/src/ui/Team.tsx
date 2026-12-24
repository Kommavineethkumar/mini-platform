// The recipes a team shares (../teamRecipes.ts): the Shared tab, the sheet that looks one over, and what a recipe's own sheet
// says and offers about it. Only shown in a team's workspace. Nothing here runs a recipe or puts one on a schedule.
import { Badge, Button, Card, Checkbox, Dialog, Empty, ErrorNote, Field, Icon, IconButton, Kbd, MenuItem, Sheet, Skeleton, Waiting, useListMotion, useRovingGrid } from "@mini/kit";
import { mini } from "@mini/sdk";
import type { ComponentChildren, RefObject } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { type Recipe, BOT_TRIGGER, BUILTIN } from "../core";
import { makeRecipeFile, readRecipeFile, recipeToAdd } from "../recipeFile";
import { type Standing, type TeamRecipe, changesIn, standing } from "../teamRecipes";
import { type RoutineRow, api, explain } from "./api";
import { whenWords } from "./fresh";
import { AppTiles, type CatalogueStatus } from "./parts";
import { type CameIn, FilledIn, LeftOut, ReviewBody, useReview } from "./RecipeFile";
import type { Team } from "./useTeam";

const who = (t: { by: string; mine: boolean }, start = true) => (t.mine ? (start ? "You" : "you") : t.by);
const ranLine = (t: TeamRecipe) => (t.ran ? `${who(t.ran)} ran it ${whenWords(t.ran.at, Date.now())}` : "");
const SHARED: CameIn = { it: "The shared recipe", any: "A shared recipe" };
/** The person's own recipe, as teammates get it. */
const YOURS: CameIn = { it: "The recipe", any: "A shared recipe", waits: "shared" };

/** The one thing about a person that sharing can send: asked in the same words everywhere, and off until they say so. */
function Tell({ name, on, onChange, disabled }: { name: string; on: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return <Checkbox checked={on} onChange={onChange} disabled={disabled} label={`Show ${name} when I run it`} sub="Your name and the time, only when you press Run here. Never what you typed or what came back." />;
}

// ---------------------------------------------------------------- the tab

/** With this many or fewer there is nothing to search. */
const FEW = 8;

export function SharedTab({ team, recipes, installed, catalogue, compact, bar, onOpen, onMine }: {
  team: Team; recipes: readonly Recipe[] | null; installed: Set<string>; catalogue?: CatalogueStatus; compact: boolean;
  /** Where the search field is, for the "/" key. */
  bar: RefObject<HTMLDivElement>; onOpen: (key: string) => void; onMine: () => void;
}) {
  const [q, setQ] = useState("");
  const s = q.trim().toLowerCase();
  const shown = team.items.filter((t) => !s || `${t.opened.recipe.title} ${t.opened.recipe.description} ${t.by}`.toLowerCase().includes(s));
  const grid = useRovingGrid(shown.length);
  useListMotion(grid.props.ref, shown.map((t) => t.key), { view: q });

  if (team.phase === "failed") return <><ErrorNote error={`Couldn’t open what ${team.name} shares.`} /><div><Button icon="refresh" onClick={team.retry}>Try again</Button></div></>;
  if (team.phase === "opening" || recipes === null) {
    return <Waiting class="rc-grid" aria-busy="true" aria-label="Loading shared recipes">{[0, 1, 2].map((i) => <Card key={i}><Skeleton width="40%" height={12} /><div style={{ height: 10 }} /><Skeleton height={9} /><div style={{ height: 6 }} /><Skeleton width="70%" height={9} /></Card>)}</Waiting>;
  }
  const away = team.offline && <div class="rf-note quiet" role="status"><Icon name="cloudoff" size={13} /><span>No connection. This is what was shared when you were last connected.</span></div>;
  if (team.items.length === 0) {
    return <>
      {away}
      <Empty icon="users" title="Nothing shared yet" sub={team.canWrite
        ? `Share a recipe that works well for you, and everyone in ${team.name} can add a copy. Open one of yours and choose Share in its More menu.`
        : `When someone in ${team.name} shares a recipe, it shows up here.`}
        action={team.canWrite ? <Button icon="wand" onClick={onMine}>Go to my recipes</Button> : undefined} />
    </>;
  }
  return (
    <>
      <div ref={bar} class="rc-bar">
        <p class="rt-lead">Shared with everyone in {team.name}. Open one to see what it does before you add a copy.</p>
        {team.items.length > FEW && (
          <div class="rc-search">
            <Field value={q} onInput={setQ} placeholder="Search shared recipes" icon="search" width={compact ? "100%" : 220}
              trailing={q ? <IconButton icon="x" size={12} label="Clear search" onClick={() => { setQ(""); bar.current?.querySelector("input")?.focus({ preventScroll: true }); }} /> : <span aria-hidden="true"><Kbd>/</Kbd></span>} />
          </div>
        )}
      </div>
      {away}
      {shown.length === 0 ? <Empty icon="search" title="No matches" sub={`No shared recipe mentions “${q.trim()}”.`} /> : (
        <div {...grid.props} class="rc-grid" data-mini-region="recipe-grid" data-mini-region-label="Shared recipes">
          {shown.map((t, i) => <SharedCard key={t.key} t={t} is={standing(t, recipes, team.links)} waiting={team.offline && t.waiting} tabIndex={grid.tabIndex(i)} installed={installed} catalogue={catalogue} onOpen={() => onOpen(t.key)} />)}
        </div>
      )}
    </>
  );
}

function SharedCard({ t, is, waiting, installed, catalogue, tabIndex, onOpen }: { t: TeamRecipe; is: Standing; waiting?: boolean; installed: Set<string>; catalogue?: CatalogueStatus; tabIndex: number; onOpen: () => void }) {
  const { recipe } = t.opened;
  const id = `shared-${t.key}-meta`;
  return (
    // biome-ignore lint/a11y/useSemanticElements: the card a recipe of one's own has, with a title and lines in it
    <div data-flip-key={t.key} class="card rc-card" role="button" data-grid-cell data-grid-focus tabIndex={tabIndex} aria-label={`${recipe.title}. ${recipe.description}`} aria-describedby={id} onClick={onOpen} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onOpen(); } }}>
      <div class="top">
        <AppTiles recipe={recipe} installed={installed} catalogue={catalogue} />
        <span style={{ flex: 1 }} />
        {is.is === "added" && (is.newer ? <span class="rc-new"><Badge kind="progress">New version</Badge></span> : <span class="rc-kind">Added</span>)}
      </div>
      <div class="title">{recipe.title}</div>
      {recipe.description && <div class="desc">{recipe.description}</div>}
      <div class="meta" id={id}>
        <span class="rt-who"><Icon name="users" size={11} /><span>Shared by {who(t, false)}</span></span>
        {t.ran && <span class="rt-who" title={new Date(t.ran.at).toLocaleString()}><Icon name="play" size={11} /><span>{ranLine(t)}</span></span>}
        {waiting && <span><Icon name="cloudoff" size={11} />Waiting for a connection</span>}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- looking one over

/** So many changes are listed before the rest is only counted. */
const CHANGES = 8;

/** A shared recipe: what it would do, and the one step that makes sense for this person next. */
export function TeamSheet({ itemKey, team, recipes, routines, onClose, onOpen, onAdded, onUpdated }: {
  itemKey: string; team: Team; recipes: readonly Recipe[]; routines: readonly RoutineRow[]; onClose: () => void;
  /** Open one of the person's own recipes. */
  onOpen: (id: string) => void; onAdded: (r: Recipe) => void;
  /** A copy now holds the newer version. `back` puts the earlier one there again. */
  onUpdated: (r: Recipe, back?: () => Promise<void>) => void;
}) {
  const live = team.items.find((t) => t.key === itemKey);
  // What is read here is what gets added: a version that arrives meanwhile is offered, never swapped in.
  const [shown, setShown] = useState(live);
  useEffect(() => { if (!shown && live) setShown(live); }, [live]);
  if (!shown) return null;
  return <SharedSheet key={shown.digest} item={live ? { ...live, opened: shown.opened, digest: shown.digest } : shown} gone={!live && team.phase === "open"} next={live && live.digest !== shown.digest ? () => setShown(live) : undefined}
    {...{ team, recipes, routines, onClose, onOpen, onAdded, onUpdated }} />;
}

function SharedSheet({ item, gone, next, team, recipes, routines, onClose, onOpen, onAdded, onUpdated }: Omit<Parameters<typeof TeamSheet>[0], "itemKey"> & { item: TeamRecipe; gone: boolean; next?: () => void }) {
  const { opened } = item;
  const is = standing(item, recipes, team.links);
  const copy = is.is === "added" ? is.recipe : undefined;
  const link = is.is === "other" ? undefined : team.links[is.recipe.id];
  const newer = is.is === "added" && is.newer;
  const adds = is.is === "other" || newer;
  // A copy's own Bots stay picked for the same steps of the newer version.
  const reviewing = useReview(opened.recipe, Object.fromEntries(opened.bots.flatMap((n) => {
    const s = copy?.steps[n], bot = s?.action === BOT_TRIGGER && s.input?.botId;
    return typeof bot === "string" ? [[n, { id: bot, title: typeof s?.input?.botTitle === "string" ? s.input.botTitle : "" }]] : [];
  })));
  const { review, bots } = reviewing;
  const [tell, setTell] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [ask, setAsk] = useState<Ask>(null);
  const working = useRef(false);
  const left = useRef(false);
  useEffect(() => () => { left.current = true; }, []);
  const changes = useMemo(() => (newer && copy ? changesIn(copy, opened.recipe) : []), [newer, copy, opened]);
  const runs = copy ? routines.filter((r) => r.recipeId === copy.id && r.enabled).length : 0;
  const twin = is.is === "other" && recipes.some((r) => r.title.trim().toLowerCase() === opened.recipe.title.toLowerCase());
  const by = item.mine ? "You" : item.by;

  const close = () => { if (!working.current) onClose(); };
  const trying = async (go: () => Promise<void>) => {
    if (working.current) return;
    working.current = true;
    setError(null);
    setBusy(true);
    try { await go(); } catch (e) { if (!left.current) setError(explain(e)); } finally { working.current = false; if (!left.current) setBusy(false); }
  };
  const take = () => trying(async () => {
    if (typeof review === "string") return;
    const mine = recipeToAdd(opened, new Set([...recipes, ...BUILTIN].map((r) => r.id)), bots, review.apps);
    if (!copy) {
      const saved = await api.save(mine);
      // Kept either way: without the link it is only a recipe of theirs like any other.
      await team.added(item, saved, team.canWrite && tell).catch(() => undefined);
      if (!left.current) { mini.ui.toast(`Added “${saved.title}” to your recipes`); onAdded(saved); }
      return;
    }
    const { recipe: saved, back } = await api.replace({ ...mine, id: copy.id });
    await team.added(item, saved, link?.tell === true).catch(() => undefined);
    onUpdated(saved, back && (async () => { await back(); if (link) await team.relink(copy, link); }));
  });

  const main = is.is === "other"
    ? <><Button onClick={close} disabled={busy}>Cancel</Button><Button kind="primary" icon="plus" onClick={() => void take()} disabled={busy || gone || typeof review === "string"}>{busy ? "Adding…" : "Add to my recipes"}</Button></>
    : is.is === "yours"
      ? <><Button kind={is.changed ? undefined : "primary"} onClick={() => onOpen(is.recipe.id)}>Open my recipe</Button>{is.changed && team.canWrite && !gone && <Button kind="primary" icon="upload" onClick={() => setAsk("share")}>Share the changes…</Button>}</>
      : <><Button kind={newer ? undefined : "primary"} onClick={() => onOpen(is.recipe.id)} disabled={busy}>Open my copy</Button>{newer && <Button kind="primary" icon="refresh" onClick={() => void take()} disabled={busy || gone || typeof review === "string"}>{busy ? "Updating…" : "Update my copy"}</Button>}</>;
  return (
    <>
      <Sheet title={opened.recipe.title} sub={[`Shared by ${who(item, false)} ${whenWords(item.at, Date.now())}`, ranLine(item)].filter(Boolean).join(". ")} width={540} onClose={close} label={`Shared recipe ${opened.recipe.title}`}
        footer={<div class="rc-foot"><div>{item.mine && team.canWrite && !gone && <Button kind="ghost" onClick={() => setAsk("stop")} disabled={busy}>Stop sharing…</Button>}</div><div>{main}</div></div>}>
        <div class="rf">
          {opened.recipe.description && <div class="rv-text">{opened.recipe.description}</div>}
          {gone && <div class="rf-note" role="status"><Icon name="warn" size={13} /><span>{by} stopped sharing this.{copy ? " Your copy stays yours." : ""}</span></div>}
          {next && !gone && <div class="rf-note" role="status"><Icon name="warn" size={13} /><span class="rt-say">{by} shared a newer version while you were looking.</span><Button size="sm" onClick={next}>Show it</Button></div>}
          {is.is === "other" && !gone && <div class="rc-sub">Nothing is kept or run until you add it.{twin ? " You already have a recipe with this name. This one is added beside it." : ""}</div>}
          {copy && !newer && <div class="rf-note ok"><Icon name="check" size={13} /><span>You have this in your recipes{is.is === "added" && is.edited ? ", with changes of your own" : ""}.</span></div>}
          {is.is === "yours" && is.changed && <div class="rc-sub">Your recipe has changed since you shared it. {team.name} still sees the version below.</div>}
          {newer && !gone && (
            <section class="rc-group" aria-label="What would change in your copy">
              <div class="lbl rf-lbl">What would change in your copy</div>
              <ul class="rf-list">{changes.slice(0, CHANGES).map((c) => <li key={c} class="rv-text">{c}</li>)}{changes.length > CHANGES && <li>{changes.length - CHANGES} more</li>}</ul>
              {is.is === "added" && is.edited && <div class="rc-sub">You changed your copy. Updating it replaces those changes.</div>}
              {runs > 0 && <div class="rc-sub">{runs === 1 ? "A routine runs" : `${runs} routines run`} your copy, and {runs === 1 ? "uses" : "use"} the new version from the next run.</div>}
            </section>
          )}
          <ReviewBody opened={opened} reviewing={reviewing} came={item.mine ? YOURS : SHARED} pick={adds && !gone ? (...bot) => { setError(null); reviewing.pick(...bot); } : undefined} />
          {team.canWrite && !gone && !newer && <Tell name={team.name} disabled={busy} on={link ? link.tell : tell} onChange={is.is === "other" ? setTell : (on) => void trying(() => team.tell(is.recipe, on))} />}
          {error && <div class="rc-err" role="alert">{error}</div>}
        </div>
      </Sheet>
      {is.is === "yours" && <Asked ask={ask} team={team} recipe={is.recipe} onDone={(did) => { setAsk(null); if (did) onClose(); }} />}
      {is.is !== "yours" && ask === "stop" && <StopDialog item={item} team={team} onDone={(did) => { setAsk(null); if (did) onClose(); }} />}
    </>
  );
}

// ---------------------------------------------------------------- sharing one's own

type Ask = "share" | "stop" | null;

function Asked({ ask, team, recipe, onDone }: { ask: Ask; team: Team; recipe: Recipe; onDone: (did: boolean) => void }) {
  const item = team.own(recipe.id);
  if (ask === "share") return <ShareDialog team={team} recipe={recipe} item={item} onDone={onDone} />;
  return ask === "stop" && item ? <StopDialog team={team} item={item} onDone={onDone} /> : null;
}

/** Everything that would go to the team, before it goes. `item`: what is shared of it now. */
function ShareDialog({ team, recipe, item, onDone }: { team: Team; recipe: Recipe; item?: TeamRecipe; onDone: (did: boolean) => void }) {
  const [keep, setKeep] = useState(() => !!item?.opened.recipe.inputs.some((i) => i.default));
  const [tell, setTell] = useState(() => !!item && team.links[recipe.id]?.tell === true);
  const file = useMemo(() => makeRecipeFile(recipe, { defaults: keep, reader: "adds it" }), [recipe, keep]);
  const opened = useMemo(() => { try { return { ...readRecipeFile(file.text), askedFull: false, hadHidden: false }; } catch (e) { return (e as Error).message; } }, [file]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const share = async () => {
    setBusy(true);
    setError(null);
    try {
      await team.share(recipe, { defaults: keep, tell });
      mini.ui.toast(`Shared “${recipe.title}” with ${team.name}`);
      onDone(true);
    } catch (e) { setError(explain(e)); setBusy(false); }
  };
  const cancel = () => { if (!busy) onDone(false); };
  const [ready, setReady] = useState(false);
  return (
    <Dialog title={item ? `Share the changes to “${recipe.title}”` : `Share “${recipe.title}” with ${team.name}`} label="Share a recipe" width={540} onClose={cancel}
      sub={`Everyone in ${team.name} can look at it and add a copy. Your routines, past runs and what you typed are not shared.`}
      footer={<><Button onClick={cancel} disabled={busy}>Cancel</Button><Button kind="primary" icon="users" onClick={() => void share()} disabled={busy || !ready}>{busy ? "Sharing…" : item ? "Share the changes" : "Share recipe"}</Button></>}>
      <div class="rf">
        <FilledIn recipe={recipe} keep={keep} onKeep={setKeep} label="Share these values too" sub={`Everyone in ${team.name} can read them.`} />
        <LeftOut left={file.left} />
        <Tell name={team.name} on={tell} onChange={setTell} disabled={busy} />
        {typeof opened === "string" ? <ErrorNote error="This recipe can’t be shared as it is. Make its steps shorter, then try again." /> : <WhatGoes opened={opened} onReady={setReady} />}
        {error && <div class="rc-err" role="alert">{error}</div>}
      </div>
    </Dialog>
  );
}

/** The recipe as teammates will read it. It can be shared once this has been shown. */
function WhatGoes({ opened, onReady }: { opened: ReturnType<typeof readRecipeFile>; onReady: (ready: boolean) => void }) {
  const [first] = useState(opened.recipe); // the values going along or not changes nothing that a step can do
  const reviewing = useReview(first);
  const ready = typeof reviewing.review !== "string";
  useEffect(() => { onReady(ready); return () => onReady(false); }, [ready]);
  return (
    <section class="rf rt-goes" aria-label="What teammates see">
      <h3 class="rt-goes-t">What teammates see</h3>
      {opened.recipe.description && <div class="rv-text">{opened.recipe.description}</div>}
      <ReviewBody opened={opened} reviewing={reviewing} came={YOURS} />
    </section>
  );
}

function StopDialog({ team, item, onDone }: { team: Team; item: TeamRecipe; onDone: (did: boolean) => void }) {
  const { title } = item.opened.recipe;
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const stop = async () => {
    setBusy(true);
    setError(null);
    try { await team.stop(item); mini.ui.toast(`Stopped sharing “${title}”`); onDone(true); } catch (e) { setError(explain(e)); setBusy(false); }
  };
  const cancel = () => { if (!busy) onDone(false); };
  return (
    <Dialog title={`Stop sharing “${title}”?`} width={420} onClose={cancel}
      sub={`It leaves the shared recipes in ${team.name}. Copies people already added stay theirs, and won’t get your later changes.`}
      footer={<><Button onClick={cancel} disabled={busy}>Keep sharing</Button><Button kind="danger" onClick={() => void stop()} disabled={busy}>{busy ? "Stopping…" : "Stop sharing"}</Button></>}>
      {error && <div class="rc-err" role="alert">{error}</div>}
    </Dialog>
  );
}

/** What a recipe's own sheet says of its sharing, and the rows for its More menu. All of it is null in a personal workspace. */
export function useSharing(recipe: Recipe, team: Team | null | undefined, onShared: (key: string) => void): { rows?: (done: () => void) => ComponentChildren; line: ComponentChildren; dialog: ComponentChildren } {
  const [ask, setAsk] = useState<Ask>(null);
  if (!team || recipe.builtin) return { line: null, dialog: null };
  const mine = team.own(recipe.id);
  const from = mine ? undefined : team.origin(recipe.id);
  const item = mine ?? from;
  const is: Standing = item ? standing(item, [recipe], team.links) : { is: "other" };
  const changed = is.is === "yours" && is.changed, newer = is.is === "added" && is.newer;
  // A copy just as it was added is already shared, by the one who made it.
  const shares = team.canWrite && !mine && !(is.is === "added" && !is.edited);
  const row = (icon: string, label: string, next: Ask) => (done: () => void) => <MenuItem icon={icon} onClick={() => { done(); setAsk(next); }}>{label}</MenuItem>;
  return {
    rows: mine && team.canWrite ? row("users", "Stop sharing…", "stop") : shares ? row("users", "Share with the team…", "share") : undefined,
    line: item && (
      <div class="rt-line">
        <Icon name="users" size={13} />
        <span class="rt-say">{mine ? (mine.waiting && team.offline ? `Shared with ${team.name} once you are back online.` : changed ? `Shared with ${team.name}, without your latest changes.` : `Shared with ${team.name}.`)
          : newer ? `${item.by} shared a newer version of this.` : `Added from ${item.by}’s shared recipe.`}{team.links[recipe.id]?.tell ? ` ${team.name} sees when you run it.` : ""}</span>
        {changed && team.canWrite ? <Button size="sm" onClick={() => setAsk("share")}>Share the changes…</Button> : <Button size="sm" kind={newer ? undefined : "ghost"} onClick={() => onShared(item.key)}>{newer ? "See what changed" : "Look at it"}</Button>}
      </div>
    ),
    dialog: <Asked ask={ask} team={team} recipe={recipe} onDone={() => setAsk(null)} />,
  };
}

/** What a recipe's card in the gallery says of its sharing: nothing for most. */
export function sharingNote(recipe: Recipe, team: Team | null): string {
  if (!team || recipe.builtin) return "";
  if (team.own(recipe.id)) return "Shared";
  const from = team.origin(recipe.id);
  return from && team.links[recipe.id]?.digest !== from.digest ? `New version from ${from.by}` : "";
}
