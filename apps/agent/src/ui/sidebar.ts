// Publishes the Agent's chats and live runs to Mini's sidebar (`shell.sidebar`, CONTRACT § 3.4) and answers what the
// person does there: `sidebar.activate` opens a chat (or a run's chat), `sidebar.action` manages chats or stops a run.
import type { Mini, SidebarEntry } from "@mini/sdk";
import type { ConversationSummary } from "../core/types";
import type { Controller } from "./controller";

const MAX_CHATS = 40;
const live = (s?: string) => s === "running" || s === "waiting";

/**
 * Pinned chats first, then newest first (archived chats are left out), and one `run` entry under each chat whose run
 * is still going. `running` is the chat this view drives, or every chat it has a run in (several can go at once). Pure, tested.
 */
export function chatEntries(convs: readonly ConversationSummary[], openId?: string, running?: string | ReadonlySet<string>): SidebarEntry[] {
  const out: SidebarEntry[] = [];
  const isRunning = (id: string) => (typeof running === "string" ? running === id : !!running?.has(id));
  const order = [...convs].filter((c) => !c.archived).sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || b.updatedAt - a.updatedAt);
  for (const c of order.slice(0, MAX_CHATS)) {
    const going = live(c.lastStatus) || isRunning(c.id);
    const interrupted = c.lastStatus === "interrupted" && !going;
    out.push({
      id: c.id,
      kind: "chat",
      title: c.title || "New chat",
      lastActiveAt: c.updatedAt,
      state: { active: c.id === openId, agent: going, unread: interrupted || c.lastStatus === "waiting" || (!!c.unread && c.id !== openId) },
      actions: [
        { id: "pin", label: c.pinned ? "Unpin" : "Pin to top" },
        { id: "archive", label: "Archive" },
      ],
    });
    if ((going || interrupted) && c.lastRunId) {
      out.push({
        id: `run:${c.lastRunId}`,
        kind: "run",
        title: interrupted ? "Interrupted" : c.lastStatus === "waiting" ? "Needs your approval" : "Working…",
        // A flat list (Tabs, sorted by recency or weight) does not nest the row under its chat: name the chat it belongs to.
        subtitle: c.title || "New chat",
        parentId: c.id,
        lastActiveAt: c.updatedAt,
        state: { agent: going, loading: going && c.lastStatus !== "waiting", ...(interrupted ? { unread: true } : {}) },
        actions: interrupted ? [{ id: "resume", label: "Resume" }, { id: "discard", label: "Discard", destructive: true }] : [{ id: "stop", label: "Stop run", destructive: true }],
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
    const entries = chatEntries(s.convs, s.conv?.id, c.runningConversations());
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
      if (action === "pin" && !id.startsWith("run:")) await c.pin(id, !c.state.convs.find((x) => x.id === id)?.pinned);
      else if (action === "archive" && !id.startsWith("run:")) await c.archive(id, true);
      else if (action === "stop" && id.startsWith("run:")) await c.requestStop(id.slice(4));
      else if (action === "resume" && id.startsWith("run:")) void c.resumeInterrupted(id.slice(4));
      else if (action === "discard" && id.startsWith("run:")) await c.discardInterrupted(id.slice(4));
      else return { done: false };
      return { done: true };
    }),
  ];
  push();
  return () => { unsub(); clearTimeout(timer); offs.forEach((f) => f()); };
}
