// "My buttons": the person's own pages on the deck and on a connected phone. A phone shows and presses them; they are made and changed
// where Remote runs inside Mini. The page of the app in front comes up by itself, until another one is picked.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, EmptyPanel, Icon, IconButton, LinkButton, MenuItem, MenuSep, Popover, useRovingGrid } from "@mini/kit";
import { AppGlyph, focusFree } from "../ui/bits";
import { lazyComponent } from "../ui/lazy";
import type { RemoteCtl } from "../ui/state";
import { useFilePick, type PickedFile } from "./share/pick";
import { ButtonGrid, type GridEdit } from "./ButtonGrid";
import { RunCard, UndoLine, answerWords, hasMore, headline } from "./RunCard";
import { MAX_BUTTONS, MAX_PAGES, addButton, addPage, copyButton, copyPage, moveButton, movePage, pageOf, removeButton, removePage, sendButton, type ButtonPage, type PageButton } from "./model";
import { starters, type Starter } from "./starters";
import type { Pages } from "./usePages";

const ButtonEditor = lazyComponent(() => import("./ButtonEditor").then((m) => m.ButtonEditor));
const PageDialog = lazyComponent(() => import("./PageDialog").then((m) => m.PageDialog));
const NewPageDialog = lazyComponent(() => import("./PageDialog").then((m) => m.NewPageDialog));

const SaveDialog = lazyComponent(() => import("./share/SaveDialog").then((m) => m.SaveDialog));
const OpenDialog = lazyComponent(() => import("./share/OpenDialog").then((m) => m.OpenDialog));

const KeysHelp = lazyComponent(() => import("./keys/KeysHelp").then((m) => m.KeysHelp));

const LATER_KEY = "mini.remote.pagesLater";
const readLater = () => { try { return globalThis.localStorage?.getItem(LATER_KEY) === "1"; } catch { return false; } };
const TABS_MAX = 5;
const MENU_WIDTH = 230;

type Menu = { at: { x: number; y: number }; button?: PageButton; what: "page" | "button" | "tabs" | "send" };
type Asking = { kind: "button"; button: PageButton | null } | { kind: "page" } | { kind: "new" } | { kind: "save" } | { kind: "keys" } | { kind: "open"; file: PickedFile } | null;

/** Where the keyboard goes once what was pressed has gone, and what is said then. */
type GoTo = (selector: string, said?: string) => void;
const FIRST_BUTTON = ".pg-grid [data-grid-focus]";
const buttonOn = (id: string) => `[data-flip-key="${id}"] [data-grid-focus]`;

/** A ready page as a card: its name, what it is for, and the first buttons on it. */
export function StarterCard({ s, onPick }: { s: Starter; onPick: () => void }) {
  return (
    <button type="button" class="pg-starter" onClick={onPick}>
      <span class="pg-starter-tiles" aria-hidden="true">{s.page.buttons.slice(0, 4).map((b) => <span key={b.id} class="pg-mini pg-hue" data-tone={b.tone}><Icon name={b.icon} size={14} /></span>)}</span>
      <strong>{s.page.name}</strong>
      <span class="muted">{s.says}</span>
    </button>
  );
}

function useStarters(ctl: RemoteCtl, pages: Pages): Starter[] {
  // Made once for a list of apps: each has ids of its own, and a card must not be another one at every drawing.
  const key = JSON.stringify([ctl.target.app?.id, pages.doc.pages.map((p) => [p.name, p.appId]), ctl.snapshot.apps.map((a) => [a.id, a.actions.length])]);
  const kept = useRef<{ key: string; list: Starter[] } | null>(null);
  if (kept.current?.key !== key) kept.current = { key, list: starters(ctl.snapshot, ctl.target.app, pages.doc) };
  return kept.current.list;
}

function FirstPage({ ctl, pages, onEmpty, onFile, goTo }: { ctl: RemoteCtl; pages: Pages; onEmpty: () => void; onFile: () => void; goTo: GoTo }) {
  const [later, setLater] = useState(readLater);
  const list = useStarters(ctl, pages);
  const put = (on: boolean) => { goTo(on ? ".pg-later" : ".pg-starter"); setLater(on); try { globalThis.localStorage?.setItem(LATER_KEY, on ? "1" : "0"); } catch { /* blocked */ } };
  if (later) return <button type="button" class="tb-btn sm pg-later" onClick={() => put(false)}><Icon name="plus" size={12} />Make a page of buttons</button>;
  return (
    <section class="deck-sec pg" aria-labelledby="pages-h">
      <header class="sec-head"><Icon name="dock" size={14} /><h2 id="pages-h">My buttons</h2><span class="sec-right"><button type="button" class="tb-btn sm" onClick={() => put(true)}>Not now</button></span></header>
      <p class="pg-lead">Put what you do most on a page of your own. One button can do several things, in any app.</p>
      <div class="pg-starters">
        {list.map((s) => <StarterCard key={s.id} s={s} onPick={() => void pages.change(addPage(s.page)).then((ok) => { if (!ok) return; goTo(FIRST_BUTTON, `The page “${s.page.name}” is ready.`); pages.pick(s.page.id); })} />)}
        <button type="button" class="pg-starter pg-blank" onClick={onEmpty}>
          <span class="pg-starter-tiles" aria-hidden="true"><span class="pg-mini"><Icon name="plus" size={14} /></span></span>
          <strong>Empty page</strong><span class="muted">Choose every button yourself.</span>
        </button>
      </div>
      <FromFile onPick={onFile} />
    </section>
  );
}

/** The quiet way in under the ready pages. */
export const FromFile = ({ onPick }: { onPick: () => void }) => <LinkButton tone="muted" icon="folder" class="pg-from-file" onClick={onPick}>Open from a file…</LinkButton>;

export function PagesSection({ ctl, pages, phone = false, onNeeds }: { ctl: RemoteCtl; pages: Pages; phone?: boolean; onNeeds?: () => void }) {
  const { doc, page, editing, canEdit, runs } = pages;
  const [menu, setMenu] = useState<Menu | null>(null);
  const [asking, setAsking] = useState<Asking>(null);
  const [over, setOver] = useState<string | null>(null);
  const box = useRef<HTMLElement>(null);
  useEffect(() => { pages.watch(true); return () => { pages.watch(false); pages.setEditing(false); }; }, []);
  const [said, setSaid] = useState(""), [, draw] = useState(0);
  // What was pressed may go with its press (a menu's opener, Undo, Edit, a ready page): the keyboard goes on from what came of it.
  const goes = useRef<{ to: string; until: number } | null>(null);
  const goTo: GoTo = (to, words = "") => { goes.current = { to, until: Date.now() + 2000 }; setSaid(words); draw((n) => n + 1); };
  useLayoutEffect(() => {
    const g = goes.current, el = g && document.querySelector<HTMLElement>(g.to);
    if (g && (el || Date.now() > g.until)) goes.current = null;
    if (g && el && Date.now() <= g.until) el.focus({ preventScroll: true });
  });
  const list = doc.pages;

  /** An empty page of its own, open to be filled. */
  const blank = () => {
    const names = list.map((p) => p.name);
    let name = "My page";
    for (let n = 2; names.includes(name); n++) name = `My page ${n}`;
    const p = pageOf(name);
    void pages.change(addPage(p)).then((ok) => { if (!ok) return; pages.pick(p.id); pages.setEditing(true); pages.pick(p.id); setAsking({ kind: "button", button: null }); });
  };

  const takeBack = () => { const u = pages.undo; if (u) goTo(u.id ? buttonOn(u.id) : FIRST_BUTTON, u.backSaid); pages.takeBack(); };
  // Always there, first page or not, so what is put in it is read.
  const told = <p key="told" class="sr-only" role="status">{pages.undo ? `${pages.undo.said} Undo is below the buttons.` : said}</p>;

  const chooser = useFilePick((file) => setAsking({ kind: "open", file }));
  const shutFile = () => {
    setAsking(null);
    // The menu row or the card that led here is gone: the keyboard goes on from the page that is on show.
    setTimeout(() => { if (focusFree()) document.querySelector<HTMLElement>('.pg-tab[aria-selected="true"], .pg-tools .mini-ib, .pg-from-file')?.focus(); }, 0);
  };
  const files = canEdit && <>{chooser.input}{asking?.kind === "open" && <OpenDialog key={asking.file.n} ctl={ctl} pages={pages} file={asking.file} onAnother={chooser.pick} onClose={shutFile} />}</>;

  if (!pages.ready) return null;
  if (!page) {
    if (!canEdit) return phone ? <EmptyPanel size="compact" icon="dock" title="No pages of buttons yet" body="Make one in Remote on your computer, and it shows here." /> : null;
    return <><FirstPage ctl={ctl} pages={pages} onEmpty={blank} onFile={chooser.pick} goTo={goTo} />{files}{told}{pages.undo && <UndoLine said={pages.undo.said} onUndo={takeBack} />}</>;
  }

  const online = !phone || (ctl.conn === "live" && ctl.snapshot.hostOnline !== false);
  const at = list.findIndex((p) => p.id === page.id);
  const openMenu = (what: Menu["what"], el: HTMLElement, button?: PageButton) => { const r = el.getBoundingClientRect(); setMenu({ what, button, at: { x: Math.max(8, r.right - MENU_WIDTH), y: r.bottom + 4 } }); };
  const shut = () => setMenu(null);
  const drop = (b: PageButton) => {
    const i = page.buttons.findIndex((x) => x.id === b.id);
    const beside = page.buttons[i + 1] ?? page.buttons[i - 1];
    runs.close(b.id);
    goTo(beside ? buttonOn(beside.id) : ".pg-body button");
    void pages.change(removeButton(page.id, b.id), { said: `“${b.label}” was deleted.`, back: addButton(page.id, b, i), page: page.id, id: b.id, backSaid: `“${b.label}” is back.` });
  };
  const send = (b: PageButton, to: string) => {
    const i = page.buttons.findIndex((x) => x.id === b.id), name = list.find((p) => p.id === to)?.name ?? "", beside = page.buttons[i + 1] ?? page.buttons[i - 1];
    goTo(beside ? buttonOn(beside.id) : ".pg-body button");
    void pages.change(sendButton(page.id, b.id, to), { said: `“${b.label}” is now on ${name}.`, back: (d) => addButton(page.id, b, i)(removeButton(to, b.id)(d)), page: page.id, id: b.id, backSaid: `“${b.label}” is back on ${page.name}.` });
  };
  const edit: GridEdit | undefined = editing ? {
    open: (b) => setAsking({ kind: "button", button: b }),
    menu: (b, el) => openMenu("button", el, b),
    move: (b, to) => void pages.change(moveButton(page.id, b.id, to)),
    remove: drop, over: setOver, send,
  } : undefined;
  const dropPage = () => {
    pages.setEditing(false);
    if (one) goTo(".pg-starter, .pg-later");
    void pages.change(removePage(page.id), { said: `The page “${page.name}” was deleted.`, back: addPage(page, at), page: page.id, backSaid: `The page “${page.name}” is back.` });
  };
  const listed = runs.all.filter(hasMore);
  const speaking = runs.all[0];
  const one = list.length === 1;
  const arrange = (on: boolean) => { goTo(".pg-arrange"); pages.setEditing(on); };

  return (<>
    <section ref={box} class={`deck-sec pg${phone ? " on-phone" : ""}`} aria-labelledby="pages-h" data-mini-region="pages" data-mini-region-label="My buttons">
      <header class="sec-head">
        <Icon name={one ? page.icon : "dock"} size={14} /><h2 id="pages-h">{one ? page.name : "My buttons"}</h2>
        {canEdit && (
          <span class="sec-right pg-tools">
            {editing && <button type="button" class="tb-btn sm" aria-label="Add a button" disabled={page.buttons.length >= MAX_BUTTONS} onClick={() => setAsking({ kind: "button", button: null })}><Icon name="plus" size={12} />Add<span class="pg-wide"> a button</span></button>}
            {editing ? <Button kind="primary" size="sm" class="pg-arrange" describedBy="pages-how" onClick={() => arrange(false)}>Done</Button>
              : <button type="button" class="tb-btn sm pg-arrange" onClick={() => arrange(true)}><Icon name="edit" size={12} />Edit</button>}
            <IconButton icon="more" label="More for my buttons" haspopup="menu" expanded={menu?.what === "page"} onClick={(e) => openMenu("page", e.currentTarget as HTMLElement)} />
          </span>
        )}
      </header>
      {!one && <PageTabs ctl={ctl} pages={pages} page={page} over={over} onMore={(el) => openMenu("tabs", el)} />}
      <div class="pg-body" role={one ? undefined : "tabpanel"} id="pages-panel" aria-label={one ? undefined : page.name}>
        {editing && page.buttons.length > 0 && <p class="pg-lead" id="pages-how">Press a button to change it. Drag to arrange, or hold Alt and press an arrow key{one ? "" : ". Drop one on a page's name to move it there"}.</p>}
        {!online && <p class="pg-lead" role="status">Your buttons work again when this phone reaches your computer.</p>}
        {page.buttons.length > 0
          ? <ButtonGrid ctl={ctl} page={page} of={runs.of} onPress={(b) => runs.press(b)} edit={edit} disabled={!online} />
          : <EmptyPanel size="compact" icon={null} title="No buttons on this page yet." body={canEdit ? undefined : "Add some in Remote on your computer."} action={canEdit ? { label: "Add a button", onClick: () => { pages.setEditing(true); setAsking({ kind: "button", button: null }); } } : undefined} />}
      </div>
      {listed.map((r) => <RunCard key={r.button.id} run={r} runs={runs} onNeeds={onNeeds} />)}
      <p class="sr-only" role="status">{speaking ? `${speaking.button.label}: ${headline(speaking)}. ${speaking.say ?? answerWords(speaking)}` : ""}</p>
      {pages.undo && <UndoLine said={pages.undo.said} onUndo={takeBack} />}

      {menu && (
        <Popover role="menu" width={MENU_WIDTH} x={menu.at.x} y={menu.at.y} onClose={shut} label={menu.what === "button" ? `More for ${menu.button!.label}` : menu.what === "tabs" ? "More pages" : menu.what === "send" ? "Move to a page" : "More for my buttons"}>
          {menu.what === "tabs" && list.filter((p) => !shownTabs(list, page).includes(p)).map((p) => <MenuItem key={p.id} icon={p.icon} onClick={() => { shut(); pages.pick(p.id); }}>{p.name}</MenuItem>)}
          {menu.what === "send" && list.filter((p) => p.id !== page.id).map((p) => <MenuItem key={p.id} icon={p.icon} disabled={p.buttons.length >= MAX_BUTTONS} onClick={() => { shut(); send(menu.button!, p.id); }}>{p.name}</MenuItem>)}
          {menu.what === "button" && <ButtonRows b={menu.button!} page={page} pages={pages} shut={shut} onEdit={(b) => setAsking({ kind: "button", button: b })} onSend={() => setMenu({ ...menu, what: "send" })} onDelete={drop} onSay={setSaid} />}
          {menu.what === "page" && (
            <>
              <MenuItem icon="plus" disabled={list.length >= MAX_PAGES} onClick={() => { shut(); setAsking({ kind: "new" }); }}>New page…</MenuItem>
              <MenuItem icon="sliders" onClick={() => { shut(); setAsking({ kind: "page" }); }}>Name, look and app…</MenuItem>
              <MenuItem icon="copy" disabled={list.length >= MAX_PAGES} onClick={() => { shut(); const p = copyPage(page, list.map((x) => x.name)); void pages.change(addPage(p, at + 1)).then((ok) => { if (ok) pages.pick(p.id); }); }}>Duplicate page</MenuItem>
              {at > 0 && <MenuItem icon="left" onClick={() => { shut(); setSaid(`${page.name} is now page ${at} of ${list.length}.`); void pages.change(movePage(page.id, at - 1)); }}>Move page to the left</MenuItem>}
              {at < list.length - 1 && <MenuItem icon="right" onClick={() => { shut(); setSaid(`${page.name} is now page ${at + 2} of ${list.length}.`); void pages.change(movePage(page.id, at + 1)); }}>Move page to the right</MenuItem>}
              <MenuSep />
              <MenuItem icon="keyboard" onClick={() => { shut(); setAsking({ kind: "keys" }); }}>Run from the keyboard…</MenuItem>
              <MenuSep />
              <MenuItem icon="download" onClick={() => { shut(); setAsking({ kind: "save" }); }}>Save to a file…</MenuItem>
              <MenuItem icon="folder" onClick={() => { shut(); chooser.pick(); }}>Open from a file…</MenuItem>
              <MenuSep />
              <MenuItem icon="trash" danger onClick={() => { shut(); dropPage(); }}>Delete page</MenuItem>
            </>
          )}
        </Popover>
      )}
      {asking?.kind === "button" && <ButtonEditor ctl={ctl} pages={pages} page={page} button={asking.button} onClose={() => setAsking(null)} onDelete={drop} />}
      {asking?.kind === "page" && <PageDialog ctl={ctl} pages={pages} page={page} onClose={() => setAsking(null)} />}
      {asking?.kind === "new" && <NewPageDialog ctl={ctl} pages={pages} onBlank={() => { setAsking(null); blank(); }} onFile={chooser.pick} onClose={() => setAsking(null)} />}
      {asking?.kind === "save" && <SaveDialog ctl={ctl} page={page} all={list} onClose={shutFile} />}
      {asking?.kind === "keys" && <KeysHelp example={page.buttons[0]?.label} onClose={() => setAsking(null)} />}
      {files}
    </section>
    {told}
  </>);
}

function ButtonRows({ b, page, pages, shut, onEdit, onSend, onDelete, onSay }: { b: PageButton; page: ButtonPage; pages: Pages; shut: () => void; onEdit: (b: PageButton) => void; onSend: () => void; onDelete: (b: PageButton) => void; onSay: (said: string) => void }) {
  const i = page.buttons.findIndex((x) => x.id === b.id), last = page.buttons.length - 1;
  return (
    <>
      <MenuItem icon="edit" onClick={() => { shut(); onEdit(b); }}>Change…</MenuItem>
      <MenuItem icon="copy" disabled={page.buttons.length >= MAX_BUTTONS} onClick={() => { shut(); onSay(`“${b.label}” was duplicated.`); void pages.change(addButton(page.id, copyButton(b), i + 1)); }}>Duplicate</MenuItem>
      {i > 0 && <MenuItem icon="left" shortcut="⌥←" onClick={() => { shut(); onSay(`${b.label} is now ${i} of ${last + 1}.`); void pages.change(moveButton(page.id, b.id, i - 1)); }}>Move earlier</MenuItem>}
      {i < last && <MenuItem icon="right" shortcut="⌥→" onClick={() => { shut(); onSay(`${b.label} is now ${i + 2} of ${last + 1}.`); void pages.change(moveButton(page.id, b.id, i + 1)); }}>Move later</MenuItem>}
      {pages.doc.pages.length > 1 && <MenuItem icon="move" onClick={onSend}>Move to another page…</MenuItem>}
      <MenuSep />
      <MenuItem icon="trash" danger onClick={() => { shut(); onDelete(b); }}>Delete</MenuItem>
    </>
  );
}

/** The first five, with the one on show always among them. */
export function shownTabs(list: readonly ButtonPage[], page: ButtonPage): ButtonPage[] {
  if (list.length <= TABS_MAX) return [...list];
  const first = list.slice(0, TABS_MAX - 1);
  return first.includes(page) ? list.slice(0, TABS_MAX) : [...first, page];
}

function PageTabs({ ctl, pages, page, over, onMore }: { ctl: RemoteCtl; pages: Pages; page: ButtonPage; over: string | null; onMore: (el: HTMLElement) => void }) {
  const list = pages.doc.pages, shown = shownTabs(list, page);
  const grid = useRovingGrid<HTMLDivElement>(shown.length, { cell: '[role="tab"]' });
  const row = grid.props.ref;
  useLayoutEffect(() => { row.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.scrollIntoView?.({ block: "nearest", inline: "nearest" }); }, [page.id]);
  return (
    <div class="pg-tabs-row">
      <div class="pg-tabs" role="tablist" aria-label="Pages" {...grid.props}>
        {shown.map((p, i) => {
          const app = p.appId ? ctl.snapshot.apps.find((a) => a.id === p.appId) : undefined, on = p.id === page.id;
          return (
            <button key={p.id} type="button" role="tab" aria-selected={on} aria-controls="pages-panel" tabIndex={grid.tabIndex(i)} class="pg-tab pg-hue" data-tone={p.tone} data-page-drop={p.id} data-over={over === p.id ? "" : undefined}
              title={p.appName ? `Comes up when ${p.appName} is in front` : undefined} onClick={() => { ctl.haptic(); pages.pick(p.id); }}>
              {app ? <AppGlyph app={app} size={14} via={ctl.via} /> : <Icon name={p.icon} size={14} />}<span>{p.name}</span>
            </button>
          );
        })}
      </div>
      {shown.length < list.length && <button type="button" class="tb-btn sm" aria-haspopup="menu" onClick={(e) => onMore(e.currentTarget)}>{list.length - shown.length} more<Icon name="down" size={12} /></button>}
    </div>
  );
}
