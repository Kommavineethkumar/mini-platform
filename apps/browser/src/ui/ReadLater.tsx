// mini://readlater: the pages put aside to read. What is waiting first, about how long each takes when that is known, and three
// things to do with a row: open it, mark it as read, remove it, the last two with an Undo that stands until the next change. The
// list and its rules are in core/readLater.ts, the store in ../readLater.ts. A row whose words were saved opens right here, from
// that copy (LaterReading.tsx); any other opens its page. Opening does not mark it as read: a glance is not reading, and the copy
// and the page itself both offer "Mark as read".
// In a team's workspace the same page also has the team's list (TeamPages.tsx), which is another list with rules of its own:
// nothing moves from one to the other by itself.
import type { RefObject } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Empty, IconButton, MenuItem, MenuSep, PageHead, Segmented, formatShortcut, useDelayed, useListMotion, useMakesRoom } from "@mini/kit";
import { minutesLeftOf } from "../core/laterCopy";
import { LATER_COPIES_MAX, isWaiting, midSentence, minutesWords, orderLater, removeLater, restoreLater, savedWords, setLaterRead, type LaterItem, type LaterList } from "../core/readLater";
import { SAVE_LATER_KEY } from "../core/tabMenuKeys";
import { laterReady, readyRows } from "../laterReady";
import { mini } from "../mini";
import { changeReadLater, laterPrefs, laterReading, loadReadLater, readLater, readLaterStatus, setLaterPrefs, setLaterReading, shownName } from "../readLater";
import { askTeamPage, laterSide, teamPagesStatus, teamPlace } from "../teamPages";
import { teamNewsCount } from "../teamPassages";
import { TeamPages } from "./TeamPages";
import { Found, Popup, SiteTile, anchorBelow, placeOf } from "./common";
import { useStepSettle } from "./rowMotion";
import { focusFell, useGoOn } from "./focusFell";
import { ProjectOnlyRow, pageOf, useProjectOnly } from "./ProjectOnly";
import { LaterReading, type LaterReader } from "./LaterReading";
import { LaterReadyList, LaterReadyNeeds, LaterReadyOffer } from "./LaterReady";
import { ListFilterField } from "./ListFilterField";
import { ROW_MENU_WIDTH, bookmarkSearchText, copyAddress, middleOpens, openPage, pageRowTitle, type OpenWays } from "./Pages";
import "./ReadLater.css";

/** With more rows than this the list has a search. */
export const LATER_SEARCH_FROM = 8;
const ROWS_STEP = 100;
const LIST_MENU_WIDTH = 270;

/** The last change, and the way back. It belongs to the workspace it was made in. */
interface Said { text: string; undo(s: LaterList): LaterList; workspace: string | undefined; undone(s: LaterList): boolean; /** The change was to the pages that are ready, not to this list. */ back?(): Promise<unknown> }

interface Opens {
  viewerId?: string; viewerPrivate?: boolean;
  /** Reader's look and marks, for a saved copy. Without it every row opens its page. */
  reader?: LaterReader;
  onOpen(x: LaterItem): void; onOpenBackground?(x: LaterItem): void; onOpenBeside?(url: string): void;
}

/** The page: the person's own list, and beside it the team's where Mini is in a team's workspace or project. */
export function ReadLaterPage(props: Opens & { onOpenTeam(url: string, behind?: boolean): void }) {
  const hasTeam = teamPagesStatus.value !== "none", side = hasTeam ? laterSide.value : "mine";
  const heading = useRef<HTMLSpanElement>(null), prefs = laterPrefs.value;
  // How the list is kept: in its menu, since it is set once and not every time the page is opened.
  const [list, setList] = useState<{ x: number; y: number; opener: HTMLElement } | null>(null);
  const closeList = () => { const opener = list?.opener; setList(null); if (opener?.isConnected) opener.focus({ preventScroll: true }); };
  // The saved copy open in this tab, in place of the lists. Back from it, focus goes to its row.
  const { viewerId, reader } = props, readingId = viewerId && reader ? laterReading.value[viewerId] : undefined;
  const reading = readingId ? readLater.value.items.find((x) => x.id === readingId) : undefined;
  const cameFrom = useRef<string>();
  // A saved copy opened from the list, and the way back, settle; so does the other list, under the choice that names it.
  const page = useRef<HTMLDivElement>(null), whose = useRef<HTMLDivElement>(null);
  useStepSettle(reading?.id ?? "", () => (page.current ? [page.current] : null));
  useStepSettle(side, () => { const all = [...whose.current?.parentElement?.children ?? []]; return whose.current && all.slice(all.indexOf(whose.current) + 1); });
  if (reading && viewerId && reader) {
    cameFrom.current = reading.id;
    return <LaterReading key={`${viewerId}\u0001${reading.id}`} box={page} item={reading} reader={reader} keepPlace={!props.viewerPrivate} onBack={() => setLaterReading(viewerId, null)} onOpen={(url) => props.onOpen({ ...reading, url })}
      onMark={(to) => changeReadLater((s) => setLaterRead(s, reading.id, to ? Date.now() : null)).then(() => true, () => { mini.ui.toastError("Couldn’t save that. Check Read later before trying again."); return false; })} />;
  }
  const waiting = side === "team" ? teamNewsCount.value : readLaterStatus.value === "ready" ? readLater.value.items.filter(isWaiting).length : 0;
  return (
    <div ref={page} class="int"><div class="int-in rl-page" data-testid="read-later">
      <PageHead icon="book" title={<span ref={heading} tabIndex={-1}>Read later</span>} count={side === "mine" && laterReady.value ? undefined : waiting || undefined}
        right={side === "mine" ? <IconButton icon="more" label="More for Read later" haspopup="menu" expanded={!!list} onClick={(e) => { const opener = e.currentTarget as HTMLElement; setList({ ...anchorBelow(opener, LIST_MENU_WIDTH), opener }); }} /> : undefined} />
      {list && (
        <Popup x={list.x} y={list.y} width={LIST_MENU_WIDTH} label="Read later" onClose={closeList}>
          <MenuItem icon="up" check={prefs.order === "oldest"} onClick={() => { closeList(); setLaterPrefs({ order: prefs.order === "oldest" ? "newest" : "oldest" }); }}>Oldest first</MenuItem>
          <MenuItem icon="x" check={prefs.closeTab} onClick={() => { closeList(); setLaterPrefs({ closeTab: !prefs.closeTab }); }}>Close the tab when I save a page</MenuItem>
        </Popup>
      )}
      {hasTeam && <div ref={whose}><Segmented label="Whose list" value={side} onChange={(v) => { laterSide.value = v; }} items={[{ value: "mine", label: "Mine" }, { value: "team", label: "Team" }]} /></div>}
      {side === "team"
        ? <TeamPages heading={heading} viewerId={props.viewerId} onOpen={(url) => props.onOpenTeam(url)} onOpenBackground={(url) => props.onOpenTeam(url, true)} onOpenBeside={props.onOpenBeside} />
        : <MyPages {...props} heading={heading} cameFrom={cameFrom} />}
    </div></div>
  );
}

function MyPages({ viewerId, reader, onOpen, onOpenBackground, onOpenBeside, heading, cameFrom }: Opens & { heading: RefObject<HTMLSpanElement>; cameFrom: { current: string | undefined } }) {
  // Labs, Projects: only the pages of the project the person is in. Unread, the search and the order then work inside it.
  const project = useProjectOnly(readLater.value.items, pageOf);
  const all = project.list, status = readLaterStatus.value, { order } = laterPrefs.value;
  const waiting = all.filter(isWaiting).length, copies = readLater.value.items.filter((x) => x.copyAt).length;
  // The choice is there only while it is one: something still waits and something has been read.
  const both = waiting > 0 && waiting < all.length;
  const [picked, setPicked] = useState<"unread" | "all">("unread");
  const view = both ? picked : "all";
  const [search, setSearch] = useState("");
  const words = useMemo(() => bookmarkSearchText(search).split(/\s+/).filter(Boolean), [search]);
  // The pages that are ready stand on top, so the list has them only for whoever searches it.
  const ready = readyRows.value.map((r) => r.item), above = !words.length && !project.on;
  const rows = useMemo(() => orderLater(all.filter((x) => {
    if ((view === "unread" && !isWaiting(x)) || (above && ready.some((r) => r.id === x.id))) return false;
    const text = words.length ? bookmarkSearchText(`${shownName(x)} ${x.url}`) : "";
    return words.every((w) => text.includes(w));
  }), order), [all, view, words, order, above, ready.map((r) => r.id).join("\n")]);
  const [limit, setLimit] = useState(ROWS_STEP);
  useEffect(() => { setLimit(ROWS_STEP); }, [view, search, order, project.on]);
  const shown = rows.slice(0, limit);

  const [said, setSaid] = useState<Said | null>(null);
  const [problem, setProblem] = useState("");
  useEffect(() => mini.on("context", () => { setSaid((s) => (s && s.workspace !== mini.context?.workspace ? null : s)); setProblem(""); }), []);
  const [menu, setMenu] = useState<{ id: string; x: number; y: number; opener: HTMLElement; /** Of a page that is ready. */ has?: { notToday(): void; read(): void } } | null>(null);
  const menuRow = menu ? readLater.value.items.find((x) => x.id === menu.id) : undefined;
  const closeMenu = () => { const opener = menu?.opener; setMenu(null); if (opener?.isConnected) opener.focus({ preventScroll: true }); };

  // Shown in another tab, the list starts afresh.
  useEffect(() => { setSaid(null); setProblem(""); setMenu(null); }, [viewerId]);

  const list = useRef<HTMLUListElement>(null), goOn = useGoOn(list, ".rl-row .lnk");
  // The first page marked as read brings the choice between Unread and All: the person is still looking at the same list, so its row goes and the rest close up.
  // The line that says what was done, with its Undo, comes a moment after the row went.
  const saidRoom = useRef<HTMLDivElement>(null);
  useMakesRoom(saidRoom, said?.text ?? "");
  useListMotion(list, rows.map((x) => x.id), { ready: status === "ready", view: [picked, search, order, project.on].join("\u0001") });

  // A row that goes takes its own button with it: focus goes to the row now in its place, and to the heading after the last one.
  const gone = useRef<{ at: number; button: "done" | "trash" }>();
  useLayoutEffect(() => {
    const was = gone.current;
    if (!was) return;
    gone.current = undefined;
    if (!focusFell()) return;
    const left = list.current?.querySelectorAll<HTMLElement>(`[data-later="${was.button}"] button`) ?? [];
    const next = left[Math.min(was.at, left.length - 1)];
    next?.focus({ preventScroll: true });
    // In a narrow pane the bin is only in the row's menu, so there is none to land on.
    if (!next || document.activeElement !== next) heading.current?.focus({ preventScroll: true });
  }, [all]);
  const readCopy = (x: LaterItem) => { if (viewerId) { setSaid(null); setProblem(""); setMenu(null); setLaterReading(viewerId, x.id); } };
  const openRow = (x: LaterItem) => (x.copyAt && viewerId && reader ? readCopy(x) : onOpen(x));
  useLayoutEffect(() => {
    const id = cameFrom.current;
    cameFrom.current = undefined;
    if (!id) return;
    const row = [...(list.current?.children ?? [])].find((el) => (el as HTMLElement).dataset.flipKey === id);
    (row?.querySelector<HTMLElement>(".lnk") ?? heading.current)?.focus();
  }, []);
  const busy = useRef(false);
  const act = async (x: LaterItem, button: "done" | "trash", fn: (s: LaterList) => LaterList, done: (list: LaterList) => Said | null, sorry: string) => {
    if (busy.current) return;
    busy.current = true;
    setProblem("");
    gone.current = { at: shown.indexOf(x), button };
    try { setSaid(done(await changeReadLater(fn))); }
    catch { gone.current = undefined; setProblem(sorry); }
    finally { busy.current = false; }
  };
  const cut = (x: LaterItem) => { const n = shownName(x); return n.length > 60 ? `${n.slice(0, 59)}…` : n; };
  const mark = (x: LaterItem) => {
    const to = isWaiting(x) ? Date.now() : null;
    void act(x, "done", (s) => setLaterRead(s, x.id, to), () => ({
      text: `Marked “${cut(x)}” as ${to === null ? "unread" : "read"}.`, workspace: mini.context?.workspace,
      undo: (s) => setLaterRead(s, x.id, x.readAt ?? null), undone: (s) => s.items.some((o) => o.id === x.id),
    }), "Couldn’t save that. Check the list before trying again.");
  };
  const remove = (x: LaterItem) => {
    const taken: { item?: LaterItem; index: number } = { index: 0 };
    void act(x, "trash", (s) => {
      taken.index = s.items.findIndex((o) => o.id === x.id);
      taken.item = s.items[taken.index];
      return removeLater(s, x.id);
    }, () => {
      const { item, index } = taken;
      return item ? { text: `Removed “${cut(x)}”.`, workspace: mini.context?.workspace, undo: (s) => restoreLater(s, item, index), undone: (s) => s.items.some((o) => o.id === item.id) } : null;
    }, "Couldn’t remove that page. Check that it’s still there before trying again.");
  };
  const undo = async (what: Said) => {
    setProblem("");
    if (what.workspace !== mini.context?.workspace) { setSaid(null); return; }
    try {
      if (what.back) { await what.back(); setSaid(null); return; }
      const next = await changeReadLater(what.undo);
      setSaid(null);
      if (!what.undone(next)) setProblem("That page is already on the list again.");
    } catch { setProblem("Couldn’t undo that. Check the list, then try Undo again."); return; }
    // Undo goes with its own line: the list it changed is the next thing to read.
    if (focusFell()) heading.current?.focus({ preventScroll: true });
  };

  // As in History and Bookmarks: plain Up and Down walk the pages, whose rows each hold several controls.
  const rowKey = (e: KeyboardEvent, x: LaterItem) => {
    if (e.key === "e" && !e.repeat && !e.isComposing && !e.altKey && !e.metaKey && !e.ctrlKey) { e.preventDefault(); mark(x); return; }
    if ((e.key !== "ArrowDown" && e.key !== "ArrowUp") || e.defaultPrevented || e.isComposing || e.altKey || e.metaKey || e.ctrlKey || e.shiftKey) return;
    const links = [...(list.current?.querySelectorAll<HTMLElement>(".lnk") ?? [])];
    const at = links.indexOf(e.currentTarget as HTMLElement);
    if (at < 0) return;
    e.preventDefault();
    links[at + (e.key === "ArrowDown" ? 1 : -1)]?.focus();
  };
  const waysFor = (x: LaterItem): OpenWays => ({ background: onOpenBackground && (() => onOpenBackground(x)), beside: onOpenBeside });
  const now = Date.now();
  const slow = useDelayed(status === "loading");
  const isSearching = words.length > 0;
  return (
    <>
      {slow && <p role="status">Loading your list…</p>}
      {status === "unavailable" && <div><p role="alert">Couldn’t load your Read later list.</p><Button size="sm" onClick={() => { heading.current?.focus({ preventScroll: true }); void loadReadLater(); }}>Try again</Button></div>}
      {status === "ready" && above && <LaterReadyList onOpen={openRow} onMark={mark} onProblem={(text) => { setSaid(null); setProblem(text); }}
        onSaid={(text, back) => { setProblem(""); setSaid({ text, back, workspace: mini.context?.workspace, undo: (s) => s, undone: () => true }); }}
        menuOf={menu?.id} menu={(x, at, opener, has) => setMenu(menu?.id === x.id ? null : { id: x.id, ...at, opener, has })} />}
      {/* Between the two lists: it says what was done to either. */}
      <div ref={saidRoom} class="rl-said" role="status">{said && <><span>{said.text}</span><Button size="sm" kind="ghost" onClick={() => void undo(said)}>Undo</Button></>}</div>
      {problem && <p role="alert">{problem}</p>}
      {above && ready.length > 0 && rows.length > 0 && <h2 class="lr-rest">Everything you saved</h2>}
      <ProjectOnlyRow project={project} noun={["page", "pages"]} />
      {(both || all.length > 1) && (
        <div class="rl-tools">
          {above && <LaterReadyOffer />}
          {both && <Segmented kind="choice" label="Show" value={view} onChange={setPicked} items={[{ value: "unread", label: "Unread" }, { value: "all", label: "All" }]} />}
          {(all.length > LATER_SEARCH_FROM || search) && <ListFilterField value={search} onInput={setSearch} label="Search Read later" placeholder="Search Read later" count={isSearching ? `${rows.length} found` : undefined} />}
        </div>
      )}
      {status === "ready" && above && <LaterReadyNeeds />}
      {copies >= LATER_COPIES_MAX && <p class="muted">{LATER_COPIES_MAX} pages have a saved copy, the most Mini keeps. A new one takes the place of the page you read longest ago.</p>}
      {status === "ready" && !waiting && all.length > 0 && !isSearching && <p class="muted">Nothing is waiting. These are the pages you have read.</p>}
      {status === "ready" && !rows.length && !(above && ready.length) && (isSearching
        ? project.on ? <Empty icon="search" title="No matching pages" sub={project.emptySub(true)} action={<Button size="sm" onClick={project.showAll}>Look in everything</Button>} />
        : <Empty icon="search" title="No matching pages" sub={view === "unread" ? "Only pages you haven’t read were searched." : "Try fewer words."}
            action={<Button size="sm" onClick={() => { if (view === "unread") setPicked("all"); else setSearch(""); }}>{view === "unread" ? "Search all pages" : "Show all pages"}</Button>} />
        : project.on ? <Empty icon="book" title={project.emptyTitle} sub={project.emptySub(false)} action={<Button size="sm" onClick={project.showAll}>Show everything</Button>} />
        : <Empty icon="book" title="Nothing to read later yet" sub={`Press ${formatShortcut(SAVE_LATER_KEY)} on a page, or choose “Read page later” in More. Its words are saved with it, so you can close the tab and read offline.`} />)}
      {menu && menuRow && (
        <Popup x={menu.x} y={menu.y} width={ROW_MENU_WIDTH} label="Page actions" onClose={closeMenu}>
          {menu.has && <><MenuItem icon="check" onClick={() => { const { has } = menu; closeMenu(); has?.read(); }}>Mark as read</MenuItem>
            <MenuItem icon="clock" onClick={() => { const { has } = menu; closeMenu(); has?.notToday(); }}>Not today</MenuItem><MenuSep /></>}
          {menuRow.copyAt && reader && <MenuItem icon="globe" onClick={() => { closeMenu(); onOpen(menuRow); }}>Open the page</MenuItem>}
          {onOpenBackground && <MenuItem icon="plus" onClick={() => { closeMenu(); onOpenBackground(menuRow); }}>Open in new tab</MenuItem>}
          {onOpenBeside && <MenuItem icon="beside" onClick={() => { closeMenu(); onOpenBeside(menuRow.url); }}>Open beside this tab</MenuItem>}
          <MenuItem icon="copy" onClick={() => { closeMenu(); void copyAddress(menuRow.url); }}>Copy address</MenuItem>
          {teamPagesStatus.value === "ready" && !teamPlace.value.readOnly && <MenuItem icon="share" onClick={() => { closeMenu(); askTeamPage({ url: menuRow.url, title: shownName(menuRow) }); }}>Add to team reading list…</MenuItem>}
          <MenuItem icon="trash" onClick={() => { closeMenu(); remove(menuRow); }}>Remove</MenuItem>
        </Popup>
      )}
      {shown.length > 0 && (
        <ul ref={list} class="hist-rows" aria-label={view === "unread" ? "Pages to read" : "Read later"}>
          {shown.map((x) => {
            const name = shownName(x), ways = waysFor(x), read = !isWaiting(x);
            const left = read ? undefined : minutesLeftOf(x);
            const about = [placeOf(x.url, name), left ? `${left} min left` : minutesWords(x.minutes), read ? `Read ${midSentence(savedWords(x.readAt ?? now, now))}` : `Saved ${midSentence(savedWords(x.addedAt, now))}`, !read && !x.copyAt && (laterReady.value?.cannot[x.id]?.why === "gone" ? "No longer on its site" : copies > 0 && "Online only")].filter(Boolean).join(" · ");
            return (
              <li class={`hist-row rl-row${read ? " read" : ""}`} key={x.id} data-flip-key={x.id}
                onContextMenu={(e) => { const opener = e.currentTarget.querySelector<HTMLElement>(".lnk"); if (opener) { e.preventDefault(); setMenu({ id: x.id, x: e.clientX, y: e.clientY, opener }); } }}>
                <SiteTile url={x.url} title={name} />
                <button type="button" class="lnk" onKeyDown={(e) => rowKey(e, x)} aria-keyshortcuts="e" title={pageRowTitle(x.url, undefined, now, ways)} {...middleOpens(ways.background, x.url)}
                  onClick={(e) => openPage(x.url, undefined, e, () => openRow(x), undefined, ways)}>
                  <span class="ti" dir="auto"><Found text={name} words={words} /></span>
                  <span class="ho">{left && x.place ? <span class="rl-prog" aria-hidden="true"><i style={{ width: `${Math.round(x.place.done * 100)}%` }} /></span> : null}{about}</span>
                </button>
                <span class="row-acts">
                  <IconButton icon="more" label={`More for ${name}`} size={13} haspopup="menu" expanded={menu?.id === x.id}
                    onClick={(e) => { const opener = e.currentTarget as HTMLElement; setMenu(menu?.id === x.id ? null : { id: x.id, ...anchorBelow(opener, ROW_MENU_WIDTH), opener }); }} />
                  <span class="rl-trash" data-later="trash"><IconButton icon="trash" label={`Remove ${name}`} size={13} onClick={() => remove(x)} /></span>
                </span>
                <span class="row-acts rl-done" data-later="done"><Button size="sm" kind="ghost" icon={read ? "undo" : "check"} label={`${read ? "Mark as unread" : "Mark as read"}: ${name}`} title={read ? "Mark as unread (E)" : "Mark as read (E)"} onClick={() => mark(x)}><span class="rl-word">{read ? "Mark as unread" : "Mark as read"}</span></Button></span>
              </li>
            );
          })}
        </ul>
      )}
      {rows.length > shown.length && <div class="rl-more"><Button size="sm" kind="ghost" onClick={() => { goOn(); setLimit((n) => n + ROWS_STEP); }}>{`Show more (${rows.length - shown.length} remaining)`}</Button></div>}
    </>
  );
}
