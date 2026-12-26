// mini://watched: every page Mini watches for the person, in one list. What each waits for, how it goes and the one thing most people
// would do about it are in the row; the rest is in its menu. What needs the person stands first, what is over last. The words are
// watch/core/list.ts, the presses ../watchPages.ts. docs/design/page-watch.md, "The screens", says where neighbouring parts add to it.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Banner, Button, Dialog, Empty, IconButton, MenuItem, MenuSep, PageHead, useDelayed, type IconName } from "@mini/kit";
import { mini } from "../mini";
import { hostName } from "../watch/core/page";
import { GROUPS, endsSoon, groupOf, inOrder, lineOf, sentence, wants, whenSaid, type WatchGroup } from "../watch/core/list";
import { troubleOf, type Fix } from "../watch/core/trouble";
import { MINUTE } from "../watch/core/types";
import type { ShownWatch } from "../watch/worker";
import { askWatch, checkNow, followWatch, hasLog, HISTORY_LABEL, historyShown, keepWatch, loadNoticesOutside, loadWatched, noticesOutside, openModels, openNoticeSettings, openPermissions, pauseAll, pauseWatch, removeWatch, removeWatches, setRightAway, watched, watchedStatus, watchWholePage, WATCHED_LABEL } from "../watchPages";
import { canStartRecipe, openRecipesFor } from "../watchRecipe";
import { loadWatchOffers, setWatchOffersOn, watchOffersOn } from "../watchOffer";
import { Found, Popup, SiteTile, anchorBelow } from "./common";
import { focusFell } from "./focusFell";
import { ListFilterField } from "./ListFilterField";
import { ROW_MENU_WIDTH, bookmarkSearchText, copyAddress } from "./Pages";
import { signedWatches } from "../signedWatch";
import { openSigned } from "../signedWatchRun";
import { SignedRows, foundIn } from "./SignedWatch";
import { VisitedChanges } from "./VisitedChanges";
import { WatchHistory } from "./WatchHistory";
import { WatchLog } from "./WatchLog";
import "./ReadLater.css";
import "./Watch.css";

/** With more rows than this the list has a search. */
export const WATCHED_SEARCH_FROM = 8;
/** What is over is history: a few in sight, the rest one press away. */
const OVER_SHOWN = 5;

const setUpBy = (w: ShownWatch): string => {
  if (w.owner.kind === "agent") return "set up by the agent";
  if (w.owner.kind !== "app") return "";
  const own = /^dev\.mini\.([a-z]+)$/.exec(w.owner.appId ?? "")?.[1];
  return own ? `set up by ${sentence(own)}` : "set up by another app";
};

interface Act { label: string; icon: IconName; run(): unknown }
const FIX_ICON: Record<Fix, IconName> = { open: "popout", pick: "popout", follow: "right", address: "edit", again: "refresh", settings: "gear", model: "gear" };
/** The way out of a trouble that its words name (watch/core/trouble.ts), or nothing when waiting is all there is. */
function fixOf(w: ShownWatch, open: (w: ShownWatch) => void): Act | undefined {
  const fix = w.problem && troubleOf(w.problem, w.url).fix;
  const run: Record<Fix, () => unknown> = {
    open: () => open(w), pick: () => open(w), follow: () => followWatch(w), address: () => askWatch({ url: "", watch: w }), again: () => checkNow(w), settings: openPermissions, model: openModels,
  };
  return fix && { label: fix.label, icon: FIX_ICON[fix.do], run: run[fix.do] };
}
/** The one thing to do about a row, by how it goes. A page that is watched and stands still needs nothing. */
function actOf(w: ShownWatch, now: number, open: (w: ShownWatch) => void): Act | null {
  const group = groupOf(w);
  if (group === "over") return { label: "Watch again", icon: "refresh", run: () => keepWatch(w) };
  if (group === "paused") return { label: "Resume", icon: "play", run: () => pauseWatch(w, false) };
  if (group === "trouble") return fixOf(w, open) ?? { label: "Check now", icon: "refresh", run: () => checkNow(w) };
  if (w.file?.held && !w.file.held.wait) return { label: "See why", icon: "info", run: () => askWatch({ url: w.url, watch: w }) };
  if (endsSoon(w, now)) return { label: "Keep watching", icon: "clock", run: () => keepWatch(w) };
  return w.lastChangeAt ? { label: HISTORY_LABEL, icon: "history", run: () => { historyShown.value = w.id; } } : null;
}

export function WatchedPages({ onOpen, onOpenBackground }: { onOpen(w: ShownWatch): void; onOpenBackground?(w: ShownWatch): void }) {
  const all = watched.value, status = watchedStatus.value, slow = useDelayed(status === "loading");
  const heading = useRef<HTMLSpanElement>(null), page = useRef<HTMLDivElement>(null);
  useEffect(() => { void loadWatched(); void loadNoticesOutside(); void loadWatchOffers(); }, []);
  // "12 min ago" goes on being true while the page stands open.
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => { void loadWatched(); setNow(Date.now()); }, MINUTE); return () => clearInterval(t); }, []);
  useEffect(() => { setNow(Date.now()); }, [all]);

  const [search, setSearch] = useState("");
  const words = useMemo(() => bookmarkSearchText(search).split(/\s+/).filter(Boolean), [search]);
  const rows = useMemo(() => inOrder(all.filter((w) => { const text = words.length ? bookmarkSearchText(`${w.title} ${w.url} ${w.ask} ${wants(w)}`) : ""; return words.every((x) => text.includes(x)); })), [all, words]);
  const signedFound = signedWatches.value.some((w) => foundIn(w, words));
  const [allOver, setAllOver] = useState(false);
  const groups = GROUPS.map((g) => ({ ...g, rows: rows.filter((w) => groupOf(w) === g.id) })).filter((g) => g.rows.length);
  const on = all.filter((w) => w.status === "on"), paused = all.filter((w) => w.status === "paused"), over = all.filter((w) => groupOf(w) === "over");

  const [menu, setMenu] = useState<{ id: string | null; x: number; y: number; opener: HTMLElement } | null>(null);
  const menuRow = menu?.id ? all.find((w) => w.id === menu.id) : undefined;
  const closeMenu = () => { const opener = menu?.opener; setMenu(null); if (opener?.isConnected) opener.focus({ preventScroll: true }); };
  // Its log, if it keeps one: asked for when its menu opens, and shown over the list with the opener's focus to go back to.
  const [kept, setKept] = useState(false), [log, setLog] = useState<string | null>(null);
  const menuId = menu?.id ?? null, logRow = log ? all.find((w) => w.id === log) : undefined;
  useEffect(() => { setKept(false); if (!menuId) return; let live = true; void hasLog(menuId).then((yes) => { if (live) setKept(yes); }); return () => { live = false; }; }, [menuId]);
  // How one of them has changed takes the place of the list, and gives it back where it was.
  const history = historyShown.value, historyRow = history ? all.find((w) => w.id === history) : undefined;
  useEffect(() => () => { historyShown.value = null; }, []);
  const leaveHistory = () => { const id = history; historyShown.value = null; requestAnimationFrame(() => { (links().find((el) => el.dataset.watch === id) ?? heading.current)?.focus(); }); };
  // Whether Recipes is here, known before a menu opens, so that no row turns up in one under the pointer.
  const [recipes, setRecipes] = useState(false);
  useEffect(() => { let live = true; void canStartRecipe().then((yes) => { if (live) setRecipes(yes); }); return () => { live = false; }; }, []);
  const pick = (run: () => unknown) => () => { closeMenu(); run(); };

  // A press can move a row to another group, or take it off: the keyboard goes along with it, else to the row now in its place.
  const moved = useRef<{ id: string; at: number }>();
  const links = () => [...(page.current?.querySelectorAll<HTMLElement>(".wp-row .lnk") ?? [])];
  const act = async (w: ShownWatch, run: () => unknown) => {
    moved.current = { id: w.id, at: links().findIndex((el) => el.dataset.watch === w.id) };
    await run();
  };
  useLayoutEffect(() => {
    const was = moved.current;
    if (!was || !focusFell()) return;
    moved.current = undefined;
    const row = page.current?.querySelector<HTMLElement>(`[data-watch-act="${was.id}"] button`), left = links();
    (row ?? left.find((el) => el.dataset.watch === was.id) ?? left[Math.min(was.at, left.length - 1)] ?? heading.current)?.focus({ preventScroll: true });
  }, [all]);
  const rowKey = (e: KeyboardEvent, w: ShownWatch) => {
    if (e.defaultPrevented || e.isComposing || e.altKey || e.metaKey || e.ctrlKey || e.shiftKey) return;
    if (e.key === "e" && !e.repeat) { e.preventDefault(); askWatch({ url: w.url, title: w.title, watch: w }); return; }
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const list = links(), at = list.indexOf(e.currentTarget as HTMLElement);
    if (at < 0) return;
    e.preventDefault();
    list[at + (e.key === "ArrowDown" ? 1 : -1)]?.focus();
  };

  const add = <Button kind="primary" size="sm" icon="plus" onClick={() => askWatch({ url: "" })}>Watch a page</Button>;
  const pageActs = on.length > 1 || paused.length > 1 || over.length > 0, offers = watchOffersOn.value;
  const offer = async () => { if (!(await setWatchOffersOn(!offers))) mini.ui.toastError("That couldn’t be saved. Try again."); };
  if (historyRow) return <div class="int"><div class="int-in rl-page wp-page" data-testid="watched-history"><WatchHistory key={historyRow.id} watch={historyRow} onBack={leaveHistory} /></div></div>;
  return (
    <div class="int"><div ref={page} class="int-in rl-page wp-page" data-testid="watched-pages">
      <PageHead icon="eye" title={<span ref={heading} tabIndex={-1}>{WATCHED_LABEL}</span>} count={on.length || undefined}
        right={<span class="wp-head">{(all.length > 0 || signedWatches.value.length > 0) && add}<IconButton icon="more" label="More for all pages" haspopup="menu" expanded={!!menu && menu.id === null}
          onClick={(e) => { const opener = e.currentTarget as HTMLElement; setMenu({ id: null, ...anchorBelow(opener, ROW_MENU_WIDTH), opener }); }} /></span>} />
      {noticesOutside.value === false && on.length > 0 && <Banner tone="info" action={<Button size="sm" onClick={openNoticeSettings}>Turn on notifications</Button>}>Notifications are off, so Mini tells you only inside its own window.</Banner>}
      {slow && <p role="status">Loading your watched pages…</p>}
      {status === "unavailable" && <div><p role="alert">Couldn’t load your watched pages.</p><Button size="sm" onClick={() => { heading.current?.focus({ preventScroll: true }); void loadWatched(); }}>Try again</Button></div>}
      {(all.length + signedWatches.value.length > WATCHED_SEARCH_FROM || search) && <div class="rl-tools"><ListFilterField value={search} onInput={setSearch} label="Search watched pages" placeholder="Search watched pages" count={words.length ? `${rows.length + signedWatches.value.filter((w) => foundIn(w, words)).length} found` : undefined} /></div>}
      {status === "ready" && !rows.length && !signedFound && (words.length
        ? <Empty icon="search" title="No matching pages" sub="Try fewer words." action={<Button size="sm" onClick={() => { setSearch(""); requestAnimationFrame(() => { if (focusFell()) (page.current?.querySelector<HTMLElement>(".rl-tools input") ?? heading.current)?.focus(); }); }}>Show all pages</Button>} />
        : <Empty icon="eye" title="No watched pages yet" sub="Tell Mini what to look for on a page. It checks for you and tells you when it happens." action={add} />)}
      {menu && !menuRow && menu.id === null && (
        <Popup x={menu.x} y={menu.y} width={ROW_MENU_WIDTH} label="Actions for all pages" onClose={closeMenu}>
          {on.length > 1 && <MenuItem icon="pause" onClick={pick(() => void pauseAll(on, true))}>{`Pause all ${on.length}`}</MenuItem>}
          {paused.length > 1 && <MenuItem icon="play" onClick={pick(() => void pauseAll(paused, false))}>{`Resume all ${paused.length}`}</MenuItem>}
          {over.length > 0 && <MenuItem icon="trash" onClick={pick(() => void removeWatches(over))}>{over.length === 1 ? "Remove the finished one" : `Remove ${over.length} finished`}</MenuItem>}
          {pageActs && <MenuSep />}
          <MenuItem icon="eye" check={offers} sub="When you keep coming back to one" onClick={pick(() => void offer())}>Offer to watch pages</MenuItem>
        </Popup>
      )}
      {menu && menuRow && (
        <Popup x={menu.x} y={menu.y} width={ROW_MENU_WIDTH} label="Page actions" onClose={closeMenu}>
          {menuRow.part && menuRow.problem?.code === "part_gone" && groupOf(menuRow) === "trouble" && <MenuItem icon="eye" onClick={pick(() => void act(menuRow, () => watchWholePage(menuRow)))}>Watch the whole page</MenuItem>}
          {menuRow.rule.kind !== "answer" && <MenuItem icon="edit" shortcut="E" onClick={() => { const w = menuRow; closeMenu(); askWatch({ url: w.url, title: w.title, watch: w }); }}>{menuRow.table ? "Table in Tables…" : "Edit…"}</MenuItem>}
          {actOf(menuRow, now, onOpen)?.label !== HISTORY_LABEL && <MenuItem icon="history" onClick={() => { const { id } = menuRow; setMenu(null); historyShown.value = id; }}>{HISTORY_LABEL}</MenuItem>}
          {!menuRow.table && <MenuItem icon="list" onClick={pick(() => setLog(menuRow.id))}>{kept ? "Log…" : "Keep a log…"}</MenuItem>}
          {recipes && groupOf(menuRow) !== "over" && <MenuItem icon="wand" onClick={pick(() => openRecipesFor(menuRow))}>When it changes, do…</MenuItem>}
          {groupOf(menuRow) !== "over" && <MenuItem icon="bell" check={menuRow.tell === "notice"} onClick={pick(() => void setRightAway(menuRow, menuRow.tell !== "notice"))}>Tell me right away</MenuItem>}
          {groupOf(menuRow) !== "over" && <MenuItem icon="refresh" onClick={pick(() => void act(menuRow, () => checkNow(menuRow)))}>Check now</MenuItem>}
          {menuRow.status === "on" && <MenuItem icon="pause" onClick={pick(() => void act(menuRow, () => pauseWatch(menuRow, true)))}>Pause</MenuItem>}
          <MenuSep />
          {onOpenBackground && <MenuItem icon="plus" onClick={pick(() => onOpenBackground(menuRow))}>Open in new tab</MenuItem>}
          <MenuItem icon="copy" onClick={pick(() => void copyAddress(menuRow.url))}>Copy address</MenuItem>
          <MenuSep />
          <MenuItem icon="trash" onClick={pick(() => void act(menuRow, () => removeWatch(menuRow)))}>Remove</MenuItem>
        </Popup>
      )}
      {logRow && <Dialog title={logRow.title || hostName(logRow.url)} width={440} onClose={() => setLog(null)} footer={<Button onClick={() => setLog(null)}>Done</Button>}><WatchLog first watch={logRow} /></Dialog>}
      <div class="wp-groups">
        {groups.map((g) => {
          const shown = g.id === "over" && !allOver && !words.length ? g.rows.slice(0, OVER_SHOWN) : g.rows;
          return (
            <section key={g.id} aria-label={g.title}>
              {(groups.length > 1 || g.id !== "on") && <h2 class="sec-title">{g.title}</h2>}
              <ul class="hist-rows" aria-label={g.title}>
                {shown.map((w) => <Row key={w.id} w={w} group={g.id} now={now} words={words} open={menu?.id === w.id} onOpen={() => onOpen(w)} onKey={(e) => rowKey(e, w)} onAct={(run) => void act(w, run)}
                  onMenu={(x, y, opener) => setMenu(menu?.id === w.id ? null : { id: w.id, x, y, opener })} />)}
              </ul>
              {shown.length < g.rows.length && <div class="rl-more"><Button size="sm" kind="ghost" onClick={() => { const at = links().length; setAllOver(true); requestAnimationFrame(() => { if (focusFell()) links()[at]?.focus(); }); }}>{`Show all ${g.rows.length}`}</Button></div>}
            </section>
          );
        })}
        <SignedRows words={words} onOpen={(w) => void openSigned(w).catch((e) => mini.ui.toastError((e as Error).message))} />
        {!words.length && <VisitedChanges />}
      </div>
    </div></div>
  );
}

function Row({ w, group, now, words, open, onOpen, onKey, onAct, onMenu }: { w: ShownWatch; group: WatchGroup; now: number; words: readonly string[]; open: boolean; onOpen(): void; onKey(e: KeyboardEvent): void; onAct(run: () => unknown): void; onMenu(x: number, y: number, opener: HTMLElement): void }) {
  const name = w.title || hostName(w.url), line = lineOf(w, now), act = actOf(w, now, onOpen);
  const about = [wants(w), group === "over" ? "" : whenSaid(w.when), setUpBy(w)].filter(Boolean).join(" · ");
  return (
    <li class={`hist-row rl-row wp-row${group === "paused" ? " read" : ""}`} onContextMenu={(e) => { const link = e.currentTarget.querySelector<HTMLElement>(".lnk"); if (link) { e.preventDefault(); onMenu(e.clientX, e.clientY, link); } }}>
      <SiteTile url={w.url} title={name} />
      <button type="button" class="lnk" data-watch={w.id} aria-keyshortcuts="e" title={w.url} onClick={onOpen} onKeyDown={onKey}>
        <span class="ti" dir="auto"><Found text={name} words={words} /></span>
        <span class="ho" dir="auto">{about}</span>
        <span class="wp-line" data-tone={line.tone}>{line.text}{line.quote && <>{": "}<q dir="auto">{line.quote}</q></>}</span>
      </button>
      {act && <span class="row-acts rl-done" data-watch-act={w.id}><Button size="sm" kind="ghost" icon={act.icon} label={`${act.label}: ${name}`} title={act.label} onClick={() => onAct(act.run)}><span class="rl-word">{act.label}</span></Button></span>}
      <span class="row-acts rl-done">
        <IconButton icon="more" label={`More for ${name}`} size={13} haspopup="menu" expanded={open} onClick={(e) => { const el = e.currentTarget as HTMLElement, p = anchorBelow(el, ROW_MENU_WIDTH); onMenu(p.x, p.y, el); }} />
      </span>
    </li>
  );
}
