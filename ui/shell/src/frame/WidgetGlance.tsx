// Widgets at a glance (labs.widgetglance): every widget the person keeps in the sidebar and the top bar, once each, as one calm sheet
// of cards over whatever they are doing. Buttons, ticks and boxes work as they do in the top bar's card (TopbarPeek.tsx), and what a
// button did is said in its own card. The first card has the focus; the arrow keys move between cards and Tab goes into one. The kit's
// Dialog holds it: native pages step aside, Escape or a press outside closes it, and the focus goes back where it was.
//
// What each card draws has been through the shared redaction function at the person's own level, as on the sidebar: while Presenting
// it shows no private line and nothing to press. While Mini is locked it does not open (state/widgetGlance.ts).
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Dialog, Empty, Icon, useCountdown, WidgetCard, WidgetSkeleton, WidgetStateLine, type WgActions, type WgData } from "@mini/kit";
import { normalizeWidgetStyle, widgetPreset, type WidgetData, type WidgetOpen } from "@mini/types";
import { WidgetIcon } from "./widgetIcon";
import { appById, openCore } from "../state/store";
import { audienceFilter } from "../state/widgetAudience";
import { isCovered } from "../state/widgetsCovered";
import { runWidgetButton, runWidgetMany } from "../state/widgetButton";
import { closeWidgetGlance, widgetsAtAGlance } from "../state/widgetGlance";
import { fixWidget, widgetLine } from "../state/widgetLine";
import { titleWithChoice } from "../state/widgetOptions";
import { openWidgetTarget, readWidget, unwatchWidgets, watchWidgets, widgetNow, widgetStates } from "../state/widgets";
import { instanceKey, type SidebarWidget } from "../state/widgetsModel";
import { peekFooter } from "./TopbarPeek";
import { useSaid } from "./useSaid";
import { WidgetCovered } from "./WidgetCovered";
import { RedactedView } from "./WidgetView";
import "./widgetGlance.css";

const HOLDER = "widget-glance";
const ROWS = 4;

const go = (to: WidgetOpen) => { closeWidgetGlance(); openWidgetTarget(to); };

function GlanceCard({ w, first, tab, onFocus, onKeyDown }: { w: SidebarWidget; first: boolean; tab: boolean; onFocus: () => void; onKeyDown: (e: KeyboardEvent) => void }) {
  const app = appById.value.get(w.app);
  const def = app?.manifest.widgets?.find((x) => x.id === w.widget);
  const key = instanceKey(w.app, w.widget, w.input), covered = isCovered(key), st = widgetStates.value[key];
  const live = useCountdown(st?.data);
  const { said: told, say, clear } = useSaid();
  const said = covered ? null : told;
  if (!app || !def) return null;
  const name = app.manifest.name, title = titleWithChoice(w, def.title);
  const f = live ? audienceFilter(live, def.privacy, "sidebar", key) : null;
  const full = f?.level === "full" ? f.data as unknown as WidgetData | undefined : undefined;
  const drawn = f?.level === "glance" ? f.glance : undefined;
  const state = widgetLine(w, st);
  const { taken } = state, line = covered ? null : state.line;
  const foot = peekFooter(full?.footer, { app: w.app, name, view: def.detail?.view });
  const act = f?.interactive ? {
    open: go,
    run: (a: Parameters<typeof runWidgetButton>[1]) => { clear(); return runWidgetButton(w.app, a, () => void readWidget(w, true), say); },
    runMany: (list: Parameters<typeof runWidgetMany>[1]) => { clear(); return runWidgetMany(w.app, list, () => void readWidget(w, true), say); },
  } as unknown as WgActions : undefined;
  const style = normalizeWidgetStyle(w.style);
  const body = covered ? <WidgetCovered k={key} title={def.title} /> : full ? undefined
    : f?.level === "redacted" && f.data ? <RedactedView data={f.data} limitedBy={f.limitedBy} rows={ROWS} />
    : drawn?.text ? <div class="wv wv-empty">{drawn.icon && <Icon name={drawn.icon} size={13} />} {drawn.text}</div>
    : f?.level === "hidden" ? <div class="wv wv-empty">Hidden for privacy.</div>
    : !st ? <WidgetSkeleton />
    : <div class="wv wv-empty">Nothing to show right now.</div>;
  return (
    // biome-ignore lint/a11y/useSemanticElements: a card the arrow keys move to, not a form group; a fieldset would bring form chrome
    <div role="group" class="wgl-card" data-wgl-card="" data-widget={`${w.app}/${w.widget}`} aria-label={`${title}, ${name}`} tabIndex={tab ? 0 : -1} autofocus={first} onFocus={onFocus} onKeyDown={onKeyDown as never}>
      <WidgetCard size="m" title={title} icon={<WidgetIcon app={w.app} widget={w.widget} size={18} />} style={style} preset={widgetPreset(style.preset)}
        data={full ? { ...full, footer: foot.footer } as unknown as WgData : undefined} body={body} act={act} rows={ROWS} now={widgetNow.value} />
      {line && <WidgetStateLine tone={line.tone === "info" ? "muted" : line.tone} text={line.said ? "" : line.text} action={line.action && line.actionLabel ? { label: line.actionLabel, onClick: () => { if (taken || line.action === "enable" || line.action === "install" || line.action === "choose" || line.action === "signin") closeWidgetGlance(); fixWidget(w, state); } } : undefined} />}
      <div class="wgl-f">
        <span class="wgl-said" role="status">{said ? <><Icon name="check" size={13} /><span class="t">{said.text}</span></> : <span class="t">{foot.beside}</span>}</span>
        {said?.undo && <button type="button" class="btn ghost sm" onClick={() => { const undo = said.undo; clear(); undo?.(); }}>Undo</button>}
        <button type="button" class="btn ghost sm" onClick={() => go({ app: w.app, view: def.detail?.view, params: def.detail?.params })}>Open {name}</button>
      </div>
    </div>
  );
}

/** How far an arrow key moves among `n` cards standing in rows of `cols`. In one row, up and down go to the one before and after. */
export function cardStep(key: string, cols: number, n: number, rtl: boolean): number | null {
  if (key === (rtl ? "ArrowLeft" : "ArrowRight")) return 1;
  if (key === (rtl ? "ArrowRight" : "ArrowLeft")) return -1;
  const row = cols >= n ? 1 : cols;
  return key === "ArrowDown" ? row : key === "ArrowUp" ? -row : null;
}

export function WidgetGlance() {
  const list = widgetsAtAGlance.value;
  const grid = useRef<HTMLDivElement>(null);
  const [cur, setCur] = useState<string>();
  const sig = list.map((w) => instanceKey(w.app, w.widget, w.input)).join("|");
  // The host refreshes what is on screen, and stops when the sheet closes.
  useEffect(() => {
    if (!sig) return;
    void watchWidgets(HOLDER, list.map((w) => ({ app: w.app, widget: w.widget, input: w.input })));
    return () => { void unwatchWidgets(HOLDER); };
  }, [sig]);
  const at = Math.max(0, list.findIndex((w) => w.id === cur));
  const onKeyDown = (e: KeyboardEvent) => {
    // In a box the arrow keys belong to the words.
    if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || (e.target as Element).matches("input, textarea, select")) return;
    const cards = [...(grid.current?.querySelectorAll<HTMLElement>("[data-wgl-card]") ?? [])];
    const from = cards.findIndex((c) => c.contains(e.target as Node));
    const head = cards[0];
    if (from < 0 || !head || !grid.current) return;
    const cols = cards.filter((c) => c.offsetTop === head.offsetTop).length;
    const step = cardStep(e.key, cols, cards.length, getComputedStyle(grid.current).direction === "rtl");
    const to = e.key === "Home" ? 0 : e.key === "End" ? cards.length - 1 : step === null ? null : from + step;
    if (to === null) return;
    e.preventDefault();
    cards[to]?.focus();
  };
  const gallery = () => { closeWidgetGlance(); openCore("widgets"); };
  if (!list.length) {
    return (
      <Dialog title="Widgets at a glance" width={440} onClose={closeWidgetGlance}>
        <Empty icon="grid" title="No widgets yet" sub="Add one to the sidebar or the top bar and it shows here too." action={<Button kind="primary" onClick={gallery}>Open the Widget Gallery</Button>} />
      </Dialog>
    );
  }
  return (
    <Dialog title="Widgets at a glance" width={list.length === 1 ? 440 : list.length === 2 || list.length === 4 ? 780 : 1120} onClose={closeWidgetGlance}
      footer={<><span style={{ flex: 1 }} /><Button kind="ghost" onClick={gallery}>Widget gallery</Button></>}>
      <div ref={grid} class="wgl-grid">
        {list.map((w, i) => <GlanceCard key={instanceKey(w.app, w.widget, w.input)} w={w} first={i === 0} tab={i === at} onFocus={() => setCur(w.id)} onKeyDown={onKeyDown} />)}
      </div>
    </Dialog>
  );
}
