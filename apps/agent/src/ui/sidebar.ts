// Publishes the Agent's chats and live runs to Mini's sidebar (`shell.sidebar`, CONTRACT § 3.4) and answers what the
// person does there: `sidebar.activate` opens a chat (or a run's chat), `sidebar.action` manages chats or stops a run.
import type { Mini, SidebarEntry } from "@mini/sdk";
import { roomOfContext } from "../core/memory/rooms";
import type { ConversationSummary, Run } from "../core/types";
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

// ---------------------------------------------------------------- Kin: what a run found (CONTRACT § 3.4 `from`, `found`)

/** Found rows under one chat, and in all. */
export const MAX_FOUND = 3;
const MAX_FOUND_ALL = 40;
const MAX_FOUND_TITLE = 120;
/** The part of a run the found rows read. */
export type FoundRun = Pick<Run, "id" | "conversationId" | "sources" | "files" | "context" | "steps" | "startedAt" | "endedAt" | "tabId">;

const recOf = (v: unknown): Record<string, unknown> | undefined => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined);
const marksPrivate = (v: unknown) => { const r = recOf(v); return !!r && (r.private === true || r.incognito === true); };
const clipTitle = (t: string) => { const s = t.replace(/\s+/g, " ").trim(); return s.length > MAX_FOUND_TITLE ? `${s.slice(0, MAX_FOUND_TITLE - 1)}…` : s; };
/** A web address as a found row keeps it: http(s) only, origin and path (no query or fragment, which can hold tokens). */
function pageOf(url: string): { url: string; host: string } | undefined {
  try {
    const u = new URL(url);
    if ((u.protocol !== "http:" && u.protocol !== "https:") || !u.hostname) return undefined;
    return { url: `${u.origin}${u.pathname}`, host: u.hostname.replace(/^www\./, "") };
  } catch { return undefined; }
}

/**
 * A run whose findings may cross into the sidebar: not one walled in a Room (Customs tags the run with its Room; its
 * findings stay in that Room), and not one that touched a private tab or ran Incognito (any step that says so).
 */
export function runMayShare(run: FoundRun): boolean {
  if (roomOfContext(run.context)) return false;
  if (marksPrivate(run.context)) return false;
  return !(run.steps ?? []).some((s) => s.kind === "tool" && (marksPrivate(s.input) || marksPrivate(s.output)));
}

/**
 * What one chat's newest run found, as sidebar rows (kind `item`) nested under the chat: the files it made or changed first,
 * then the pages it cited, at most `MAX_FOUND`. Each carries Kin `found` from the chat's own row (same app, ids only), so
 * Rooms shows it as "found by it" under the chat. Nothing for a run that may not share (`runMayShare`). Pure, tested.
 */
export function foundEntries(conv: Pick<ConversationSummary, "id" | "title" | "updatedAt">, run: FoundRun | undefined): SidebarEntry[] {
  if (!run || run.conversationId !== conv.id || !runMayShare(run)) return [];
  const chat = conv.title || "New chat";
  const at = run.endedAt ?? run.startedAt ?? conv.updatedAt;
  const out: SidebarEntry[] = [];
  const row = (n: string, title: string, url?: string): SidebarEntry => ({
    id: `found:${run.id}:${n}`,
    kind: "item",
    title: clipTitle(title),
    subtitle: `Found in ${chat}`,
    ...(url ? { url } : {}),
    parentId: conv.id,
    lastActiveAt: at,
    from: [{ rel: "found", id: conv.id }],
  });
  (run.files ?? []).forEach((f, i) => {
    const name = f.title?.trim() || f.path?.split(/[\\/]/).filter(Boolean).pop()?.trim();
    if (name) out.push(row(`f${i}`, name));
  });
  const seen = new Set<string>();
  (run.sources ?? []).forEach((src, i) => {
    const p = typeof src?.url === "string" ? pageOf(src.url) : undefined;
    if (!p || seen.has(p.url)) return;
    seen.add(p.url);
    out.push(row(`p${i}`, src.title?.trim() || p.host, p.url));
  });
  return out.slice(0, MAX_FOUND);
}

/** The chats' rows with each chat's found rows after it (and after its live run row), at most `MAX_FOUND_ALL` in all. */
export function withFound(entries: readonly SidebarEntry[], convs: readonly ConversationSummary[], runs: Readonly<Record<string, FoundRun | undefined>> | undefined): SidebarEntry[] {
  if (!runs) return [...entries];
  const byId = new Map(convs.map((c) => [c.id, c] as const));
  const out: SidebarEntry[] = [];
  let left = MAX_FOUND_ALL;
  const flush = (chatId: string | undefined) => {
    const c = chatId ? byId.get(chatId) : undefined;
    if (!c?.lastRunId || left <= 0) return;
    const found = foundEntries(c, runs[c.lastRunId]).slice(0, left);
    left -= found.length;
    out.push(...found);
  };
  let open: string | undefined;
  for (const e of entries) {
    if (e.kind === "chat") { flush(open); open = e.id; }
    out.push(e);
  }
  flush(open);
  return out;
}

/** The run a found row came from (`found:<runId>:<n>`), or undefined for any other row. */
export const runOfFound = (id: string): string | undefined => (id.startsWith("found:") && id.lastIndexOf(":") > 6 ? id.slice(6, id.lastIndexOf(":")) : undefined);

/** Keep the sidebar in step with the controller (debounced, only when something changed). Returns the stop function. */
export function publishSidebar(mini: Mini, c: Controller): () => void {
  if (!mini.sidebar) return () => {};
  let last = "";
  let timer: ReturnType<typeof setTimeout> | undefined;
  const push = () => {
    const s = c.state;
    const entries = withFound(chatEntries(s.convs, s.conv?.id, c.runningConversations()), s.convs, s.runs);
    const json = JSON.stringify(entries);
    if (json === last) return;
    last = json;
    mini.sidebar.set(entries).catch((e) => { last = ""; console.warn("[agent] could not update the sidebar", e); });
  };
  const unsub = c.subscribe(() => { clearTimeout(timer); timer = setTimeout(push, 250); });
  const offs = [
    mini.sidebar.on("activate", async ({ id }) => {
      // A run's row or a row it found opens the run's chat.
      const runId = id.startsWith("run:") ? id.slice(4) : runOfFound(id);
      const conv = runId ? c.state.convs.find((x) => x.lastRunId === runId)?.id ?? c.state.runs?.[runId]?.conversationId : id;
      if (conv) await c.open(conv);
      return { opened: !!conv };
    }),
    mini.sidebar.on("action", async ({ id, action }) => {
      if (id.startsWith("found:")) return { done: false };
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
