// Creative without its window: only the launcher's search (`launcher.search` in the manifest), which finds a session by its title.
//
// The list of sessions is a room (model.ts `SESSIONS_ROOM`). A worker cannot open one, so it reads the copy the room keeps in this app's
// `storage.kv` (sdk/js/src/collab.ts): `collab/v1/p/sessions/e/<id>` in a personal workspace, `collab/v1/t/<scope key>/sessions/e/<id>`
// in a team's. Only the copy of the place in front is read, and none once the person was taken out of it. Titles, kinds and times come
// out: no card, vote or name. A press opens Creative by the session's id alone, so it looks in the live list and writes nothing there
// (App.tsx `linked`): one that has gone since is said to be gone.
import type { LauncherAnswer, LauncherItem } from "@mini/types";
import { collabScopeKey } from "@mini/types/collab";
import { defineWorker, type WorkerCtx } from "@mini/sdk/worker";
import { KIND_LABEL, listSessions, type Listed, SESSIONS_ROOM, type SessionInfo } from "./model";

export type CreativeActions = {
  "creative.launcher.sessions.v1": { input: { query?: string } | undefined; output: LauncherAnswer };
};

/** The most rows a launcher answer holds, and the most entries one `getPrefix` gives. */
const ROWS = 200, READ = 500;
const oneLine = (s: string): string => s.replace(/[\s\p{Cc}]+/gu, " ").trim();

/** Where the list of the place in front is kept. */
function listAt(c: WorkerCtx["context"]): string {
  if (!c.account) return `collab/v1/p/${SESSIONS_ROOM}`;
  const ids = { account: c.account, orgId: c.org, workspaceId: c.workspace, projectId: c.project };
  return `collab/v1/t/${collabScopeKey(c.project ? "project" : "workspace", ids)}/${SESSIONS_ROOM}`;
}

function row(s: Listed, now: boolean): LauncherItem {
  return {
    id: s.session, title: oneLine(s.title), subtitle: KIND_LABEL[s.kind], icon: "users", ...(now ? { tags: [{ text: "On now", tone: "ok" }] } : {}),
    actions: [{ do: "open", title: "Open session", icon: "users", view: "main", params: { session: s.session } }],
  };
}

export default defineWorker<CreativeActions>({
  // Mini picks the ones that have the words.
  async "creative.launcher.sessions.v1"(_input, ctx) {
    const person = !ctx.task && (ctx.actor.kind === "user" || ctx.actor.kind === "system"), at = listAt(ctx.context), prefix = `${at}/e/`;
    const gone = person && ctx.context.account ? (await ctx.cap<{ value?: unknown } | undefined>("storage.kv", "get", { key: `${at}/access-removed` }))?.value : false;
    const kept = person && !gone ? (await ctx.cap<{ entries?: { key: string; value?: unknown }[] } | undefined>("storage.kv", "getPrefix", { prefix, limit: READ }))?.entries ?? [] : [];
    const { now, next, earlier } = listSessions(kept.flatMap((e) => {
      const value = (e.value as { value?: SessionInfo } | null | undefined)?.value;
      return value ? [{ id: e.key.slice(prefix.length), value }] : [];
    }), Date.now());
    return {
      screen: "list", placeholder: "Find a session", items: [...now.map((s) => row(s, true)), ...[...next, ...earlier].map((s) => row(s, false))].slice(0, ROWS),
      empty: { title: "No sessions yet", text: "Start one in Creative and it shows here." },
    };
  },
});
