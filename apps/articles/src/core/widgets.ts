// "New to read" on the Dashboard and in the sidebar: the new posts, quiet sites first, as in the app. It says that there is something to
// read and never how much is waiting. Pure.
import type { WidgetData } from "@mini/types";
import { isNew, orderQuietFirst } from "./cadence";
import { watchedFirst } from "./chosen";
import { openPost } from "./open";
import { ICON, playsText } from "./plays";
import type { FreshSite } from "./store";
import { ARTICLES_APP } from "./types";

const OPEN = { app: ARTICLES_APP, view: "main" };

export function newWidget(fresh: Record<string, FreshSite>, following: boolean, limit = 5, now = Date.now()): WidgetData {
  const sites = Object.entries(fresh).map(([id, s]) => ({ id, title: s.title, ...(s.perWeek !== undefined ? { perWeek: s.perWeek } : {}) }));
  const posts = Object.entries(fresh).flatMap(([siteId, s]) => s.items.filter((p) => isNew(p, now)).map((p) => ({ ...p, siteId })));
  const n = Math.min(20, Math.max(1, Math.floor(limit) || 5));
  // What the person watches for, then one post of each site before a second of any, so a busy site cannot fill the card.
  const { watched, rest } = watchedFirst(posts), named = new Map(sites.map((s) => [s.id, s.title]));
  const groups = orderQuietFirst(sites, rest), rows: { site: string; post: (typeof posts)[number] }[] = watched.slice(0, n).map((post) => ({ site: named.get(post.siteId) ?? "", post }));
  for (let i = 0; i < 5 && rows.length < n; i++) for (const g of groups) { const post = [...g.shown, ...g.folded][i]; if (post && rows.length < n) rows.push({ site: g.site.title, post }); }
  const base = { title: "New to read", updatedAt: now, private: true };
  if (!rows.length) return { ...base, kind: "empty", empty: { text: following ? "Nothing new. New posts show here when a site you follow has one." : "Follow a site in Articles, and its new posts show here." }, footer: { text: "Open Articles", open: OPEN }, glance: { text: "Nothing new", icon: "reader" } };
  return {
    ...base, kind: "list", unit: rows.some(({ post }) => post.plays) ? "new" : "to read",
    items: rows.map(({ site, post }) => ({ id: `${post.siteId}.${post.id}`, title: post.title, subtitle: [site, ...(post.plays ? [playsText(post.plays)] : []), ...(post.watched ? [`You watch for: ${post.watched.join(", ")}`] : [])].join(" · "), icon: post.plays ? ICON[post.plays.kind] : "reader", time: post.at, open: { ...OPEN, params: openPost(post.siteId, post.id) }, private: true })),
    footer: { text: "Open Articles", open: OPEN }, glance: { text: "New posts to read", icon: "reader" },
  };
}
