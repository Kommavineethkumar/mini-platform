// One collection as a page of the Library (`library {collection: id}`), and all of them (`{collection: "all"}`).
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import type { ComponentChildren } from "preact";
import { Button, Empty, IconButton, MenuItem, MenuSep, Popover, formatShortcut } from "@mini/kit";
import type { ShellApp } from "../../../api/client";
import { menuAt } from "../../../frame/HomeSection";
import { heldWords, storedCollections, type Collection } from "../../../state/collections";
import { openApp } from "../../../state/launcher";
import { useRowMotion } from "../../common/hooks";
import { AppIcon } from "../../common/ui";
import type { InstallTarget } from "../InstallFlow";
import { collectionForm, copyAsText, copyOf, deleteCollection, moveApp, moveCollection, openNew, openPaste, takeApp } from "./acts";
import { AddTogether } from "./AddTogetherDialog";
import { CoverArt } from "./CollectionCover";
import { CollectionTile } from "./CollectionShelf";
import { appsWord, countWords, memberOf, type Entry, type Member } from "./members";
import type { CollectionsHere } from "./useHere";

export interface PageActs { onOpen: (id: string) => void; onAll: () => void; onBack: () => void; onDetails: (e: Entry) => void; onUpdate: (e: Entry) => void; onGet: (e: Entry) => void; onChanged: () => void; targetOf: (e: Entry) => InstallTarget }
type Common = PageActs & { around: CollectionsHere; /** The catalogue has not answered yet. */ loading: boolean };
type Spot = { x: number; y: number };
const under = (e: MouseEvent, width: number): Spot => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); return { x: Math.max(8, r.right - width), y: r.bottom + 4 }; };

/** Back, over the page. */
function Back({ text, onClick }: { text: string; onClick: () => void }) {
  return <div class="col-back"><Button size="sm" kind="ghost" icon="left" onClick={onClick}>{text}</Button></div>;
}
/** The heading of a page that just came: read out, and where the keyboard starts. */
function Title({ children, class: cls }: { children: ComponentChildren; class?: string }) {
  const at = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => { at.current?.focus({ preventScroll: true }); }, []);
  return <h1 ref={at} tabIndex={-1} class={cls}>{children}</h1>;
}

export function CollectionsAll(p: Common) {
  const { around } = p, held = heldWords.value, mine = around.all.filter((c) => c.mine), ready = around.all.filter((c) => !c.mine);
  const box = useRef<HTMLUListElement>(null);
  useRowMotion(box, storedCollections.value ? mine.map((c) => c.id) : undefined);
  return (
    <div class="col-page">
      <Back text="Library" onClick={p.onBack} />
      <div class="col-all-head"><Title>Collections</Title><span class="col-gap" />
        <Button icon="copy" onClick={openPaste}>Paste a collection</Button><Button kind="primary" icon="plus" onClick={() => openNew([], true)}>New collection</Button></div>
      <section aria-labelledby="col-mine-h"><h2 id="col-mine-h" class="col-h">Yours</h2>
        {held ? <p class="col-held" role="status">{held}</p>
          : mine.length ? <ul ref={box} class="col-grid">{mine.map((c, i) => <Mine key={c.id} c={c} at={i} of={mine.length} {...p} />)}</ul>
          : <p class="muted col-note">Put apps you use together in one place, like the ones for work or for Sundays.</p>}
      </section>
      {ready.length > 0 && <section aria-labelledby="col-ready-h"><h2 id="col-ready-h" class="col-h">From Mini</h2>
        <ul class="col-grid">{ready.map((c) => <li key={c.id}><CollectionTile c={c} around={around} onOpen={p.onOpen} /></li>)}</ul></section>}
    </div>
  );
}

/** One of the person's own: its tile, with a menu to move, change, copy and delete it. Alt with an arrow key moves it too. */
function Mine({ c, at, of, around, onOpen }: { c: Collection; at: number; of: number } & Common) {
  const [menu, setMenu] = useState<Spot>();
  const item = useRef<HTMLLIElement>(null), again = useRef(false);
  useLayoutEffect(() => { if (again.current) { again.current = false; item.current?.querySelector<HTMLElement>(".col-tile")?.focus(); } }, [at]);
  const move = (by: -1 | 1) => { if (at + by < 0 || at + by >= of) return; again.current = true; moveCollection(c.id, by); };
  return (
    <li ref={item} class="col-own" data-flip-key={c.id} data-rest-scope="" aria-keyshortcuts="Alt+ArrowLeft Alt+ArrowRight" {...menuAt((x, y) => setMenu({ x, y }))}
      onKeyDownCapture={(e: KeyboardEvent) => { if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return; e.preventDefault(); e.stopPropagation(); move(e.key === "ArrowLeft" ? -1 : 1); }}>
      <CollectionTile c={c} around={around} onOpen={onOpen} />
      <span class="col-own-more" data-rest="hover"><IconButton icon="more" label={`More for ${c.name}`} title="More" haspopup="menu" expanded={!!menu} onClick={(e) => setMenu(under(e, 230))} /></span>
      {menu && <OwnMenu c={c} at={menu} around={around} onClose={() => setMenu(undefined)} onMove={{ earlier: at > 0 ? () => move(-1) : undefined, later: at < of - 1 ? () => move(1) : undefined }} />}
    </li>
  );
}

function OwnMenu({ c, at, around, onClose, onMove, onGone }: { c: Collection; at: Spot; around: CollectionsHere; onClose: () => void; onMove?: { earlier?: () => void; later?: () => void }; onGone?: () => void }) {
  const pick = (run: () => void) => () => { onClose(); run(); };
  return (
    <Popover x={at.x} y={at.y} width={230} label={`Actions for ${c.name}`} onClose={onClose}>
      <MenuItem icon="edit" onClick={pick(() => { collectionForm.value = { kind: "edit", id: c.id }; })}>Name and look…</MenuItem>
      <MenuItem icon="grid" onClick={pick(() => { collectionForm.value = { kind: "apps", id: c.id }; })}>Choose apps…</MenuItem>
      {c.apps.length > 0 && <MenuItem icon="copy" onClick={pick(() => { void copyAsText(c, (id) => around.names.get(id)); })}>Copy as text</MenuItem>}
      {(onMove?.earlier || onMove?.later) && <MenuSep />}
      {onMove?.earlier && <MenuItem icon="left" shortcut={formatShortcut("Alt+ArrowLeft")} onClick={pick(onMove.earlier)}>Move earlier</MenuItem>}
      {onMove?.later && <MenuItem icon="right" shortcut={formatShortcut("Alt+ArrowRight")} onClick={pick(onMove.later)}>Move later</MenuItem>}
      <MenuSep />
      <MenuItem icon="trash" danger onClick={pick(() => { onGone?.(); deleteCollection(c.id); })}>Delete collection</MenuItem>
    </Popover>
  );
}

export function CollectionPage({ id, ...p }: { id: string } & Common) {
  const c = p.around.all.find((x) => x.id === id);
  if (c) return <One key={id} c={c} {...p} />;
  // Its own list or the catalogue is still being read, or it is not here (any more).
  if (p.loading || !storedCollections.value) return <div class="col-page"><Back text="Collections" onClick={p.onAll} /><p class="muted" role="status">Loading…</p></div>;
  return <div class="col-page"><Back text="Collections" onClick={p.onAll} />
    <Empty icon="grid" title="This collection is not here" sub="It was deleted, or its apps are not in your Library now." action={<Button onClick={p.onAll}>See all collections</Button>} /></div>;
}

function One({ c, around, ...p }: { c: Collection } & Common) {
  const members = c.apps.map((id) => memberOf(id, around)), toAdd = members.filter((m) => m.state === "add");
  // The apps the window was opened with: it stays as it is while they go in and the list behind it changes.
  const [adding, setAdding] = useState<readonly Entry[]>();
  const [menu, setMenu] = useState<Spot>();
  const box = useRef<HTMLUListElement>(null);
  useRowMotion(box, c.apps);
  const ids = new Set(c.apps), lines = (c.together ?? []).filter((l) => l.apps.every((id) => ids.has(id)));
  const nameOf = (id: string) => around.names.get(id);
  return (
    <div class="col-page">
      <Back text="Collections" onClick={p.onAll} />
      <header class="col-hero mini-tone" data-tone={c.tone}>
        <CoverArt c={c} around={around} size={52} most={6} />
        <div class="col-hero-t">
          <Title>{c.name}</Title>
          {c.about && <p>{c.about}</p>}
          <span class="col-tile-n num">{countWords(c.apps, around.apps)}</span>
        </div>
        <div class="col-hero-acts">
          {toAdd.length > 0 ? <Button kind="primary" icon="plus" onClick={() => setAdding(toAdd.flatMap((m) => m.entry ?? []))}>{toAdd.length === 1 ? `Add ${toAdd[0]?.name}` : `Add ${appsWord(toAdd.length)}`}</Button>
            : !c.apps.length ? <Button kind="primary" icon="plus" onClick={() => { collectionForm.value = { kind: "apps", id: c.id }; }}>Choose apps</Button>
            : c.mine && <Button icon="plus" onClick={() => { collectionForm.value = { kind: "apps", id: c.id }; }}>Choose apps</Button>}
          <IconButton icon="more" label={`More for ${c.name}`} title="More" haspopup="menu" expanded={!!menu} onClick={(e) => setMenu(under(e, 230))} />
        </div>
      </header>
      {menu && (c.mine ? <OwnMenu c={c} at={menu} around={around} onClose={() => setMenu(undefined)} onGone={p.onAll} />
        : <Popover x={menu.x} y={menu.y} width={230} label={`Actions for ${c.name}`} onClose={() => setMenu(undefined)}>
          <MenuItem icon="edit" onClick={() => { setMenu(undefined); if (heldWords.peek()) openNew(); else void copyOf(c).then((made) => { if (made) p.onOpen(made); }); }}>Make a copy to change</MenuItem>
          <MenuItem icon="copy" onClick={() => { setMenu(undefined); void copyAsText(c, nameOf); }}>Copy as text</MenuItem>
        </Popover>)}
      {lines.length > 0 && <section aria-labelledby="col-tog-h"><h2 id="col-tog-h" class="col-h">How they work together</h2>
        <ul class="col-together">{lines.map((l) => <li key={l.text}><span class="col-pair" aria-hidden="true">{l.apps.map((id) => <Pic key={id} m={memberOf(id, around)} size={22} />)}</span><span>{l.text}</span></li>)}</ul></section>}
      {members.length > 0 ? <section aria-labelledby="col-apps-h"><h2 id="col-apps-h" class="col-h">Apps</h2>
        <ul ref={box} class="col-apps">{members.map((m, i) => <AppRow key={m.id} m={m} c={c} at={i} {...p} />)}</ul></section>
        : <Empty icon="grid" title="No apps in it yet" sub="Choose some here, or add one from its card in the Library." />}
      {adding && <AddTogether name={c.name} entries={adding} tree={around.tree} targetOf={p.targetOf} onChanged={p.onChanged} onClose={() => setAdding(undefined)} />}
    </div>
  );
}

const Pic = ({ m, size }: { m: Member; size: number }) => <AppIcon icon={m.entry?.icon} appId={m.app ? m.id : undefined} packId={m.id} name={m.name} category={m.entry?.category ?? m.app?.manifest.category} size={size} />;
const opens = (a: ShellApp | undefined): a is ShellApp => !!a?.enabled && !!a.manifest.views?.length;

function AppRow({ m, c, at, onDetails, onUpdate, onGet }: { m: Member; c: Collection; at: number } & Omit<Common, "around">) {
  const [menu, setMenu] = useState<Spot>();
  const row = useRef<HTMLLIElement>(null), again = useRef(false);
  useLayoutEffect(() => { if (again.current) { again.current = false; row.current?.querySelector<HTMLElement>("[data-app-more] button")?.focus(); } }, [at]);
  const e = m.entry, app = m.app, about = e?.summary || e?.description || app?.manifest.description;
  const move = (by: -1 | 1) => () => { setMenu(undefined); again.current = true; moveApp(c.id, m.id, by); };
  return (
    <li ref={row} class="col-app" data-app={m.id} data-state={m.state} data-flip-key={m.id}>
      <Pic m={m} size={36} />
      <div class="col-app-t">
        {e ? <button type="button" class="col-app-n" aria-haspopup="dialog" onClick={() => onDetails(e)}>{m.name}</button> : <span class="col-b">{m.name}</span>}
        {about && <span class="muted col-sm col-cut">{about}</span>}
        {m.note && <span class="col-sm col-why">{m.note}</span>}
      </div>
      <div class="col-app-acts">
        {m.state === "here" && <><span class="muted col-sm">Installed</span>{opens(app) && <Button size="sm" label={`Open ${m.name}`} onClick={() => openApp(app)}>Open</Button>}</>}
        {m.state === "update" && e && <Button size="sm" label={`Update ${m.name}`} onClick={() => onUpdate(e)}>Update</Button>}
        {(m.state === "add" || m.alone) && e && <Button size="sm" label={`Add ${m.name}`} onClick={() => onGet(e)}>{m.alone ? "Add anyway" : "Add"}</Button>}
        {m.state === "unable" && !m.alone && <span class="muted col-sm">Can’t be added</span>}
        {c.mine && <span data-app-more><IconButton icon="more" label={`More for ${m.name}`} title="More" haspopup="menu" expanded={!!menu} onClick={(ev) => setMenu(under(ev, 220))} /></span>}
      </div>
      {menu && <Popover x={menu.x} y={menu.y} width={220} label={`Actions for ${m.name}`} onClose={() => setMenu(undefined)}>
        {at > 0 && <MenuItem icon="up" onClick={move(-1)}>Move up</MenuItem>}
        {at < c.apps.length - 1 && <MenuItem icon="down" onClick={move(1)}>Move down</MenuItem>}
        {c.apps.length > 1 && <MenuSep />}
        <MenuItem icon="x" onClick={() => { setMenu(undefined); takeApp(c, m.id, m.name); }}>Take out of the collection</MenuItem>
      </Popover>}
    </li>
  );
}
