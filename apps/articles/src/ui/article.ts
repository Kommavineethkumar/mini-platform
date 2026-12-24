// Gets what one reading shows: a saved copy when there is one (it has the whole text and the pictures), else the post as the site sent it.
import { call } from "../api";
import { blocksFromHtml, blocksText } from "../core/blocks";
import { blocksToKeep, playsBlocks } from "../core/plays";
import type { Block, Post, SavedPage } from "../core/types";
import type { Reading } from "./params";
import { getWholePost } from "./whole";

/** Why the text on screen is not all of it. */
export type Short = "partial" | "gone" | "cut" | "bare";
export interface Article { post?: Post; page?: SavedPage; blocks: Block[]; /** Words of a text that was fetched whole. */ words?: number; /** The saved page whose kept pictures the blocks point at. */ pageId?: string; short?: Short }

const same = (s: string) => s.replace(/\s+/g, " ").trim().toLocaleLowerCase();
/** Many sites repeat the title as the first heading of the text; it is on the page already. */
export function withoutTitle(blocks: Block[], title: string): Block[] {
  const first = blocks[0];
  return first?.t === "h" && same(first.spans.map((s) => s.text).join("")) === same(title) ? blocks.slice(1) : blocks;
}

async function fromSaved(id: string): Promise<Article> {
  const { page, body } = await call("articles.saved.get.v1", { id });
  return { page, blocks: withoutTitle(body.blocks, page.title), pageId: page.id };
}

export async function readArticle(reading: Reading): Promise<Article> {
  if (reading.kind === "page") return fromSaved(reading.id);
  if (reading.kind === "shared") return getWholePost(reading.url, reading.title);
  const { post, body } = await call("articles.post.get.v1", { siteId: reading.siteId, id: reading.id });
  if (post.savedId) { try { return { ...(await fromSaved(post.savedId)), post }; } catch { /* the post itself is still here */ } }
  const blocks = body ? withoutTitle(blocksFromHtml(body.html, post.url), post.title) : [];
  // What a site sends with a video or an episode is all there is to read of it.
  if (post.plays) return { post, blocks: playsBlocks(post.plays, blocks) };
  const empty = !blocks.some((b) => b.t === "img") && !blocksText(blocks).trim();
  const short: Short | undefined = post.bare ? "bare" : post.partial ? "partial" : !body || empty ? "gone" : body.cut ? "cut" : undefined;
  return { post, blocks: empty && post.summary ? [{ t: "p", spans: [{ text: post.summary }] }] : blocks, ...(short ? { short } : {}) };
}

/** What is kept when a person saves something to watch or to hear without opening it, or with it open (`blocks`). Never its page: that is a player. */
export async function keptOf(post: Post, blocks?: Block[]): Promise<Block[]> {
  return blocksToKeep(blocks ?? (await readArticle({ kind: "post", siteId: post.siteId, id: post.id })).blocks, post.url);
}
