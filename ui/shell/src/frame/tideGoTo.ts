// Tide (command.html#tide): "an item opens in the pane that owns it". Since round twenty-seven a live notice an app raised
// says which app sent it ("From Notes"), but only the Missed notices tray (its own switch, off) could take the person to
// the pane that sent it. Under the Tide switch itself, a live toast from an app whose pane is open in this workspace, and
// is not the pane the person is already in, now offers Go to Notes. Only that press moves focus to that pane, the way the
// tray's Open does (`tidePane`): nothing in the app runs, the toast stays with its own action, and once the pane is
// focused the button goes. A pane that is closed or in another workspace offers nothing here (the tray says why). Mini's
// own notices have no pane, so no button. It never answers, hides or times a request: requests are not plain toasts.
//
// Open beside (the hub's "or splits beside the focused pane"): when the pane that sent a live notice is closed, or its
// app is not open in this workspace, the toast offers Open Notes beside instead, by the same rule as the Missed notices
// tray (`tideBeside`): the app is installed and on, its first view can be a pane, the notice is not from another
// workspace, and a column is free, so it never closes a pane (with no free column the toast offers nothing; the tray
// says why). Only that press opens the app at its start in a new pane beside the focused one; the toast stays with its
// own action, which is never run, and now belongs to the new pane, so if it is missed the tray's Open goes there.
import { labTide } from "../state/labSignals";
import { recordLabUse } from "../state/labUse";
import { findItem, type ShellLayout } from "../state/layout";
import { openOnStage } from "../state/stageMode";
import { activeWorkspaceId, appById, focusView, focusedId, layout, maxPanes, openView, toasts, type NoticeSource, type ToastItem } from "../state/store";
import { focusFrontView } from "./focusReturn";
import { besideApp, tideBeside, tidePane } from "./TideLine";
import { noticeSourceMark } from "./tideSource";

/** A name longer than this would crowd the toast's buttons: the button says "Go to its pane" instead. */
export const GO_TO_NAME_MAX = 20;

/** The button's words for an app named `name`. */
export function goToLabel(name: string): string {
  const n = name.trim();
  return n && n.length <= GO_TO_NAME_MAX ? `Go to ${n}` : "Go to its pane";
}

/** The pane a live notice can take the person to, read from the layout as it is now, or null: a shell notice, a pane
 *  that is closed or in another workspace, or the pane (or, for a notice the host raised with no pane, the app) the
 *  person is already in. */
export function goToPane(t: Pick<ToastItem, "source" | "from">, l: ShellLayout, workspace: string, focused: string | null, name: string): { item: string } | null {
  const src = t.source;
  if (!src || src.app === "core") return null;
  const p = tidePane(src, l, workspace, name);
  if (!p || "why" in p || p.item === focused) return null;
  if (!src.item && focused && findItem(l, focused)?.appId === src.app) return null;
  return p;
}

const nameOf = (id: string) => appById.peek().get(id)?.manifest.name;

/** What the toast offers: the button's words and the pane, or null. Reads the layout, focus and workspace signals, so a
 *  component that calls it draws again when any of them changes. */
export function goToFor(t: ToastItem): { label: string; item: string } | null {
  if (!t.source || t.source.app === "core") return null;
  const mark = noticeSourceMark(t, nameOf);
  if (!mark) return null;
  const p = goToPane(t, layout.value, activeWorkspaceId.value, focusedId.value, mark.name);
  return p ? { label: goToLabel(mark.name), item: p.item } : null;
}

/** The press: read the layout again (it may have changed since the toast was drawn) and focus the pane, putting the
 *  keyboard there. Nothing with Tide off or when there is no longer a pane to go to. Returns whether it moved. */
export function goToPress(t: ToastItem): boolean {
  if (!labTide.peek()) return false;
  const mark = noticeSourceMark(t, nameOf);
  if (!mark) return false;
  const p = goToPane(t, layout.peek(), activeWorkspaceId.peek(), focusedId.peek(), mark.name);
  if (!p) return false;
  recordLabUse("tide");
  openOnStage(() => focusView(p.item));
  focusFrontView();
  return true;
}

/** Open beside's words for an app named `name`. */
export function besideLabel(name: string): string {
  const n = name.trim();
  return n && n.length <= GO_TO_NAME_MAX ? `Open ${n} beside` : "Open beside";
}

/** The app a live notice can open beside the focused pane, read from the layout as it is now, or null: a shell notice,
 *  a pane Go to can reach (or the one the person is in), another workspace's notice, an app that is off or can't be a
 *  pane, or no free column. */
export function besidePane(t: Pick<ToastItem, "source">, l: ShellLayout, workspace: string, name: string, room: number): { app: string } | null {
  const src = t.source;
  if (!src || src.app === "core") return null;
  const b = tideBeside(src, tidePane(src, l, workspace, name), l, workspace, besideApp(src.app), room);
  return b && "app" in b ? b : null;
}

/** What the toast offers: Open beside's words and the app, or null. Reads the layout, workspace, room and apps signals. */
export function besideFor(t: ToastItem): { label: string; app: string } | null {
  if (!t.source || t.source.app === "core") return null;
  const mark = noticeSourceMark(t, nameOf);
  if (!mark) return null;
  const b = besidePane(t, layout.value, activeWorkspaceId.value, mark.name, maxPanes.value);
  return b ? { label: besideLabel(mark.name), app: b.app } : null;
}

/** The press: read everything again, open the app in a new pane beside the focused one (focusing it), and make the
 *  notice belong to that pane. Nothing with Tide off, or when a pane can now be reached, the app went off or no column
 *  is free. Returns the new pane's id, or null. */
export function besidePress(t: ToastItem): string | null {
  if (!labTide.peek()) return null;
  const mark = noticeSourceMark(t, nameOf);
  if (!mark) return null;
  const ws = activeWorkspaceId.peek();
  const b = besidePane(t, layout.peek(), ws, mark.name, maxPanes.peek());
  if (!b) return null;
  let id = null as string | null; // set inside openOnStage, which runs at once
  openOnStage(() => {
    id = openView({ appId: b.app, slot: "pane", placement: "beside", newInstance: true });
    if (!id) return;
    const source: NoticeSource = ws ? { app: b.app, item: id, workspace: ws } : { app: b.app, item: id };
    toasts.value = toasts.value.map((x) => (x.id === t.id ? { ...x, source } : x));
  });
  if (id) focusFrontView();
  return id;
}
