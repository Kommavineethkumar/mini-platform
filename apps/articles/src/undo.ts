// The way back an action answers with (CONTRACT "Undo from the bar"): one of Articles' own actions, its input, and what it does in a
// line. It names ids only; what comes back is kept in Articles' own storage for KEPT_DAYS (core/store.ts). Pure.

import type { Word } from "./core/types";

export interface ArticlesUndo { action: string; input: Record<string, string>; title: string }

/** A name as the line shows it: in quotes, one line, cut past 40 characters. */
export function named(title: string, instead: string): string {
  const t = [...title.replace(/[\p{Cc}\p{Cf}]/gu, " ").replace(/\s+/g, " ").trim()];
  return t.length ? `“${t.length > 40 ? `${t.slice(0, 39).join("").trimEnd()}…` : t.join("")}”` : instead;
}

/** A site just followed: unfollow it. */
export const undoFollow = (s: { id: string; title: string }): ArticlesUndo => ({ action: "articles.site.unfollow.v1", input: { id: s.id }, title: `Unfollow ${named(s.title, "the site")}` });
/** A site just unfollowed: follow it again, with its posts and what was read. */
export const undoUnfollow = (s: { id: string; title: string }): ArticlesUndo => ({ action: "articles.site.restore.v1", input: { id: s.id }, title: `Follow ${named(s.title, "the site")} again` });
/** A saved page just removed: put it back, with its pictures and how far it was read. */
export const undoRemove = (p: { id: string; title: string }): ArticlesUndo => ({ action: "articles.saved.restore.v1", input: { id: p.id }, title: `Put ${named(p.title, "the page")} back` });
/** A highlight just removed: put it back. */
export const undoHighlight = (article: string, id: string, text: string): ArticlesUndo => ({ action: "articles.highlight.restore.v1", input: { article, id }, title: `Highlight ${named(text, "the words")} again` });
/** A word just added: take it away. */
export const undoWord = (w: { id: string; text: string }): ArticlesUndo => ({ action: "articles.words.remove.v1", input: { id: w.id }, title: `Remove the word ${named(w.text, "again")}` });
/** A word just removed: it works again as it did. */
export const undoWordGone = (w: Word): ArticlesUndo => ({ action: "articles.words.add.v1", input: { kind: w.kind, text: w.text, ...(w.siteId !== undefined ? { siteId: w.siteId } : {}) }, title: `Put the word ${named(w.text, "back")} back` });
