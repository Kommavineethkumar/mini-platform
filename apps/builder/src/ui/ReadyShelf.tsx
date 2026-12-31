// All of the ready-made apps in one place (docs/design/builder-ready.md, "The list of all of them"): opened from Start and from
// Mini's launcher. Found by search and a few plain groups, each with a true small picture; pressing one opens the app itself to try,
// with the choices that make it one's own beside it (ui/StarterPage.tsx) and the one next step under both. With no model it only
// offers to use an app, since describing one needs a model.
import { Button, Chip, ChipGroup, Dialog, Icon, IconButton, useRovingGrid } from "@mini/kit";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { findIn, makeReady, READY, READY_GROUPS, type ReadyApp, type ReadyGroup } from "../core/ready";
import { appOfTheDay } from "../core/ready/tools";
import { ownEntry, ownId, type StarterRow } from "../core/starters";
import { TEAM_STARTER_GROUP, teamEntry, teamId, type TeamStarterRow } from "../core/teamStarters";
import { chosen, type StarterChoices, starterOffers, type StarterPage, withChoices } from "../core/starterChoices";
import { Glyph } from "./AppFace";
import { firstScreen, keptPicture, pictureTaker } from "./readyPictures";
import { ScreenPictureFrame } from "./ScreenPictures";
import { StarterOwn, StarterStage } from "./StarterPage";
import { type OwnStarters, SHARED_ALONG, StarterWords, type TeamStarters } from "./useStarters";
import "./ReadyShelf.css";

export interface ReadyShelfProps {
  theme: "light" | "dark";
  /** The app it opens on. Absent, or one that is not here: all of them. */
  at?: string;
  /** `choices`: what the person made their own first. Absent: the app as it is. */
  onUse: (id: string, choices?: StarterChoices) => Promise<void>;
  /** A page as this place has it: in the style its apps are made in (ui/useStyles.tsx). Absent: as it was drawn. */
  dress?: (html: string) => string;
  /** Starters the person kept of their own apps, before the ready-made ones. Absent: this Builder keeps none. */
  own?: OwnStarters;
  /** Starters shared with the person's organisation. Absent outside an organisation. */
  team?: TeamStarters;
  /** Puts words in Start's box. Absent: there is no model to describe an app to. */
  onDescribe?: (text: string) => void;
  onClose: () => void;
}

/** One in the list: personal, shared with the organisation, or built-in ready-made. */
type Entry = Omit<ReadyApp, "group"> & { group: ReadyGroup | "Yours" | typeof TEAM_STARTER_GROUP };
type Group = Entry["group"];

type Taker = ReturnType<typeof pictureTaker>;
const GAP = 16, CARD = 210;
/** How wide the picture of the one shown large is. */
const DAY = 400;
/** The room beside the app for its choices, and how narrow the page is when they go under it (StarterPage.css). */
const SIDE = 276 + 24, NARROW = 660;
/** How long after the last choice the app is drawn again. */
const SETTLE_MS = 160;

/** How wide an element is, kept up to date. */
function useWidth<T extends HTMLElement>(again: unknown) {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => setWidth(el.clientWidth);
    read();
    if (typeof ResizeObserver === "undefined") return;
    const seen = new ResizeObserver(read);
    seen.observe(el);
    return () => seen.disconnect();
  }, [again]);
  return { ref, width };
}

/** An app's picture. It is there only while the card is in sight, so a long list never holds a frame for every app. */
function Look({ app, width, theme, taker }: { app: Entry; width: number; theme: "light" | "dark"; taker: Taker }) {
  const box = useRef<HTMLSpanElement>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = box.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const watch = new IntersectionObserver((all) => setSeen(all[all.length - 1]?.isIntersecting === true), { rootMargin: "60px" });
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  useEffect(() => {
    if (!seen) return;
    taker.want(app.id, theme);
    return () => taker.leave(app.id);
  }, [seen, app.id, theme]);
  const doc = seen ? keptPicture(app.id, theme) : undefined;
  return (
    <span ref={box} class="bd-shelf-look">
      <ScreenPictureFrame {...(doc ? { doc } : {})} width={width} />
      {!doc && <span class="bd-shelf-wait"><Glyph name={app.icon} size={24} /></span>}
    </span>
  );
}

/** One app in the list: its picture, its name and what is first in it. */
function Card({ app, width, theme, taker, tabIndex = 0, onOpen }: { app: Entry; width: number; theme: "light" | "dark"; taker: Taker; tabIndex?: number; onOpen: () => void }) {
  return (
    <button type="button" class="bd-shelf-card" data-grid-focus data-app={app.id} tabIndex={tabIndex} onClick={onOpen}>
      <Look app={app} width={width} theme={theme} taker={taker} />
      <span class="bd-shelf-name"><Glyph name={app.icon} />{app.name}</span>
      <span class="muted small">{((app.group === "Yours" || app.group === TEAM_STARTER_GROUP) && app.text) || app.has[0]}</span>
    </button>
  );
}

/** The open app: its page once it is there, the choices for it, and the page as they make it. */
function useStarter(id: string | undefined, dress: ReadyShelfProps["dress"], own: OwnStarters | undefined, team: TeamStarters | undefined, name: string | undefined) {
  const [page, setPage] = useState<{ id: string; page: StarterPage } | null>(null);
  const [failed, setFailed] = useState(false);
  const [choices, choose] = useState<StarterChoices>({});
  // Going back to the list and in again finds what was chosen, for each app, while the list is open.
  const kept = useRef(new Map<string, StarterChoices>());
  const setChoices = (to: StarterChoices) => { if (id) kept.current.set(id, to); choose(to); };
  useEffect(() => {
    setPage(null); choose((id && kept.current.get(id)) || {}); setFailed(false);
    if (!id) return;
    let live = true;
    const mine = ownId(id), shared = teamId(id);
    // Personal and shared starters keep the look they were kept with; built-in ready-made ones take the place's style.
    const load = mine !== null
      ? (own ? own.read(mine) : Promise.reject(new Error()))
      : shared !== null
        ? (team ? team.read(shared) : Promise.reject(new Error()))
        : makeReady(id);
    load.then(
      ({ html, header }) => { if (live) setPage({ id, page: { html: dress && mine === null && shared === null ? dress(html) : html, header } }); },
      () => { if (live) setFailed(true); },
    );
    return () => { live = false; };
  }, [id, name]);
  const now = page && page.id === id ? page.page : null;
  const offers = useMemo(() => (now ? starterOffers(now) : null), [now]);
  const said = offers ? chosen(offers, choices) : null;
  // What is typed or pressed is drawn once it rests. A choice that cannot be made says why, and the app stays as it was.
  const key = JSON.stringify(said);
  const [shown, setShown] = useState<{ page: StarterPage; problem?: string } | null>(null);
  useEffect(() => {
    if (!now) { setShown(null); return; }
    if (!said) { setShown({ page: now }); return; }
    const t = setTimeout(() => {
      const got = withChoices(now, said);
      setShown((was) => ("problem" in got ? { page: was?.page ?? now, problem: got.problem } : { page: got }));
    }, SETTLE_MS);
    return () => clearTimeout(t);
  }, [now, key]);
  /** Read again from what was chosen last: a press on Use this app may come before the app was drawn with it. */
  const wrong = () => { const got = now && said ? withChoices(now, said) : null; return got && "problem" in got ? got.problem : undefined; };
  return { offers, choices, setChoices, said, shown, failed, wrong };
}

/** Its name and what it is for, to type over. */
function ChangeStarter({ row, onSave, onClose }: { row: Pick<StarterRow, "name" | "about">; onSave: (said: { name: string; about: string }) => Promise<void>; onClose: () => void }) {
  const [name, setName] = useState(row.name), [about, setAbout] = useState(row.about), [problem, setProblem] = useState("");
  const save = () => { if (name.trim()) onSave({ name: name.trim(), about: about.trim() }).then(onClose, () => setProblem("It could not be saved. Try again.")); };
  return (
    <Dialog title="Name and words" width={420} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><Button kind="primary" onClick={save} disabled={!name.trim()}>Save</Button></>}>
      <StarterWords name={name} about={about} onName={setName} onAbout={setAbout} onEnter={save} />
      {problem && <p class="bd-own-wrong" role="alert">{problem}</p>}
    </Dialog>
  );
}

/** Asks before a starter of the person's own goes to their organisation. */
function ShareStarter({ row, to, onShare, onClose }: { row: StarterRow; to: string; onShare: () => void; onClose: () => void }) {
  return (
    <Dialog title={`Share ${row.name} with ${to}?`} width={420} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><Button kind="primary" onClick={() => { onClose(); onShare(); }}>Share starter</Button></>}>
      <p>Everyone there can start new apps from it. What you put in your app, and how you asked for it, stay with you. {SHARED_ALONG}</p>
    </Dialog>
  );
}

export function ReadyShelf({ theme, at, onUse, dress, own, team, onDescribe, onClose }: ReadyShelfProps) {
  const mine = useMemo(() => (own?.rows ?? []).map((r) => ownEntry(r)), [own?.rows]);
  const shared = useMemo(() => (team?.rows ?? []).map((r) => teamEntry(r)), [team?.rows]);
  const all: readonly Entry[] = useMemo(() => [...mine, ...shared, ...READY], [mine, shared]);
  const byId = (id: string | undefined) => all.find((r) => r.id === id);
  const [query, setQuery] = useState("");
  const [group, setGroup] = useState<Group | null>(null);
  const [openId, setOpenId] = useState<string | undefined>(at);
  const open = byId(openId), setOpen = (r: Entry | undefined) => setOpenId(r?.id);
  const row = open && own?.rows.find((r) => r.id === ownId(open.id));
  const teamRow: TeamStarterRow | undefined = open && team?.rows.find((r) => r.id === teamId(open.id));
  const [changing, setChanging] = useState(false);
  const [sharing, setSharing] = useState(false);
  /** The starter that was taken away here, until something else is done. */
  const [removed, setRemoved] = useState<{ name: string; back?: () => Promise<void>; fromTeam?: boolean } | null>(null);
  const [sharedNote, setSharedNote] = useState("");
  const [failed, setFailed] = useState("");
  const [busy, setBusy] = useState(false);
  const [, taken] = useState(0);
  const reads = useRef({ own, team });
  reads.current = { own, team };
  const [taker] = useState(() => pictureTaker(() => taken((n) => n + 1), async (id, in_) => {
    const my = ownId(id), sh = teamId(id);
    const page = my !== null
      ? await (reads.current.own as OwnStarters).read(my)
      : sh !== null
        ? await (reads.current.team as TeamStarters).read(sh)
        : await makeReady(id);
    return firstScreen(page.html, in_);
  }));
  useEffect(() => () => taker.stop(), [taker]);
  // Opened again from Mini's launcher while it is open: on the app asked for now.
  useEffect(() => { setOpenId(at); setSharedNote(""); setFailed(""); }, [at]);
  const starter = useStarter(open?.id, dress, own, team, open?.name);
  const { ref: page, width } = useWidth<HTMLDivElement>(open?.id);
  const columns = Math.max(1, Math.floor((width + GAP) / (CARD + GAP)));
  const card = width ? Math.floor((width - GAP * (columns - 1)) / columns) : 0;

  const [today] = useState(appOfTheDay);
  /** Others of its group, the ones after it first, so that going on and on shows all of them. */
  const like = !open || open.group === "Yours" || open.group === TEAM_STARTER_GROUP ? [] : (() => { const its = READY.filter((r) => r.group === open.group), i = its.findIndex((r) => r.id === open.id); return [...its.slice(i + 1), ...its.slice(0, i)].slice(0, columns); })();
  /** The room the running app has. */
  const room = Math.max(0, Math.floor(width < NARROW ? width : width - SIDE));

  const groups: readonly Group[] = [
    ...(mine.length ? (["Yours"] as const) : []),
    ...(shared.length ? ([TEAM_STARTER_GROUP] as const) : []),
    ...READY_GROUPS,
  ];
  const found = findIn(all, query).filter((r) => !group || r.group === group);
  // Nothing asked for: under their groups. A search is one list, the best first.
  const parts: [string, readonly Entry[]][] = query.trim() || group ? [["", found]] : groups.map((g) => [g, found.filter((r) => r.group === g)]);
  const shown = parts.flatMap(([, apps]) => apps);
  const grid = useRovingGrid<HTMLDivElement>(shown.length);

  // Back gives the keyboard to the card that was open; an open app has it on its next step.
  const from = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (open) { page.current?.closest(".db")?.scrollTo?.({ top: 0 }); page.current?.closest(".bd-shelf")?.querySelector<HTMLElement>(".bd-shelf-acts .btn.primary")?.focus({ preventScroll: true }); from.current = open.id; return; }
    if (from.current) page.current?.querySelector<HTMLElement>(`[data-app="${from.current}"]`)?.focus();
  }, [open?.id]);
  // The dialog keeps the first function it is given, so what Escape looks at is read here.
  const now = useRef({ open, query, busy });
  now.current = { open, query, busy };

  const use = (id: string) => {
    if (busy || starter.wrong()) return;
    setBusy(true);
    // Start goes when the app opens; if it could not be opened, Start says why.
    void (starter.said ? onUse(id, starter.said) : onUse(id)).finally(() => { setBusy(false); onClose(); });
  };
  const words = query.trim();
  const takeAway = (r: StarterRow) => {
    setFailed("");
    own?.remove(r.id).then((back) => { from.current = undefined; setOpenId(undefined); if (group === "Yours" && mine.length < 2) setGroup(null); setRemoved({ name: r.name, back }); }, () => setFailed("It could not be removed. Try again."));
  };
  const takeAwayTeam = (r: TeamStarterRow) => {
    setFailed("");
    team?.remove(r.id).then(() => { from.current = undefined; setOpenId(undefined); if (group === TEAM_STARTER_GROUP && shared.length < 2) setGroup(null); setRemoved({ name: r.name, fromTeam: true }); }, (e) => setFailed(e instanceof Error ? e.message : "It could not be removed. Try again."));
  };
  const shareOwn = (r: StarterRow) => {
    if (!own || !team) return;
    setFailed(""); setSharedNote("");
    own.read(r.id)
      .then((kept) => team.publish(kept, { name: r.name, about: r.about }))
      .then(() => setSharedNote(`Shared ${r.name} with ${team.orgLabel}.`))
      .catch((e) => setFailed(e instanceof Error ? e.message : "It could not be shared. Try again."));
  };
  const putBack = () => { const was = removed; setRemoved(null); was?.back?.().catch(() => setFailed("It could not be put back. Try again.")); };
  const isKept = Boolean(row || teamRow);
  return (
    <Dialog class="bd-shelf" title={open ? open.name : "Ready-made apps"} sub={open ? "Try it here first. You can change anything afterwards." : "Each one is finished. Try it, make it yours, and change what you like."}
      width={open ? 1080 : 960} first={open ? ".bd-shelf-acts .btn.primary" : ".bd-apps-search-in"} {...(open ? { footer: (
        <div class="bd-shelf-acts">
          {onDescribe && !isKept && <Button onClick={() => onDescribe(open.text)} disabled={busy}>Describe my own version</Button>}
          <Button kind="primary" onClick={() => use(open.id)} disabled={busy || Boolean(starter.shown?.problem)}>{busy ? "Opening" : isKept ? "Start from this" : "Use this app"}</Button>
        </div>
      ) } : {})} onClose={onClose} canEscape={() => {
        // Escape goes one step back: out of an app, then out of the words typed, then out of the list.
        if (now.current.open && !now.current.busy) { setOpen(undefined); return false; }
        if (now.current.query) { setQuery(""); return false; }
        return true;
      }}>
      <div class="bd-shelf-page" ref={page}>
        {open ? (
          <>
            <Button kind="ghost" size="sm" icon="left" class="bd-shelf-back" onClick={() => setOpen(undefined)} disabled={busy}>All ready-made apps</Button>
            <div class="bd-starter" data-narrow={width < NARROW ? "" : undefined}>
              {starter.shown && room > 0
                ? <StarterStage key={open.id} page={starter.shown.page} theme={theme} width={room} waiting={<Look app={open} width={room} theme={theme} taker={taker} />} />
                : (
                  <div class="bd-try">
                    <div class="bd-try-frame">{room > 0 && <Look key={open.id} app={open} width={room} theme={theme} taker={taker} />}</div>
                    <div class="bd-try-under"><p class="muted small" role="status">{starter.failed ? "This app could not be opened to try. Close the list and open it again." : "Opening it to try"}</p></div>
                  </div>
                )}
              <div class="bd-starter-side">
                {teamRow && <p class="muted small">Shared by {teamRow.by}{team?.orgLabel ? ` · ${team.orgLabel}` : ""}</p>}
                {(row?.about || teamRow?.about) && <p class="bd-starter-about">{row?.about || teamRow?.about}</p>}
                <ul class="bd-ready-has">{open.has.map((has) => <li key={has}><Icon name="check" size={14} /><span>{has}</span></li>)}</ul>
                {starter.offers && <StarterOwn key={open.id} offers={starter.offers} choices={starter.choices} onChange={starter.setChoices} {...(starter.shown?.problem ? { problem: starter.shown.problem } : {})} />}
                {row && (
                  <div class="bd-starter-mine">
                    {team?.canPublish && <Button kind="ghost" size="sm" icon="share" onClick={() => setSharing(true)}>Share with {team.orgLabel}…</Button>}
                    <Button kind="ghost" size="sm" icon="edit" onClick={() => setChanging(true)}>Name and words…</Button>
                    <Button kind="ghost" size="sm" icon="trash" onClick={() => takeAway(row)}>Remove starter</Button>
                  </div>
                )}
                {teamRow?.canEdit && (
                  <div class="bd-starter-mine">
                    <Button kind="ghost" size="sm" icon="edit" onClick={() => setChanging(true)}>Name and words…</Button>
                    <Button kind="ghost" size="sm" icon="trash" onClick={() => takeAwayTeam(teamRow)}>Remove from team</Button>
                  </div>
                )}
                {sharedNote && <p class="muted small" role="status">{sharedNote}</p>}
                {failed && <p class="bd-own-wrong" role="alert">{failed}</p>}
              </div>
            </div>
            {like.length > 0 && card > 0 && (
              <section class="bd-shelf-like" aria-labelledby="bd-shelf-like-h">
                <h3 id="bd-shelf-like-h" class="bd-shelf-group">More for {open.group === "Team" ? "your team" : open.group.toLowerCase()}</h3>
                <ul class="bd-shelf-list" style={{ "--bd-shelf-card": `${card}px`, "--bd-shelf-gap": `${GAP}px` }}>
                  {like.map((r) => <li key={r.id}><Card app={r} width={card} theme={theme} taker={taker} onOpen={() => setOpen(r)} /></li>)}
                </ul>
              </section>
            )}
          </>
        ) : (
          <>
            <div class="bd-shelf-find">
              <label class="bd-apps-search">
                <Icon name="search" size={14} />
                <input type="search" class="bd-apps-search-in" aria-label="Search ready-made apps" placeholder={`Search ${all.length} apps`} value={query}
                  onInput={(e) => setQuery(e.currentTarget.value)}
                  onKeyDown={(e) => {
                    if (e.isComposing || e.keyCode === 229) return; // Enter and Escape belong to the input method while it is open
                    if (e.key === "Enter" && words && shown[0]) { e.preventDefault(); setOpen(shown[0]); }
                    else if (e.key === "ArrowDown" && shown.length) { e.preventDefault(); page.current?.querySelector<HTMLElement>("[data-grid-focus]")?.focus(); }
                  }} />
                {query && <IconButton icon="x" size={12} label="Clear search" onClick={() => { setQuery(""); page.current?.querySelector<HTMLElement>(".bd-apps-search-in")?.focus(); }} />}
              </label>
              <ChipGroup label="Groups">
                {[null, ...groups].map((g) => <Chip key={g ?? "all"} pressed={group === g} onClick={() => setGroup(g)}>{g ?? "All"}</Chip>)}
              </ChipGroup>
            </div>
            {removed && <p class="bd-shelf-gone" role="status">Removed {removed.name} from {removed.fromTeam ? `${team?.orgLabel ?? "your team"}'s starters` : "your starters"}. {removed.back && <Button kind="ghost" size="sm" onClick={putBack}>Undo</Button>}</p>}
            {failed && <p class="bd-own-wrong" role="alert">{failed}</p>}
            <p class="sr-only" role="status">{words ? `${shown.length} found` : ""}</p>
            {!words && !group && width > 0 && (
              <section class="bd-shelf-day" aria-labelledby="bd-shelf-day-h" data-narrow={width < NARROW ? "" : undefined}>
                <Look app={today} width={width < NARROW ? width - 2 * GAP : DAY} theme={theme} taker={taker} />
                <div class="bd-shelf-day-side">
                  <p class="muted small">One to try today</p>
                  <h3 id="bd-shelf-day-h">{today.name}</h3>
                  <ul class="bd-ready-has">{today.has.map((has) => <li key={has}><Icon name="check" size={14} /><span>{has}</span></li>)}</ul>
                  <Button label={`Try ${today.name}`} onClick={() => setOpen(today)}>Try it</Button>
                </div>
              </section>
            )}
            <div {...grid.props} class="bd-shelf-all">
              {card > 0 && parts.map(([name, apps]) => apps.length > 0 && (
                <section key={name || "found"} {...(name ? { "aria-labelledby": `bd-shelf-${name}` } : { "aria-label": "Found" })}>
                  {name && <h3 id={`bd-shelf-${name}`} class="bd-shelf-group">{name === TEAM_STARTER_GROUP && team?.orgLabel ? `Shared with ${team.orgLabel}` : name}</h3>}
                  <ul class="bd-shelf-list" style={{ "--bd-shelf-card": `${card}px`, "--bd-shelf-gap": `${GAP}px` }}>
                    {apps.map((r) => (
                      <li key={r.id} data-grid-cell>
                        <Card app={r} width={card} theme={theme} taker={taker} tabIndex={grid.tabIndex(shown.indexOf(r))} onOpen={() => setOpen(r)} />
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
              {own && !mine.length && !shared.length && !words && !group && !removed && <p class="muted small bd-shelf-tip">An app you made can be a starter too: choose Keep as a starter in its menu.</p>}
              {!shown.length && (
                <div class="bd-shelf-none">
                  <p>No ready-made app fits “{words}”{group ? ` under ${group}` : ""}.</p>
                  <div class="row-gap">
                    {onDescribe && <Button kind="primary" onClick={() => onDescribe(words)}>Describe it instead</Button>}
                    <Button onClick={() => { setQuery(""); setGroup(null); }}>Show all</Button>
                  </div>
                </div>
              )}
            </div>
          </>
        )}
      </div>
      {changing && row && own && <ChangeStarter row={row} onSave={(said) => own.say(row.id, said)} onClose={() => setChanging(false)} />}
      {sharing && row && team && <ShareStarter row={row} to={team.orgLabel} onShare={() => shareOwn(row)} onClose={() => setSharing(false)} />}
      {changing && teamRow && team && <ChangeStarter row={teamRow} onSave={(said) => team.say(teamRow.id, said)} onClose={() => setChanging(false)} />}
    </Dialog>
  );
}
