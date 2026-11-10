// Cross-app palette search (P6): open tabs, bookmarks and history from the Browser (`browser.*` read actions) and
// conversations from the Agent (`agent.conversations.list.v1`, or a `…search` action when one exists). Only actions
// that are in the catalog are called, so a missing or switched-off app is simply absent; a failing call is ignored.
import type { ActionInfo, InvokeRequest, InvokeResponse } from "@mini/types";

export type CrossKind = "tab" | "bookmark" | "history" | "chat";
export interface CrossHit { id: string; kind: CrossKind; title: string; sub?: string; url?: string; appId: string; ref?: string }

export const CROSS_MIN_CHARS = 2;
const PER_KIND = 5;

const low = (s: unknown) => (typeof s === "string" ? s.toLowerCase() : "");
const str = (v: unknown) => (typeof v === "string" ? v : "");
const arr = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => !!x && typeof x === "object") : []);

/** Every word of the query appears in the title or the URL. */
export function matches(q: string, ...fields: unknown[]): boolean {
  const hay = fields.map(low).join(" ");
  return q.toLowerCase().split(/\s+/).filter(Boolean).every((w) => hay.includes(w));
}

const hostOf = (url: string) => { try { return new URL(url).host.replace(/^www\./, ""); } catch { return url; } };

export function hitsFromTabs(out: unknown, q: string, appId: string): CrossHit[] {
  return arr((out as { tabs?: unknown })?.tabs).filter((t) => matches(q, t.title, t.url)).slice(0, PER_KIND)
    .map((t) => ({ id: `tab:${appId}:${str(t.id)}`, kind: "tab" as const, title: str(t.title) || str(t.url), sub: [hostOf(str(t.url)), str(t.group)].filter(Boolean).join(" · "), url: str(t.url), appId, ref: str(t.id) }));
}

export function hitsFromBookmarks(out: unknown, q: string, appId: string): CrossHit[] {
  return arr((out as { bookmarks?: unknown })?.bookmarks).filter((b) => matches(q, b.title, b.url, b.folder)).slice(0, PER_KIND)
    .map((b) => ({ id: `bookmark:${appId}:${str(b.id) || str(b.url)}`, kind: "bookmark" as const, title: str(b.title) || str(b.url), sub: [hostOf(str(b.url)), str(b.folder)].filter(Boolean).join(" · "), url: str(b.url), appId }));
}

export function hitsFromHistory(out: unknown, q: string, appId: string): CrossHit[] {
  return arr((out as { entries?: unknown })?.entries).filter((h) => matches(q, h.title, h.url)).slice(0, PER_KIND)
    .map((h) => ({ id: `history:${appId}:${str(h.url)}`, kind: "history" as const, title: str(h.title) || str(h.url), sub: hostOf(str(h.url)), url: str(h.url), appId }));
}

export function hitsFromConversations(out: unknown, q: string, appId: string): CrossHit[] {
  const list = arr((out as { conversations?: unknown; results?: unknown })?.conversations ?? (out as { results?: unknown })?.results);
  return list.filter((c) => matches(q, c.title, c.summary, c.preview)).slice(0, PER_KIND)
    .map((c) => ({ id: `chat:${appId}:${str(c.id)}`, kind: "chat" as const, title: str(c.title) || "Untitled chat", sub: str(c.preview) || str(c.summary) || "Agent conversation", appId, ref: str(c.id) }));
}

/** Drop history and bookmark rows for pages that are already open as tabs. */
export function dedupe(hits: CrossHit[]): CrossHit[] {
  const open = new Set(hits.filter((h) => h.kind === "tab" && h.url).map((h) => h.url));
  const seen = new Set<string>();
  return hits.filter((h) => {
    if (h.kind !== "tab" && h.url && open.has(h.url)) return false;
    if (seen.has(h.id)) return false;
    seen.add(h.id);
    return true;
  });
}

type Invoke = (r: InvokeRequest) => Promise<InvokeResponse>;

/** Search every installed source for `q`. Resolves with what answered (never rejects). */
export async function crossSearch(q: string, actions: readonly ActionInfo[], invoke: Invoke): Promise<CrossHit[]> {
  const query = q.trim();
  if (query.length < CROSS_MIN_CHARS) return [];
  const byId = new Map(actions.map((a) => [a.id, a]));
  const find = (re: RegExp) => actions.find((a) => re.test(a.id) && a.sideEffect === "none");
  const call = async (a: ActionInfo | undefined, input: Record<string, unknown>, map: (out: unknown, q: string, appId: string) => CrossHit[]) => {
    if (!a) return [];
    const r = await invoke({ action: a.id, input });
    return r.status === "ok" ? map(r.output, query, a.appId) : [];
  };
  const chatSearch = find(/^agent\.(conversations|chats)\.search(\.v\d+)?$/);
  const jobs = [
    call(byId.get("browser.tabs.list.v1"), {}, hitsFromTabs),
    call(byId.get("browser.bookmarks.list.v1"), {}, hitsFromBookmarks),
    call(byId.get("browser.history.search.v1"), { q: query, limit: 10 }, hitsFromHistory),
    chatSearch ? call(chatSearch, { q: query, limit: 10 }, hitsFromConversations) : call(byId.get("agent.conversations.list.v1"), { limit: 100 }, hitsFromConversations),
  ];
  const done = await Promise.allSettled(jobs);
  return dedupe(done.flatMap((d) => (d.status === "fulfilled" ? d.value : [])));
}
