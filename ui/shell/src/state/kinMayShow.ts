// Kin (labs.kin), round two hundred and fifty-five: may Kin offer a row's actions and name it, right now? One answer for every
// Kin place that offers or names a found row or a chat (frame/sidebar/kinFound*.ts, kinShowTab.ts, kinBeside.ts, kinBrowser.ts,
// and the palette through them).
//
// Kin used to refuse any row its app declared private (`shell.sidebar` `privacy: "private"`), but the sidebar itself draws such a
// row in full while only the person is looking, and steps it down only for other audiences (`redactSidebarEntry`, `@mini/types`,
// with state/audience.ts `audienceContext`). Mini's own Agent declares its rows private and marks no chat itself, so every
// found-row offer since round one hundred and ninety-two never showed for a real Agent chat. Now Kin follows what the sidebar
// shows: yes only while the row (and the chat it sits under) would be drawn in full now. Never for a row marked `private: true`
// or a redacted stand-in; for a private row, never while Mini is Presenting or locked, under an org ceiling, or while
// Glance-safe says someone else may be looking. A row its app does not declare private is drawn in full for every audience, so
// it stays a yes, as before. Pure reads with `peek`, no effect or subscription: callers ask at render and again at the press.
import { rowIsPrivate, sidebarRowsPrivate, widgetLevel } from "@mini/types";
import { audienceContext } from "./audience";
import { glanceAudience } from "./glanceSafeStore";
import { entries } from "./sidebar";
import type { SbEntry } from "./sidebarModel";
import { appById } from "./store";

type Row = Pick<SbEntry, "appId" | "id" | "private" | "redacted" | "parentId">;

/** Is `e` itself drawn in full on the sidebar now (not its parent). */
function shownInFull(e: Row): boolean {
  if (e.private === true || e.redacted) return false;
  const appPrivate = sidebarRowsPrivate(appById.peek().get(e.appId)?.manifest);
  if (!rowIsPrivate(appPrivate, e)) return true;
  // The same step the sidebar takes for this row (`redactSidebarEntry` asks `widgetLevel` with the sidebar as the surface:
  // Presenting, locked, the org's ceilings), and nothing while it may not be pressed (locked, even when the person lets widgets
  // show then), nor while Glance-safe says someone else may be looking, which the sidebar also treats as presenting.
  const d = widgetLevel("private", { ...audienceContext.peek(), surface: "sidebar" });
  return d.level === "full" && d.interactive && glanceAudience.peek() === "you";
}

/**
 * May Kin offer `e`'s actions and name it now: `e` is drawn in full on the sidebar, and so is the chat (or other row) it sits
 * under when that row is listed. False for a missing row.
 */
export function kinMayShow(e: Row | null | undefined): boolean {
  if (!e || !shownInFull(e)) return false;
  if (!e.parentId) return true;
  const parent = entries.peek().find((x) => x.appId === e.appId && x.id === e.parentId);
  return !parent || shownInFull(parent);
}
