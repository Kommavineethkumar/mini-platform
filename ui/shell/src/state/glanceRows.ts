// The menu bar's "Working now" and "Pick up where you left off", from the rows apps publish to the sidebar. The Agent posts no island
// activity for a chat's run, so without these the menu bar said "Up to date" while the Agent was at work. Pure.
import type { GlanceRecent, GlanceWork } from "./glanceModel";
import { AGENT_APP, runsFrom } from "./pointerTail";
import { keyOf, timeOf, type SbEntry } from "./sidebarModel";

type NameOf = (appId: string) => string;

/** Every live run, the ones that wait for the person first. A private row says only whose run it is. */
export function workFrom(entries: readonly SbEntry[], nameOf: NameOf): GlanceWork[] {
  const all = runsFrom(entries).map((r): GlanceWork => {
    const hidden = r.entry.redacted === true || r.entry.private === true;
    return {
      key: keyOf(r.entry), appId: r.appId, appName: nameOf(r.appId),
      title: (hidden ? "" : r.title) || nameOf(r.appId),
      line: r.waiting ? "Waiting for you" : hidden ? "Working…" : r.entry.title || "Working…",
      ...(r.waiting ? { waiting: true as const } : {}), canStop: true,
    };
  });
  return [...all.filter((w) => w.waiting), ...all.filter((w) => !w.waiting)];
}

/** A chat put away in the menu bar window. The Agent lists its chats in the sidebar from its own view, which looks only while it can be
 *  seen, so one begun with Mini's window closed would be missing until the person opens Mini. It is dropped once its row is there. */
export interface LeftChat { id: string; title: string; at: number; workspace: string }
export const LEFT_CHATS_MAX = 5;
export const leftChatEntry = (c: LeftChat): SbEntry => ({ appId: AGENT_APP, id: c.id, kind: "chat", title: c.title, lastActiveAt: c.at });

/** The chats and terminal sessions last used, newest first: not one that is at work (it is above), private, or the one held here. */
export function recentFrom(entries: readonly SbEntry[], nameOf: NameOf, heldChat?: string): GlanceRecent[] {
  const busy = new Set(entries.filter((e) => e.kind === "run" && e.state?.agent && e.parentId).map((e) => `${e.appId}\u001f${e.parentId}`));
  return entries
    .filter((e) => (e.kind === "chat" || e.kind === "session") && !e.redacted && !e.private && !!e.title.trim() && timeOf(e) !== undefined
      && !busy.has(keyOf(e)) && !(e.appId === AGENT_APP && e.id === heldChat))
    .sort((a, b) => (timeOf(b) ?? 0) - (timeOf(a) ?? 0))
    .map((e) => { const at = timeOf(e); return { key: keyOf(e), appId: e.appId, appName: nameOf(e.appId), title: e.title.trim(), ...(at !== undefined ? { at } : {}), ...(e.appId === AGENT_APP && e.kind === "chat" ? { here: true as const } : {}) }; });
}
