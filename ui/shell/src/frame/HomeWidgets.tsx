// The widgets a person keeps on Home (labs.keptOnHome): up to three cards of one height at the end of "Kept on Home". Which ones is
// state/homeWidgets.ts, keeping and saving state/homeWidgetsStore.ts. Each is drawn by the shell from the data the host fetched, as the
// sidebar's cards are (sidebar/Widgets.tsx): the same audience filter, the same state line, the same buttons. The host is told they are
// on screen only while Home is there and the window can be seen; nothing here asks again by itself.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { formatShortcut, Icon, IconButton, MenuItem, MenuSep, Popover, useCountdown, WidgetStateLine } from "@mini/kit";
import type { WidgetData } from "@mini/types";
import { WidgetIcon } from "./widgetIcon";
import { useRowMotion } from "../pages/common/hooks";
import { homeSize } from "../state/homeWidgets";
import { moveWidgetOnHome, takeWidgetOff } from "../state/homeWidgetsStore";
import { appColor } from "../state/projects";
import { recordWidgetUse } from "../state/usage";
import { audienceFilter } from "../state/widgetAudience";
import { isCovered } from "../state/widgetsCovered";
import { runWidgetButton, runWidgetMany } from "../state/widgetButton";
import { fixWidget, widgetLine } from "../state/widgetLine";
import { titleWithChoice } from "../state/widgetOptions";
import { appById, openWidgetTarget, readWidget, unwatchWidgets, watchWidgets, widgetStates, wireWidgets } from "../state/widgets";
import { instanceKey, pausedByAppOff, type SidebarWidget } from "../state/widgetsModel";
import { CopyWidgetText } from "./CopyWidgetText";
import { menuAt } from "./HomeSection";
import { Detail } from "./sidebar/Widgets";
import { peekWords } from "./TopbarPeek";
import { WidgetCovered } from "./WidgetCovered";
import { RedactedView, WidgetView } from "./WidgetView";
import "./homeProject.css";
import "./homeWidgets.css";

const HOLDER = "home";
/** Rows of a list, so three cards stay one calm line. */
const ROWS = 3;

/** Tells the host these are on screen, and takes it back when Home goes or the window is hidden. */
function useOnScreen(list: readonly SidebarWidget[]) {
  const [seen, setSeen] = useState(() => document.visibilityState !== "hidden");
  useEffect(() => {
    wireWidgets();
    const look = () => setSeen(document.visibilityState !== "hidden");
    document.addEventListener("visibilitychange", look);
    return () => document.removeEventListener("visibilitychange", look);
  }, []);
  // Sorted: moving a card asks for nothing.
  const sig = seen ? list.map((w) => instanceKey(w.app, w.widget, w.input)).sort().join("|") : "";
  useEffect(() => {
    if (!sig) return;
    void watchWidgets(HOLDER, list.map((w) => ({ app: w.app, widget: w.widget, input: w.input })));
    return () => { void unwatchWidgets(HOLDER); };
  }, [sig]);
}

function Card({ w, index, count, onMove }: { w: SidebarWidget; index: number; count: number; onMove: (dir: -1 | 1) => void }) {
  const app = appById.value.get(w.app), def = app?.manifest.widgets?.find((x) => x.id === w.widget);
  const key = instanceKey(w.app, w.widget, w.input), covered = isCovered(key), st = widgetStates.value[key];
  const live = useCountdown(st?.data);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [detail, setDetail] = useState(false);
  const title = titleWithChoice(w, def?.title ?? "Widget"), name = app?.manifest.name ?? "its app";
  const f = live && st?.status !== "off" ? audienceFilter(live, def?.privacy, "sidebar", key) : null;
  const full = f?.level === "full" ? f.data as unknown as WidgetData | undefined : undefined;
  const state = widgetLine(w, st);
  // What it shows is chosen where it was set, in the sidebar or the top bar: here the line only says so.
  const line = covered ? null : state.line, fix = line?.action && line.action !== "choose" && line.actionLabel ? { label: line.actionLabel, onClick: () => fixWidget(w, state) } : undefined;
  const words = full && (full.kind === "list" || full.kind === "timeline") ? peekWords(full) : "";
  const says = pausedByAppOff(st) ? `${title} is paused while ${name} is off.`
    : f?.level === "hidden" ? "Hidden while Mini is locked or presenting."
    : f?.level === "glance" ? f.glance?.text ?? ""
    : st ? st.data || line ? "" : "Loading" : state.taken ? "Nothing was read before it stopped." : "Loading";
  const open = () => {
    recordWidgetUse(w.app);
    if (def?.detail) openWidgetTarget({ app: w.app, view: def.detail.view, params: def.detail.params });
    else if (def?.detailAction) setDetail(true);
    else openWidgetTarget({ app: w.app });
  };
  const pick = (act: () => void) => () => { setMenu(null); act(); };
  return (
    <li class="home-card hkw" data-hkw={w.id} data-flip-key={w.id} data-widget={`${w.app}/${w.widget}`} data-rest-scope="" style={{ "--app": appColor(w.app), "--share": "100%" }}>
      <div class="home-card-head">
        <WidgetIcon app={w.app} widget={w.widget} size={16} />
        <h4 class="home-card-name">
          <button type="button" class="hkw-open" aria-keyshortcuts="Alt+ArrowLeft Alt+ArrowRight" onClick={open} {...menuAt((x, y) => setMenu({ x, y }))}
            onKeyDown={(e) => {
              if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return;
              e.preventDefault();
              onMove(e.key === "ArrowLeft" ? -1 : 1);
            }}>{title}</button>
        </h4>
        {words && <span class="home-card-n">{words}</span>}
        <span class="hk-more" data-rest="hover"><IconButton icon="more" label={`More for ${title}`} title="More" haspopup="menu" expanded={!!menu} onClick={(e) => { const b = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu({ x: b.left, y: b.bottom }); }} /></span>
      </div>
      <div class="hkw-body" aria-live="off">
        {covered ? <WidgetCovered k={key} title={title} /> : says ? <div class="wv wv-empty">{f?.level === "glance" && f.glance?.icon && <Icon name={f.glance.icon} size={13} />} {says}</div>
          : f?.level === "redacted" && f.data ? <RedactedView data={f.data} limitedBy={f.limitedBy} rows={ROWS} />
          : full && <WidgetView data={full} size={homeSize(full, def?.sizes)} rows={ROWS} interactive={f?.interactive} app={w.app} onOpen={openWidgetTarget} onAction={(a) => runWidgetButton(w.app, a, () => void readWidget(w, true))} onMany={(list) => runWidgetMany(w.app, list, () => void readWidget(w, true))} />}
        {line && <WidgetStateLine tone={line.tone === "info" ? "muted" : line.tone} text={line.text} action={fix} />}
      </div>
      {menu && (
        <Popover x={menu.x} y={menu.y} width={220} onClose={() => setMenu(null)} label={title}>
          <MenuItem icon="popout" onClick={pick(open)}>Open</MenuItem>
          <CopyWidgetText w={w} title={title} onDone={() => setMenu(null)} />
          {count > 1 && <MenuSep />}
          {index > 0 && <MenuItem icon="left" shortcut={formatShortcut("Alt+ArrowLeft")} onClick={pick(() => onMove(-1))}>Move left</MenuItem>}
          {index < count - 1 && <MenuItem icon="right" shortcut={formatShortcut("Alt+ArrowRight")} onClick={pick(() => onMove(1))}>Move right</MenuItem>}
          <MenuSep />
          <MenuItem icon="x" onClick={pick(() => takeWidgetOff(w))}>Take off Home</MenuItem>
        </Popover>
      )}
      {detail && !covered && <Detail w={w} title={title} onClose={() => setDetail(false)} />}
    </li>
  );
}

export function HomeWidgets({ list }: { list: readonly SidebarWidget[] }) {
  useOnScreen(list);
  const box = useRef<HTMLUListElement>(null), refocus = useRef<string | null>(null);
  // Cards change places beside each other, and one taken off fades while the others close up.
  useRowMotion(box, list.map((w) => w.id));
  // A card that moved has the keyboard again.
  useLayoutEffect(() => {
    const id = refocus.current;
    refocus.current = null;
    if (id) box.current?.querySelector<HTMLElement>(`[data-hkw="${id}"] .hkw-open`)?.focus();
  });
  return (
    <ul ref={box} class="hkw-cards" aria-label="Widgets">
      {list.map((w, i) => <Card key={w.id} w={w} index={i} count={list.length} onMove={(dir) => { refocus.current = w.id; if (!moveWidgetOnHome(w, dir)) refocus.current = null; }} />)}
    </ul>
  );
}
