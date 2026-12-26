// "Tags": every tag with how many items have it, where one gets another name or goes from everything. The items themselves stay.
import { Button, EmptyPanel, IconButton } from "@mini/kit";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { focusFell } from "./focus";
import { TAG_MAX, howMany, sameTag, tagTone, typedTag, type Tag } from "./orderCore";
import "./order.css";

export function Tags({ tags, onShow, onRename, onClose }: {
  tags: readonly Tag[];
  onShow: (tag: string) => void;
  /** Another name for a tag, or `null` to take it off everything. Answers whether that worked. */
  onRename: (from: string, to: string | null) => Promise<boolean>;
  onClose: () => void;
}) {
  const [open, setOpen] = useState<{ tag: string; as: "rename" | "remove" } | null>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const card = useRef<HTMLElement>(null), at = useRef(0);
  const to = typedTag(name);
  const joins = open?.as === "rename" ? tags.find(t => sameTag(t.name, to) && !sameTag(t.name, open.tag)) : undefined;
  const shape = `${open?.tag ?? ""}|${open?.as ?? ""}|${tags.length}|${busy}`;
  useLayoutEffect(() => {
    const field = card.current?.querySelector<HTMLInputElement>(".tag-row input");
    if (field) { if (document.activeElement !== field && focusFell()) { field.focus({ preventScroll: true }); field.select(); } return; }
    if (busy || !focusFell()) return;
    const rows = card.current?.querySelectorAll<HTMLElement>(".tag-row") ?? [];
    (card.current?.querySelector<HTMLElement>(".tag-keep") ?? rows[Math.min(at.current, rows.length - 1)]?.querySelector<HTMLElement>(".btn") ?? card.current)?.focus({ preventScroll: true });
  }, [shape]);
  async function change(from: string, next: string | null) {
    if (busy) return;
    if (next === from) { setOpen(null); return; }
    setBusy(true);
    const done = await onRename(from, next);
    setBusy(false);
    if (done) setOpen(null);
  }
  return <section ref={card} tabIndex={-1} class="create-card transfer-card tags-card" aria-labelledby="tags-title"
    onFocusIn={e => { const row = (e.target as HTMLElement).closest(".tag-row"); if (row) at.current = [...(card.current?.querySelectorAll(".tag-row") ?? [])].indexOf(row); }}
    onKeyDown={e => { if (e.key === "Escape" && !e.isComposing) { if (open) setOpen(null); else onClose(); } }}>
    <div class="card-head">
      <h2 id="tags-title">Tags {!!tags.length && <span class="count">{tags.length}</span>}</h2>
      <IconButton icon="x" label="Close tags" onClick={onClose} />
    </div>
    {!tags.length ? <EmptyPanel size="compact" icon="tag" title="No tags yet" body="Open an item and choose Add tag, or select several and tag them together." />
      : <ul class="tag-list">{tags.map(tag => {
        const mine = open?.tag === tag.name ? open.as : null;
        return <li key={tag.name} class="tag-row">
          <button type="button" class="tag mini-tone tag-press" data-tone={tagTone(mine === "rename" && to ? to : tag.name)} title={`Show everything with ${tag.name}`} aria-label={`Show items tagged ${tag.name}`} onClick={() => onShow(tag.name)}><span class="tag-t">{mine === "rename" && to ? to : tag.name}</span></button>
          {mine !== "rename" && <span class="tag-count">{howMany(tag.count)}</span>}
          {mine === "rename" ? <form class="tag-line tag-rename" onSubmit={e => { e.preventDefault(); if (to) void change(tag.name, to); }}>
            <input class="tag-input" aria-label={`New name for ${tag.name}`} maxLength={TAG_MAX} autoComplete="off" spellcheck={false} value={name} onInput={e => setName(e.currentTarget.value)} />
            <Button size="sm" type="submit" kind="primary" disabled={!to} busy={busy}>{joins ? "Join them" : "Save"}</Button>
            <Button size="sm" kind="ghost" onClick={() => setOpen(null)}>Cancel</Button>
          </form> : mine === "remove" ? <span class="tag-line"><Button size="sm" kind="danger" busy={busy} onClick={() => void change(tag.name, null)}>Remove tag</Button>
            <Button size="sm" kind="ghost" class="tag-keep" onClick={() => setOpen(null)}>Cancel</Button></span>
            : <span class="tag-line"><Button size="sm" kind="ghost" label={`Rename ${tag.name}`} onClick={() => { setName(tag.name); setOpen({ tag: tag.name, as: "rename" }); }}>Rename</Button>
              <Button size="sm" kind="ghost" label={`Remove the tag ${tag.name}`} onClick={() => setOpen({ tag: tag.name, as: "remove" })}>Remove</Button></span>}
          {joins && mine && <p class="tag-note" role="status">“{joins.name}” is there already. Both become one tag.</p>}
          {mine === "remove" && <p class="tag-note" role="status">This takes the tag off {howMany(tag.count)}. The items stay.</p>}
        </li>;
      })}</ul>}
  </section>;
}
