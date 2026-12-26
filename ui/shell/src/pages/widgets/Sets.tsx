// Ready-made sets at the top of the Widget Gallery: a few groups named after what a person does. One press adds the widgets that are
// not in the sidebar yet, as one change with one Undo; an app that is missing is named, and installs only on its own button.
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Icon, IconButton, MenuItem, Popover } from "@mini/kit";
import type { CatalogEntry, ContextsTree } from "@mini/types";
import { api, explain } from "../../api/client";
import { canKeepNow, FULL_WORDS, keepReadyMade, setsFull } from "../../state/mySetsStore";
import { addAllToDashboard, addAllToSidebar, dashboardTakesSets, mySets, removeAllFromSidebar, sidebarHere, sidebarWidgets, takeOffDashboard } from "../../state/widgets";
import { andList, missingNote, setAddLabel, setMatches, setNote, setOrder, SETS_FIRST, setState, WIDGET_SETS, type SetState } from "../../state/widgetSets";
import type { GalleryWidget } from "../../state/widgetsModel";
import { shellToast, type PageProps } from "../common/shell";
import { InstallFlow, type InstallTarget } from "../library/InstallFlow";
import { installSource, type RichEntry } from "../library/logic";
import { askedOf } from "../library/installSteps";
import { PreviewCard } from "./Gallery";
import "./sets.css";

const sideSize = (w: GalleryWidget): "s" | "m" => (w.defaultSize === "s" ? "s" : "m");

/** The widgets of a set the Dashboard can take now. */
const forDashboard = (s: SetState) => s.widgets.filter((w) => w.availability === "installed" && w.placements.includes("dashboard"));

/** What else a ready-made set can do. Not there before the person has widgets of their own to keep in sets. */
function MoreOfSet({ s, busy, onDashboard }: { s: SetState; busy: boolean; onDashboard: () => void }) {
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  if (!canKeepNow() && !mySets.value.sets.length) return null;
  const keep = () => {
    setMenu(null);
    if (setsFull(mySets.peek())) { shellToast(FULL_WORDS); return; }
    keepReadyMade(s.set.title, s.widgets.map((w) => ({ id: `${s.set.id}-${w.widget}`, app: w.appId, widget: w.widget, size: sideSize(w) })));
  };
  const tiles = dashboardTakesSets() ? forDashboard(s).length : 0;
  return (
    <>
      <span data-rest="hover">
        <IconButton icon="more" size={14} label={`More for ${s.set.title}`} haspopup="menu" expanded={!!menu} disabled={busy}
          onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu({ x: Math.max(8, r.right - 220), y: r.bottom + 4 }); }} />
      </span>
      {menu && (
        <Popover x={menu.x} y={menu.y} width={220} onClose={() => setMenu(null)} label={`${s.set.title}, more`}>
          <MenuItem icon="layers" onClick={keep}>Keep in my sets</MenuItem>
          {tiles > 1 && <MenuItem icon="grid" onClick={() => { setMenu(null); onDashboard(); }}>Add {tiles} to the Dashboard</MenuItem>}
        </Popover>
      )}
    </>
  );
}

function SetCard({ s, busy, main, onAdd, onGet, onDashboard }: { s: SetState; busy: boolean; /** The one set with the page's main button. */ main: boolean; onAdd: () => void; onGet: (w: GalleryWidget) => void; onDashboard: () => void }) {
  const id = `wset-${s.set.id}`;
  const missing = missingNote(s);
  const next = s.missing[0];
  const has = new Set(s.there.map((w) => w.key));
  // The pressed button goes when there is nothing left to add: focus moves to the line that says so, not to the top of the page.
  const card = useRef<HTMLElement>(null);
  const said = useRef<HTMLParagraphElement>(null);
  const pressed = useRef(false);
  useLayoutEffect(() => {
    if (!pressed.current || s.add.length) return;
    pressed.current = false;
    if (!card.current?.contains(document.activeElement)) said.current?.focus();
  }, [s.add.length]);
  return (
    <article class="wset" ref={card} aria-labelledby={id} data-widget-set={s.set.id} data-done={s.done ? "" : undefined} data-rest-scope="">
      <div class="wset-head"><div><h3 id={id}>{s.set.title}</h3><p>{s.set.sub}</p></div><MoreOfSet s={s} busy={busy} onDashboard={onDashboard} /></div>
      {/* One picture to a screen reader, like the gallery's cards: the rows inside are made-up samples. */}
      <div class="wset-stage" role="img" aria-label={`Preview with sample content: ${andList(s.widgets.map((w) => w.title))}`}>
        {s.widgets.map((w) => (
          <div class="wset-pv" key={w.key} data-missing={w.availability === "installed" ? undefined : ""}>
            <PreviewCard w={w} size={w.sizes.includes("s") ? "s" : w.defaultSize} width={128} />
            {has.has(w.key) && <span class="wset-tick" title="In your sidebar"><Icon name="check" size={12} /></span>}
          </div>
        ))}
      </div>
      <div class="wset-foot">
        <p class="wset-note" ref={said} tabIndex={-1}>{setNote(s)}{missing && ` ${missing}`}</p>
        <div class="wset-actions">
          {s.done && <span class="wset-done"><Icon name="check" size={13} /> Added</span>}
          {s.add.length > 0 && <Button size="sm" kind={main ? "primary" : ""} disabled={busy} label={`${setAddLabel(s)} from ${s.set.title} to the sidebar`} onClick={() => { pressed.current = true; onAdd(); }}>{setAddLabel(s)}</Button>}
          {next && s.room > 0 && <Button size="sm" disabled={busy} onClick={() => onGet(next)}>{next.availability === "disabled" ? `Turn on ${next.appName}` : `Install ${next.appName}`}</Button>}
        </div>
      </div>
    </article>
  );
}

/** The sets. `q` keeps the ones a search means; without one, the first three and "More sets". Draws nothing when there is none. */
export function WidgetSets({ widgets, tree, toast, onPlaced, q = "" }: { widgets: GalleryWidget[]; tree: ContextsTree | undefined; toast: PageProps["toast"]; onPlaced: () => void; q?: string }) {
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const [flow, setFlow] = useState<{ target: InstallTarget; after: () => void } | null>(null);
  // Ordered once, when the page opens: a set that was just added stays where it was pressed.
  const [order] = useState(() => setOrder(widgets, sidebarHere.peek()));
  const all = order.flatMap((id) => {
    const set = WIDGET_SETS.find((x) => x.id === id);
    const s = set && (!q.trim() || setMatches(set, q)) ? setState(set, widgets, sidebarHere.value) : null;
    return s ? [s] : [];
  });
  if (!all.length) return null;
  const shown = more || q.trim() ? all : all.slice(0, SETS_FIRST);

  // One main button on the page (docs/dev/SIMPLE_FIRST.md): the first set that still has something to add.
  const main = shown.find((s) => s.add.length > 0)?.set.id;

  const place = (ws: GalleryWidget[]) => {
    const ids = addAllToSidebar(ws.map((w) => ({ app: w.appId, widget: w.widget, size: sideSize(w) })));
    const name = ws.length === 1 && ws[0] ? ws[0].title : `${ids.length} widgets`;
    // One that waited for its app came back with it.
    if (!ids.length) { toast(ws.every((w) => sidebarWidgets.peek().some((x) => x.app === w.appId && x.widget === w.widget && !x.input)) ? `${name} is in the sidebar` : "Your sidebar is full, so nothing was added."); return; }
    toast(`${name} added to the sidebar`, { label: "Undo", run: () => removeAllFromSidebar(ids) });
    onPlaced();
  };
  const toDashboard = async (s: SetState) => {
    setBusy(true);
    try {
      const { ids, error } = await addAllToDashboard(forDashboard(s).map((widget) => ({ widget, size: widget.defaultSize })));
      const said = `${ids.length} ${ids.length === 1 ? "widget" : "widgets"} added to the Dashboard`;
      if (ids.length) toast(error ? `${said}. ${explain(error)}` : said, { label: "Undo", run: () => void takeOffDashboard(ids) });
      else if (error) toast(explain(error), undefined, "error");
    } finally { setBusy(false); }
  };
  const get = async (w: GalleryWidget) => {
    if (w.availability === "disabled") {
      setBusy(true);
      try { await api.enable(w.appId, true); place([w]); } catch (e) { toast(explain(e), undefined, "error"); } finally { setBusy(false); }
      return;
    }
    if (!w.catalog) return;
    const e = w.catalog as CatalogEntry & RichEntry;
    setFlow({ target: { source: installSource(e), name: e.name, icon: e.icon, category: e.category, version: e.version, asks: askedOf(e) }, after: () => place([w]) });
  };
  return (
    <section class="wsets" aria-labelledby="wsets-h" data-testid="widget-sets">
      <h2 id="wsets-h">Ready-made sets</h2>
      <div class="wsets-grid">{shown.map((s) => <SetCard key={s.set.id} s={s} busy={busy} main={s.set.id === main} onAdd={() => place(s.add)} onGet={(w) => void get(w)} onDashboard={() => void toDashboard(s)} />)}</div>
      {!q.trim() && all.length > SETS_FIRST && (
        <div><Button size="sm" kind="ghost" icon={more ? undefined : "down"} expanded={more} onClick={() => setMore(!more)}>{more ? "Fewer sets" : "More sets"}</Button></div>
      )}
      {flow && (
        <InstallFlow target={flow.target} tree={tree} toast={toast} onClose={() => setFlow(null)}
          onDone={() => { const { after } = flow; setFlow(null); after(); }} />
      )}
    </section>
  );
}
