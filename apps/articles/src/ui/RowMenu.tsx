// What can be done with a post in the list without opening it. It shows on pointing; on the keyboard F does the first of it, so the list
// stays one Tab stop, and on a touch screen the article's own menu has both.
import { Icon, MenuItem, Popover } from "@mini/kit";
import { SEND_TO } from "@mini/sdk/sendTo";
import { useState } from "preact/hooks";
import type { Post } from "../core/types";
import { copyLink, openPage, sendLink } from "./links";
import type { Store } from "./store";
import { markWords } from "./words";

const WIDTH = 220;
export function RowMenu({ store, post }: { store: Store; post: Post }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const close = () => setAt(null), saved = !!post.savedId && store.state.saved.some((p) => p.id === post.savedId && !p.auto), saving = post.url in store.state.saving;
  return (
    <div class="row-end row-more" data-open={at ? "" : undefined}>
      <button type="button" class="ib mini-ib" tabIndex={-1} aria-label={`More for ${post.title}`} title="More" aria-haspopup="menu" aria-expanded={!!at}
        onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setAt({ x: Math.max(8, r.right - WIDTH), y: r.bottom + 4 }); }}><Icon name="more" size={14} /></button>
      {at && <Popover x={at.x} y={at.y} width={WIDTH} label="More for this post" onClose={close}>
        <MenuItem icon={saved ? "check" : "bookmark"} shortcut="S" disabled={saving} onClick={() => { close(); store.keepOrRemove(post); }}>{saving ? "Saving…" : saved ? "Remove from Saved" : "Save"}</MenuItem>
        <MenuItem icon="filter" shortcut="F" onClick={() => { close(); store.set({ fewer: post }); }}>Fewer like this</MenuItem>
        <MenuItem icon="mail" shortcut="M" onClick={() => { close(); void store.mark([post], !post.readAt); }}>{markWords(post)}</MenuItem>
        <MenuItem icon="globe" onClick={() => { close(); void openPage(store, post.url); }}>Open page</MenuItem>
        <MenuItem icon="link" onClick={() => { close(); void copyLink(store, post.url); }}>Copy link</MenuItem>
        <MenuItem icon="send" onClick={() => { close(); void sendLink(post, { post: { siteId: post.siteId, id: post.id } }); }}>{SEND_TO}</MenuItem>
      </Popover>}
    </div>
  );
}
