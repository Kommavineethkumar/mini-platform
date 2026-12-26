// "Compare pages" (Labs, `labsComparePages`; docs/design/compare-pages.md), one of the Browser's own pages: `mini://compare` is where
// the person ticks the tabs, `mini://compare/<id>` is the table. A column per page, a row per fact, what differs first; a press on a
// value goes to its tab and lights the place that says it. Everything a page said is drawn as text.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { ComponentChildren, JSX } from "preact";
import { Button, Checkbox, Dialog, Empty, Field, Icon, IconButton, MenuItem, MenuSep, PageHead, ago } from "@mini/kit";
import {
  MAX_OWN_ROWS, MAX_PAGES, MAX_ROW_NAME, MAX_NOTE, MIN_PAGES, NOT_STATED, addOwnRow, alikeTabs, asCells, asMarkdown, asTabbed, comparisonIn, comparisonTitle, compareUrl, hideRow, kindWord, moveRow, obviousPicks, setOwnCell, sheetOf, showRows, withoutPage,
  type Alike, type Cell, type ComparePage, type Comparison, type Row,
} from "../core/compare";
import type { Tab } from "../core/types";
import { hostOf } from "../core/url";
import { compareOn, comparePick, nameCompareTab } from "../compareOpen";
import {
  addPages, compareLoaded, comparableTabs, comparisons, edit, followComparison, goToValue, lookAtTabs, makeComparison, pageStates, pickValue, readAgain, readAllAgain, removeComparison, saveToNotes, tabFor, tabKinds, watchComparisons,
} from "../comparePages";
import { quietToast } from "../live";
import { mini } from "../mini";
import { bare, openInTables } from "../openInTables";
import { navigate } from "../pages";
import { tabs, uid } from "../state";
import { copyAndToast, openToolTab } from "../tabActions";
import { Popup, SiteTile, anchorBelow, titleOf } from "./common";
import { focusFell } from "./focusFell";
import "./ComparePages.css";

const fail = (e: unknown) => quietToast((e as Error).message || "That didn't work.");

export function ComparePages({ tab }: { tab: Tab }) {
  const on = compareOn.value;
  const had = useRef<string | undefined>();
  useEffect(() => (on ? watchComparisons() : undefined), [on]);
  if (!on) {
    return (
      <Inside><Empty icon="columns" level={1} title="Comparing pages is off" sub="Turn on “Compare pages” in Settings › Advanced › Labs to use it. What you compared before is still here."
        action={<Button onClick={() => mini.ui.openView({ app: "core", view: "settings", params: { section: "labs", row: "lab-comparepages" } })}>Open Labs</Button>} /></Inside>
    );
  }
  if (!compareLoaded.value) return <Inside><span role="status" class="muted">Opening…</span></Inside>;
  const id = comparisonIn(tab.url), c = id ? comparisons.value.items.find((x) => x.id === id) : undefined;
  if (id && !c) {
    return <Inside><Gone had={had.current === id} onOther={() => void navigate(tab.id, compareUrl("").slice(0, -1)).catch(fail)} /></Inside>;
  }
  had.current = c?.id;
  return c ? <Table key={c.id} c={c} tabId={tab.id} /> : <Start tabId={tab.id} />;
}
type Place = () => HTMLElement | null | undefined;
/** `onceGone(to)`: where the keyboard goes once the control it is on now has been removed. Left alone when it is elsewhere by then. */
function useOnceGone(): (to: Place) => void {
  const wait = useRef<{ from: Element | null; to: Place } | null>(null);
  useLayoutEffect(() => {
    const w = wait.current;
    if (!w || w.from?.isConnected) return;
    wait.current = null;
    if (focusFell()) w.to()?.focus({ preventScroll: true });
  });
  return (to) => { wait.current = { from: document.activeElement, to }; };
}
/** `had`: it was on screen until now, so the keyboard was in it. */
function Gone({ had, onOther }: { had: boolean; onOther(): void }) {
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { if (had && focusFell()) box.current?.querySelector("button")?.focus({ preventScroll: true }); }, []);
  return <div ref={box} style={{ display: "contents" }}><Empty icon="columns" level={1} title="This comparison is gone" sub="It was deleted, or cleared with your browsing data." action={<Button kind="primary" onClick={onOther}>Compare other pages</Button>} /></div>;
}
const Inside = ({ children }: { children: ComponentChildren }) => <div class="int"><div class="int-in">{children}</div></div>;

// ---------------------------------------------------------------- ticking the tabs

/** The open tabs in groups that look alike, to tick. `max`: how many more a table has room for. */
function TabPicker({ picked, onPick, max, without = [] }: { picked: readonly string[]; onPick(ids: string[]): void; max: number; without?: readonly string[] }) {
  const list = comparableTabs().filter((t) => !without.includes(t.id)), kinds = tabKinds.value;
  const groups = alikeTabs(list.map((t) => ({ id: t.id, url: t.url, kind: kinds[t.id] })));
  const many = (g: Alike): string => (g.kind ? kindWord(g.kind) : g.host ? g.host : groups.length > 1 ? "Other tabs" : "Open tabs");
  return <>
    {groups.map((g) => (
      <fieldset key={`${g.kind ?? ""}${g.host ?? ""}`}>
        <legend>{many(g)}</legend>
        {g.ids.map((id) => {
          const t = list.find((x) => x.id === id), on = picked.includes(id);
          return t && <Checkbox key={id} checked={on} disabled={!on && picked.length >= max} onChange={(to) => onPick(to ? [...picked, id] : picked.filter((x) => x !== id))}
            label={<span class="cmp-opt"><SiteTile url={t.url} title={t.title} /><span>{titleOf(t)}</span></span>} sub={g.host ? undefined : hostOf(t.url)} />;
        })}
      </fieldset>
    ))}
  </>;
}

function Start({ tabId }: { tabId: string }) {
  const [from] = useState(() => { const p = comparePick.peek(); comparePick.value = null; return p; });
  const list = comparableTabs(), kinds = tabKinds.value;
  const [ticked, setTicked] = useState<string[] | null>(() => (from?.ids.length ? from.ids.slice(0, MAX_PAGES) : null));
  const [looked, setLooked] = useState(false), [busy, setBusy] = useState(false);
  useEffect(() => { let live = true; void lookAtTabs().finally(() => { if (live) setLooked(true); }); return () => { live = false; }; }, []);
  // The likely ones are ticked once the open pages have been looked at, unless the person ticked something first.
  const guess = useMemo(() => (looked ? obviousPicks(alikeTabs(list.map((t) => ({ id: t.id, url: t.url, kind: kinds[t.id] }))), from?.from) : from?.from ? [from.from] : []), [looked, list.length]);
  const picked = (ticked ?? guess).filter((id) => list.some((t) => t.id === id)), n = picked.length;
  const go = async () => {
    setBusy(true);
    try {
      const id = await makeComparison(picked);
      if (id) { await navigate(tabId, compareUrl(id)); } else mini.ui.toastError("Couldn't keep this comparison. Try again in a moment.");
    } catch (e) { fail(e); } finally { setBusy(false); }
  };
  const kept = comparisons.value.items;
  const heading = useRef<HTMLSpanElement>(null), earlier = useRef<HTMLUListElement>(null);
  const onceGone = useOnceGone();
  const drop = (id: string, i: number) => {
    onceGone(() => { const left = earlier.current?.querySelectorAll<HTMLElement>("[data-drop-kept] button"); return left?.[Math.min(i, left.length - 1)] ?? heading.current; });
    void removeComparison(id);
  };
  return (
    <Inside>
      <PageHead icon="columns" title={<span ref={heading} tabIndex={-1}>Compare pages</span>} sub={`Tick ${MIN_PAGES} to ${MAX_PAGES} open tabs to see what they say side by side. Mini reads them on this device.`} />
      {list.length < MIN_PAGES
        ? <Empty icon="columns" title="Open two pages first" sub="Open the pages you want to compare in tabs, then come back here." />
        : <div class="cmp-pick">
            <TabPicker picked={picked} onPick={setTicked} max={MAX_PAGES} />
            <div class="cmp-go">
              <Button kind="primary" disabled={n < MIN_PAGES || busy} busy={busy} onClick={() => void go()}>{n < MIN_PAGES ? "Compare pages" : `Compare ${n} pages`}</Button>
              <span role="status">{n >= MAX_PAGES ? `Up to ${MAX_PAGES} pages fit in one table.` : n === 1 ? "Tick one more." : ""}</span>
            </div>
          </div>}
      {kept.length > 0 && <>
        <div class="sec-title">Earlier comparisons</div>
        <ul ref={earlier} class="cmp-kept">
          {kept.map((c, i) => (
            <li key={c.id}>
              <button type="button" class="cmp-press" onClick={() => void navigate(tabId, compareUrl(c.id)).catch(fail)}>
                {c.pages.map((p) => p.name).join(", ")}<span class="cmp-sub">{comparisonTitle(c.pages).replace(/^Compare /, "").replace(/^pages$/, "1 page")} · {ago(c.used)}</span>
              </button>
              <span data-drop-kept="" style={{ display: "contents" }}><IconButton icon="trash" label={`Delete the comparison of ${c.pages.map((p) => p.name).join(", ")}`.slice(0, 200)} onClick={() => drop(c.id, i)} /></span>
            </li>
          ))}
        </ul>
      </>}
    </Inside>
  );
}

// ---------------------------------------------------------------- the table

type MenuFor = { kind: "all" } | { kind: "page"; page: ComparePage } | { kind: "row"; row: Row; at: number };
interface At { x: number; y: number; opener: HTMLElement }
const FOLDS = "browser.compare.folds";

/** The stops of the table's body: one Tab stop, and the arrows move between them. */
function step(e: KeyboardEvent & { currentTarget: HTMLElement }): void {
  const at = (e.target as HTMLElement).closest<HTMLElement>("[data-stop]");
  if (!at || e.altKey || e.ctrlKey || e.metaKey || !["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"].includes(e.key)) return;
  const row = at.closest("tr"), col = (el: Element) => (el.closest("td,th") as HTMLTableCellElement).cellIndex;
  if (!row) return;
  const stops = (r: Element) => [...r.querySelectorAll<HTMLElement>("[data-stop]")];
  let to: HTMLElement | undefined;
  if (e.key === "ArrowUp" || e.key === "ArrowDown") {
    const rows = [...e.currentTarget.querySelectorAll("tbody tr")].filter((r) => stops(r).length), next = rows[rows.indexOf(row) + (e.key === "ArrowUp" ? -1 : 1)];
    // The nearest place in the next row: a value a page doesn't state is nothing to press.
    to = next && stops(next).sort((a, b) => Math.abs(col(a) - col(at)) - Math.abs(col(b) - col(at)))[0];
  } else {
    const mine = stops(row), i = mine.indexOf(at);
    to = e.key === "Home" ? mine[0] : e.key === "End" ? mine[mine.length - 1] : mine[i + (e.key === "ArrowLeft" ? -1 : 1)];
  }
  e.preventDefault();
  if (to) focusStop(e.currentTarget, to);
}
function focusStop(table: HTMLElement, to: HTMLElement): void {
  for (const el of table.querySelectorAll<HTMLElement>("tbody [data-stop]")) el.tabIndex = -1;
  to.tabIndex = 0;
  to.focus();
}

function Table({ c, tabId }: { c: Comparison; tabId: string }) {
  const [menu, setMenu] = useState<(MenuFor & At) | null>(null), [asking, setAsking] = useState<"row" | "page" | null>(null);
  const [editing, setEditing] = useState<string | null>(null), [held, setHeld] = useState<string | null>(null), [over, setOver] = useState<string | null>(null);
  const [open, setOpen] = useState<Record<string, boolean>>(() => { try { return JSON.parse(localStorage.getItem(FOLDS) ?? "{}") as Record<string, boolean>; } catch { return {}; } });
  const sheet = useMemo(() => sheetOf(c), [c]), table = useRef<HTMLTableElement>(null), title = comparisonTitle(c.pages);
  useEffect(() => followComparison(c.id), [c.id]);
  useEffect(() => { void nameCompareTab(tabId, title).catch(() => {}); }, [title]);
  // One Tab stop into the body, kept where the person was.
  useLayoutEffect(() => {
    const all = [...(table.current?.querySelectorAll<HTMLElement>("tbody [data-stop]") ?? [])], now = all.find((el) => el.tabIndex === 0) ?? all[0];
    for (const el of all) el.tabIndex = el === now ? 0 : -1;
  });
  const shown = sheet.main.map((r) => r.key), change = (fn: (x: Comparison) => Comparison | null) => void edit(c.id, fn);
  const onceGone = useOnceGone();
  const openMenu = (m: MenuFor, el: HTMLElement) => setMenu({ ...m, ...anchorBelow(el, 230), opener: el });
  const closeMenu = () => { const el = menu?.opener; setMenu(null); if (el?.isConnected) el.focus({ preventScroll: true }); };
  const run = (fn: () => unknown) => () => { closeMenu(); fn(); };
  /** Move a row and keep the keyboard on it. */
  const move = (key: string, to: number) => { void edit(c.id, (x) => moveRow(x, shown, key, to)).then(() => requestAnimationFrame(() => { const el = table.current?.querySelector<HTMLElement>(`tr[data-row="${CSS.escape(key)}"] .cmp-more [data-stop]`); if (el && table.current) focusStop(table.current, el); })); };
  /** Take a row or a page out, and give the keyboard to the options button that stands in its place now. */
  const takeOut = (el: HTMLElement | undefined, fn: (x: Comparison) => Comparison | null) => {
    const which = el?.closest("thead") ? "thead .mini-ib" : ".cmp-more [data-stop]";
    const buttons = () => [...(table.current?.querySelectorAll<HTMLElement>(which) ?? [])], at = el ? buttons().indexOf(el) : -1;
    onceGone(() => {
      const left = buttons(), next = left[Math.min(Math.max(at, 0), left.length - 1)];
      if (next?.matches("[data-stop]") && table.current) focusStop(table.current, next);
      return next;
    });
    change(fn);
  };
  const fold = (k: string) => { const next = { ...open, [k]: !open[k] }; setOpen(next); try { localStorage.setItem(FOLDS, JSON.stringify(next)); } catch { /* it is only less remembered */ } };

  const openTable = async () => { const failed = await openInTables({ name: title, cut: { rows: false, cols: false, cells: false } }, { header: true, ...asCells(c, bare) }); if (failed) quietToast(failed); };

  const cellBody = (r: Row, x: Cell, p: ComparePage): JSX.Element => {
    if (r.own) {
      const k = `${r.own.id}/${p.id}`, row = r.own;
      if (editing === k) return <NoteEditor label={`${r.label}, ${p.name}`} value={x.own?.note ?? ""} onClose={(back) => { setEditing(null); if (back) requestAnimationFrame(() => { const el = table.current?.querySelector<HTMLElement>(`[data-cell="${CSS.escape(k)}"]`); if (el && table.current) focusStop(table.current, el); }); }}
        onSave={(note) => change((n) => setOwnCell(n, row.id, p.id, note ? { note } : null))} onPick={() => { setEditing(null); void pickValue(c.id, row.id, p.id).catch(fail); }} />;
      if (x.own?.find) {
        return <>
          <button type="button" class="cmp-press" data-stop="" title="Show it on the page" onClick={() => void goToValue(c.id, p.id, r.key).catch(fail)}>{x.text}<Was x={x} /></button>
          <button type="button" class="cmp-press cmp-again" data-stop="" data-cell={k} aria-label={`Change ${r.label} for ${p.name}`} onClick={() => setEditing(k)}>Change</button>
        </>;
      }
      return <button type="button" class="cmp-press" data-stop="" data-cell={k} aria-label={x.text ? `${x.text}. Change your note` : `Add a note for ${p.name}`} onClick={() => setEditing(k)}>{x.text || <span class="muted">Add a note</span>}</button>;
    }
    if (!x.stated) return <span class="cmp-none">{NOT_STATED}<Was x={x} /></span>;
    return (
      <button type="button" class="cmp-press" data-stop="" title={x.data ? "The page says this in its data for search engines" : "Show it on the page"} onClick={() => void goToValue(c.id, p.id, r.key).catch(fail)}>
        {x.text}{x.mark && <span class="cmp-small">{x.mark}</span>}<Was x={x} />{x.note && <span class="cmp-small">{x.note}</span>}
      </button>
    );
  };
  const rowOf = (r: Row, i: number, movable: boolean) => (
    <tr key={r.key} data-row={r.key} data-held={held === r.key ? "" : undefined} data-drop={over === r.key && held !== r.key ? "" : undefined}
      onDragOver={(e) => { if (held && movable) { e.preventDefault(); e.stopPropagation(); if (over !== r.key) setOver(r.key); } }}
      onDrop={(e) => { if (!held || !movable) return; e.preventDefault(); e.stopPropagation(); const from = shown.indexOf(held); if (held !== r.key) move(held, from >= 0 && from < i ? i - 1 : i); setHeld(null); setOver(null); }}>
      <th scope="row" class="cmp-l" draggable onDragStart={(e) => { e.dataTransfer?.setData("text/plain", r.label); if (e.dataTransfer) e.dataTransfer.effectAllowed = "move"; setHeld(r.key); }} onDragEnd={() => { setHeld(null); setOver(null); }}>
        <div class="cmp-row">
          <span>{r.label}{r.own && <span class="cmp-small">Your row</span>}</span>
          <span class="cmp-more">
            <button type="button" class="ib mini-ib" data-stop="" aria-label={`Row options for ${r.label}`} title="Row options" aria-haspopup="menu"
              onKeyDown={(e) => { if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) { e.preventDefault(); e.stopPropagation(); move(r.key, movable ? Math.max(0, i + (e.key === "ArrowUp" ? -1 : 1)) : shown.length); } }}
              onClick={(e) => openMenu({ kind: "row", row: r, at: movable ? i : -1 }, e.currentTarget)}><Icon name="more" size={14} /></button>
          </span>
        </div>
      </th>
      {c.pages.map((p, n) => { const x = r.cells[n]; return <td key={p.id} class="cmp-c">{x && cellBody(r, x, p)}</td>; })}
    </tr>
  );
  const folded = (k: string, label: string, rows: readonly Row[], start = false) => {
    const isOpen = open[k] ?? start;
    return rows.length > 0 && (
      <tbody>
        <tr><th scope="rowgroup" colSpan={c.pages.length + 1} class="cmp-l cmp-foldrow"><button type="button" class="cmp-press cmp-fold" data-stop="" aria-expanded={isOpen} onClick={() => fold(k)}><Icon name={isOpen ? "down" : "right"} size={12} />{label} ({rows.length})</button></th></tr>
        {isOpen && rows.map((r) => rowOf(r, -1, false))}
      </tbody>
    );
  };
  const facts = sheet.main.length + sheet.same.length + sheet.one.length, reading = c.pages.some((p) => pageStates.value[p.id] === "reading" && !p.readAt);

  return (
    <div class="cmp" data-testid="compare">
      <header class="cmp-head">
        <h1>{title}</h1>
        <div class="cmp-acts">
          {c.pages.length < MAX_PAGES && <Button size="sm" icon="plus" onClick={() => setAsking("page")}>Add a page</Button>}
          {c.own.length < MAX_OWN_ROWS && <Button size="sm" icon="plus" onClick={() => setAsking("row")}>Add a row</Button>}
          <Button size="sm" kind="primary" icon="note" disabled={!facts} onClick={() => saveToNotes(`Compared: ${c.pages.map((p) => p.name).join(", ")}`.slice(0, 280), asMarkdown(c))}>Save to Notes</Button>
          <IconButton icon="more" label="More" haspopup="menu" active={menu?.kind === "all"} onClick={(e) => openMenu({ kind: "all" }, e.currentTarget as HTMLElement)} />
        </div>
      </header>
      <p class="cmp-hint" role="status">{reading ? "Reading the pages…" : facts ? "Press a value to see it on its page." : "None of these pages states anything Mini can line up. Add a row to compare them in your own words."}</p>
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a box that scrolls has to be reachable with the keyboard */}
      <section class="cmp-box" aria-label={title} tabIndex={0}>
        {/* The arrows move between the buttons inside */}
        <table ref={table} class="cmp-t" onKeyDown={step}>
          <thead>
            <tr>
              <th scope="col" class="cmp-l"><span class="sr-only">What the pages say</span></th>
              {c.pages.map((p) => <th key={p.id} scope="col" class="cmp-c"><PageCell c={c} p={p} onMenu={(el) => openMenu({ kind: "page", page: p }, el)} /></th>)}
            </tr>
          </thead>
          <tbody>{sheet.main.map((r, i) => rowOf(r, i, true))}</tbody>
          {folded("same", "Same on all", sheet.same)}
          {folded("one", "Only on one page", sheet.one, !sheet.main.length)}
        </table>
      </section>

      {menu && (
        <Popup x={menu.x} y={menu.y} width={230} label={menu.kind === "row" ? menu.row.label : menu.kind === "page" ? menu.page.name : "More"} onClose={closeMenu}>
          {menu.kind === "all" && <>
            <MenuItem icon="refresh" onClick={run(() => void readAllAgain(c.id).catch(fail))}>Read the pages again</MenuItem>
            <MenuItem icon="copy" onClick={run(() => void copyAndToast(asTabbed(c), "Table copied", "Couldn't copy the table"))}>Copy for a spreadsheet</MenuItem>
            {facts > 0 && <MenuItem icon="grid" onClick={run(() => void openTable())}>Open in Tables</MenuItem>}
            <MenuItem icon="copy" onClick={run(() => void copyAndToast(asMarkdown(c), "Table copied", "Couldn't copy the table"))}>Copy as Markdown</MenuItem>
            {sheet.hidden > 0 && <MenuItem icon="eye" onClick={run(() => change(showRows))}>Show {sheet.hidden} removed {sheet.hidden === 1 ? "row" : "rows"}</MenuItem>}
            <MenuSep />
            <MenuItem icon="columns" onClick={run(() => void openToolTab("mini://compare").catch(fail))}>Compare other pages</MenuItem>
            <MenuItem icon="trash" danger onClick={run(() => void removeComparison(c.id))}>Delete this comparison</MenuItem>
          </>}
          {menu.kind === "page" && <>
            <MenuItem icon="globe" onClick={run(() => void goToValue(c.id, menu.page.id).catch(fail))}>Go to this page</MenuItem>
            {tabFor(menu.page) && <MenuItem icon="refresh" onClick={run(() => void readAgain(c.id, menu.page.id, true).catch(fail))}>Read it again</MenuItem>}
            <MenuSep />
            <MenuItem icon="trash" onClick={run(() => takeOut(menu.opener, (x) => withoutPage(x, menu.page.id)))}>Remove from the table</MenuItem>
          </>}
          {menu.kind === "row" && <>
            {menu.at !== 0 && <MenuItem icon="move" onClick={run(() => move(menu.row.key, 0))}>Move to the top</MenuItem>}
            {menu.at > 0 && <MenuItem icon="up" onClick={run(() => move(menu.row.key, menu.at - 1))}>Move up</MenuItem>}
            {menu.at >= 0 && menu.at < shown.length - 1 && <MenuItem icon="down" onClick={run(() => move(menu.row.key, menu.at + 1))}>Move down</MenuItem>}
            <MenuSep />
            <MenuItem icon="trash" danger={!!menu.row.own} onClick={run(() => takeOut(menu.opener, (x) => hideRow(x, menu.row.key)))}>{menu.row.own ? "Delete this row and its notes" : "Remove row"}</MenuItem>
          </>}
        </Popup>
      )}
      {asking === "row" && <RowDialog onClose={() => setAsking(null)} onAdd={(name) => {
        const id = uid("row");
        setAsking(null);
        void edit(c.id, (x) => addOwnRow(x, id, name)).then((ok) => { const first = c.pages[0]; if (ok && first) setEditing(`${id}/${first.id}`); });
      }} />}
      {asking === "page" && <PageDialog c={c} onClose={() => setAsking(null)} />}
    </div>
  );
}

const Was = ({ x }: { x: Cell }) => (x.was ? <span class="cmp-was">{x.stated ? "changed from " : "was "}{x.was}</span> : null);

function PageCell({ c, p, onMenu }: { c: Comparison; p: ComparePage; onMenu(el: HTMLElement): void }) {
  const s = pageStates.value[p.id], when = p.readAt ? ago(p.readAt) : "", fresh = /^just now$/i.test(when), read = when && `Read ${when.replace(/^J/, "j")}.`;
  void tabs.value.tabs;
  const says = s === "reading" ? "Reading…" : s === "asleep" ? (fresh ? read : `Asleep. ${read}`) : s === "closed" ? `Tab closed. ${read}` : s === "elsewhere" ? `Open in another view. ${read}` : s === "unread" ? `Mini couldn't read this page. ${read}`
    : p.readAt && !p.facts.length ? "This page states nothing Mini can compare." : "";
  return (
    <div class="cmp-page">
      <button type="button" class="cmp-press" title="Go to this page" onClick={() => void goToValue(c.id, p.id).catch(fail)}>
        <SiteTile url={p.url} title={p.name} />
        <span><b>{p.name}</b><span class="cmp-sub">{p.site}</span>{says && <span class="cmp-sub">{says}</span>}</span>
      </button>
      <IconButton icon="more" size={14} label={`Options for ${p.name}`} haspopup="menu" onClick={(e) => onMenu(e.currentTarget as HTMLElement)} />
    </div>
  );
}

/** A note in the person's own words, or the way to point at the value on the page instead. */
function NoteEditor({ label, value, onSave, onPick, onClose }: { label: string; value: string; onSave(v: string): void; onPick(): void; onClose(back: boolean): void }) {
  const [text, setText] = useState(value), box = useRef<HTMLDivElement>(null), done = useRef(false);
  useEffect(() => { box.current?.querySelector("input")?.focus(); }, []);
  const end = (save: boolean, back: boolean) => { if (done.current) return; done.current = true; if (save && text.trim() !== value) onSave(text.trim()); onClose(back); };
  return (
    <div class="cmp-edit" ref={box} onFocusOut={(e) => { if (!box.current?.contains(e.relatedTarget as Node | null)) end(true, false); }}>
      <input type="text" aria-label={label} placeholder="Your note" maxLength={MAX_NOTE} value={text} onInput={(e) => setText(e.currentTarget.value)}
        onKeyDown={(e) => { e.stopPropagation(); if (e.isComposing) return; if (e.key === "Enter") { e.preventDefault(); end(true, true); } else if (e.key === "Escape") { e.preventDefault(); end(false, true); } }} />
      <Button size="sm" kind="ghost" icon="hand" onClick={() => { done.current = true; onPick(); }}>Pick it on the page</Button>
    </div>
  );
}

function RowDialog({ onAdd, onClose }: { onAdd(name: string): void; onClose(): void }) {
  const [name, setName] = useState(""), ok = !!name.trim();
  return (
    <Dialog title="Add a row" sub="For something the pages don't say, or say in their own way. You fill it in for each page." width={400} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><Button kind="primary" disabled={!ok} onClick={() => onAdd(name)}>Add row</Button></>}>
      <Field label="Name" value={name} placeholder="Distance to work" onInput={(v) => setName(v.slice(0, MAX_ROW_NAME))} onEnter={() => { if (ok) onAdd(name); }} />
    </Dialog>
  );
}

function PageDialog({ c, onClose }: { c: Comparison; onClose(): void }) {
  const [picked, setPicked] = useState<string[]>([]), without = c.pages.flatMap((p) => tabFor(p)?.id ?? []), room = MAX_PAGES - c.pages.length;
  useEffect(() => { void lookAtTabs(); }, []);
  const any = comparableTabs().some((t) => !without.includes(t.id)), n = picked.length;
  return (
    <Dialog title="Add a page" sub={any ? (room === 1 ? "One more page fits." : `Up to ${room} more pages fit.`) : undefined} width={460} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><Button kind="primary" disabled={!n} onClick={() => { onClose(); void addPages(c.id, picked); }}>{n > 1 ? `Add ${n} pages` : "Add page"}</Button></>}>
      {any ? <div class="cmp-pick"><TabPicker picked={picked} onPick={setPicked} max={room} without={without} /><p class="sr-only" role="status">{n >= room ? (room === 1 ? "The table is full with this page." : `The table is full with these ${room} pages.`) : ""}</p></div> : <p class="muted">Every open page is in this table already. Open another one first.</p>}
    </Dialog>
  );
}
