// Which chats a web page is part of (`agent.page.links.v1`, sdk/js/src/pageLinks.ts), for the Browser's count of what links to the
// page in front: the addresses the person typed, the pages attached to a message, and the pages a run read (`shownSources`; one a
// run only saw as a link or a search result is no part of the chat). One row for a chat, with the chat's title and nothing it says.
//
// Which chats. The person's own, as the chat list holds them: never an archived or deleted one, nor a bot's, a mail thread's or a
// task's. A chat goes by the rule `@chat` goes by (`shareRefusal`): a run walled in a Room, one that used a private tab or ran
// Incognito, or one that is no longer there to check, keeps the whole chat out, sub-agents under it included. With Customs on, so
// does a Room the chat itself was put in. A chat filed under a project is named only in that project; one filed under none is named
// all over its workspace, as the chat list shows it.
//
// What it costs. The store's lists hold no address, and a worker keeps nothing between calls (each runs in a context of its own), so
// the chats are read each time, newest first, one by one, up to `LINK_CHATS` of them and for `LINK_MS`, inside the four seconds the
// Browser waits. The host's index of chats, kept for search, says which ones hold an address, and those go first. There is no kept
// copy: it would be one more record about a chat to delete with it, and to keep in step with who may see the chat.
// Reads only. Tested in test/page-links.test.ts.
import { type PageLinks, PAGE_LINKS_LIMITS, pageLinksCollector, pagesIn } from "@mini/sdk/page-links";
import { bringRefusal, shareRefusal } from "./chatBring";
import { customsLabOn } from "./customs-lab";
import { type PaneRooms, readPaneRooms } from "./customs-panes";
import { readChatWithRuns } from "./recall";
import { runWasPrivate } from "./run-card";
import { shownSources } from "./sources";
import { type AgentStore, type CandidateKeys, K } from "./store";
import { AGENT_APP_ID, type Conversation, type ConversationSummary, type KvStore, type Run, type Step } from "./types";

/** Chats read for one answer, how long all of them may take, and how long one may (a chat of hundreds of runs must not use it all up). */
export const LINK_CHATS = 150;
export const LINK_MS = 2_500;
export const LINK_CHAT_MS = 800;
/** Runs held at once: a run may be a megabyte, and a worker has 64 of them. */
const RUNS_AT_ONCE = 4;

type Store = Pick<AgentStore, "listConversations" | "getConversation" | "getRuns" | "isDeleted">;

export interface PageLinksDeps {
  store: Store;
  kv: Pick<KvStore, "get">;
  /** Where the Browser is. */
  context: { workspace?: string; project?: string };
  /** The host's index of chats: the `conv:` keys that may hold a word, or `undefined` when it cannot say. */
  candidateKeys?: CandidateKeys;
  now?: () => number;
}

type Listed = Pick<ConversationSummary, "id" | "bot" | "mailOf" | "workOf" | "archived" | "projectId" | "projectWorkspace">;

/** Whether a chat may be named where the Browser is, by what the list knows of it. */
function listedHere(c: Listed, at: PageLinksDeps["context"], rooms: PaneRooms): boolean {
  if (bringRefusal(c) || c.archived || rooms.has(`${AGENT_APP_ID}\u0000${c.id}`)) return false;
  return !c.projectId || (c.projectId === at.project && (!c.projectWorkspace || c.projectWorkspace === at.workspace));
}

/** What is needed of a run: whether it may share, the sub-agents under it, and the pages it read. The rest is let go at once. */
function lean(run: Run): Run {
  const steps = (run.steps ?? []).filter((s) => s?.virtual === "delegate")
    .map(({ kind, virtual, simulated, subBotId, subRunId, children }) => ({ kind, virtual, simulated, subBotId, subRunId, children: children?.map((c) => ({ subRunId: c?.subRunId })) }) as Step);
  return {
    id: run.id, conversationId: run.conversationId, steps,
    context: runWasPrivate(run) ? { private: true } : run.context,
    sources: shownSources(run).read.flatMap((s) => (s.url ? [{ url: s.url }] : [])),
  } as Run;
}

/** Reads runs a few at a time and stops at `until`. A run that was not read counts as missing, which keeps its chat out. */
const leanReader = (store: Store, now: () => number, until: number): Pick<AgentStore, "getConversation" | "getRuns"> => ({
  getConversation: (id) => store.getConversation(id),
  async getRuns(ids) {
    const out = new Map<string, Run>();
    for (let i = 0; i < ids.length && now() < until; i += RUNS_AT_ONCE) {
      for (const [id, run] of await store.getRuns(ids.slice(i, i + RUNS_AT_ONCE))) out.set(id, lean(run));
    }
    return out;
  },
});

/** The pages of a chat, those of its newest messages first. */
function pagesOfChat(conv: Conversation, runs: ReadonlyMap<string, Run>): unknown[] {
  const out = new Set<unknown>();
  for (const item of [...(conv.items ?? [])].reverse()) {
    if (item.kind === "run") for (const s of runs.get(item.runId)?.sources ?? []) out.add(s.url);
    if (item.kind !== "user") continue;
    for (const p of pagesIn(item.text)) out.add(p);
    for (const a of item.attachments ?? []) out.add(a.from?.kind === "page" ? a.from.url : a.url);
  }
  return [...out];
}

export async function chatPageLinks(deps: PageLinksDeps): Promise<PageLinks> {
  const { store, context } = deps, now = deps.now ?? Date.now, end = now() + LINK_MS;
  const found = pageLinksCollector();
  const rooms: PaneRooms | undefined = (await customsLabOn(deps.kv)) ? await readPaneRooms(deps.kv) : new Map();
  // Which Room a chat is in cannot be told: none is named.
  if (!rooms) return found.answer();
  let chats = (await store.listConversations()).filter((c) => listedHere(c, context, rooms)).sort((a, b) => b.updatedAt - a.updatedAt);
  // Not only the ones the index names: a page a run read may be in the run alone, once older messages were made into a summary.
  const keys = chats.length ? await deps.candidateKeys?.(["://"]).catch(() => undefined) : undefined;
  if (keys) {
    const holds = new Set(keys);
    chats = [...chats.filter((c) => holds.has(K.conv(c.id))), ...chats.filter((c) => !holds.has(K.conv(c.id)))];
  }
  let more = chats.length > LINK_CHATS;
  for (const c of chats.slice(0, LINK_CHATS)) {
    const at = now();
    if (at >= end) { more = true; break; }
    const until = Math.min(end, at + LINK_CHAT_MS);
    // A chat that cannot be read is passed over, as one that may not be named is.
    const read = await readChatWithRuns(leanReader(store, now, until), c.id).catch(() => undefined);
    if (now() >= until) more = true;
    if (!read || !listedHere(read.conv, context, rooms) || shareRefusal(read.conv, read.runs, { children: read.children })) continue;
    const pages = pagesOfChat(read.conv, read.runs);
    if (!pages.length || (await store.isDeleted(c.id))) continue;
    more ||= pages.length > PAGE_LINKS_LIMITS.pagesPerItem;
    const { title, project, updatedAt } = read.conv;
    found.add({ id: c.id, title: title || "New chat", kind: "Chat", ...(project ? { sub: project } : {}), updatedAt, open: { view: "main", params: { conversationId: c.id } } }, pages);
  }
  const answer = found.answer();
  return more ? { ...answer, more: true } : answer;
}
