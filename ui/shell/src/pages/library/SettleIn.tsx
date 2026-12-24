// "Make it part of your day" (docs/design/builder-settle-in.md): right after an app from outside Mini was added, a few switches for
// what it really has: its reminders and jobs, its widget, search, a place in the sidebar. Each does it at once, the second press takes
// it back. Mini draws them and the press is the person's: an app, Builder included, cannot turn any of it on. Builder can ask for the
// same window later (`mini.builder.settle`); it never opens by itself again.
import { useEffect, useRef, useState } from "preact/hooks";
import { widgetPreset } from "@mini/types";
import { Button, Dialog, ErrorNote, Icon, Toggle, WidgetCard, formatShortcut, sampleNow, type WgData } from "@mini/kit";
import { api, explain, type ShellApp } from "../../api/client";
import { thingsRow } from "../../frame/picker/appThings";
import { keepInSight, openApp, sidebarAppSet } from "../../state/launcher";
import { changeLauncherSettings, forgetLauncherRow, launcherSettings } from "../../state/launcherSettings";
import { appById } from "../../state/store";
import { DASHBOARD_APP, addToDashboard, addToSidebar, onDashboard, removeFromDashboard, removeFromSidebar, sidebarFull, sidebarWidgets } from "../../state/widgets";
import { AppIcon, Loading } from "../common/ui";
import { addWords, settleRows, widgetOf, type SettleFacts, type SettleKind, type SettleRow, type SettleWidget } from "./settleInModel";
import "./settleIn.css";

const ROW_ICON: Record<SettleKind, string> = { work: "bell", widget: "grid", search: "search", pin: "pin" };

/** Widgets sent to a Dashboard that has not been open since, by app: its own list does not have them yet. */
const waiting = new Map<string, string>();

interface Read { app: ShellApp; rows: SettleRow[]; widget?: SettleWidget; picture?: WgData; add: string[] }

async function readApp(app: ShellApp, had: ShellApp["manifest"] | undefined): Promise<Read> {
  const widget = widgetOf(app.manifest);
  const board = appById.peek().get(DASHBOARD_APP)?.enabled === true;
  const boards = Boolean(widget?.placements.includes("dashboard") && board);
  const [running, there, live] = await Promise.all([
    api.running().then((l) => l.items.find((r) => r.appId === app.id), () => undefined),
    boards && widget ? onDashboard(app.id, widget.id).catch(() => false) : false,
    widget ? api.widgetRead(app.id, widget.id).then((s) => s.data, () => null) : null,
  ]);
  const inSide = sidebarWidgets.peek().some((w) => w.app === app.id);
  const to: SettleFacts["widgetTo"] = !widget || there || inSide || waiting.has(app.id) ? undefined
    : boards ? "dashboard" : widget.placements.includes("sidebar") && !sidebarFull.peek() ? "sidebar" : undefined;
  const { shown, hidden } = launcherSettings.peek(), row = thingsRow(app.id);
  const rows = settleRows({ app, had, running, widgetTo: to, searched: shown.includes(row) || hidden.includes(row), inSidebar: sidebarAppSet.peek().shown.some((a) => a.id === app.id) });
  // What it shows now, or the sample it came with while it has nothing to show.
  const picture = live && live.kind !== "empty" ? (live as WgData) : widget?.preview ? sampleNow(widget.preview as WgData) : undefined;
  const add = had ? [] : addWords(app.manifest);
  return { app, rows, ...(widget ? { widget } : {}), ...(picture ? { picture } : {}), add };
}

/** Does it, and answers how to take it back and, when there is more to say than usual, what to say. */
async function turnOn(kind: SettleKind, r: Read): Promise<{ back: () => Promise<void>; said?: string }> {
  const { app, widget } = r;
  if (kind === "work") {
    await api.runningAct(app.id, "enable");
    return { back: async () => { await api.runningAct(app.id, "disable"); } };
  }
  if (kind === "search") {
    const row = thingsRow(app.id);
    const ok = async (p: Promise<string | null>) => { const no = await p; if (no) throw new Error(no); };
    await ok(changeLauncherSettings({ do: "show", row }));
    return { back: () => ok(forgetLauncherRow(row)) };
  }
  if (kind === "pin") {
    const kept = keepInSight([app.id]);
    if (!kept) throw new Error("Mini could not put it there.");
    return { back: async () => kept.undo(), ...(kept.moved.length ? { said: `It is in the sidebar. ${kept.moved.join(" and ")} moved to All apps.` } : {}) };
  }
  if (!widget) throw new Error("This app has no widget to show.");
  const w = widget;
  if (r.rows.some((x) => x.kind === "widget" && x.title.includes("sidebar"))) {
    addToSidebar({ app: app.id, widget: w.id, size: w.size === "s" ? "s" : "m" });
    return { back: async () => { const at = sidebarWidgets.peek().find((x) => x.app === app.id && x.widget === w.id); if (at) removeFromSidebar(at.id); } };
  }
  const id = await addToDashboard({ widget: { appId: app.id, widget: w.id }, size: w.size });
  if (!id) throw new Error("The Dashboard did not take it.");
  waiting.set(app.id, id);
  return { back: async () => { await removeFromDashboard([id]); waiting.delete(app.id); } };
}

/** What the widget looks like, small. A picture: its rows cannot be pressed or read out here. */
function Picture({ r, w }: { r: Read; w: SettleWidget }) {
  const wide = w.size !== "s";
  return (
    <div class={`settle-pic${wide ? " wide" : ""}`} role="img" aria-label={`Picture of the ${w.title} widget`}>
      <div class="settle-pic-in" aria-hidden="true" inert>
        <WidgetCard size={wide ? "m" : "s"} title={w.title} icon={<AppIcon appId={r.app.id} name={r.app.manifest.name} size={16} />} preset={widgetPreset("glass")} data={r.picture ?? null} />
      </div>
    </div>
  );
}

function Row({ r, row }: { r: Read; row: SettleRow }) {
  const [on, setOn] = useState(false);
  const [said, setSaid] = useState<string>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const back = useRef<() => Promise<void>>();
  const live = useRef(true);
  useEffect(() => () => { live.current = false; }, []);
  const flip = async () => {
    // Not disabled while it works: that would take the keyboard off the switch.
    if (busy) return;
    setBusy(true); setError(undefined);
    try {
      if (back.current) { await back.current(); back.current = undefined; }
      else { const done = await turnOn(row.kind, r); back.current = done.back; if (live.current) setSaid(done.said ?? row.on); }
    } catch (e) { if (live.current) setError(explain(e)); }
    if (live.current) { setOn(Boolean(back.current)); setBusy(false); }
  };
  return (
    <li class="settle-row" data-settle={row.kind} data-on={on ? "" : undefined} aria-busy={busy || undefined}>
      <span class="settle-ic"><Icon name={ROW_ICON[row.kind]} size={16} /></span>
      <div class="settle-text">
        <div class="settle-t">{row.title}</div>
        <div class="settle-s" role="status">{on ? said : row.sub}</div>
        {error && <ErrorNote error={error} />}
      </div>
      {row.kind === "widget" && r.widget && r.picture && <Picture r={r} w={r.widget} />}
      <Toggle on={on} label={row.title} onChange={() => void flip()} />
    </li>
  );
}

/** Reads the app once it is in Mini's list. The rows stay as they were when it opened: one that was pressed stays to be pressed again. */
function useSettle(appId: string, had: ShellApp["manifest"] | undefined): Read | undefined {
  const app = appById.value.get(appId);
  const here = Boolean(app?.enabled);
  const [read, setRead] = useState<Read>();
  useEffect(() => {
    if (!app || !here || app.firstParty === true) return;
    let live = true;
    void readApp(app, had).then((r) => { if (live) setRead(r); });
    return () => { live = false; };
  }, [appId, here]);
  return read;
}

function Offer({ r, head }: { r: Read; head: boolean }) {
  if (!r.rows.length && !r.add.length) return null;
  return (
    <section class="settle" data-testid="settle-in" aria-label="Make it part of your day">
      {head && r.rows.length > 0 && <h3 class="settle-h">Make it part of your day</h3>}
      {r.rows.length > 0 && <ul class="settle-rows">{r.rows.map((row) => <Row key={row.kind} r={r} row={row} />)}</ul>}
      {r.add.length > 0 && <p class="settle-say">To add something from anywhere, press {formatShortcut("Mod+K")} and type {r.add.map((t, i) => <span key={t}>{i > 0 && " or "}<b>{t}</b></span>)}.</p>}
    </section>
  );
}

/** The step inside the window that says the app was added. Nothing when there is nothing left to offer. `had`: the app before this version. */
export function SettleIn({ appId, had }: { appId: string; had?: ShellApp["manifest"] }) {
  const r = useSettle(appId, had);
  return r ? <Offer r={r} head /> : null;
}

/** The same later, when the person asks for it. */
export function SettleDialog({ appId, onClose }: { appId: string; onClose: () => void }) {
  const r = useSettle(appId, undefined);
  const app = appById.value.get(appId);
  const name = app?.manifest.name ?? "This app";
  const open = Boolean(app?.enabled && app.manifest.views?.length);
  return (
    <Dialog title={`Make ${name} part of your day`} width={480} onClose={onClose} footer={<>
      <Button kind={open ? undefined : "primary"} onClick={onClose}>Done</Button>
      {open && app && <Button kind="primary" onClick={() => { openApp(app); onClose(); }}>Open {name}</Button>}
    </>}>
      {!r ? <Loading rows={2} /> : <>
        {!r.rows.length && <p class="settle-none">Everything it offers is on already. You can change it on its page in the Library.</p>}
        <Offer r={r} head={false} />
      </>}
    </Dialog>
  );
}
