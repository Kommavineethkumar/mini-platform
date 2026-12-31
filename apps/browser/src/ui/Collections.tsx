// mini://collections: the person's collections, each with a few of its pictures, and inside one its cards: the picture first, then the
// title, the price and the person's note, with the site small under them. The rules are in core/collections.ts, the store in
// ../collections.ts. Which collection a tab has open is kept while Mini runs, so a look at another tab does not lose the place.
//
// Each change says what it did in one line that stays in sight, with an Undo that stands until the next change.
import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Dialog, Empty, ErrorNote, Field, Icon, IconButton, MenuItem, MenuSep, PageHead, Select, TextArea, formatShortcut, useDelayed, useListMotion, useRovingGrid } from "@mini/kit";
import { OPEN_ALL_CAP } from "../core/bookmarks";
import {
  cardMatches, cardName, cardOrderOf, cardPages, cardSite, COLLECTION_NAME_MAX, countWords, coverPictures, nameMatches, NOTE_MAX, orderCards, orderCollection, pageCardOf, placeCard, priceWords, searchWords, setNote, stepCard, touchedAt,
  type CardOrder, type Collection, type CollectionCard,
} from "../core/collections";
import {
  cardWords, clearDeleted, collections, collectionsStatus, collectionsUnread, copyCards, deleteCollection, editCollection, loadCollections, makeCollection, moveCard, openedCollection, renameTo, shortName, showCollection, takeCard, undoDelete, whyNot,
} from "../collections";
import { savedWords } from "../core/readLater";
import { mini } from "../mini";
import { compareCards, useReadingTables } from "../readingTableStart";
import { START_TABLE } from "@mini/sdk/readingTable";
import { useOcclusion } from "../tabActions";
import { Found, Popup, SiteTile, anchorBelow } from "./common";
import { CollectionPicker, useCollectionChoice } from "./CollectionPicker";
import { focusFell, useGoOn } from "./focusFell";
import { ListFilterField } from "./ListFilterField";
import { ROW_MENU_WIDTH, copyAddress, middleOpens, openPage, pageRowTitle, type OpenWays } from "./Pages";
import { StoredPicture } from "./StoredPicture";
import "./Collections.css";

/** With more than this many a list has a search. */
export const COLLECTIONS_SEARCH_FROM = 8;
const CARDS_STEP = 60;
const ORDERS: { value: CardOrder; label: string }[] = [{ value: "own", label: "My order" }, { value: "newest", label: "Newest first" }, { value: "site", label: "By site" }];
/** Only cards of this page carry it, so nothing else that is dragged here is taken for one. */
const CARD_MIME = "application/x-mini-collection-card";

export interface CollectionsPageProps {
  viewerId?: string;
  onOpen(card: CollectionCard): void;
  onOpenBackground?(card: CollectionCard): void;
  onOpenBeside?(url: string): void;
  onOpenGroup?(name: string, urls: string[]): Promise<{ opened: number; name: string }>;
}

/** What the last change did, and its way back. `gone`: its Undo went, so what it was keeping can go too. */
interface Said { text: string; undo?(): Promise<void>; gone?(): void }
type Tell = (what: Said) => void;

export function CollectionsPage(props: CollectionsPageProps) {
  const { viewerId = "" } = props, status = collectionsStatus.value, all = collections.value;
  useEffect(() => { void loadCollections(); }, []);
  const open = all.find((c) => c.id === openedCollection.value[viewerId]);

  const [said, setSaid] = useState<Said | null>(null), [problem, setProblem] = useState("");
  const now = useRef<Said | null>(null);
  const tell: Tell = (what) => { if (now.current !== what) now.current?.gone?.(); now.current = what; setProblem(""); setSaid(what); };
  const drop = () => { now.current?.gone?.(); now.current = null; setSaid(null); setProblem(""); };
  useEffect(() => { drop(); return drop; }, [viewerId]);
  useEffect(() => mini.on?.("context", () => { now.current = null; setSaid(null); setProblem(""); }), []);
  // Another collection, or all of them: a line that only told what was done there has had its time. One with an Undo stays.
  useEffect(() => { if (!now.current?.undo) drop(); }, [open?.id]);
  const fail = (e: unknown, words?: string) => setProblem(whyNot(e, words));

  const heading = useRef<HTMLSpanElement>(null);
  const toHeading = () => heading.current?.focus({ preventScroll: true });
  const undo = async (what: Said) => {
    try { await what.undo?.(); }
    catch (e) { fail(e, "Couldn’t undo that. Try Undo again."); return; }
    if (now.current === what) now.current = null;
    setSaid(null); setProblem("");
    // Undo goes with its own line: what it brought back is the next thing to look at.
    requestAnimationFrame(() => { if (focusFell()) toHeading(); });
  };
  const slow = useDelayed(status === "loading");
  const line = (said || problem) && (
    <div class="co-line">
      <span role="status">{said?.text}</span>
      {said?.undo && <Button size="sm" kind="ghost" onClick={() => void undo(said)}>Undo</Button>}
      {problem && <span role="alert" class="co-problem">{problem}</span>}
    </div>
  );
  const shared = { ...props, viewerId, heading, tell, fail, line };
  return (
    <div class="int"><div class="int-in co-page" data-testid="collections">
      {status !== "ready" && <PageHead icon="layers" title={<span ref={heading} tabIndex={-1}>Collections</span>} />}
      {slow && <p role="status">Loading your collections…</p>}
      {status === "unavailable" && <div><p role="alert">Couldn’t load your collections.</p><Button size="sm" onClick={() => { toHeading(); void loadCollections(); }}>Try again</Button></div>}
      {status === "ready" && (open ? <Board key={open.id} c={open} {...shared} /> : <Overview all={all} {...shared} />)}
    </div></div>
  );
}

interface Shared extends CollectionsPageProps {
  viewerId: string;
  heading: { current: HTMLSpanElement | null };
  tell: Tell;
  fail(e: unknown, words?: string): void;
  line: ComponentChildren;
}
/** A menu of one card or one collection: where it opens, and what gets the keyboard back. */
interface MenuAt { id: string; x: number; y: number; opener: HTMLElement }
function useMenu() {
  const [at, setAt] = useState<MenuAt | null>(null);
  const close = () => { const opener = at?.opener; setAt(null); if (opener?.isConnected) opener.focus({ preventScroll: true }); };
  return {
    at, close,
    below: (id: string, e: MouseEvent) => { const opener = e.currentTarget as HTMLElement; setAt(at?.id === id ? null : { id, ...anchorBelow(opener, ROW_MENU_WIDTH), opener }); },
    pointer: (id: string, e: MouseEvent) => { e.preventDefault(); setAt({ id, x: e.clientX, y: e.clientY, opener: e.currentTarget as HTMLElement }); },
  };
}

/** Delete a collection, from its own page or the overview: it goes at once, and comes back with Undo. */
async function remove(c: Collection, { tell, fail }: Pick<Shared, "tell" | "fail">): Promise<boolean> {
  try { await deleteCollection(c.id); } catch (e) { fail(e, "Couldn’t delete that collection. Check that it’s still there before trying again."); return false; }
  tell({ text: `Deleted “${shortName(c.name)}”${c.cards.length ? ` and its ${countWords(c.cards.length)}` : ""}.`, undo: () => undoDelete(c.id), gone: () => { void clearDeleted(c.id); } });
  return true;
}
async function copyAll(c: Collection, cards: readonly CollectionCard[], { tell, fail }: Pick<Shared, "tell" | "fail">) {
  if (await copyCards(c.name, cards)) tell({ text: `Copied ${countWords(cards.length)} as text with links.` });
  else fail(null, "Browser could not copy to the clipboard.");
}

// ---------------------------------------------------------------- all collections

function Overview({ all, viewerId, heading, tell, fail, line }: Shared & { all: Collection[] }) {
  const [search, setSearch] = useState(""), words = searchWords(search);
  const [making, setMaking] = useState(false), [renaming, setRenaming] = useState<Collection | null>(null);
  const menu = useMenu(), menuOf = all.find((c) => c.id === menu.at?.id);
  const list = useRef<HTMLUListElement>(null);
  const rows = words.length ? all.map((c) => ({ c, found: nameMatches(c, words) ? 0 : c.cards.filter((x) => cardMatches(x, words)).length })).filter((r) => r.found || nameMatches(r.c, words)) : all.map((c) => ({ c, found: 0 }));
  useListMotion(list, rows.map((r) => r.c.id), { view: search });
  const grid = useRovingGrid<HTMLUListElement>(rows.length);
  const unread = collectionsUnread.value, nowAt = Date.now();
  // Back from a collection: the keyboard is on the page, not on a button that has gone.
  useEffect(() => { if (focusFell()) heading.current?.focus({ preventScroll: true }); }, []);
  return <>
    <PageHead icon="layers" title={<span ref={heading} tabIndex={-1}>Collections</span>} count={all.length || undefined}
      right={all.length > 0 && <Button kind="primary" icon="plus" onClick={() => setMaking(true)}>New collection</Button>} />
    {(all.length > COLLECTIONS_SEARCH_FROM || search) && <div class="co-tools"><ListFilterField value={search} onInput={setSearch} label="Search collections" placeholder="Search names, cards and notes" count={words.length ? `${rows.length} found` : undefined} /></div>}
    {line}
    {unread > 0 && <p class="muted">{unread === 1 ? "One collection was" : `${unread} collections were`} saved by a newer Mini and can’t be shown here. Nothing in {unread === 1 ? "it" : "them"} was changed.</p>}
    {!rows.length && (words.length
      ? <Empty icon="search" title="Nothing found" sub="Try fewer words." action={<Button size="sm" onClick={() => setSearch("")}>Show all collections</Button>} />
      : <Empty icon="layers" title="Keep things that belong together" sub="A trip, a kitchen, a present: pages, pictures and words from different sites on one board. On a page, choose “Add to collection…” in More, or right-click a picture or selected words."
          action={<Button kind="primary" icon="plus" onClick={() => setMaking(true)}>New collection</Button>} />)}
    {rows.length > 0 && (
      <ul {...grid.props} ref={(el) => { list.current = el; grid.props.ref.current = el; }} class="co-grid" aria-label="Collections">
        {rows.map(({ c, found }, i) => {
          const about = found ? `${found} matching ${found === 1 ? "card" : "cards"}` : countWords(c.cards.length);
          return (
            <li key={c.id} class="co-tile" data-flip-key={c.id} data-grid-cell>
              <button type="button" class="co-open" data-grid-focus tabIndex={grid.tabIndex(i)} aria-label={`${c.name}, ${about}`} onClick={() => showCollection(viewerId, c.id)} onContextMenu={(e) => menu.pointer(c.id, e)}>
                <Cover c={c} />
                <span class="co-name" dir="auto">{c.name}</span>
                <span class="co-about">{about}{c.cards.length > 0 && !found ? ` · ${savedWords(touchedAt(c), nowAt)}` : ""}</span>
              </button>
              <span class="co-more"><IconButton icon="more" label={`More for ${c.name}`} size={14} haspopup="menu" expanded={menu.at?.id === c.id} onClick={(e) => menu.below(c.id, e)} /></span>
            </li>
          );
        })}
      </ul>
    )}
    {menu.at && menuOf && (
      <Popup x={menu.at.x} y={menu.at.y} width={ROW_MENU_WIDTH} label="Collection actions" onClose={menu.close}>
        <MenuItem icon="edit" onClick={() => { menu.close(); setRenaming(menuOf); }}>Rename…</MenuItem>
        {menuOf.cards.length > 0 && <MenuItem icon="copy" onClick={() => { menu.close(); void copyAll(menuOf, orderCards(menuOf.cards, menuOf.order ?? "own"), { tell, fail }); }}>Copy as text with links</MenuItem>}
        <MenuSep />
        <MenuItem icon="trash" danger onClick={() => { menu.close(); void remove(menuOf, { tell, fail }).then((ok) => { if (ok) requestAnimationFrame(() => { if (focusFell()) heading.current?.focus({ preventScroll: true }); }); }); }}>Delete collection</MenuItem>
      </Popup>
    )}
    {making && <NameDialog title="New collection" verb="Create" onClose={() => setMaking(false)} onSave={async (name) => { const c = await makeCollection(name); showCollection(viewerId, c.id); }} />}
    {renaming && <NameDialog title="Rename collection" verb="Rename" start={renaming.name} onClose={() => setRenaming(null)} onSave={(name) => renameTo(renaming.id, name)} />}
  </>;
}

/** Up to three of its pictures, the first one large. A collection without pictures shows its first letters' tile, never an empty hole. */
function Cover({ c }: { c: Collection }) {
  const pics = coverPictures(c);
  return (
    <span class="co-cover" data-count={pics.length} aria-hidden="true">
      {pics.length ? pics.map((p) => <StoredPicture key={p.id} pic={p} class="co-cover-pic" />) : <Icon name="layers" size={22} />}
    </span>
  );
}

function NameDialog({ title, verb, start = "", onSave, onClose }: { title: string; verb: string; start?: string; onSave(name: string): Promise<void>; onClose(): void }) {
  useOcclusion(true, "collection-name");
  const [name, setName] = useState(start), [busy, setBusy] = useState(false), [problem, setProblem] = useState("");
  const box = useRef<HTMLDivElement>(null), here = useRef(true);
  useLayoutEffect(() => { box.current?.querySelector("input")?.select(); return () => { here.current = false; }; }, []);
  const save = async () => {
    if (busy || !name.trim()) return;
    setBusy(true); setProblem("");
    try { await onSave(name); if (here.current) onClose(); } catch (e) { if (here.current) setProblem(whyNot(e, "Couldn’t save that. Try again.")); } finally { if (here.current) setBusy(false); }
  };
  return (
    <Dialog title={title} width={360} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button kind="primary" disabled={busy || !name.trim()} onClick={() => void save()}>{verb}</Button></>}>
      <div ref={box}><Field label="Name" value={name} placeholder="Trip, kitchen, presents" onInput={(v) => { setName(v.slice(0, COLLECTION_NAME_MAX)); setProblem(""); }} onEnter={() => void save()} disabled={busy} /></div>
      {problem && <ErrorNote error={problem} />}
    </Dialog>
  );
}

// ---------------------------------------------------------------- one collection

function Board({ c, viewerId, heading, tell, fail, line, onOpen, onOpenBackground, onOpenBeside, onOpenGroup }: Shared & { c: Collection }) {
  const order = c.order ?? "own";
  const [search, setSearch] = useState(""), words = searchWords(search);
  const cards = orderCards(c.cards, order).filter((x) => cardMatches(x, words));
  const [limit, setLimit] = useState(CARDS_STEP), shown = cards.slice(0, limit);
  useEffect(() => { setLimit(CARDS_STEP); }, [search, order]);
  const [renaming, setRenaming] = useState(false), [moving, setMoving] = useState<CollectionCard | null>(null), [askOpen, setAskOpen] = useState(false);
  const [noting, setNoting] = useState<string | null>(null);
  const menu = useMenu(), menuCard = c.cards.find((x) => x.id === menu.at?.id), own = menu.at?.id === "board";
  const pages = cardPages(cards), tables = useReadingTables(pages.length > 1);

  const list = useRef<HTMLUListElement>(null), goOn = useGoOn(list, ".co-open");
  const grid = useRovingGrid<HTMLUListElement>(shown.length);
  useListMotion(list, shown.map((x) => x.id), { view: [search, order].join("\u0001") });
  // Opened: the name is what is read first.
  useEffect(() => { heading.current?.focus({ preventScroll: true }); }, []);

  const targets = () => [...(list.current?.querySelectorAll<HTMLElement>("[data-grid-focus]") ?? [])];
  // A card that goes takes its button with it: focus goes to the card now in its place, and to the heading after the last one.
  const gone = useRef<number>();
  // A card that moved keeps the keyboard, wherever it went.
  const follow = useRef<string>();
  useLayoutEffect(() => {
    const at = gone.current, id = follow.current;
    gone.current = undefined; follow.current = undefined;
    if (id) list.current?.querySelector<HTMLElement>(`[data-card="${id}"] [data-grid-focus]`)?.focus();
    else if (at !== undefined && focusFell()) (targets()[Math.min(at, shown.length - 1)] ?? heading.current)?.focus({ preventScroll: true });
  }, [c]);

  const takeOff = async (card: CollectionCard) => {
    gone.current = shown.indexOf(card);
    try {
      const back = await takeCard(c.id, card.id);
      if (back) tell({ text: `Removed “${cardWords(card)}”.`, undo: back });
    } catch (e) { gone.current = undefined; fail(e, "Couldn’t remove that card. Check that it’s still there before trying again."); }
  };
  const place = async (card: CollectionCard, fn: (x: Collection) => Collection) => {
    follow.current = card.id;
    let at = -1;
    try {
      await editCollection(c.id, (x) => { const next = fn(x); at = next.cards.findIndex((y) => y.id === card.id); return next; });
      setMoved(`“${cardWords(card)}” is now ${at + 1} of ${c.cards.length}.`);
    } catch (e) { follow.current = undefined; fail(e); }
  };
  const canPlace = order === "own" && !words.length && c.cards.length > 1;
  const step = (card: CollectionCard, by: -1 | 1) => {
    const at = c.cards.findIndex((x) => x.id === card.id);
    if (canPlace && at + by >= 0 && at + by < c.cards.length) void place(card, (x) => stepCard(x, card.id, by));
  };
  // Where a moved card stands now is plain to see, so it is said to screen readers alone, and the last Undo stays.
  const [moved, setMoved] = useState("");
  // Dragging: the line shows where the card would stand.
  const [drag, setDrag] = useState<string | null>(null), [over, setOver] = useState<{ id: string; after: boolean } | null>(null);
  const endDrag = () => { setDrag(null); setOver(null); };
  const dropOn = (id: string, after: boolean) => {
    const card = c.cards.find((x) => x.id === drag), i = c.cards.findIndex((x) => x.id === id);
    endDrag();
    if (!card || i < 0) return;
    const before = after ? c.cards[i + 1]?.id ?? null : id;
    if (before !== card.id && id !== card.id) void place(card, (x) => placeCard(x, card.id, before));
  };

  const openGroup = async () => {
    setAskOpen(false);
    try {
      const done = await onOpenGroup?.(c.name, pages.slice(0, OPEN_ALL_CAP));
      if (done?.opened) tell({ text: `Opened ${done.opened} tabs as a group “${done.name}”.` }); else fail(null, "Nothing opened. Those pages can’t be opened as a group.");
    } catch (e) { fail(e, "Couldn’t open these pages as a group. Check your tabs, then try again."); }
  };
  const saveNote = async (card: CollectionCard, note: string): Promise<boolean> => {
    try { await editCollection(c.id, (x) => setNote(x, card.id, note)); return true; } catch (e) { fail(e, "Couldn’t keep that note. Copy it before you leave, then try again."); return false; }
  };
  const ways: OpenWays = { beside: onOpenBeside };
  const nowAt = Date.now();
  return <>
    <div class="co-back"><Button size="sm" kind="ghost" icon="left" onClick={() => showCollection(viewerId, null)}>All collections</Button></div>
    <PageHead title={<span ref={heading} tabIndex={-1} dir="auto">{c.name}</span>} count={c.cards.length || undefined}
      right={<span class="co-acts">
        {c.cards.length > 1 && <Select ariaLabel="Order of the cards" width={140} value={order} options={ORDERS} onChange={(v) => void editCollection(c.id, (x) => orderCollection(x, cardOrderOf(v))).catch((e) => fail(e))} />}
        {onOpenGroup && pages.length > 1 && <Button icon="layers" onClick={() => { if (pages.length > OPEN_ALL_CAP) setAskOpen(true); else void openGroup(); }}>Open all in a group</Button>}
        <IconButton icon="more" label={`More for ${c.name}`} haspopup="menu" expanded={own} onClick={(e) => menu.below("board", e)} />
      </span>} />
    {(c.cards.length > COLLECTIONS_SEARCH_FROM || search) && <div class="co-tools"><ListFilterField value={search} onInput={setSearch} label="Search this collection" placeholder="Search titles, sites and notes" count={words.length ? `${cards.length} found` : undefined} /></div>}
    {line}
    {!cards.length && (words.length
      ? <Empty icon="search" title="No matching cards" sub="Try fewer words." action={<Button size="sm" onClick={() => setSearch("")}>Show all cards</Button>} />
      : <Empty icon="layers" title="No cards yet" sub="Open a page you want to keep here and choose “Add to collection…” in More. For a picture or a passage, right-click it on the page." />)}
    <span class="sr-only co-moved" role="status">{moved}</span>
    {canPlace && <p class="sr-only" id={`co-keys-${c.id}`}>{`Press ${formatShortcut("Alt+ArrowLeft")} or ${formatShortcut("Alt+ArrowRight")} to move a card.`}</p>}
    {shown.length > 0 && (
      <ul {...grid.props} ref={(el) => { list.current = el; grid.props.ref.current = el; }} class="co-grid co-cards" aria-label={`Cards in ${c.name}`} data-dragging={drag ? "" : undefined}
        onDragOver={(e) => {
          if (!drag || !e.dataTransfer?.types.includes(CARD_MIME)) return;
          const cell = (e.target as Element).closest<HTMLElement>("[data-card]");
          e.preventDefault(); e.dataTransfer.dropEffect = "move";
          if (!cell?.dataset.card) return;
          const r = cell.getBoundingClientRect(), after = e.clientX > r.left + r.width / 2, id = cell.dataset.card;
          setOver((o) => (o?.id === id && o.after === after ? o : { id, after }));
        }}
        onDrop={(e) => { if (!drag) return; e.preventDefault(); if (over) dropOn(over.id, over.after); else endDrag(); }}>
        {shown.map((x, i) => (
          <li key={x.id} class={`co-card ${x.kind}`} data-flip-key={x.id} data-card={x.id} data-grid-cell data-lifted={drag === x.id ? "" : undefined}
            data-drop={drag && drag !== x.id && over?.id === x.id ? (over.after ? "after" : "before") : undefined}
            draggable={canPlace && noting !== x.id}
            onDragStart={(e) => { if (!e.dataTransfer || !canPlace) return; e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData(CARD_MIME, x.id); setDrag(x.id); }}
            onDragEnd={endDrag}>
            <Card card={x} words={words} tabIndex={grid.tabIndex(i)} menuOpen={menu.at?.id === x.id} noting={noting === x.id}
              describedBy={canPlace ? `co-keys-${c.id}` : undefined} title={pageRowTitle(x.url, undefined, nowAt, { ...ways, ...(onOpenBackground ? { background: () => onOpenBackground(x) } : {}) })}
              middle={middleOpens(onOpenBackground && (() => onOpenBackground(x)), x.url)}
              onOpen={(e) => openPage(x.url, undefined, e, () => onOpen(x), undefined, { ...ways, ...(onOpenBackground ? { background: () => onOpenBackground(x) } : {}) })}
              onKeys={(e) => {
                const by = e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : 0;
                if (!by || !e.altKey || e.metaKey || e.ctrlKey || e.shiftKey) return;
                // The same keys go back and forward on a page; on a card they are the card's.
                e.preventDefault(); e.stopPropagation();
                step(x, by);
              }}
              onMenu={(e) => menu.below(x.id, e)} onContext={(e) => menu.pointer(x.id, e)}
              onNote={() => setNoting(x.id)} onNoted={async (note) => { if (note !== null && !await saveNote(x, note)) return false; setNoting((n) => (n === x.id ? null : n)); return true; }} />
          </li>
        ))}
      </ul>
    )}
    {cards.length > shown.length && <div class="co-rest"><Button size="sm" kind="ghost" onClick={() => { goOn(); setLimit((n) => n + CARDS_STEP); }}>{`Show more (${cards.length - shown.length} remaining)`}</Button></div>}

    {menu.at && own && (
      <Popup x={menu.at.x} y={menu.at.y} width={ROW_MENU_WIDTH} label="Collection actions" onClose={menu.close}>
        <MenuItem icon="edit" onClick={() => { menu.close(); setRenaming(true); }}>Rename…</MenuItem>
        {tables && <MenuItem icon="grid" onClick={() => { menu.close(); compareCards(cards); }}>{START_TABLE}</MenuItem>}
        {c.cards.length > 0 && <MenuItem icon="copy" onClick={() => { menu.close(); void copyAll(c, orderCards(c.cards, order), { tell, fail }); }}>Copy as text with links</MenuItem>}
        <MenuSep />
        <MenuItem icon="trash" danger onClick={() => { menu.close(); void remove(c, { tell, fail }); }}>Delete collection</MenuItem>
      </Popup>
    )}
    {menu.at && menuCard && (
      <Popup x={menu.at.x} y={menu.at.y} width={ROW_MENU_WIDTH} label="Card actions" onClose={menu.close}>
        {onOpenBackground && <MenuItem icon="plus" onClick={() => { menu.close(); onOpenBackground(menuCard); }}>Open in new tab</MenuItem>}
        {onOpenBeside && <MenuItem icon="beside" onClick={() => { menu.close(); onOpenBeside(menuCard.url); }}>Open beside this tab</MenuItem>}
        <MenuItem icon="copy" onClick={() => { menu.close(); void copyAddress(menuCard.url); }}>Copy address</MenuItem>
        <MenuSep />
        <MenuItem icon="edit" onClick={() => { menu.close(); setNoting(menuCard.id); }}>{menuCard.note ? "Change note" : "Add a note"}</MenuItem>
        <MenuItem icon="layers" onClick={() => { menu.close(); setMoving(menuCard); }}>Move to collection…</MenuItem>
        {canPlace && c.cards[0]?.id !== menuCard.id && <MenuItem icon="left" shortcut={formatShortcut("Alt+ArrowLeft")} onClick={() => { menu.close(); step(menuCard, -1); }}>Move earlier</MenuItem>}
        {canPlace && c.cards.at(-1)?.id !== menuCard.id && <MenuItem icon="right" shortcut={formatShortcut("Alt+ArrowRight")} onClick={() => { menu.close(); step(menuCard, 1); }}>Move later</MenuItem>}
        <MenuSep />
        <MenuItem icon="trash" onClick={() => { menu.close(); void takeOff(menuCard); }}>Remove</MenuItem>
      </Popup>
    )}
    {renaming && <NameDialog title="Rename collection" verb="Rename" start={c.name} onClose={() => setRenaming(false)} onSave={(name) => renameTo(c.id, name)} />}
    {askOpen && <OpenManyDialog name={c.name} total={pages.length} onClose={() => setAskOpen(false)} onOpen={() => void openGroup()} />}
    {moving && <MoveDialog c={c} card={moving} onClose={() => setMoving(null)} onMoved={(to, undo) => { gone.current = shown.findIndex((x) => x.id === moving.id); setMoving(null); tell({ text: `Moved “${cardWords(moving)}” to “${shortName(to.name, 40)}”.`, undo }); }} />}
  </>;
}

function OpenManyDialog({ name, total, onOpen, onClose }: { name: string; total: number; onOpen(): void; onClose(): void }) {
  useOcclusion(true, "collection-open-all");
  return <Dialog title={`Open ${OPEN_ALL_CAP} of ${total} pages in a group?`} sub={`The first ${OPEN_ALL_CAP} in “${name}” open in the background, at the end of your tabs.`} width={400} onClose={onClose}
    footer={<><Button onClick={onClose}>Cancel</Button><Button kind="primary" onClick={onOpen}>{`Open ${OPEN_ALL_CAP}`}</Button></>} />;
}

function MoveDialog({ c, card, onMoved, onClose }: { c: Collection; card: CollectionCard; onMoved(to: Collection, undo: () => Promise<void>): void; onClose(): void }) {
  useOcclusion(true, "collection-move");
  const others = collections.value.filter((x) => x.id !== c.id), none = others.length === 0;
  const blockedFor = (x: Collection) => (card.kind === "page" && pageCardOf(x, card.url) ? "Has this page" : "");
  const choice = useCollectionChoice(others, blockedFor);
  const [busy, setBusy] = useState(false), [problem, setProblem] = useState("");
  const here = useRef(true);
  useEffect(() => () => { here.current = false; }, []);
  const move = async () => {
    if (busy || !choice.target || choice.blocked) return;
    setBusy(true); setProblem("");
    try { const done = await moveCard(c.id, card.id, choice.target); onMoved(done.to, done.undo); }
    catch (e) { if (here.current) { setProblem(whyNot(e)); setBusy(false); } }
  };
  return (
    <Dialog title="Move to another collection" sub={cardWords(card)} width={400} onClose={onClose} class="collect-dialog"
      footer={<><span class="collect-why" role="status">{choice.blocked && choice.at ? `That page is already in “${choice.at.name}”.` : ""}</span><Button onClick={onClose}>Cancel</Button><Button kind="primary" disabled={busy || !choice.target || !!choice.blocked} onClick={() => void move()}>{none ? "Create and move" : "Move"}</Button></>}>
      <CollectionPicker choice={choice} none={none} onEnter={() => void move()} disabled={busy} blockedFor={blockedFor} />
      {problem && <ErrorNote error={problem} />}
    </Dialog>
  );
}

interface CardProps {
  card: CollectionCard; words: readonly string[]; tabIndex: 0 | -1; menuOpen: boolean; noting: boolean; describedBy?: string; title: string; middle: ReturnType<typeof middleOpens>;
  onOpen(e: MouseEvent): void; onKeys(e: KeyboardEvent): void; onMenu(e: MouseEvent): void; onContext(e: MouseEvent): void;
  onNote(): void;
  /** The note as it should be kept, or null to leave it. False = it could not be kept, so the field stays with what was typed. */
  onNoted(note: string | null): Promise<boolean>;
}
function Card({ card, words, tabIndex, menuOpen, noting, describedBy, title, middle, onOpen, onKeys, onMenu, onContext, onNote, onNoted }: CardProps) {
  const name = cardName(card), price = priceWords(card.price), site = cardSite(card), added = savedWords(card.addedAt, Date.now());
  const kind = card.kind === "picture" ? "Picture from " : card.kind === "words" ? "Words from " : "";
  const main = useRef<HTMLButtonElement>(null);
  return <>
    <button ref={main} type="button" class="co-open" data-grid-focus tabIndex={tabIndex} title={title} aria-label={`${kind}${name}, ${site}${price ? `, ${price} when added` : ""}`} aria-describedby={describedBy} {...middle}
      onClick={onOpen} onKeyDown={onKeys} onContextMenu={onContext}>
      {card.words ? <span class="co-words" dir="auto"><span><Found text={card.words} words={words} /></span></span>
        : card.pic ? <StoredPicture pic={card.pic} class="co-pic" /> : <span class="co-pic co-nopic" aria-hidden="true"><SiteTile url={card.url} title={card.title} size={28} /></span>}
      <span class="co-name" dir="auto"><Found text={name} words={words} /></span>
      {price && <span class="co-price" title={`What the page said when you added it, ${added}`}>{price}</span>}
    </button>
    {noting ? <NoteField start={card.note ?? ""} name={name} onDone={async (note) => { const ok = await onNoted(note); if (ok) main.current?.focus({ preventScroll: true }); return ok; }} />
      : card.note && <button type="button" class="co-note" dir="auto" tabIndex={tabIndex} title="Change this note" aria-label={`Your note: ${card.note}. Change it`} onClick={onNote}><Found text={card.note} words={words} /></button>}
    <span class="co-foot">
      <SiteTile url={card.url} title={card.title} size={14} />
      <span class="co-site" title={`Added ${added}`}><Found text={site} words={words} /></span>
      {!card.note && !noting && <span class="co-hover"><IconButton icon="edit" label={`Add a note to ${name}`} title="Add a note" size={14} onClick={onNote} /></span>}
      <IconButton icon="more" label={`More for ${name}`} title="More" size={14} haspopup="menu" expanded={menuOpen} onClick={onMenu} />
    </span>
  </>;
}

/** The note, written where it stands: Enter keeps it (Shift+Enter starts a new line), Escape leaves it as it was, and so does nothing being changed. */
function NoteField({ start, name, onDone }: { start: string; name: string; onDone(note: string | null): Promise<boolean> }) {
  const [text, setText] = useState(start);
  const box = useRef<HTMLDivElement>(null), ended = useRef(false), latest = useRef(start);
  latest.current = text;
  useLayoutEffect(() => { const el = box.current?.querySelector("textarea"); el?.focus(); el?.setSelectionRange(el.value.length, el.value.length); }, []);
  const end = async (keep: boolean) => {
    if (ended.current) return;
    ended.current = true;
    if (!await onDone(keep && latest.current !== start ? latest.current : null)) ended.current = false;
  };
  // Another tab in front, or the page left, takes the field away without it losing the keyboard first: what was typed is kept then too.
  const last = useRef(end);
  last.current = end;
  useEffect(() => () => { void last.current(true); }, []);
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the keys belong to the text area inside, whose kit part takes no key handler.
    <div ref={box} class="co-noting" onFocusOut={(e) => { if (!(e.relatedTarget instanceof Node && box.current?.contains(e.relatedTarget))) void end(true); }}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.isComposing || e.keyCode === 229) return;
        if (e.key === "Escape") { e.preventDefault(); void end(false); }
        else if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); if (!e.repeat) void end(true); }
      }}>
      <TextArea ariaLabel={`Your note on ${name}`} value={text} onInput={setText} rows={3} maxLength={NOTE_MAX} placeholder="Your note" />
      <span class="co-hint">Enter keeps it, Esc leaves it as it was</span>
    </div>
  );
}
