// What is under a widget's row in the menu bar window when the person opens it there: a few rows with their tick boxes and buttons,
// the widget's own buttons, its one-line box, and the way into its app. Drawn with the kit's widget parts from what the main shell
// published (state/glanceUnfold.ts); a press names the button and the main shell finds it again before it runs.
import { useRef, useState } from "preact/hooks";
import { Button, Icon, WidgetActs, type WgAction, type WgData, WidgetRows } from "@mini/kit";
import { type GlanceAct, type GlanceWidgetButton, widgetKey } from "../../state/glanceModel";
import type { GlanceUnfoldButton, GlanceUnfolded } from "../../state/glanceUnfold";
import { glance, GLANCE_ADD_TIMEOUT_MS, sendGlanceAct } from "../../state/glancePresenter";
import { CLICK_GUARD_MS } from "../../state/trustModel";
import "./widgetUnfold.css";

type Named = { appId: string; widget: string };
export const unfoldedId = (w: Named) => `mb-unf-${widgetKey(w).replace(/[^A-Za-z0-9-]/g, "-")}`;

export const UnfoldMark = ({ open }: { open: boolean }) => <span class="mb-unf-mark" data-open={open ? "" : undefined} aria-hidden="true"><Icon name="down" size={12} /></span>;

/** Fold what is open, if anything is. The keyboard goes back to its row when it was inside. */
export function foldWidget(): boolean {
  const u = glance.peek()?.unfolded;
  if (!u) return false;
  const el = document.getElementById(unfoldedId(u));
  if (el?.contains(document.activeElement)) document.querySelector<HTMLElement>(`[aria-controls="${el.id}"]`)?.focus();
  void sendGlanceAct({ kind: "unfold", appId: u.appId, widget: u.widget, on: false });
  return true;
}

/** What is not in the rows, in one line: how many more, and how many of them have a name marked private, which is never shown here. */
export function restLine({ rows, more = 0, hidden = 0 }: Pick<GlanceUnfolded, "rows" | "more" | "hidden">): string {
  const names = hidden === 1 ? "a private name" : "private names";
  if (!rows.length) return hidden ? `${Math.max(more, hidden)} here, with ${names}` : "";
  if (!more) return "";
  return hidden ? `+${more} more, ${hidden >= more ? "with" : `${hidden} with`} ${names}` : `+${more} more`;
}

/** `onRow` is the button the row itself has: it is not offered twice. */
export function Unfolded({ u, title, onRow }: { u: GlanceUnfolded; title: string; onRow?: GlanceWidgetButton }) {
  const [failed, setFailed] = useState("");
  // The rows move up after a tick: the second click of a double click would land on the next one, so it is let go.
  const now = JSON.stringify([u.rows.map((r) => r.key), u.actions]);
  const seen = useRef({ now, at: 0 });
  if (seen.current.now !== now) seen.current = { now, at: Date.now() };

  const name = { appId: u.appId, widget: u.widget };
  const presses = new Map<WgAction, GlanceAct>();
  const button = (b: GlanceUnfoldButton, row?: string): WgAction => {
    const a: WgAction = { ...b };
    presses.set(a, { kind: "widget", ...name, id: b.id, label: b.label, ...(row === undefined ? {} : { row }) });
    return a;
  };
  const send = async (act: GlanceAct, waitMs?: number): Promise<boolean> => {
    setFailed("");
    const r = await (waitMs ? sendGlanceAct(act, waitMs) : sendGlanceAct(act));
    if (!r.ok) setFailed(r.message || "That did not work");
    return r.ok;
  };
  const run = (a: WgAction): Promise<boolean> | boolean => {
    const act = presses.get(a);
    if (act) return Date.now() - seen.current.at >= CLICK_GUARD_MS && send(act);
    // Not one of the buttons: the box, with what was typed in it.
    const { text } = (a.input ?? {}) as { text?: string };
    return !!u.add && !!text && send({ kind: "widgetAdd", ...name, id: u.add.id, text }, GLANCE_ADD_TIMEOUT_MS);
  };
  const data: WgData = {
    kind: u.timeline ? "timeline" : "list",
    items: u.rows.map((r) => ({ id: r.key, title: r.title, subtitle: r.sub, badge: r.badge, tint: r.tint, icon: r.icon, time: r.at, action: r.button && button(r.button, r.key) })),
    actions: u.actions.filter((a) => a.id !== onRow?.id || a.label !== onRow.label).map((a) => button(a)),
    add: u.add && { ...u.add, field: "text" },
  };
  const rest = restLine(u);
  return (
    <section class="mb-unf wv" id={unfoldedId(u)} aria-label={title}
      // The box keeps its keys to itself: Escape in an empty one folds the row, like anywhere else here.
      onKeyDownCapture={(e) => { if (e.key === "Escape" && e.target instanceof HTMLInputElement && !e.target.value) { e.preventDefault(); e.stopPropagation(); foldWidget(); } }}>
      {u.rows.length > 0 && <WidgetRows d={data} act={{ run }} max={u.rows.length} now={Date.now()} count={false} />}
      {rest && <div class="mb-unf-rest num">{rest}</div>}
      {!u.rows.length && !rest && !u.actions.length && !u.add && <div class="mb-unf-rest">Nothing here right now.</div>}
      <WidgetActs d={data} act={{ run }} />
      {failed && <div class="mb-err" role="alert">{failed}</div>}
      <Button size="sm" kind="ghost" onClick={() => { void sendGlanceAct({ kind: "open", target: { appId: u.appId } }); }}>Open {u.appName}</Button>
    </section>
  );
}
