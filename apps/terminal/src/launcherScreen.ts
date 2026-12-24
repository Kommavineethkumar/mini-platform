// "Switch to a terminal session" in Mini's launcher (`launcher.commands` in the manifest, CONTRACT § 5 "Launcher screens"): the
// shells as rows, running ones first. Titles and folders only, never what a session shows. Data only: Mini draws it. Pure.
import type { PtySession } from "@mini/sdk";
import type { LauncherAnswer, LauncherItem, LauncherTag } from "@mini/types";
import { orderSessions, type SessionView } from "./sessions";

export const LAUNCHER_SESSIONS = 60;

/** One line without control characters (a program in the shell sets its title and folder), at most `max` long. */
const oneLine = (s: string, max: number): string => s.replace(/[\s\p{Cc}]+/gu, " ").trim().slice(0, max);

function stateTag(v: SessionView): LauncherTag | null {
  if (v.ended) return { text: "Ended" };
  if (v.agent) return v.agent.status === "waiting" ? { text: "Waiting for you", tone: "warn" } : v.agent.status === "working" ? { text: "Working", tone: "agent" } : null;
  if (v.running || v.fg) return { text: "Running", tone: "ok" };
  return typeof v.lastExit === "number" && v.lastExit !== 0 ? { text: "Last command failed", tone: "danger" } : null;
}

function sessionItem(v: SessionView): LauncherItem {
  const tag = stateTag(v), folder = oneLine(v.cwd, 300);
  return {
    id: v.id, title: oneLine(v.title, 200) || "Shell", ...(folder ? { subtitle: folder } : {}), icon: v.agent ? "agent" : "term", ...(tag ? { tags: [tag] } : {}),
    actions: [
      { do: "open", title: "Go to session", icon: "term", view: "main", params: { sessionId: v.id } },
      // The folder as it is: one with a line break in its name is still that folder.
      ...(folder && v.cwd.length <= 1000 ? [
        { do: "copy" as const, title: "Copy folder path", icon: "copy", key: "Mod+Shift+C", text: v.cwd },
        { do: "run" as const, title: "Open another session here", icon: "plus", key: "Mod+Shift+N", action: "terminal.start.v1", input: { cwd: v.cwd } },
      ] : []),
    ],
  };
}

export function sessionsScreen(list: PtySession[], opts: { agents?: boolean } = {}): LauncherAnswer {
  return {
    screen: "list", placeholder: "Search sessions", items: orderSessions(list, opts).slice(0, LAUNCHER_SESSIONS).map(sessionItem),
    empty: { title: "No terminal sessions", text: "Open one to start." },
  };
}
