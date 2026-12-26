// The short version of New: one page of single lines, set like the column of short news in a paper. It ends, and nothing on it acts by
// itself: a line is words (core/lines.ts), and pressing it opens the post it came from.
import { Button, Skeleton } from "@mini/kit";
import { useEffect } from "preact/hooks";
import { playsText } from "../core/plays";
import type { Story } from "../core/stories";
import type { Post } from "../core/types";
import { Sun } from "./marks";
import { keyOf, type Reading } from "./params";
import { FoldList, Rows } from "./Rows";
import { useShortRun, WATCHED, type ShortRun, type Stop } from "./shortRun";
import type { State, Store } from "./store";
import { plural } from "./words";
import { whyWords } from "./wordWords";

/** The posts as they are now: read since, or gone with their site or by a word. */
export function latest(posts: Post[], state: Pick<State, "news" | "sites" | "left">): Post[] {
  const now = new Map(state.news.map((p) => [p.id, p])), sites = new Set(state.sites.map((s) => s.id)), out = new Set(state.left.map((p) => p.id));
  return posts.flatMap((p) => (sites.has(p.siteId) && !out.has(p.id) ? [now.get(p.id) ?? p] : []));
}

const WHY: Record<Stop, string> = {
  none: "because Mini has no model to shorten them with. Add one in Settings › Agent › Models.",
  refused: "because Articles may not shorten posts. You can allow it in Library › Installed.",
  limit: "because the limit for shortening is used up for now. Try again later.",
  offline: "because there is no connection right now. Try again when you are back online.",
  trouble: "because shortening does not work right now. Try again in a little while.",
};

export function ShortVersion({ store, state, run, reading, onOpen }: { store: Store; state: State; run: ShortRun; reading: Reading | null; onOpen: (p: Post) => void }) {
  const now = useShortRun(run);
  const here = (s: Story<Post>) => latest([s.lead, ...s.also], state).length > 0;
  const waiting = run.waiting(), lines = run.stories().filter(here).length;
  useEffect(() => { store.say(waiting ? "Writing the short version" : "The short version is ready"); }, [waiting > 0]);

  const posts = latest(run.posts(), state), unread = posts.some((p) => !p.readAt);
  const sites = new Set(posts.map((p) => p.siteId)).size;
  const folded = now.groups.reduce((n, g) => n + (now.unfolded.has(g.siteId) ? 0 : g.folded.reduce((m, s) => m + 1 + s.also.length, 0)), 0);
  const written = Object.values(now.lines).some((l) => !l.own);
  const row = (s: Story<Post>) => <ShortRow key={s.lead.id} story={s} run={run} state={state} reading={reading} quiet={!written} onOpen={onOpen} />;
  return (
    <div class="brief">
      <div class="brief-bar"><Button kind="ghost" size="sm" icon="left" onClick={() => run.close()}>All new posts</Button></div>
      <header class="brief-head">
        <h2 tabIndex={-1} class="brief-title">The short version</h2>
        <p>{waiting ? `${lines - waiting} of ${plural(lines, "line")} ready` : `${plural(lines, "line")} from ${plural(sites, "site")}`}</p>
      </header>
      {(now.stop || now.left > 0) && (
        <div class="brief-note" role="status">
          <p>{now.stop ? `${written ? "The rest are the posts' own first sentences" : "These are the posts' own first sentences"}, ${WHY[now.stop]}` : now.left === 1 ? "One line is the post's own first sentence." : `${now.left} lines are the posts' own first sentences.`}</p>
          <Button size="sm" onClick={() => run.again()}>{now.stop ? "Try again" : "Shorten the rest"}</Button>
        </div>
      )}
      <Rows keys={now.groups.flatMap((g) => [...g.shown, ...g.folded]).filter(here).map((s) => s.lead.id)}>
        {now.groups.map((g) => {
          const site = g.siteId === WATCHED ? { title: "Watched" } : state.sites.find((s) => s.id === g.siteId);
          return site && [...g.shown, ...g.folded].some(here) && (
            <section key={g.siteId} class="group" aria-labelledby={`short-${g.siteId}`}>
              <h3 class="brief-site" id={`short-${g.siteId}`} dir="auto">{site.title}</h3>
              <FoldList few={g.shown.filter(here).length} all={now.unfolded.has(g.siteId)}>
                {g.shown.map(row)}
                {now.unfolded.has(g.siteId) ? g.folded.map(row) : g.folded.length > 0 && (
                  <li class="row fold"><div class="row-main">
                    <button type="button" class="row-hit" data-row={`more:${g.siteId}`} aria-expanded={false} onClick={(e) => {
                      const list = (e.currentTarget as HTMLElement).closest("ul");
                      run.unfold(g.siteId);
                      requestAnimationFrame(() => list?.querySelectorAll<HTMLElement>(".row-hit")[g.shown.length]?.focus());
                    }}>{`${g.folded.length} more from ${site.title}`}</button>
                  </div></li>
                )}
              </FoldList>
            </section>
          );
        })}
      </Rows>
      {!waiting && (
        <div class="end">
          <Sun done={1} size={56} />
          <p class="end-title">That's the short version.</p>
          <p class="end-sub">{[written ? "Mini wrote these lines, and they can miss things." : "", folded ? `The ${folded === 1 ? "post" : `${folded} posts`} folded above ${folded === 1 ? "stays" : "stay"} new.` : ""].filter(Boolean).join(" ")}</p>
          {unread ? <Button onClick={() => void store.markAll(posts)}>Mark these as read</Button> : <Button onClick={() => run.close()}>Back to all new posts</Button>}
        </div>
      )}
    </div>
  );
}

function ShortRow({ story, run, state, reading, quiet, onOpen }: { story: Story<Post>; run: ShortRun; state: State; reading: Reading | null; /** The whole page is in the posts' own words, and says so once. */ quiet: boolean; onOpen: (p: Post) => void }) {
  const [post, ...also] = latest([story.lead, ...story.also], state);
  if (!post) return null;
  const line = run.state.lines[story.lead.id], now = reading && keyOf(reading);
  const key = (p: Post) => keyOf({ kind: "post", siteId: p.siteId, id: p.id });
  const current = (p: Post) => (now === key(p) ? "true" as const : undefined);
  // A first sentence can be about anything, so its post's title stands under it.
  const why = post.watched ? [state.sites.find((s) => s.id === post.siteId)?.title, whyWords(post)] : [];
  const own = line?.own === true, titled = own && line.text !== post.title;
  const read = [post, ...also].every((p) => p.readAt);
  return (
    <li class="row" data-flip-key={story.lead.id} data-dim={read ? "" : undefined}>
      <div class="row-main">
        {/* The post's title is what the line came from: named while there is no line yet, and there on pointing. */}
        <button type="button" class="row-hit" data-row={key(post)} aria-current={current(post)} title={post.title} aria-label={line ? undefined : post.title} aria-busy={line ? undefined : "true"} onClick={() => onOpen(post)}>
          {line ? <span class="row-title brief-line" dir="auto" key="line">{line.text}</span> : <span class="brief-wait" key="wait"><Skeleton width="94%" height={11} /><Skeleton width="52%" height={11} /></span>}
        </button>
        {(read || titled || post.plays || (own && !quiet) || why.length > 0) && (
          <p class="brief-also">
            {why.map((w) => w && <span key={w} dir="auto">{w}</span>)}
            {read && <span>{post.plays ? "Seen" : "Read"}</span>}
            {post.plays ? <span>{playsText(post.plays)}</span> : own && !quiet && <span>In its own words</span>}
            {titled && <span dir="auto">{post.title}</span>}
          </p>
        )}
        {also.length > 0 && (
          <p class="brief-also">
            {also.map((p, i) => (
              <span key={p.id} class="brief-other">
                {i ? " " : "Also: "}
                <button type="button" data-row={key(p)} aria-current={current(p)} title={p.title} onClick={() => onOpen(p)}>{state.sites.find((s) => s.id === p.siteId)?.title}</button>
                {i < also.length - 1 && ","}
              </span>
            ))}
          </p>
        )}
      </div>
    </li>
  );
}
