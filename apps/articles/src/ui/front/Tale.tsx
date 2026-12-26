// One post on the front page or on a card. It is a row of the list in other clothes: the same button over all of it, the same menu, the
// same marks for the keyboard, so everything that works on a row works here.
import type { Post, SavedPage } from "../../core/types";
import { readingMinutes } from "../../core/cadence";
import { PlaysMark } from "../PostRow";
import { RowMenu } from "../RowMenu";
import type { Store } from "../store";
import { fullDate, iso, shortAge } from "../words";
import { whyWords } from "../wordWords";
import { keyOfPost, pictureOf } from "./arrange";
import { Shot } from "./Shot";

export type Place = "lead" | "beside" | "brief" | "card";
/** From this many letters on a title is set a size smaller. A Chinese, Japanese or Korean one takes the room of two. */
const LONG_TITLE = 90;
const isLong = (title: string): boolean => title.length > LONG_TITLE / 2 && title.length + (title.match(/[\u1100-\u11ff\u3040-\u9fff\uac00-\ud7a3\uf900-\ufaff]/g)?.length ?? 0) > LONG_TITLE;

export interface TaleProps {
  post: Post;
  place: Place;
  site: string;
  store: Store;
  current: boolean;
  /** There is no connection: only pictures that are kept here are shown. */
  bare: boolean;
  /** Why it leads, in a line. */
  why?: string | null;
  onOpen: (p: Post) => void;
  onSite: (id: string) => void;
}
export function Tale({ post, place, site, store, current, bare, why, onOpen, onSite }: TaleProps) {
  const read = !!post.readAt, key = keyOfPost(post), words = whyWords(post), src = place === "brief" ? undefined : pictureOf(post);
  const copy: SavedPage | undefined = src && post.savedId ? store.state.saved.find((p) => p.id === post.savedId) : undefined;
  const page = copy?.id, n = copy?.cover, kept = page !== undefined && n !== undefined ? { page, n } : undefined;
  const shot = src && (!bare || kept) ? src : undefined;
  const long = read ? (post.plays ? "Seen" : "Read") : post.partial || post.bare || post.plays ? "" : `${readingMinutes(post.words)} min`;
  return (
    <li class="row tale" data-place={place} data-flip-key={key} data-dim={read ? "" : undefined} data-text={shot ? undefined : ""} data-long={isLong(post.title) ? "" : undefined}>
      {shot && <Shot key={shot} src={shot} site={site} big={place === "lead"} kept={kept} whole={post.plays?.kind === "hear"} offline={store.state.offline} />}
      <div class="row-main">
        <button type="button" class="row-hit" data-row={key} aria-current={current ? "true" : undefined} onClick={() => onOpen(post)}><span class="row-title" dir="auto">{post.title}</span></button>
        {/* Drawn over the title, and said after it. */}
        <p class="tale-from">
          <button type="button" class="tale-site" tabIndex={-1} dir="auto" onClick={() => onSite(post.siteId)}>{site}</button>
          <time dateTime={iso(post.at)} title={fullDate(post.at)}>{shortAge(post.at)}</time>
        </p>
        {post.summary && <p class="row-sum" dir="auto">{post.summary}</p>}
        {(long || post.plays || words) && <p class="row-facts tale-facts">{post.plays && <PlaysMark plays={post.plays} />}{long && <span>{long}</span>}{words && <span class="tale-word" dir="auto">{words}</span>}</p>}
        {why && !read && <p class="tale-why">{why}</p>}
      </div>
      <RowMenu store={store} post={post} />
    </li>
  );
}
