// The sidebar's widget block (AK8): widgets the person added from the Widget Gallery, drawn by the shell in a compact form. Each shows
// the data the host runtime fetched (no app frame is opened), a state line when it is stale, paused, failing or its app is off, and a
// menu to move, resize or remove it. Mounting the block tells the host these widgets are on screen; unmounting stops their refresh.
import { useEffect, useState } from "preact/hooks";
import { AppIcon, Icon, MenuItem, MenuSep, Popover, Sheet, widgetThemeAttrs } from "@mini/kit";
import { normalizeWidgetStyle, widgetPreset, type WidgetStyleMode } from "@mini/types";
import type { WidgetData, WidgetItem, WidgetState } from "@mini/types";
import { api, explain } from "../../api/client";
import { openCore, failToast, toast } from "../../state/store";
import { audienceFilter } from "../../state/widgetAudience";
import {
  appById, moveInSidebar, openWidgetTarget, placeWidget, readWidget, removeFromSidebar, resizeInSidebar, resumeWidget, sidebarFull, sidebarWidgets, styleInSidebar, unwatchWidgets, watchWidgets, widgetNow, widgetStates,
} from "../../state/widgets";
import { SIDEBAR_WIDGETS_MAX, type GalleryWidget } from "../../state/widgetsModel";
import { recordWidgetUse } from "../../state/usage";
import { takenAreas, takenLibraryParams, takenWidgetText, widgetTakenBy } from "../../state/widgetsTaken";
import { buttonAllowed, instanceKey, pausedByAppOff, statusLine, type SidebarWidget } from "../../state/widgetsModel";
import { RedactedView, WidgetView } from "../WidgetView";

const HOLDER = "sidebar";

/** Run a button a widget drew: only an action the widget's own app declared (a widget cannot call anything else). */
export async function runWidgetButton(appId: string, action: NonNullable<WidgetItem["action"]>, refresh: () => void): Promise<void> {
  if (!buttonAllowed(appById.value.get(appId), action.id)) { toast("That button runs an action its app does not declare, so Mini did not run it.", { icon: "warn" }); return; }
  try {
    const r = await api.invoke({ action: action.id, input: action.input });
    if (r.status === "denied") toast(r.error.message, { icon: "warn" });
    else if (r.status === "pending") toast("Waiting for your approval in Requests.");
    else refresh();
    // A button that ran (or waits for approval) is a use of the widget (Apps that grow counts it on this device; nothing is sent).
    if (r.status !== "denied") recordWidgetUse(appId);
  } catch (e) { failToast(e); }
}

function Detail({ w, title, onClose }: { w: SidebarWidget; title: string; onClose: () => void }) {
  const [st, setSt] = useState<{ data: unknown } | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => { api.widgetDetail(w.app, w.widget, w.input).then(setSt, (e) => setErr(explain(e))); }, [w.app, w.widget]);
  const f = st?.data ? audienceFilter(st.data, appById.value.get(w.app)?.manifest.widgets?.find((x) => x.id === w.widget)?.privacy, "sidebar") : null;
  return (
    <Sheet title={title} onClose={onClose} width={420}>
      {err ? <p class="muted">{err}</p> : !st ? <p class="muted">Loading</p> : f?.level === "redacted" && f.data ? <RedactedView data={f.data} limitedBy={f.limitedBy} rows={20} /> : f?.data ? <WidgetView data={f.data as unknown as WidgetData} rows={20} interactive={f.interactive} app={w.app} onOpen={openWidgetTarget} onAction={(a) => void runWidgetButton(w.app, a, () => undefined)} /> : <p class="muted">Nothing to show right now.</p>}
    </Sheet>
  );
}

function Card({ w, index, count }: { w: SidebarWidget; index: number; count: number }) {
  const app = appById.value.get(w.app);
  const def = app?.manifest.widgets?.find((x) => x.id === w.widget);
  const st = widgetStates.value[instanceKey(w.app, w.widget, w.input)];
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [detail, setDetail] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const title = def?.title ?? w.widget;
  const f = st?.data ? audienceFilter(st.data, def?.privacy, "sidebar") : null;
  // The filter needs an object to decide policy; this placeholder is never rendered.
  const interactive = f?.interactive ?? audienceFilter({}, def?.privacy, "sidebar").interactive;
  // Round one hundred and nine: a widget that needs an area the person took back stopped asking; its line says so and why.
  const taken = widgetTakenBy(w);
  const line = taken
    ? { tone: "warn" as const, text: takenWidgetText(taken, app?.manifest.name ?? "its app", st?.updatedAt, widgetNow.value), action: "allow" as const, actionLabel: "Open in Library" }
    : statusLine(st, widgetNow.value, app?.manifest.name);
  const drawn = f?.level === "glance" ? f.glance : null;
  const data = f?.level === "full" && st?.status !== "off" ? f.data as unknown as WidgetData | undefined : undefined;
  // Canvas board rows are counts, not destinations: all open the same generic pane.
  const canvasSummary = w.app === "dev.mini.canvas" && w.widget === "boards";
  const widgetData = f?.data as unknown as WidgetData | undefined;
  const rendered = canvasSummary && widgetData?.footer?.text === "Open Canvas" ? { ...widgetData, footer: undefined } : widgetData;
  const paused = pausedByAppOff(st);
  const subtitle = paused ? "Paused" : data?.subtitle ?? (data?.kind === "metric" && data.value != null ? `${data.value}${data.unit ? ` ${data.unit}` : ""}${data.caption ? ` · ${data.caption}` : ""}` : undefined) ?? drawn?.text ?? (f?.level === "hidden" || f?.level === "redacted" ? "Hidden for privacy" : undefined);
  const size = w.size ?? "s";
  const click = () => {
    if (def?.detail) openWidgetTarget({ app: w.app, view: def.detail.view, params: def.detail.params });
    else if (def?.detailAction) { recordWidgetUse(w.app); setDetail(true); }
    else if (app) openWidgetTarget({ app: w.app });
  };
  const fix = () => {
    if (line?.action === "resume") void resumeWidget(w);
    else if (line?.action === "retry") void readWidget(w, true);
    else if (line?.action === "install") openCore("widgets");
    else if (line?.action === "enable") openCore("library", `app/${w.app}`);
    else if (line?.action === "allow") openCore("library", `app/${w.app}`, takenLibraryParams(w.app, taken ? takenAreas(taken) : undefined)); // round 145: at those areas
  };
  const style = normalizeWidgetStyle(w.style);
  const theme = widgetThemeAttrs(style, widgetPreset(style.preset));
  return (
    <section class={`sw sw-${size} wg-themed${theme.class ? ` ${theme.class}` : ""}`} aria-label={title} data-widget={`${w.app}/${w.widget}`}
      data-wpreset={theme["data-wpreset"]} data-wmode={theme["data-wmode"]} data-wtint={theme["data-wtint"]} style={theme.style}>
      <header class="sw-h">
        <button type="button" class="sw-title" onClick={() => { if (!expanded) recordWidgetUse(w.app); setExpanded(!expanded); }} aria-expanded={expanded}>
          <span class="sw-icon"><AppIcon src={api.iconUrl(w.app)} size={18} fallback="box" /></span>
          <span class="sw-text"><span class="t" data-cut-tip="">{title}</span>{subtitle && <span class="sw-subtitle" data-cut-tip="">{subtitle}</span>}</span>
          <Icon name={expanded ? "up" : "down"} size={12} />
        </button>
        <button type="button" class="sw-more" aria-haspopup="menu" aria-expanded={!!menu} aria-label={`${title} options`} onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu({ x: Math.max(8, r.right - 200), y: r.bottom + 4 }); }}><Icon name="more" size={14} /></button>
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
        ) : f?.data && rendered ? (
          <WidgetView data={rendered} rows={size === "s" ? 2 : 4} interactive={f.interactive} app={w.app} onOpen={canvasSummary ? undefined : openWidgetTarget} onAction={(a) => void runWidgetButton(w.app, a, () => void readWidget(w, true))} />
        ) : (
          <div class="wv wv-empty">Loading</div>
        )}
        {app && interactive && <button type="button" class="sw-open" onClick={click}>{def?.detail || def?.detailAction ? "Details" : `Open ${app.manifest.name}`}</button>}
      </div>}
      {line && (
        <div class={`sw-status ${line.tone}${taken ? " sw-status-wrap" : ""}`} role="status" data-widget-taken={taken ? "" : undefined}>
          <span class="t">{line.text}</span>
          {line.action && <button type="button" onClick={fix}>{line.actionLabel}</button>}
        </div>
      )}
      {menu && (
        <Popover x={menu.x} y={menu.y} width={200} onClose={() => setMenu(null)} label={`${title} options`}>
          {index > 0 && <MenuItem icon="up" onClick={() => { setMenu(null); moveInSidebar(w.id, -1); }}>Move up</MenuItem>}
          {index < count - 1 && <MenuItem icon="down" onClick={() => { setMenu(null); moveInSidebar(w.id, 1); }}>Move down</MenuItem>}
          <MenuItem icon="list" check={size === "s"} onClick={() => { setMenu(null); resizeInSidebar(w.id, "s"); }}>Compact</MenuItem>
          <MenuItem icon="layers" check={size === "m"} onClick={() => { setMenu(null); resizeInSidebar(w.id, "m"); }}>Taller</MenuItem>
          <MenuSep />
          {(["auto", "light", "dark"] as WidgetStyleMode[]).map((m) => (
            <MenuItem key={m} icon={m === "auto" ? "sync" : m === "light" ? "star" : "eyeoff"} check={style.mode === m} onClick={() => { setMenu(null); styleInSidebar(w.id, { mode: m }); }}>{m === "auto" ? "Theme: Auto" : m === "light" ? "Theme: Light" : "Theme: Dark"}</MenuItem>
          ))}
          <MenuSep />
          <MenuItem icon="trash" onClick={() => { setMenu(null); removeFromSidebar(w.id); }}>Remove from sidebar</MenuItem>
        </Popover>
      )}
      {detail && <Detail w={w} title={title} onClose={() => setDetail(false)} />}
    </section>
  );
}

/** The drag type of a Widget Gallery card (its `appId/widget` key). */
export const WIDGET_DRAG_TYPE = "application/x-mini-widget";
/** The gallery card being dragged, so a drop target can say at once whether it may take it. */
export const draggingWidget: { current: GalleryWidget | null } = { current: null };

export function SidebarWidgets() {
  // The list is one setting for the whole device, so it can name apps of another workspace (S-06). Those are kept
  // in the setting and come back with their workspace; here they are neither drawn nor asked for.
  const stored = sidebarWidgets.value;
  const list = stored.filter((w) => appById.value.has(w.app));
  const sig = list.map((w) => instanceKey(w.app, w.widget, w.input)).join("|");
  const [drop, setDrop] = useState<"" | "ok" | "no" | "full">("");
  // Tell the host which widgets are on screen; leaving clears the list, so nothing refreshes for a sidebar that is not shown.
  useEffect(() => {
    if (!list.length) { void unwatchWidgets(HOLDER); return; }
    void watchWidgets(HOLDER, list.map((w) => ({ app: w.app, widget: w.widget, input: w.input })));
    return () => { void unwatchWidgets(HOLDER); };
  }, [sig]);
  const full = sidebarFull.value;
  const judge = (): "ok" | "no" | "full" => { const g = draggingWidget.current; if (!g || !g.placements.includes("sidebar")) return "no"; return full ? "full" : "ok"; };
  const over = (e: DragEvent) => { if (!e.dataTransfer?.types.includes(WIDGET_DRAG_TYPE)) return; e.preventDefault(); const j = judge(); e.dataTransfer.dropEffect = j === "ok" ? "copy" : "none"; setDrop(j); };
  const dropped = (e: DragEvent) => {
    const g = draggingWidget.current; setDrop("");
    if (!g || !e.dataTransfer?.types.includes(WIDGET_DRAG_TYPE)) return;
    e.preventDefault();
    if (judge() !== "ok") { toast(full ? `The sidebar holds at most ${SIDEBAR_WIDGETS_MAX} widgets.` : `${g.title} is not available in the sidebar.`); return; }
    placeWidget({ widget: g, target: "sidebar", size: g.sizes.includes("s") ? "s" : "m" }).then(toast, (err) => failToast(err));
  };
  return (
    <div class="sb-widgets" role="region" aria-label="Widgets" data-rest-scope="" data-drop={drop || undefined} {...({ ondragover: over, ondragleave: () => setDrop(""), ondrop: dropped } as Record<string, unknown>) /* lower case: the DOM event names, whatever the engine exposes */}>
      {list.length > 0 && <div class="sw-head"><span class="t">Widgets</span></div>}
      {list.length > 0 && <div class="sw-list">{list.map((w, i) => <Card key={w.id} w={w} index={i} count={list.length} />)}</div>}
      {drop && <div class="sw-drop" role="status">{drop === "ok" ? "Drop to add it to the sidebar" : drop === "full" ? `The sidebar holds at most ${SIDEBAR_WIDGETS_MAX} widgets` : "Not available in the sidebar"}</div>}
      {/* With no widget stored the row waits for hover or focus (docs/dev/SIMPLE_FIRST.md); the Sidebar ⋯ menu also adds one. */}
      <button type="button" class="sw-add" data-rest={stored.length === 0 ? "hover" : undefined} onClick={() => openCore("widgets")} disabled={false} title={full ? `The sidebar holds at most ${SIDEBAR_WIDGETS_MAX} widgets` : undefined}>
        <Icon name="plus" size={13} /><span class="t">{full ? `Widgets (${stored.length} of ${SIDEBAR_WIDGETS_MAX})` : "Add widget"}</span>
      </button>
    </div>
  );
}
