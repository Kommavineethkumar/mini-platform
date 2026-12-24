import { readingMinutes } from "../core/cadence";
import type { Post } from "../core/types";
import { keyOf } from "./params";
import { Row } from "./Row";
import { fullDate, iso, shortAge } from "./words";

export function PostRow({ post, current, onOpen }: { post: Post; current: boolean; onOpen: (p: Post) => void }) {
  const read = !!post.readAt;
  return (
    <Row id={keyOf({ kind: "post", siteId: post.siteId, id: post.id })} title={post.title} current={current} dim={read} onOpen={() => onOpen(post)}
      side={<>
        <time dateTime={iso(post.at)} title={fullDate(post.at)}>{shortAge(post.at)}</time>
        <span class="row-time">{read ? "Read" : post.partial ? "" : `${readingMinutes(post.words)} min`}</span>
      </>}>
      {post.summary && <p class="row-sum" dir="auto">{post.summary}</p>}
    </Row>
  );
}
