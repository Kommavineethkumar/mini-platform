// The sidebar's widget block (AK8): widgets the person added from the Widget Gallery, drawn by the shell in a compact form. Each shows
// the data the host runtime fetched (no app frame is opened), a state line when it is stale, paused, failing or its app is off, and a
// menu to move, resize or remove it. Mounting the block tells the host these widgets are on screen; unmounting stops their refresh.
// The block shares the sidebar's height with the open apps, so it is kept low: its heading folds it away as the list's own
// sections fold (rows.tsx `SectionHead`, remembered on this device) and carries the add button, and a card at rest is one row,
// with its state line where its detail line goes. Folded, nothing is asked for, as for a sidebar that is not shown.
// "Show one at a time" in a card's menu keeps the block to one open card, chosen by what matters now (WidgetStack.tsx).
import { useEffect, useRef, useState } from "preact/hooks";
import { Icon, localKeys, MenuItem, MenuSep, Popover, Sheet, useCountdown, useListMotion, useScrollEdges, widgetThemeAttrs } from "@mini/kit";
import { normalizeWidgetStyle, widgetPreset } from "@mini/types";
import type { WidgetData } from "@mini/types";
import { api, explain } from "../../api/client";
import { WidgetIcon } from "../widgetIcon";
import { openCore, toast } from "../../state/store";
import { audienceFilter } from "../../state/widgetAudience";
import { coverAgain, coverWidgets, isCovered, widgetsCovered } from "../../state/widgetsCovered";
import {
  appById, moveInSidebar, openWidgetTarget, readWidget, setSidebarStack, sidebarFull, sidebarStack, sidebarWidgets, unwatchWidgets, watchWidgets, widgetStates,
} from "../../state/widgets";
import { placeAndTell } from "../../state/widgetPlaced";
import { removeFromSidebarWithUndo } from "../../state/widgetsOff";
import { SIDEBAR_WIDGETS_MAX, type GalleryWidget } from "../../state/widgetsModel";
import { recordWidgetUse } from "../../state/usage";
import { runWidgetButton, runWidgetMany } from "../../state/widgetButton";
import { isKept, keepOffered, keepToggle } from "../../state/keptWidgets";
import { fixWidget, widgetLine } from "../../state/widgetLine";
import { homeWidgetMenu } from "../../state/homeWidgetsStore";
import { restLine } from "../../state/widgetRest";
import { canChoose, choiceAsk, openChoices, titleWithChoice } from "../../state/widgetOptions";
import { instanceKey, pausedByAppOff, type SidebarWidget } from "../../state/widgetsModel";
import { WIDGETS_FOLD } from "../../state/sidebar";
import { ChoiceName } from "../ChoiceName";
import { CopyWidgetText } from "../CopyWidgetText";
import { uncover } from "../WidgetCovered";
import { RedactedView, WidgetView } from "../WidgetView";
import { RestWords } from "./RestWords";
import { SectionHead, useOpen } from "./rows";
import { WidgetStack, type OneCard } from "./WidgetStack";
import { ageLine, failedTogether, WidgetsFailed } from "./WidgetsFailed";
import { WidgetSetRows } from "./WidgetSetRows";
import { WidgetLookRows } from "./WidgetLookRows";
import { WidgetOffer } from "./WidgetOffer";
import { setsApply, watchSetTimes } from "../../state/mySetsStore";

const HOLDER = "sidebar";

/** What a widget's `detailAction` answers, in a sheet. Home's cards open it too (frame/HomeWidgets.tsx). */
export function Detail({ w, title, onClose }: { w: SidebarWidget; title: string; onClose: () => void }) {
  const [st, setSt] = useState<{ data: unknown } | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => { api.widgetDetail(w.app, w.widget, w.input).then(setSt, (e) => setErr(explain(e))); }, [w.app, w.widget]);
  const f = st?.data ? audienceFilter(st.data, appById.value.get(w.app)?.manifest.widgets?.find((x) => x.id === w.widget)?.privacy, "sidebar", instanceKey(w.app, w.widget, w.input)) : null;
  return (
    <Sheet title={title} onClose={onClose} width={420}>
      {err ? <p class="muted" style={{ margin: 0 }}>{err}</p> : !st ? <p class="muted" style={{ margin: 0 }}>Loading</p> : f?.level === "redacted" && f.data ? <RedactedView data={f.data} limitedBy={f.limitedBy} rows={20} /> : f?.data ? <WidgetView data={f.data as unknown as WidgetData} rows={20} interactive={f.interactive} app={w.app} onOpen={openWidgetTarget} onAction={(a) => runWidgetButton(w.app, a, () => undefined)} /> : <p class="muted" style={{ margin: 0 }}>Nothing to show right now.</p>}
    </Sheet>
  );
}

function Card({ w, index, count, one, together }: { w: SidebarWidget; index: number; count: number; /** The block says for several at once that they could not be refreshed (WidgetsFailed.tsx). */ together: boolean; /** Shown one at a time: always open, and it says why it is in front. */ one?: OneCard }) {
  const app = appById.value.get(w.app);
  const def = app?.manifest.widgets?.find((x) => x.id === w.widget);
  const key = instanceKey(w.app, w.widget, w.input), st = widgetStates.value[key];
  const [menu, setMenu] = useState<{ x: number; y: number; /** The menu shows the person's sets, or how the widget looks, in place of its rows. */ view?: "sets" | "look" } | null>(null);
  const [detail, setDetail] = useState(false);
  const [opened, setExpanded] = useState(false);
  const expanded = opened || !!one;
  // Every row of a list, until the card is folded. A line typed into the card's own box shows them too: what it added may be the last.
  const [all, setAll] = useState(false);
  const ask = choiceAsk.value;
  const hold = !!menu || detail || (ask?.kind === "placed" && ask.id === w.id);
  useEffect(() => { one?.onHold(hold); return () => one?.onHold(false); }, [hold]);
  const title = titleWithChoice(w, def?.title ?? w.widget);
  // The time left is brought up to now before the filter, so what the filter leaves of it are the app's own words.
  const live = useCountdown(st?.data);
  const f = live ? audienceFilter(live, def?.privacy, "sidebar", key) : null;
  // The filter needs an object to decide policy; this placeholder is never rendered.
  const interactive = f?.interactive ?? audienceFilter({}, def?.privacy, "sidebar", key).interactive;
  const state = widgetLine(w, st);
  const { taken } = state, line = together ? ageLine(st) : state.line;
  const drawn = f?.level === "glance" ? f.glance : null;
  const data = f?.level === "full" && st?.status !== "off" ? f.data as unknown as WidgetData | undefined : undefined;
  const paused = pausedByAppOff(st);
  const subtitle = paused ? "Paused" : (data && restLine(data)) ?? (drawn?.text && localKeys(drawn.text)) ?? (f?.level === "hidden" || f?.level === "redacted" ? "Hidden for privacy" : undefined);
  const size = w.size ?? "s";
  // At rest the state line takes the detail line's place, so a card stays one row high: in full when there is something to do about
  // it, after what the card last said when there is something it said (then it only says how old that is, or that it is paused). A line
  // about a taken area is a sentence to read, so it keeps its own row.
  const inline = !expanded && !taken ? line : null;
  const last = one?.why ?? subtitle;
  const detailText = inline?.action && !inline.brief && !paused ? undefined : last;
  const lineText = inline && !paused ? (last && inline.brief) || inline.text : undefined;
  const click = () => {
    if (def?.detail) openWidgetTarget({ app: w.app, view: def.detail.view, params: def.detail.params });
    else if (def?.detailAction) { recordWidgetUse(w.app); setDetail(true); }
    else if (app) openWidgetTarget({ app: w.app });
  };
  const fix = () => fixWidget(w, state);
  const home = menu && homeWidgetMenu(w);
  const style = normalizeWidgetStyle(w.style);
  const theme = widgetThemeAttrs(style, widgetPreset(style.preset));
  const heading = (
    <>
      <span class="sw-icon"><WidgetIcon app={w.app} widget={w.widget} size={16} /></span>
      <span class="sw-text">
        <span class="t" data-cut-tip=""><ChoiceName w={w} title={def?.title ?? w.widget} place="sidebar" still={!expanded} /></span>
        {(detailText || lineText) && (
          <RestWords words={detailText} line={lineText} tone={inline?.tone} whole={expanded} />
        )}
      </span>
    </>
  );
  const fold = () => { if (expanded) coverAgain(key); else recordWidgetUse(w.app); setExpanded(!expanded); setAll(false); };
  // Covered: its name and icon, and a press that shows this one. Nothing else of it is here, its menu included.
  if (isCovered(key)) return (
    <section class={`sw sw-${size} wg-themed${theme.class ? ` ${theme.class}` : ""}`} aria-label={title} data-widget={`${w.app}/${w.widget}`} data-widget-covered=""
      data-wpreset={theme["data-wpreset"]} data-wmode={theme["data-wmode"]} data-wtint={theme["data-wtint"]} style={theme.style}>
      <header class="sw-h">
        <button type="button" class="sw-title" aria-label={`${title}, covered. Show it for now`} title="Show it for now" onClick={(e) => { recordWidgetUse(w.app); setMenu(null); setDetail(false); setExpanded(true); uncover(key, e.currentTarget); }}>
          <span class="sw-icon"><WidgetIcon app={w.app} widget={w.widget} size={16} /></span>
          <span class="sw-text"><span class="t" data-cut-tip="">{title}</span></span>
          <Icon name="eyeoff" size={12} />
        </button>
      </header>
    </section>
  );
  return (
    <section class={`sw sw-${size} wg-themed${theme.class ? ` ${theme.class}` : ""}`} aria-label={title} data-widget={`${w.app}/${w.widget}`}
      data-wpreset={theme["data-wpreset"]} data-wmode={theme["data-wmode"]} data-wtint={theme["data-wtint"]} style={theme.style}
      onContextMenu={(e) => { if (e.target instanceof Element && e.target.closest("input, textarea, [contenteditable], .mini-menu, [role=dialog]")) return; e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY }); }}>
      <header class="sw-h">
        <div class="sw-main">
          {one ? <div class="sw-title sw-title-one">{heading}</div> : canChoose(w) ? (
            // biome-ignore lint/a11y/useKeyWithClickEvents: the arrow in it is the button for the keys; the name in an open one is a button of its own
            // biome-ignore lint/a11y/noStaticElementInteractions: as above, the press on the rest of the heading is a larger target for the same button
            <div class="sw-title" onClick={fold}>
              {heading}
              <button type="button" class="sw-fold" aria-expanded={expanded} aria-label={title}><FoldMark open={expanded} /></button>
            </div>
          ) : (
            <button type="button" class="sw-title" onClick={fold} aria-expanded={expanded}>
              {heading}
              <FoldMark open={expanded} />
            </button>
          )}
          <button type="button" class="sw-more" aria-haspopup="menu" aria-expanded={!!menu} aria-label={`${title} options`} title={`${title} options`} onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu({ x: Math.max(8, r.right - 200), y: r.bottom + 4 }); }}><Icon name="more" size={14} /></button>
        </div>
        {inline && <span class="sr-only" role="status">{inline.text}</span>}
        {inline?.action && <button type="button" class="sw-fix" onClick={fix}>{inline.actionLabel}</button>}
      </header>
      {expanded && <div class="sw-body" aria-live="off">
        {paused ? (
          <div class="wv wv-empty" data-widget-paused>{title} is paused while {app?.manifest.name ?? "its app"} is off.</div>
        ) : st?.status === "off" || !st ? (
          <div class="wv wv-empty">{st ? "" : taken ? "Nothing was read before it stopped." : "Loading"}</div>
        ) : f?.level === "hidden" ? (
          <div class="wv wv-empty">Hidden while Mini is locked or presenting.</div>
        ) : drawn ? (
          <div class="wv wv-empty">{drawn.icon && <Icon name={drawn.icon} size={13} />} {drawn.text ?? ""}</div>
        ) : f?.level === "redacted" && f.data ? (
          <RedactedView data={f.data} limitedBy={f.limitedBy} rows={size === "s" ? 2 : 4} />
        ) : f?.data ? (
          <WidgetView data={f.data as unknown as WidgetData} rows={size === "s" ? 2 : 4} interactive={f.interactive} app={w.app} onOpen={openWidgetTarget} unfold={{ open: all, toggle: () => setAll(!all) }}
            onAction={(a) => { if (data?.add?.id === a.id && data.add.label === a.label) setAll(true); return runWidgetButton(w.app, a, () => void readWidget(w, true)); }}
            onMany={(list) => { setAll(true); return runWidgetMany(w.app, list, () => void readWidget(w, true)); }} />
        ) : (
          <div class="wv wv-empty">{st.status === "error" || st.status === "paused" ? "Nothing to show yet." : "Loading"}</div>
        )}
        {app && interactive && !paused && (def?.detail || def?.detailAction || (!data?.footer?.open && !!app.manifest.views?.length)) && <button type="button" class="sw-open" onClick={click}>{def?.detail || def?.detailAction ? "Details" : `Open ${app.manifest.name}`}</button>}
      </div>}
      {line && !inline && (
        <div class={`sw-status ${line.tone}`} role="status" data-widget-taken={taken ? "" : undefined}>
          {/* A program's own message is left out of the words, and kept here for whoever looks for it. */}
          <span class="t" title={st?.status === "error" ? st.error : undefined}>{line.said ? "" : line.text}</span>
          {line.action && <button type="button" onClick={fix}>{line.actionLabel}</button>}
        </div>
      )}
      {menu?.view && (
        <Popover key={menu.view} x={menu.x} y={menu.y} width={menu.view === "sets" ? 240 : 200} onClose={() => setMenu(null)} label={menu.view === "sets" ? "My sets" : `Look of ${title}`}>
          {menu.view === "sets" ? <WidgetSetRows onDone={() => setMenu(null)} /> : <WidgetLookRows w={w} onDone={() => setMenu(null)} />}
        </Popover>
      )}
      {/* What is used daily first; how it looks waits behind "Look…" (docs/dev/SIMPLE_FIRST.md: about ten rows). */}
      {menu && !menu.view && (
        <Popover key="menu" x={menu.x} y={menu.y} width={200} onClose={() => setMenu(null)} label={`${title} options`}>
          {canChoose(w) && <MenuItem icon="sliders" onClick={() => { setMenu(null); openChoices("sidebar", w.id); }}>Choose what it shows…</MenuItem>}
          {keepOffered.value && <MenuItem icon="pin" check={isKept(w)} onClick={() => { setMenu(null); keepToggle(w); }}>Keep on screen</MenuItem>}
          <CopyWidgetText w={w} title={title} onDone={() => setMenu(null)} />
          {(count > 1 || one) && <MenuItem icon="lay1" check={!!one} onClick={() => { setMenu(null); setSidebarStack(!one); }}>Show one at a time</MenuItem>}
          <MenuItem icon="eyeoff" onClick={() => { setMenu(null); coverWidgets(true); }}>Hide what widgets say</MenuItem>
          {setsApply() && <MenuItem icon="grid" onClick={() => setMenu({ ...menu, view: "sets" })}>My sets…</MenuItem>}
          <MenuItem icon="eye" onClick={() => setMenu({ ...menu, view: "look" })}>Look…</MenuItem>
          {count > 1 && <MenuSep />}
          {index > 0 && <MenuItem icon="up" onClick={() => { setMenu(null); moveInSidebar(w.id, -1); }}>Move up</MenuItem>}
          {index < count - 1 && <MenuItem icon="down" onClick={() => { setMenu(null); moveInSidebar(w.id, 1); }}>Move down</MenuItem>}
          <MenuSep />
          {home && <MenuItem icon="star" disabled={!!home.why} sub={home.why} onClick={() => { setMenu(null); home.run(); }}>{home.words}</MenuItem>}
          <MenuItem icon="trash" onClick={() => { setMenu(null); removeFromSidebarWithUndo(w.id); }}>Remove from sidebar</MenuItem>
        </Popover>
      )}
      {detail && <Detail w={w} title={title} onClose={() => setDetail(false)} />}
    </section>
  );
}

/** The arrow of a card's heading: down while it is folded, turned over while it is open (widgetView.css). */
const FoldMark = ({ open }: { open: boolean }) => <Icon name="down" size={12} style={{ transform: open ? "rotate(180deg)" : undefined }} />;

/** The drag type of a Widget Gallery card (its `appId/widget` key). */
export const WIDGET_DRAG_TYPE = "application/x-mini-widget";
/** The gallery card being dragged, so a drop target can say at once whether it may take it. */
export const draggingWidget: { current: GalleryWidget | null } = { current: null };

export function SidebarWidgets() {
  // The list is one setting for the whole device, so it can name apps of another workspace (S-06). Those are kept
  // in the setting and come back with their workspace; here they are neither drawn nor asked for.
  const stored = sidebarWidgets.value;
  const list = stored.filter((w) => appById.value.has(w.app));
  const open = useOpen(WIDGETS_FOLD);
  const shown = open ? list : [];
  const failing = failedTogether(shown);
  // More cards than fit scroll; the one at a cut edge fades, as in the list above.
  const listRef = useRef<HTMLDivElement>(null);
  const stack = sidebarStack.value;
  useScrollEdges(listRef, stack ? 0 : shown.length);
  useListMotion(listRef, stack ? [] : list.map((w) => w.id), { selector: ":scope > .sw" });
  const sig = shown.map((w) => instanceKey(w.app, w.widget, w.input)).join("|");
  const [drop, setDrop] = useState<"" | "ok" | "no" | "full">("");
  // Tell the host which widgets are on screen; leaving clears the list, so nothing refreshes for a sidebar that is not shown.
  useEffect(() => {
    if (!shown.length) { void unwatchWidgets(HOLDER); return; }
    void watchWidgets(HOLDER, shown.map((w) => ({ app: w.app, widget: w.widget, input: w.input })));
    return () => { void unwatchWidgets(HOLDER); };
  }, [sig]);
  // A set the person gave a time comes by itself while the sidebar is there (state/mySetsStore.ts).
  useEffect(watchSetTimes, []);
  const full = sidebarFull.value;
  const judge = (): "ok" | "no" | "full" => { const g = draggingWidget.current; if (!g?.placements.includes("sidebar")) return "no"; return full ? "full" : "ok"; };
  const over = (e: DragEvent) => { if (!e.dataTransfer?.types.includes(WIDGET_DRAG_TYPE)) return; e.preventDefault(); const j = judge(); e.dataTransfer.dropEffect = j === "ok" ? "copy" : "none"; setDrop(j); };
  const dropped = (e: DragEvent) => {
    const g = draggingWidget.current; setDrop("");
    if (!g || !e.dataTransfer?.types.includes(WIDGET_DRAG_TYPE)) return;
    e.preventDefault();
    if (judge() !== "ok") { toast(full ? `The sidebar holds at most ${SIDEBAR_WIDGETS_MAX} widgets.` : `${g.title} is not available in the sidebar.`); return; }
    void placeAndTell({ widget: g, target: "sidebar", size: g.sizes.includes("s") ? "s" : "m" });
  };
  const addName = full ? `Widgets (${list.length} of ${SIDEBAR_WIDGETS_MAX})` : "Add widget";
  const addTitle = full ? `The sidebar holds at most ${SIDEBAR_WIDGETS_MAX} widgets` : undefined;
  return (
    <section class="sb-widgets" aria-label="Widgets" data-rest-scope="" data-drop={drop || undefined} {...({ ondragover: over, ondragleave: () => setDrop(""), ondrop: dropped } as Record<string, unknown>) /* lower case: the DOM event names, whatever the engine exposes */}>
      {list.length > 0 && (
        <div class="sw-head">
          <SectionHead id={WIDGETS_FOLD} title="Widgets" count={list.length} />
          <button type="button" class="sw-plus" aria-label={addName} title={addTitle ?? addName} onClick={() => openCore("widgets")}><Icon name="plus" size={13} /></button>
        </div>
      )}
      {shown.length > 0 && !widgetsCovered.value && <WidgetsFailed list={shown} />}
      {shown.length > 0 && widgetsCovered.value && (
        <div class="sw-status sw-failed" data-widgets-covered=""><span class="t">What they say is hidden.</span><button type="button" aria-label="Show what widgets say" onClick={() => coverWidgets(false)}>Show</button></div>
      )}
      {shown.length > 0 && stack && <WidgetStack list={shown} card={(w, i, one) => <Card key={w.id} w={w} index={i} count={list.length} one={one} together={failing.includes(w)} />} />}
      {shown.length > 0 && !stack && <div ref={listRef} class="sw-list mini-scroll-fade">{shown.map((w, i) => <Card key={w.id} w={w} index={i} count={list.length} together={failing.includes(w)} />)}</div>}
      {!drop && (open || !list.length) && <WidgetOffer />}
      {drop && <div class="sw-drop" role="status">{drop === "ok" ? "Drop to add it to the sidebar" : drop === "full" ? `The sidebar holds at most ${SIDEBAR_WIDGETS_MAX} widgets` : "Not available in the sidebar"}</div>}
      {/* With no widget here to head a section, a row of its own. With none stored at all it waits for hover or focus
          (docs/dev/SIMPLE_FIRST.md); the Sidebar ⋯ menu also adds one. */}
      {list.length === 0 && (
        <button type="button" class="sw-add" data-rest={stored.length === 0 ? "hover" : undefined} onClick={() => openCore("widgets")} title={addTitle}>
          <Icon name="plus" size={13} /><span class="t">{addName}</span>
        </button>
      )}
    </section>
  );
}
