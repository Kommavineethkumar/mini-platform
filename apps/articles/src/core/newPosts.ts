// What is under New now: one place for the list, Mini's launcher and Mini's Agent.
import { isNew } from "./cadence";
import { shownPost } from "./chosenStore";
import type { Ctx } from "./net";
import { chosenNow, eachPosts } from "./store";
import { LIMITS, type Post } from "./types";

/** Everything under New now, newest first, with the posts in `keep` though they were read; and what the person's words kept out of it. */
export async function newPosts(ctx: Ctx, siteIds: string[], keep: ReadonlySet<string> = new Set()): Promise<{ posts: Post[]; left: Post[] }> {
  const now = Date.now(), posts: Post[] = [], left: Post[] = [], chosen = await chosenNow(ctx);
  await eachPosts(ctx, siteIds, (_id, list) => {
    for (const p of list) {
      const post = shownPost(p, chosen, now);
      if (post.left) left.push(post);
      else if (isNew(p, now) || (keep.has(p.id) && p.readAt !== undefined)) posts.push(post);
    }
  });
  const newest = (a: Post, b: Post) => b.at - a.at;
  return { posts: posts.sort(newest), left: left.sort(newest).slice(0, LIMITS.left) };
}
