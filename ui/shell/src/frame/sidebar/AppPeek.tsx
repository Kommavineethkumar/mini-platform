// Peek cards (docs/design/spaces.md): resting on an app's button in the sidebar, or stopping on it with the keyboard, opens a card with what is
// new or next in that app and a few of its own commands, without opening it. A closed folder, and a space that is not in front, open one that
// lists the apps something waits in. What they say comes from state/appWaits.ts, the app's own widgets (state/widgets.ts) and its commands
// (state/appPeek.ts); when a card opens and closes is the kit's (hovercard.tsx), as for a tab's card.
import type { ComponentChildren } from "preact";
import { useEffect, useState } from "preact/hooks";
import { AppIcon, HoverCard, Icon, RollingNumber, dismissHoverCard, useCountdown, useHoverCard, WidgetSkeleton, type HoverCardHandle } from "@mini/kit";
import type { WidgetData } from "@mini/types";
import { api, type ShellApp } from "../../api/client";
import { chooseWidget, chosenWidget, peekFirst, peeksShown, peekWidgets, pressQuick, quickOf, saysSomething, type PeekWidget } from "../../state/appPeek";
import { appWords, groupWords, liveOf, rowsCalling, waitsIn, waitsOf, type AppWaits } from "../../state/appWaits";
import { categoryIcon, openApp } from "../../state/launcher";
import { openItem } from "../../state/now";
import type { NowItem } from "../../state/nowModel";
import { openRows } from "../../state/openApps";
import { appById, dragging, islands } from "../../state/store";
import { audienceFilter } from "../../state/widgetAudience";
import { runWidgetButton } from "../../state/widgetButton";
import { fixWidget, widgetLine } from "../../state/widgetLine";
import { openWidgetTarget, readWidget, unwatchWidgets, watchWidgets, widgetStates } from "../../state/widgets";
import { instanceKey } from "../../state/widgetsModel";
import { WidgetView } from "../WidgetView";
import { sidebarCommand, sidebarCreate } from "./commands";
import { sbDrag } from "./dnd";
import { RunMark } from "./RunMark";
import { canLieOver, OverPages } from "./siteCard";
import { carrying } from "./spacesDrag";
import "./appPeek.css";

/** The room a card has: the widget's rows it shows. */
const ROWS = 4;
/** A widget that takes longer than this no longer holds back the choice of which one to open at. */
const WAIT_MS = 900;

/** The card of one button: `off` while its menu is open or it has none. Spread `props` on the button after its own handlers were joined in. */
export function usePeek(id: string, off = false): { hc: HoverCardHandle; on: boolean } {
  const on = peeksShown.value && !off && !dragging.value && !sbDrag.value && !carrying.value;
  return { hc: useHoverCard({ id: `peek:${id}`, disabled: !on }), on };
}

/** A card over the app's button. A press in it never takes the keyboard's place, which would close the card before the press lands. */
function Card({ hc, fits, beside, children }: { hc: HoverCardHandle; fits: string; beside?: boolean; children: ComponentChildren }) {
  if (!hc.open || !hc.anchor || !hc.describedBy) return null;
  const wide = canLieOver();
  return (
    <HoverCard anchor={hc.anchor} id={hc.describedBy} fits={fits} wide={wide} beside={beside} live>
      {wide && <OverPages />}
      {/* biome-ignore lint/a11y/noStaticElementInteractions: it only keeps the keyboard where it is; what can be pressed are the buttons in it */}
      <div class="pk" onMouseDown={(e) => e.preventDefault()}>{children}</div>
    </HoverCard>
  );
}
const go = (run: () => void) => () => { dismissHoverCard(); run(); };

/** The mark something waits with: a raised hand for an answer, a number, or a dot. `quiet`: drawn in a list, where nothing pulses. */
export function WaitMark({ needs, count, fresh }: { needs: boolean; count: number; fresh: boolean }) {
  return needs ? <RunMark phase="needs" /> : count ? <span class="pk-n num" aria-hidden="true">{count > 99 ? "99+" : count}</span> : fresh ? <span class="pk-dot" aria-hidden="true" /> : null;
}

/** What the app has running or waiting, as Right now in the top bar has it: how far it is, and a press goes to it. */
function Doing({ x }: { x: NowItem }) {
  return (
    <button type="button" class="pk-now" tabIndex={-1} data-waits={x.waits ? "" : undefined} onClick={go(() => openItem(x))}>
      {x.waits ? <RunMark phase="needs" /> : x.part === undefined && !x.stale ? <RunMark phase="working" agent={x.group === "agents"} /> : <Icon name={x.icon} size={14} />}
      <span class="t">{x.title}</span>
      {(x.short || x.sub) && <span class="n num">{x.short || x.sub}</span>}
      {x.part !== undefined && <span class="pk-bar" aria-hidden="true"><i style={{ width: `${Math.round(x.part * 100)}%` }} /></span>}
    </button>
  );
}

/** One widget of the app, as it is wherever the shell draws it. Its box to type in is left out: a card never takes the keyboard. */
function PeekBody({ w }: { w: PeekWidget }) {
  const key = instanceKey(w.app, w.widget), st = widgetStates.value[key];
  const live = useCountdown(st?.data);
  const f = live ? audienceFilter(live, w.privacy, "sidebar", key) : null;
  const state = widgetLine({ id: `peek-${w.widget}`, app: w.app, widget: w.widget }, st);
  const data = f?.level === "full" && st?.status !== "off" ? f.data as unknown as WidgetData | undefined : undefined;
  return (
    <>
      {data ? <WidgetView data={{ ...data, add: undefined }} rows={ROWS} size="m" interactive={f?.interactive} app={w.app} onOpen={(o) => go(() => openWidgetTarget(o))()} onAction={(x) => runWidgetButton(w.app, x, () => void readWidget({ app: w.app, widget: w.widget }, true))} />
        : f ? <p class="pk-line">{st?.status === "off" ? "Nothing to show while it is off." : "Hidden. Show it again in the sidebar's widgets."}</p>
        : !st ? <WidgetSkeleton /> : !state.line && <p class="pk-line">Nothing to show yet.</p>}
      {state.line && <p class="pk-line" data-tone={state.line.tone}><span>{state.line.text}</span>{state.line.action && <button type="button" tabIndex={-1} onClick={() => { const a = state.line?.action; if (a !== "resume" && a !== "retry") dismissHoverCard(); fixWidget({ id: `peek-${w.widget}`, app: w.app, widget: w.widget }, state); }}>{state.line.actionLabel}</button>}</p>}
    </>
  );
}

/** The app's widgets: read while the card is open, one shown at a time, the ones with nothing to say left out beside one that has. */
function PeekWidgets({ a, list }: { a: ShellApp; list: PeekWidget[] }) {
  const [at, setAt] = useState<string | null>(null);
  const [late, setLate] = useState(false);
  useEffect(() => {
    const holder = `peek:${a.id}`;
    void watchWidgets(holder, list.map((w) => ({ app: w.app, widget: w.widget })));
    const t = setTimeout(() => setLate(true), WAIT_MS);
    return () => { clearTimeout(t); void unwatchWidgets(holder); };
  }, [a.id]);
  const states = widgetStates.value, seen = list.map((w) => ({ widget: w.widget, data: states[instanceKey(w.app, w.widget)]?.data as WidgetData | null | undefined, there: !!states[instanceKey(w.app, w.widget)] }));
  const ready = late || seen.every((s) => s.there);
  const first = ready ? peekFirst(seen, chosenWidget(a.id), Date.now()) : undefined;
  // Once it is open at one it stays there: news in another never swaps what is being read.
  useEffect(() => { if (!at && first) setAt(first); }, [at, first]);
  const w = list.find((x) => x.widget === (at ?? first));
  if (!w) return <div class="pk-body"><WidgetSkeleton /></div>;
  const tabs = list.filter((x) => x === w || saysSomething(seen.find((s) => s.widget === x.widget)?.data));
  return (
    <div class="pk-body">
      <div class="pk-tabs">
        {tabs.map((x) => tabs.length === 1 ? <span key={x.widget} class="pk-tab">{x.title}</span>
          : <button key={x.widget} type="button" class="pk-tab" tabIndex={-1} aria-pressed={x === w} onClick={() => { chooseWidget(a.id, x.widget); setAt(x.widget); }}>{x.title}</button>)}
      </div>
      <PeekBody key={w.widget} w={w} />
    </div>
  );
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Whether an app has more to say than its name: only then does it have a card. */
export const hasPeek = (a: ShellApp): boolean => a.enabled && (peekWidgets(a).length > 0 || quickOf(a).length > 0);

export function AppPeek({ a, hc, beside, more }: { a: ShellApp; hc: HoverCardHandle; /** At its end rather than under it: in the icon rail the next apps are under it. */ beside?: boolean; /** A line of the tooltip the card stands in for. */ more?: string }) {
  if (!hc.open) return null;
  const w = waitsOf(a.id), doing = liveOf(a.id).slice(0, 3), rows = rowsCalling(a.id, 3).filter((r) => !doing.some((x) => x.title === r.e.title)), widgets = peekWidgets(a), quick = quickOf(a);
  const open = openRows.value.some((r) => r.appId === a.id);
  const words = cap(appWords(w)) || (open ? "Open" : "");
  const seen = widgets.map((x) => { const d = widgetStates.value[instanceKey(x.app, x.widget)]?.data as WidgetData | undefined; return `${d?.kind ?? ""}${Math.min(d?.items?.length ?? 0, ROWS)}${d?.footer ? "f" : ""}`; });
  return (
    <Card hc={hc} beside={beside} fits={[words, rows.length, doing.length, ...seen].join()}>
      <button type="button" class="pk-head" tabIndex={-1} onClick={go(() => openApp(a))}>
        <AppIcon src={api.iconUrl(a.id)} size={28} fallback={categoryIcon(a)} />
        <span class="pk-id"><span class="t">{a.manifest.name}</span>{words && <span class="s" data-needs={w.needs ? "" : undefined}>{words}</span>}</span>
        <span class="pk-go" aria-hidden="true"><Icon name="right" size={14} /></span>
      </button>
      {more && <p class="pk-line">{more}</p>}
      {doing.map((x) => <Doing key={x.key} x={x} />)}
      {rows.length > 0 && (
        <div class="pk-rows">
          {rows.map(({ e, asks }) => (
            <button key={e.id} type="button" class="pk-row" tabIndex={-1} onClick={go(() => void sidebarCommand(e, "activate"))}>
              <WaitMark needs={asks} count={0} fresh />
              <span class="t">{e.title}</span>{e.subtitle && <span class="s">{e.subtitle}</span>}
            </button>
          ))}
        </div>
      )}
      {widgets.length > 0 && <PeekWidgets key={a.id} a={a} list={widgets} />}
      {quick.length > 0 && (
        <div class="pk-quick">
          {quick.map((q) => <button key={q.id} type="button" class="pk-act" tabIndex={-1} onClick={go(() => { if (q.do === "new") void sidebarCreate(a.id); else pressQuick(q); })}><Icon name={q.icon} size={14} /><span class="t">{q.label}</span></button>)}
        </div>
      )}
    </Card>
  );
}

/** What waits in a closed folder or in another space: its apps, each with what it is, a press away. */
export function GroupPeek({ hc, face, name, ids, openIn, foot }: { hc: HoverCardHandle; face: ComponentChildren; name: string; ids: readonly string[]; /** Goes there before the app opens. */ openIn?: () => void; foot?: ComponentChildren }) {
  if (!hc.open) return null;
  const all = waitsIn(ids), shown = all.apps.slice(0, 6);
  // The count stands at the end of the row, so words under the name are for what the app itself says.
  const under = (id: string, w: AppWaits) => liveOf(id)[0]?.title || islands.value[id]?.text || rowsCalling(id, 1)[0]?.e.title || (w.count && !w.needs ? "" : cap(appWords(w)));
  return (
    <Card hc={hc} fits={`${shown.length}`}>
      <div class="pk-head pk-group">{face}<span class="pk-id"><span class="t">{name}</span><span class="s" data-needs={all.needs ? "" : undefined}>{cap(groupWords(all))}</span></span>{foot}</div>
      <div class="pk-rows">
        {shown.map((id) => {
          const a = appById.value.get(id), w = waitsOf(id);
          return a && (
            <button key={id} type="button" class="pk-row pk-app" tabIndex={-1} onClick={go(() => { openIn?.(); openApp(a); })}>
              <AppIcon src={api.iconUrl(id)} size={20} fallback={categoryIcon(a)} />
              <span class="pk-two"><span class="t">{a.manifest.name}</span>{under(id, w) && <span class="s">{under(id, w)}</span>}</span>
              <WaitMark {...w} />
            </button>
          );
        })}
      </div>
      {all.apps.length > shown.length && <p class="pk-line">{all.apps.length - shown.length} more</p>}
    </Card>
  );
}

/**
 * The marks on a tile's corners, for an app, a folder or a space alike: the count above, and below it the raised hand of what waits for an answer.
 * Without either, a dot says that something is new.
 */
export function TileMarks({ w, badge }: { w: Pick<AppWaits, "needs" | "count" | "fresh">; badge?: { current: HTMLSpanElement | null } }) {
  return (
    <>
      {w.count > 0 && <span ref={badge} class="sb-badge num" aria-hidden="true"><RollingNumber value={w.count > 99 ? "99+" : w.count} /></span>}
      {w.needs ? <span class="app-run"><RunMark phase="needs" /></span> : !w.count && w.fresh && <span class="dot" aria-hidden="true" />}
    </>
  );
}
