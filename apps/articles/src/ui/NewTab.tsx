// New: one edition with a beginning and an end. Quiet sites first, a busy one folded, and a clear last line.
import { Button, RollingFigures, Spinner, useDelayed } from "@mini/kit";
import { useEffect, useMemo, useState } from "preact/hooks";
import { orderQuietFirst } from "../core/cadence";
import { watchedFirst } from "../core/chosen";
import type { Post } from "../core/types";
import { type Arranged, keyOfPost, keysIn, type Look } from "./front/arrange";
import { FrontPage, LookMenu, Masthead } from "./front/FrontPage";
import { Rhythm, Sun } from "./marks";
import { keyOf, type Reading } from "./params";
import { PostRow } from "./PostRow";
import { Heading, HeadButton } from "./Row";
import { FoldList, Rows } from "./Rows";
import type { State, Store } from "./store";
import { LeftLine } from "./WordsPage";
import { editionOf, editionWords, longAgo, plural, rhythmWords } from "./words";

/** The edition in the order it is drawn, for "next post" too. */
export function inOrder(s: Pick<State, "sites" | "news">): Post[] {
  const { watched, rest } = watchedFirst(s.news);
  return [...watched, ...orderQuietFirst(s.sites, rest).flatMap((g) => [...g.shown, ...g.folded])];
}
/** The same for the front page and the cards. */
export function inFrontOrder(s: Pick<State, "news">, front: Arranged): Post[] {
  const byKey = new Map(s.news.map((p) => [keyOfPost(p), p]));
  return keysIn(front).flatMap((k) => byKey.get(k) ?? []);
}
/** Posts with a watched word that stand first before the rest of them is one row. */
const WATCHED_SHOWN = 8;
export const lastLook = (s: Pick<State, "sites">): number | undefined => {
  const all = s.sites.map((x) => x.checkedAt ?? 0);
  return all.length ? Math.max(...all) || undefined : undefined;
};
export function lookWords(s: Pick<State, "sites" | "offline">): string {
  const at = lastLook(s);
  if (s.offline) return `No connection right now.${at ? ` Last looked ${longAgo(at)}.` : ""}`;
  return at ? `Last looked ${longAgo(at)}.` : "New posts come by themselves.";
}

export function NewTab({ store, state, reading, front, look, onLook, onOpen, onSite, onShort }: { store: Store; state: State; reading: Reading | null; /** Where the posts stand on the front page or as cards; null for the list. */ front: Arranged | null; look: Look; onLook: (l: Look) => void; onOpen: (p: Post) => void; /** To all the posts of a site. */ onSite: (id: string) => void; /** Opens the short version; absent when there is none to offer. */ onShort?: (() => void) | undefined }) {
  const { watched, groups } = useMemo(() => { const { watched, rest } = watchedFirst(state.news); return { watched, groups: orderQuietFirst(state.sites, rest) }; }, [state.sites, state.news]);
  const edition = useMemo(() => editionOf(state.news), [state.news]);
  const [unfolded, setUnfolded] = useState<ReadonlySet<string>>(new Set());
  const slow = useDelayed(state.looking);
  const now = reading && keyOf(reading);
  // The rhythm needs each site's kept posts; the first screens' worth of sites is enough.
  useEffect(() => { for (const g of groups.slice(0, 24)) store.want(g.site.id); }, [groups]);
  const row = (p: Post, site?: string) => <PostRow key={p.id} post={p} store={store} site={site} current={now === keyOf({ kind: "post", siteId: p.siteId, id: p.id })} onOpen={onOpen} />;
  const named = (p: Post) => row(p, state.sites.find((s) => s.id === p.siteId)?.title);
  const rows = (id: string, shown: Post[], folded: Post[], more: string, draw: (p: Post) => preact.ComponentChildren) => (
    <FoldList few={shown.length} all={unfolded.has(id)}>
      {shown.map(draw)}
      {unfolded.has(id) ? folded.map(draw) : folded.length > 0 && (
        <li class="row fold"><div class="row-side" /><div class="row-main">
          <button type="button" class="row-hit" data-row={`more:${id}`} aria-expanded={false} onClick={(e) => {
            const list = (e.currentTarget as HTMLElement).closest("ul");
            setUnfolded(new Set([...unfolded, id]));
            // The button is gone once the rest shows: the keyboard goes on with the first of them.
            requestAnimationFrame(() => list?.querySelectorAll<HTMLElement>("[data-row]")[shown.length]?.focus());
          }}>{more}</button>
        </div></li>
      )}
    </FoldList>
  );
  /** From two on: one is as quickly opened. */
  const allRead = (what: string, posts: Post[]) => posts.filter((p) => !p.readAt).length > 1 && <HeadButton label={`Mark ${what} as read`} onClick={() => void store.markAll(posts)}>Mark as read</HeadButton>;
  const cut = watched.length > WATCHED_SHOWN + 1 ? WATCHED_SHOWN : watched.length;
  const waiting = useMemo(() => { const shown = new Set(state.news.map((p) => p.id)); return state.waiting?.filter((p) => !shown.has(p.id)).length ?? 0; }, [state.waiting, state.news]);
  return (
    <>
      {edition.total > 0 && (
        <div class="edition-line" data-look={look}>
          {front ? <Masthead edition={edition}>{onShort && <Button kind="ghost" size="sm" class="to-short" onClick={onShort}>The short version</Button>}</Masthead> : <div class="edition">
            <div class="head-side"><Sun done={1 - edition.left / edition.total} /></div>
            {onShort ? <div class="edition-more"><p><RollingFigures text={editionWords(edition)} /></p><Button kind="ghost" size="sm" class="to-short" onClick={onShort}>The short version</Button></div> : <p><RollingFigures text={editionWords(edition)} /></p>}
          </div>}
          <LookMenu look={look} onLook={onLook} />
        </div>
      )}
      {waiting > 0 && <div class="arrived"><Button size="sm" onClick={(e) => {
        const page = (e.currentTarget as HTMLElement).closest(".page");
        store.showWaiting();
        // The button is gone with that: the keyboard goes on with the first post.
        requestAnimationFrame(() => page?.querySelector<HTMLElement>("[data-row]")?.focus({ preventScroll: true }));
      }}>{`Show ${plural(waiting, "more new post")}`}</Button></div>}
      {front ? <FrontPage key={look} at={front} look={look} posts={state.news} store={store} state={state} current={now} onOpen={onOpen} onSite={onSite} /> : <Rows keys={[...watched, ...groups.flatMap((g) => [...g.shown, ...g.folded])].map((p) => keyOf({ kind: "post", siteId: p.siteId, id: p.id }))}>
        {watched.length > 0 && (
          <section class="group" aria-labelledby="watched">
            <Heading id="watched" title="Watched" end={allRead("the posts you watch for", watched)} />
            {rows("watched", watched.slice(0, cut), watched.slice(cut), `${watched.length - cut} more with a word you watch for`, named)}
          </section>
        )}
        {groups.map(({ site, shown, folded }) => (
          <section key={site.id} class="group" aria-labelledby={`site-${site.id}`}>
            <Heading id={`site-${site.id}`} side={<Rhythm posts={state.bySite[site.id]} />} title={site.title} sub={rhythmWords(site, state.bySite[site.id])} onOpen={() => onSite(site.id)} end={allRead(site.title, [...shown, ...folded])} />
            {rows(site.id, shown, folded, `${folded.length} more from ${site.title}`, (p) => row(p))}
          </section>
        ))}
      </Rows>}
      <div class={edition.total ? "end" : "end blank"}>
        <Sun done={1} size={56} />
        <p class="end-title">{edition.total ? "That's everything new." : "Nothing new right now."}</p>
        <p class="end-sub">{lookWords(state)}</p>
        {/* It stays on while Mini looks, so it keeps the keyboard; a second press meanwhile does nothing. */}
        <Button kind="ghost" onClick={() => void store.look()} busy={state.looking}>{slow ? <><Spinner color="currentColor" label="" /> Looking…</> : "Look again"}</Button>
        <LeftLine store={store} state={state} />
      </div>
    </>
  );
}
