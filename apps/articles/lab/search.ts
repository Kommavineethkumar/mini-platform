// The stand-in for searching: the worker's own rules over the sample, a few articles in each call so that the preview shows them come.
import { blocksText } from "../src/core/cleanBlocks";
import { judge, type Doc } from "../src/core/judge";
import { askedFor } from "../src/core/match";
import { plainText } from "../src/core/text";
import type { Actions, Found } from "../src/core/types";
import { addressKey } from "../src/core/url";
import type { Sample } from "./data";

/** Articles looked through in one call; a test or a scene sets it low. */
export const pace = { texts: 1000 };
type Search = Actions["articles.search.v1"];
export function searchIn(data: Sample, { query, more }: Search["input"]): Search["output"] {
  const asked = askedFor(query), now = Date.now(), all: { doc: Doc; it: Omit<Found, "score"> }[] = [
    ...data.saved.filter((p) => !p.auto).map((p) => ({ doc: { title: p.title, site: p.site, author: p.byline, text: blocksText(data.savedBlocks[p.id] ?? []), at: p.savedAt }, it: { kind: "page" as const, id: p.id, title: p.title, at: p.savedAt, same: addressKey(p.url), ...(p.plays ? { plays: p.plays.kind } : {}) } })),
    ...data.posts.map((p) => ({ doc: { title: p.title, site: data.sites.find((s) => s.id === p.siteId)?.title ?? "", author: p.author, text: plainText(data.bodies[p.id] ?? "") || p.summary, at: p.at }, it: { kind: "post" as const, id: p.id, siteId: p.siteId, title: p.title, at: p.at, same: addressKey(p.url), ...(p.partial ? { short: true as const } : {}), ...(p.plays ? { plays: p.plays.kind } : {}) } })),
  ];
  if (!asked.all.length) return { found: [] };
  const from = more?.shown ?? 0, to = from + pace.texts;
  const found = all.slice(from, to).flatMap(({ doc, it }) => { const r = judge(doc, asked, now); return r ? [{ ...it, score: r.score, ...(r.line ? { line: r.line } : {}), ...(r.byAuthor && doc.author ? { by: doc.author } : {}) }] : []; }).sort((a, b) => b.score - a.score);
  return { found, ...(data.posts.some((p) => p.partial) ? { short: true } : {}), ...(to < all.length ? { looking: true, more: { packs: [], texts: [], read: [], shown: to } } : {}) };
}
