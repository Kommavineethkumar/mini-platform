// New: one edition with a beginning and an end. Quiet sites first, a busy one folded, and a clear last line.
import { Button, Spinner, useDelayed } from "@mini/kit";
import { useEffect, useMemo, useState } from "preact/hooks";
import { orderQuietFirst } from "../core/cadence";
import type { Post } from "../core/types";
import { Rhythm, Sun } from "./marks";
import { keyOf, type Reading } from "./params";
import { PostRow } from "./PostRow";
import { Heading } from "./Row";
import { Rows } from "./Rows";
import type { State, Store } from "./store";
import { editionOf, editionWords, longAgo, plural, rhythmWords } from "./words";

/** The edition in the order it is drawn, for "next post" too. */
export const inOrder = (s: Pick<State, "sites" | "news">): Post[] => orderQuietFirst(s.sites, s.news).flatMap((g) => [...g.shown, ...g.folded]);
export const lastLook = (s: Pick<State, "sites">): number | undefined => {
  const all = s.sites.map((x) => x.checkedAt ?? 0);
  return all.length ? Math.max(...all) || undefined : undefined;
};
export function lookWords(s: Pick<State, "sites" | "offline">): string {
  const at = lastLook(s);
  if (s.offline) return `No connection right now.${at ? ` Last looked ${longAgo(at)}.` : ""}`;
  return at ? `Last looked ${longAgo(at)}.` : "New posts come by themselves.";
}

export function NewTab({ store, state, reading, onOpen, onShort }: { store: Store; state: State; reading: Reading | null; onOpen: (p: Post) => void; /** Opens the short version; absent when there is none to offer. */ onShort?: (() => void) | undefined }) {
  const groups = useMemo(() => orderQuietFirst(state.sites, state.news), [state.sites, state.news]);
  const edition = useMemo(() => editionOf(state.news), [state.news]);
  const [unfolded, setUnfolded] = useState<ReadonlySet<string>>(new Set());
  const slow = useDelayed(state.looking);
  const now = reading && keyOf(reading);
  // The rhythm needs each site's kept posts; the first screens' worth of sites is enough.
  useEffect(() => { for (const g of groups.slice(0, 24)) store.want(g.site.id); }, [groups]);
  const row = (p: Post) => <PostRow key={p.id} post={p} current={now === keyOf({ kind: "post", siteId: p.siteId, id: p.id })} onOpen={onOpen} />;
  const waiting = state.waiting ? state.waiting.length - state.news.length : 0;
  return (
    <>
      {edition.total > 0 && (
        <div class="edition">
          <div class="head-side"><Sun done={1 - edition.left / edition.total} /></div>
          {onShort ? <div class="edition-more"><p>{editionWords(edition)}</p><Button kind="ghost" size="sm" class="to-short" onClick={onShort}>The short version</Button></div> : <p>{editionWords(edition)}</p>}
        </div>
      )}
      {waiting > 0 && <div class="arrived"><Button size="sm" onClick={() => store.showWaiting()}>{`Show ${plural(waiting, "more new post")}`}</Button></div>}
      <Rows>
        {groups.map(({ site, shown, folded }) => (
          <section key={site.id} class="group" aria-labelledby={`site-${site.id}`}>
            <Heading id={`site-${site.id}`} side={<Rhythm posts={state.bySite[site.id]} />} title={site.title} sub={rhythmWords(site, state.bySite[site.id])} />
            {/* biome-ignore lint/a11y/noRedundantRoles: a list without bullets loses its role in Safari */}
            <ul role="list">
              {shown.map(row)}
              {unfolded.has(site.id) ? folded.map(row) : folded.length > 0 && (
                <li class="row fold"><div class="row-side" /><div class="row-main">
                  <button type="button" class="row-hit" data-row={`more:${site.id}`} aria-expanded={false} onClick={(e) => {
                    const list = (e.currentTarget as HTMLElement).closest("ul");
                    setUnfolded(new Set([...unfolded, site.id]));
                    // The button is gone once the rest shows: the keyboard goes on with the first of them.
                    requestAnimationFrame(() => list?.querySelectorAll<HTMLElement>("[data-row]")[shown.length]?.focus());
                  }}>{`${folded.length} more from ${site.title}`}</button>
                </div></li>
              )}
            </ul>
          </section>
        ))}
      </Rows>
      <div class={edition.total ? "end" : "end blank"}>
        <Sun done={1} size={56} />
        <p class="end-title">{edition.total ? "That's everything new." : "Nothing new right now."}</p>
        <p class="end-sub">{lookWords(state)}</p>
        <Button kind="ghost" onClick={() => void store.look()} disabled={state.looking} busy={state.looking}>{slow ? <><Spinner color="currentColor" label="" /> Looking…</> : "Look again"}</Button>
      </div>
    </>
  );
}
