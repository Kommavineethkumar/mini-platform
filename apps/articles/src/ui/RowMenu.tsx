// What can be done with a post in the list without opening it. It shows on pointing; on the keyboard F does the first of it, so the list
// stays one Tab stop, and on a touch screen the article's own menu has both.
import { Icon, MenuItem, Popover } from "@mini/kit";
import { useState } from "preact/hooks";
import type { Post } from "../core/types";
import type { Store } from "./store";
import { markWords } from "./words";

const WIDTH = 200;
export function RowMenu({ store, post }: { store: Store; post: Post }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const close = () => setAt(null);
  return (
    <div class="row-end row-more" data-open={at ? "" : undefined}>
      <button type="button" class="ib mini-ib" tabIndex={-1} aria-label={`More for ${post.title}`} title="More" aria-haspopup="menu" aria-expanded={!!at}
        onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setAt({ x: Math.max(8, r.right - WIDTH), y: r.bottom + 4 }); }}><Icon name="more" size={14} /></button>
      {at && <Popover x={at.x} y={at.y} width={WIDTH} label="More for this post" onClose={close}>
        <MenuItem icon="filter" shortcut="F" onClick={() => { close(); store.set({ fewer: post }); }}>Fewer like this</MenuItem>
        <MenuItem icon="mail" onClick={() => { close(); void store.mark([post], !post.readAt); }}>{markWords(post)}</MenuItem>
      </Popover>}
    </div>
  );
}
