// Publishes the Agent's chats and live runs to Mini's sidebar (`shell.sidebar`, CONTRACT § 3.4) and answers what the
// person does there: `sidebar.activate` opens a chat (or a run's chat), `sidebar.action` deletes a chat or stops a run.
import type { Mini, SidebarEntry } from "@mini/sdk";
import type { ConversationSummary } from "../core/types";
import type { Controller } from "./controller";

const MAX_CHATS = 40;
const live = (s?: string) => s === "running" || s === "waiting";

/** Chats, newest first, and one `run` entry under each chat whose run is still going. Pure, tested. */
export function chatEntries(convs: readonly ConversationSummary[], openId?: string, runningConv?: string): SidebarEntry[] {
  const out: SidebarEntry[] = [];
  for (const c of [...convs].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, MAX_CHATS)) {
    const going = live(c.lastStatus) || runningConv === c.id;
    out.push({
      id: c.id,
      kind: "chat",
      title: c.title || "New chat",
      lastActiveAt: c.updatedAt,
      state: { active: c.id === openId, agent: going, unread: c.lastStatus === "waiting" },
      actions: [{ id: "delete", label: "Delete chat", destructive: true }],
    });
    if (going && c.lastRunId) {
      out.push({
        id: `run:${c.lastRunId}`,
        kind: "run",
        title: c.lastStatus === "waiting" ? "Needs your approval" : "Working…",
        parentId: c.id,
        lastActiveAt: c.updatedAt,
        state: { agent: true, loading: c.lastStatus !== "waiting" },
        actions: [{ id: "stop", label: "Stop run", destructive: true }],
      });
    }
  }
  return out;
}

/** Keep the sidebar in step with the controller (debounced, only when something changed). Returns the stop function. */
export function publishSidebar(mini: Mini, c: Controller): () => void {
  if (!mini.sidebar) return () => {};
  let last = "";
  let timer: ReturnType<typeof setTimeout> | undefined;
  const push = () => {
    const s = c.state;
    const entries = chatEntries(s.convs, s.conv?.id, s.session.running ? s.session.conversationId : undefined);
    const json = JSON.stringify(entries);
    if (json === last) return;
    last = json;
    mini.sidebar.set(entries).catch((e) => { last = ""; console.warn("[agent] could not update the sidebar", e); });
  };
  const unsub = c.subscribe(() => { clearTimeout(timer); timer = setTimeout(push, 250); });
  const offs = [
    mini.sidebar.on("activate", async ({ id }) => {
      const conv = id.startsWith("run:") ? c.state.convs.find((x) => x.lastRunId === id.slice(4))?.id : id;
      if (conv) await c.open(conv);
      return { opened: !!conv };
    }),
    mini.sidebar.on("action", async ({ id, action }) => {
      if (action === "delete" && !id.startsWith("run:")) await c.remove(id);
      else if (action === "stop" && id.startsWith("run:")) await c.requestStop(id.slice(4));
      else return { done: false };
      return { done: true };
    }),
  ];
  return () => { unsub(); clearTimeout(timer); offs.forEach((f) => f()); };
}
