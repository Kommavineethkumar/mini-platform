// The library on the start screen: every PDF the person has read or put aside, as covers or a list, with a tab for each status, their
// collections, an order, and work on several at once. The rules are in model.ts, what is kept and every Undo in useLibrary.ts.
//
// The books are one Tab stop: the arrows walk along them as they stand on screen, Enter opens, and the row's own menu is the button
// beside it, a right click, or Shift+F10. "Select" turns a press into a tick; Shift takes the ones between.
import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, EmptyPanel, Icon, IconButton, LinkButton, MenuItem, MenuSep, Popover, rovingNext, Select, Tabs, useLeaving, useListMotion } from "@mini/kit";
import type { ListFolder } from "../home/FolderList";
import { spentWords } from "../log/model";
import { AddPdfs } from "./AddPdfs";
import { Cover } from "./Cover";
import { CollectionForm } from "./CollectionForm";
import { entryName, goOnWith, lastLine, pdfs, shownIn, sorted, SORTS, STATUSES, STATUS_WORD, tabsOf, whereLine, type Collection, type Entry, type Filter, type Sort } from "./model";
import type { LibraryApi } from "./useLibrary";
import "./library.css";

/** Books drawn at first, and with each "Show more". */
export const BOOKS = 60;

export interface LibraryProps {
  lib: LibraryApi;
  onOpen(path: string): void;
  onPick(): void;
  /** Lists the folder's PDFs; absent while the folder is taken back. */
  list?: ListFolder;
}
type Menu = { of: "book"; path: string; x: number; y: number } | { of: "status" | "collection" | "more" | "shelf"; x: number; y: number; up?: boolean };
type Form = { collection?: Collection; list: Entry[] };

const under = (e: { currentTarget: EventTarget | null }): { x: number; y: number } => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); return { x: r.left, y: r.bottom + 4 }; };
const above = (e: { currentTarget: EventTarget | null }): { x: number; y: number; up: true } => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); return { x: r.left, y: r.top - 4, up: true }; };
const STATUS_ICON = { reading: "book", next: "bookmark", done: "check" } as const;

export function LibraryScreen({ lib, onOpen, onPick, list }: LibraryProps) {
  const { entries, collections, at, view } = lib;
  const [menu, setMenu] = useState<Menu | null>(null), [form, setForm] = useState<Form | null>(null), [adding, setAdding] = useState(false);
  const [picked, setPicked] = useState<ReadonlySet<string> | null>(null), lastPick = useRef("");
  const [on, setOn] = useState(at.last);
  const root = useRef<HTMLElement>(null), shelf = useRef<HTMLUListElement>(null), goTo = useRef<number>();
  const bar = useLeaving<HTMLDivElement>();

  const collection = collections.find((c) => c.id === at.collection) ?? null;
  const here = shownIn(entries, "all", collection?.id ?? null), tabs = tabsOf(here, at.filter);
  const all = sorted(shownIn(here, at.filter, null), view.sort), room = Math.max(at.rows, BOOKS), shown = all.slice(0, room);
  const carryOn = !collection && at.filter === "all" && !picked ? goOnWith(entries) : undefined;
  const chosen = picked ? entries.filter((e) => picked.has(e.path)) : [];
  const stop = (shown.find((e) => e.path === on) ?? shown[0])?.path;
  useListMotion(shelf, shown.map((e) => e.path), { view: `${at.filter} ${collection?.id ?? ""} ${view.sort} ${view.list} ${room}`, ready: lib.ready });

  const book = (path: string | undefined) => [...shelf.current?.querySelectorAll<HTMLElement>(".book-open") ?? []].find((b) => b.dataset.path === path);
  useLayoutEffect(() => {
    // "Show more" goes with the press: the keyboard goes on at the first one it brought.
    if (goTo.current !== undefined) { book(shown[goTo.current]?.path)?.focus({ preventScroll: true }); goTo.current = undefined; }
  });
  // Back from a PDF opened here: at its book, unless the keyboard is somewhere by now.
  useEffect(() => {
    if (!lib.ready || !at.last) return;
    const b = book(at.last), doc = root.current?.ownerDocument;
    lib.look({ last: "" });
    if (b && (!doc?.activeElement || doc.activeElement === doc.body)) { b.focus({ preventScroll: true }); b.scrollIntoView?.({ block: "center" }); }
  }, [lib.ready]);
  // One that was taken out of the library is not picked any more.
  useEffect(() => { if (picked && [...picked].some((p) => !entries.some((e) => e.path === p))) setPicked(new Set([...picked].filter((p) => entries.some((e) => e.path === p)))); }, [entries]);

  const open = (path: string) => { lib.look({ last: path }); onOpen(path); };
  const pick = (path: string, through: boolean) => {
    const next = new Set(picked), from = shown.findIndex((e) => e.path === lastPick.current), to = shown.findIndex((e) => e.path === path);
    if (through && from >= 0 && to >= 0) for (const e of shown.slice(Math.min(from, to), Math.max(from, to) + 1)) next.add(e.path);
    else if (next.has(path)) next.delete(path); else next.add(path);
    lastPick.current = path;
    setPicked(next);
  };
  const stopPicking = () => { const first = [...(picked ?? [])][0]; setPicked(null); lastPick.current = ""; requestAnimationFrame(() => (book(first) ?? book(stop))?.focus({ preventScroll: true })); };
  const did = (run: () => void) => { setMenu(null); run(); if (picked) { setPicked(null); lastPick.current = ""; } };

  const walk = (e: KeyboardEvent) => {
    const target = e.target as HTMLElement;
    if (e.isComposing || e.altKey || !target.closest(".book-open")) return;
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "a" && picked) { e.preventDefault(); e.stopPropagation(); setPicked(new Set(all.map((x) => x.path))); return; }
    if (e.key === "Escape" && picked) { e.preventDefault(); e.stopPropagation(); stopPicking(); return; }
    if (e.key === "Delete" && !picked) { const one = shown.find((x) => x.path === stop); if (one) { e.preventDefault(); e.stopPropagation(); const i = shown.indexOf(one); (book(shown[i + 1]?.path) ?? book(shown[i - 1]?.path))?.focus({ preventScroll: true }); lib.remove([one]); } return; }
    if (e.ctrlKey || e.metaKey) return;
    const books = [...shelf.current?.querySelectorAll<HTMLElement>(".book-open") ?? []], i = books.findIndex((b) => b.contains(target));
    let to: HTMLElement | undefined;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      // The one that stands nearest in the next row, whatever the width of the pane.
      const down = e.key === "ArrowDown", mine = books[i]?.getBoundingClientRect(), rest = (down ? books.slice(i + 1) : books.slice(0, Math.max(0, i)).reverse()).map((b) => ({ b, r: b.getBoundingClientRect() }));
      const row = mine && rest.find(({ r }) => (down ? r.top > mine.top + 4 : r.top < mine.top - 4))?.r.top;
      to = mine && row !== undefined ? rest.filter(({ r }) => Math.abs(r.top - row) < 5).sort((a, b) => Math.abs(a.r.left - mine.left) - Math.abs(b.r.left - mine.left))[0]?.b : books[down ? i + 1 : i - 1];
    } else {
      const next = rovingNext(shown.map((x) => ({ value: x.path })), stop ?? "", e.key, getComputedStyle(shelf.current as Element).direction === "rtl");
      to = next ? book(next.value) : undefined;
    }
    if (!to && !/^(Arrow|Home$|End$)/.test(e.key)) return;
    // The arrows also turn pages and scroll: here they are for the books.
    e.preventDefault();
    e.stopPropagation();
    to?.focus();
    to?.scrollIntoView?.({ block: "nearest" });
  };

  if (!lib.ready) return <section class="lib" aria-label="Library"><Head lib={lib} />{lib.failed
    ? <EmptyPanel kind="error" title="Couldn’t read your library" body="Nothing is lost. Your PDFs are still in your folder." action={{ label: "Try again", onClick: lib.again }} />
    : <div class="lib-wait" role="status" aria-label="Reading your library">{Array.from({ length: 6 }, (_, i) => <span key={i} class="cover" />)}</div>}</section>;

  const target = menu?.of === "book" ? entries.filter((e) => e.path === menu.path) : chosen;
  const statusRows = (list: readonly Entry[]) => STATUSES.map((s) => <MenuItem key={s} icon={STATUS_ICON[s]} check={list.length > 0 && list.every((e) => e.status === s)} onClick={() => did(() => lib.mark(list, s))}>{STATUS_WORD[s]}</MenuItem>);
  const collectionRows = (list: Entry[]) => <>
    {collections.map((c) => { const inside = list.length > 0 && list.every((e) => e.collections.includes(c.id)); return <MenuItem key={c.id} check={inside} onClick={() => did(() => lib.file(list, c, !inside))}><Dot c={c} />{c.name}</MenuItem>; })}
    {collections.length > 0 && <MenuSep />}
    <MenuItem icon="plus" onClick={() => { setMenu(null); setForm({ list }); }}>New collection…</MenuItem>
  </>;

  return (
    <section ref={root} class="lib" aria-label="Library">
      <Head lib={lib} sub={entries.length ? pdfs(entries.length) : undefined} acts={entries.length > 0 && <>
        <Button kind={carryOn ? undefined : "primary"} icon="folder" onClick={onPick}>Open a PDF…</Button>
        <IconButton icon="more" label="More for your library" haspopup="menu" expanded={menu?.of === "more"} onClick={(e) => setMenu({ of: "more", ...under(e) })} />
      </>} />

      {!entries.length ? (
        <EmptyPanel icon="book" title="Your library is empty" body="PDFs you read stand here with the page you are on. You can also put some aside to read later."
          action={{ label: "Open a PDF…", icon: "folder", onClick: onPick }} secondary={list ? { label: "Add from your folder…", onClick: () => setAdding(true), haspopup: "dialog" } : undefined} />
      ) : <>
        {carryOn && <article class="carry-on" aria-label="Go on reading">
          <Cover path={carryOn.path} title={carryOn.title} covers={lib.covers} />
          <div class="carry-on-text">
            <p class="carry-on-title" dir="auto">{carryOn.title}</p>
            <p class="carry-on-where num">{[whereLine(carryOn), lastLine(carryOn), carryOn.spent >= 60_000 && `${spentWords(carryOn.spent)} so far`].filter(Boolean).join(" · ")}</p>
            <Bar e={carryOn} />
            <Button kind="primary" onClick={() => open(carryOn.path)}>Continue</Button>
          </div>
        </article>}

        {collections.length > 0 && !collection && at.filter === "all" && !picked && <Strip lib={lib} onNew={() => setForm({ list: [] })} />}

        {collection && <div class="lib-in">
          <Button size="sm" icon="left" onClick={() => lib.look({ collection: null, filter: "all", rows: 0 })}>All PDFs</Button>
          <h3 class="lib-in-name" dir="auto"><Dot c={collection} />{collection.name}</h3>
          <IconButton icon="more" label={`More for ${collection.name}`} haspopup="menu" expanded={menu?.of === "shelf"} onClick={(e) => setMenu({ of: "shelf", ...under(e) })} />
        </div>}

        {here.length > 0 && <div class="lib-tools">
          {tabs.length > 2 || at.filter !== "all" ? <Tabs label="Which PDFs" value={at.filter} onChange={(filter) => lib.look({ filter: filter as Filter, rows: 0 })}
            items={tabs.map((t) => ({ value: t.value, label: <>{t.label} <span class="lib-count num">{t.count}</span></> }))} /> : <span />}
          <div class="lib-tools-end">
            {here.length > 1 && <Select ariaLabel="Order" value={view.sort} options={SORTS.filter((s) => s.value !== "spent" || entries.some((e) => e.spent > 0)).map((s) => ({ ...s }))} onChange={(sort) => lib.change({ sort: sort as Sort })} />}
            <IconButton icon={view.list ? "grid" : "list"} label={view.list ? "Show as covers" : "Show as a list"} onClick={() => lib.change({ list: !view.list })} />
            <Button size="sm" pressed={!!picked} onClick={() => { if (picked) stopPicking(); else { setPicked(new Set()); requestAnimationFrame(() => book(stop)?.focus({ preventScroll: true })); } }}>Select</Button>
          </div>
        </div>}

        {all.length > 0 ? <ul ref={shelf} class="books" data-as={view.list ? "list" : "covers"} data-picking={picked ? "" : undefined} aria-label={collection ? collection.name : at.filter === "all" ? "All PDFs" : STATUS_WORD[at.filter]} onKeyDown={walk}>
          {shown.map((e) => {
            const mine = !!picked?.has(e.path), menuHere = (x: number, y: number) => { setOn(e.path); setMenu({ of: "book", path: e.path, x, y }); };
            return <li key={e.path} class="book" data-flip-key={e.path} data-status={e.status} data-picked={mine ? "" : undefined}
              onContextMenu={(ev) => { if (picked) return; ev.preventDefault(); const r = ev.currentTarget.getBoundingClientRect(), byKey = !ev.clientX && !ev.clientY; menuHere(byKey ? r.left + 12 : ev.clientX, byKey ? r.top + 24 : ev.clientY); }}>
              <button type="button" class="book-open" data-path={e.path} title={e.path} tabIndex={e.path === stop ? 0 : -1} {...(picked ? { role: "checkbox" as const, "aria-checked": mine } : {})} aria-label={entryName(e)}
                onFocus={() => setOn(e.path)} onClick={(ev) => (picked ? pick(e.path, ev.shiftKey) : open(e.path))}>
                <span class="book-cover">
                  <Cover path={e.path} title={e.title} covers={lib.covers} small={view.list} />
                  {e.status === "done" && <span class="book-tag" data-done="" aria-hidden="true"><Icon name="check" size={11} /></span>}
                  {e.status === "next" && !view.list && <span class="book-tag" aria-hidden="true">To read</span>}
                  {picked && <span class="book-tick" aria-hidden="true">{mine && <Icon name="check" size={13} />}</span>}
                </span>
                <span class="book-text">
                  <span class="book-title" dir="auto">{e.title}</span>
                  <span class="book-where num">{e.status === "next" && !view.list ? (e.pages ? whereLine(e).replace(/^To read · /, "").replace(/^p/, "P") : "Not opened yet") : whereLine(e)}{view.list && lastLine(e) ? ` · ${lastLine(e)}` : ""}</span>
                  {e.status === "reading" && e.pages > 1 && <Bar e={e} />}
                </span>
                {view.list && <span class="book-side"><span class="book-dots">{collections.filter((c) => e.collections.includes(c.id)).map((c) => <span key={c.id} class="book-in"><Dot c={c} />{c.name}</span>)}</span><span class="book-spent num">{e.spent >= 60_000 ? spentWords(e.spent) : ""}</span></span>}
              </button>
              {!picked && <button type="button" class="ib mini-ib book-more" tabIndex={e.path === stop ? 0 : -1} aria-label={`More for ${e.title}`} title="More" aria-haspopup="menu" aria-expanded={menu?.of === "book" && menu.path === e.path} onClick={(ev) => { const p = under(ev); menuHere(p.x, p.y); }}><Icon name="more" size={15} /></button>}
            </li>;
          })}
        </ul> : <EmptyPanel size="compact" icon={collection ? "folder" : "book"} title={collection && !here.length ? "Nothing in this collection yet" : `Nothing here is ${at.filter === "next" ? "to read" : at.filter === "done" ? "finished" : "being read"}`}
          body={collection && !here.length ? "Select PDFs in your library and add them to it." : undefined} action={{ label: collection && !here.length ? "Choose PDFs" : "Show all", onClick: () => { lib.look({ collection: collection && !here.length ? null : at.collection, filter: "all", rows: 0 }); if (collection && !here.length) setPicked(new Set()); } }} />}
        {all.length > shown.length && <LinkButton class="lib-morebooks" onClick={() => { goTo.current = shown.length; lib.look({ rows: room + BOOKS }); }}>Show {Math.min(BOOKS, all.length - shown.length)} more</LinkButton>}
      </>}

      <p class="sr" role="status">{picked ? `${picked.size} selected` : ""}</p>
      {picked && <div ref={bar} class="pick-bar" role="toolbar" aria-label="The PDFs you selected" onKeyDown={(e) => { if (e.key === "Escape" && !e.defaultPrevented) { e.preventDefault(); e.stopPropagation(); stopPicking(); } }}>
        <span class="pick-count num">{picked.size ? `${picked.size} selected` : "Choose PDFs"}</span>
        {picked.size < all.length && <LinkButton onClick={() => setPicked(new Set(all.map((e) => e.path)))}>Select all {all.length}</LinkButton>}
        {picked.size > 0 && <>
          <Button size="sm" icon="bookmark" haspopup="menu" expanded={menu?.of === "status"} onClick={(e) => setMenu({ of: "status", ...above(e) })}>Mark as</Button>
          <Button size="sm" icon="folder" haspopup="menu" expanded={menu?.of === "collection"} onClick={(e) => setMenu({ of: "collection", ...above(e) })}>Collection</Button>
          <Button size="sm" icon="x" onClick={() => did(() => lib.remove(chosen))}>Remove</Button>
        </>}
        <Button size="sm" kind="ghost" onClick={stopPicking}>Done</Button>
      </div>}

      {menu?.of === "book" && target[0] && <Popover x={menu.x} y={menu.y} width={240} label={target[0].title} onClose={() => setMenu(null)}>
        {statusRows(target)}<MenuSep />{collectionRows(target)}<MenuSep />
        <MenuItem icon="x" shortcut="Delete" onClick={() => did(() => lib.remove(target))}>Remove from your library</MenuItem>
      </Popover>}
      {menu?.of === "status" && <Popover x={menu.x} y={menu.y} up={menu.up} width={200} label="Mark as" onClose={() => setMenu(null)}>{statusRows(chosen)}</Popover>}
      {menu?.of === "collection" && <Popover x={menu.x} y={menu.y} up={menu.up} width={240} label="Collections" onClose={() => setMenu(null)}>{collectionRows(chosen)}</Popover>}
      {menu?.of === "more" && <Popover x={menu.x} y={menu.y} width={250} label="More for your library" onClose={() => setMenu(null)}>
        {list && <MenuItem icon="plus" onClick={() => { setMenu(null); setAdding(true); }}>Add PDFs to read…</MenuItem>}
        <MenuItem icon="folder" onClick={() => { setMenu(null); setForm({ list: [] }); }}>New collection…</MenuItem>
      </Popover>}
      {menu?.of === "shelf" && collection && <Popover x={menu.x} y={menu.y} width={240} label={collection.name} onClose={() => setMenu(null)}>
        <MenuItem icon="edit" onClick={() => { setMenu(null); setForm({ collection, list: [] }); }}>Change name or colour…</MenuItem>
        <MenuItem icon="trash" onClick={() => { setMenu(null); lib.removeCollection(collection); }}>Remove this collection</MenuItem>
      </Popover>}
      {form && <CollectionForm library={lib.library} collection={form.collection} count={form.list.length} onClose={() => setForm(null)} onSave={(name, hue) => { const { list: into, collection: was } = form; setForm(null); did(() => lib.saveCollection({ id: was?.id, name, hue }, into)); }} />}
      {adding && list && <AddPdfs list={list} known={entries.map((e) => e.path)} onClose={() => setAdding(false)} onAdd={(l) => { setAdding(false); lib.add(l); }} />}
    </section>
  );
}

/** The top of the library and of the log: the way back, the name, and what to do. */
export function Head({ lib, title = "Library", sub, acts }: { lib: LibraryApi; title?: string; sub?: string; acts?: ComponentChildren }) {
  const inLog = lib.screen === "log";
  return (
    <header class="lib-head">
      <IconButton icon="left" label={inLog && lib.view.open ? "Back to your library" : "Back to the start screen"} onClick={() => lib.go(inLog && lib.view.open ? "library" : "start")} />
      <h2 class="lib-name">{title}{sub && <span class="lib-sub num">{sub}</span>}</h2>
      <span class="lib-acts">{!inLog && <Button kind="ghost" icon="chart" onClick={() => lib.go("log")}>Reading log</Button>}{acts}</span>
    </header>
  );
}

export const Dot = ({ c }: { c: Pick<Collection, "hue"> }) => <i class="lib-dot" data-hue={c.hue} aria-hidden="true" />;
const Bar = ({ e }: { e: Entry }) => <span class="book-bar" aria-hidden="true"><i style={{ width: `${Math.round(e.progress * 100)}%` }} /></span>;

/** The collections, each a small stack of the covers in it. */
function Strip({ lib, onNew }: { lib: LibraryApi; onNew(): void }) {
  const by = new Map(lib.entries.map((e) => [e.path, e]));
  return (
    <ul class="stacks" aria-label="Collections">
      {lib.collections.map((c) => {
        const inside = c.paths.flatMap((p) => by.get(p) ?? []);
        return <li key={c.id}><button type="button" class="stack" data-hue={c.hue} aria-label={`${c.name}, ${pdfs(inside.length)}`} onClick={() => lib.look({ collection: c.id, filter: "all", rows: 0 })}>
          <span class="stack-covers" aria-hidden="true">{inside.slice(0, 3).reverse().map((e) => <Cover key={e.path} path={e.path} title={e.title} covers={lib.covers} small />)}{!inside.length && <Icon name="folder" size={20} />}</span>
          <span class="stack-name" dir="auto"><Dot c={c} />{c.name}</span>
          <span class="stack-count num">{pdfs(inside.length)}</span>
        </button></li>;
      })}
      <li><button type="button" class="stack stack-new" onClick={onNew}><span class="stack-covers" aria-hidden="true"><Icon name="plus" size={18} /></span><span class="stack-name">New collection</span></button></li>
    </ul>
  );
}
