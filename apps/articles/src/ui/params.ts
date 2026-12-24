// Where a link into Articles leads: {post:{siteId,id}}, {page:id}, {tab}, {add: address|true}, and the intent share.url.
export type Tab = "new" | "saved" | "sites";
export type Reading = { kind: "post"; siteId: string; id: string } | { kind: "page"; id: string };
export interface Place { tab?: Tab; reading?: Reading; add?: { url: string; page: boolean } }

const rec = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const str = (v: unknown): string | null => (typeof v === "string" && v.length > 0 && v.length <= 4096 ? v : null);

export function placeOf(params: unknown): Place | null {
  const p = rec(params);
  if (!p) return null;
  if (p.intent === "share.url") { const url = str(rec(p.data)?.url); return url ? { add: { url, page: true } } : null; }
  const post = rec(p.post), to = str(p.add), siteId = str(post?.siteId), id = str(post?.id), page = str(p.page);
  if (siteId && id) return { tab: "new", reading: { kind: "post", siteId, id } };
  if (page) return { tab: "saved", reading: { kind: "page", id: page } };
  const tab = p.tab === "new" || p.tab === "saved" || p.tab === "sites" ? p.tab : undefined;
  const add = p.add === true ? { url: "", page: false } : to ? { url: to, page: false } : undefined;
  return tab || add ? { ...(tab ? { tab } : {}), ...(add ? { add } : {}) } : null;
}
export const keyOf = (r: Reading): string => (r.kind === "post" ? `post:${r.siteId}:${r.id}` : `page:${r.id}`);
