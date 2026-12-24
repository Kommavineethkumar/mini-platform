// Where a link into Articles leads. The forms are in core/open.ts; the Browser also says {page: id} and {add: address}.
export type Tab = "new" | "saved" | "sites";
/** `find`: the words it was found by; it opens where they stand, with them marked. */
export type Reading = ({ kind: "post"; siteId: string; id: string } | { kind: "page"; id: string }) & { find?: string };
export interface Place { tab?: Tab; /** Under Sites, the posts of this one. */ site?: string; reading?: Reading; add?: { url: string; page: boolean }; /** Opens "Bring sites from another reader". */ bring?: true; /** Opens "Highlights" under Saved. */ marks?: true; /** Opens "Your words". */ words?: true; /** One highlight, wherever its article is kept. */ mark?: { article: string; id: string } }

const rec = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const str = (v: unknown): string | null => (typeof v === "string" && v.length > 0 && v.length <= 4096 ? v : null);

export function placeOf(params: unknown): Place | null {
  const p = rec(params);
  if (!p) return null;
  if (p.intent === "share.url") { const url = str(rec(p.data)?.url); return url ? { add: { url, page: true } } : null; }
  const article = str(p.article), mark = str(p.highlight);
  if (article && mark) return { tab: "saved", marks: true, mark: { article, id: mark } };
  if (p.highlights === true) return { tab: "saved", marks: true };
  if (p.bring === true) return { tab: "sites", bring: true };
  if (p.words === true) return { tab: "new", words: true };
  const post = rec(p.post), to = str(p.add), siteId = str(p.site) ?? str(post?.siteId), id = str(p.post) ?? str(post?.id), page = str(p.saved) ?? str(p.page), words = str(p.find)?.slice(0, 200), find = words ? { find: words } : {};
  if (siteId && id) return { tab: "new", reading: { kind: "post", siteId, id, ...find } };
  if (page) return { tab: "saved", reading: { kind: "page", id: page, ...find } };
  if (siteId && p.tab === "sites") return { tab: "sites", site: siteId };
  const tab = p.tab === "new" || p.tab === "saved" || p.tab === "sites" ? p.tab : undefined;
  const add = p.add === true ? { url: str(p.url) ?? "", page: false } : to ? { url: to, page: false } : undefined;
  return tab || add ? { ...(tab ? { tab } : {}), ...(add ? { add } : {}) } : null;
}
/** What a link to one post or page (`mini://open?…&item=…`, as Mini's Agent gives them) asks for, as `placeOf` takes it. */
export function ofItem(key: string): { site: string; post: string } | { saved: string } | null {
  const [, site, post, saved] = /^(?:post:([a-z0-9]{1,40}):([a-z0-9]{1,40})|page:([a-z0-9]{1,40}))$/.exec(key) ?? [];
  return saved ? { saved } : site && post ? { site, post } : null;
}
export const keyOf = (r: Reading): string => (r.kind === "post" ? `post:${r.siteId}:${r.id}` : `page:${r.id}`);
