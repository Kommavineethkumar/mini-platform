import { Icon } from "@mini/kit";
import { readingMinutes } from "../core/cadence";
import { ICON, playsText } from "../core/plays";
import type { Plays, Post } from "../core/types";
import { keyOf } from "./params";
import { Row } from "./Row";
import { RowMenu } from "./RowMenu";
import type { Store } from "./store";
import { fullDate, iso, shortAge } from "./words";
import { whyWords } from "./wordWords";

/** Quiet, and with the word: what it is and how long. */
export const PlaysMark = ({ plays }: { plays: Pick<Plays, "kind" | "seconds"> }) => <span class="row-plays"><Icon name={ICON[plays.kind]} size={12} />{playsText(plays)}</span>;

export function PostRow({ post, current, onOpen, site, store }: { post: Post; current: boolean; onOpen: (p: Post) => void; /** Named where the row does not stand under its site. */ site?: string | undefined; /** With it, the row has a menu. */ store?: Store }) {
  const read = !!post.readAt, why = whyWords(post);
  return (
    <Row id={keyOf({ kind: "post", siteId: post.siteId, id: post.id })} title={post.title} current={current} dim={read} onOpen={() => onOpen(post)}
      end={store && <RowMenu store={store} post={post} />}
      side={<>
        <time dateTime={iso(post.at)} title={fullDate(post.at)}>{shortAge(post.at)}</time>
        <span class="row-time">{read ? (post.plays ? "Seen" : "Read") : post.partial || post.plays ? "" : `${readingMinutes(post.words)} min`}</span>
      </>}>
      {post.summary && <p class="row-sum" dir="auto">{post.summary}</p>}
      {(site || why || post.plays) && <p class="row-facts row-why">{post.plays && <PlaysMark plays={post.plays} />}{site && <span dir="auto">{site}</span>}{why && <span dir="auto">{why}</span>}</p>}
    </Row>
  );
}
