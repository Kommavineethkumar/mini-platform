// Tags where they are seen and set: the small coloured label, the ones of one item in its details, and the box that adds one.
import { Button, Icon } from "@mini/kit";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import { focusFell } from "./focus";
import { TAG_MAX, TAGS_MAX, byTag, sameTag, suggestTags, tagTone, typedTag, type Tag } from "./orderCore";
import "./order.css";

export const TagDot = ({ name }: { name: string }) => <span class="tag-dot mini-tone" data-tone={tagTone(name)} aria-hidden="true" />;

/** The tags of a row: two of them and how many more, so the name keeps its room. */
export function RowTags({ tags, max = 2 }: { tags: readonly string[]; max?: number }) {
  const sorted = [...tags].sort(byTag);
  const cut = sorted.length > max + 1 ? max : sorted.length;
  return <>{sorted.slice(0, cut).map(tag => <span key={tag} class="tag mini-tone" data-tone={tagTone(tag)}><span class="tag-t">{tag}</span></span>)}
    {cut < sorted.length && <span class="tag tag-more" title={sorted.slice(cut).join(", ")}><span aria-hidden="true">+{sorted.length - cut}</span><span class="sr-only">{sorted.slice(cut).join(", ")}</span></span>}</>;
}

/** The box a tag is typed in, with the ones to pick from under it. Enter or a comma adds what is typed. */
export function TagBox({ tags, has, onAdd, onClose, label = "Tag" }: {
  tags: readonly Tag[];
  /** Not offered: they are on already. */
  has: readonly string[];
  onAdd: (tag: string) => void;
  onClose: () => void;
  label?: string;
}) {
  const [typed, setTyped] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const id = useId();
  useEffect(() => { input.current?.focus({ preventScroll: true }); }, []);
  const offered = suggestTags(tags, has, typed);
  const wanted = typedTag(typed);
  const isNew = !!wanted && !tags.some(t => sameTag(t.name, wanted)) && !offered.some(t => sameTag(t, wanted)) && !has.some(t => sameTag(t, wanted));
  const add = (tag: string) => { if (!tag) return; setTyped(""); if (!has.some(t => sameTag(t, tag))) onAdd(tags.find(t => sameTag(t.name, tag))?.name ?? tag); input.current?.focus({ preventScroll: true }); };
  return <fieldset class="tag-box" aria-label="Add a tag" onKeyDown={e => { if (e.key === "Escape" && !e.isComposing) { e.preventDefault(); e.stopPropagation(); onClose(); } }}>
    <div class="tag-line">
      <input ref={input} class="tag-input" aria-label={label} aria-describedby={id} placeholder="Type a tag" maxLength={TAG_MAX} autoComplete="off" autoCorrect="off" spellcheck={false} value={typed}
        onInput={e => setTyped(e.currentTarget.value)}
        onKeyDown={e => { if (e.isComposing || (e.key !== "Enter" && e.key !== ",")) return; e.preventDefault(); add(wanted); }} />
      <Button size="sm" kind="ghost" onClick={onClose}>Done</Button>
    </div>
    <div class="tag-offers">
      {offered.map(tag => <button key={tag} type="button" class="tag mini-tone tag-press" data-tone={tagTone(tag)} aria-label={`Add tag ${tag}`} onClick={() => add(tag)}><Icon name="plus" size={11} /><span class="tag-t">{tag}</span></button>)}
      {isNew && <button type="button" class="tag mini-tone tag-press" data-tone={tagTone(wanted)} aria-label={`Add new tag ${wanted}`} onClick={() => add(wanted)}><Icon name="plus" size={11} /><span class="tag-t">New tag “{wanted}”</span></button>}
    </div>
    <p id={id} class="sr-only">Enter adds it. Escape closes this.</p>
  </fieldset>;
}

/** The tags of the open item. Nothing but one quiet button until there is one. */
export function ItemTags({ tags, all, onAdd, onRemove, onShow }: { tags: readonly string[]; all: readonly Tag[]; onAdd: (tag: string) => void; onRemove: (tag: string) => void; onShow: (tag: string) => void }) {
  const [adding, setAdding] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const sorted = [...tags].sort(byTag);
  const full = sorted.length >= TAGS_MAX;
  const open = adding && !full;
  const shape = `${sorted.length}|${open}`;
  // A tag taken off, or the box closed, takes the keyboard along: on to what is there now.
  const was = useRef(shape);
  useLayoutEffect(() => { if (was.current === shape) return; was.current = shape; if (focusFell()) (box.current?.querySelector<HTMLElement>(".tag-add") ?? box.current?.querySelector<HTMLElement>("input,button"))?.focus({ preventScroll: true }); }, [shape]);
  return <div ref={box} class="item-tags">
    {sorted.map(tag => <span key={tag} class="tag mini-tone tag-set" data-tone={tagTone(tag)}>
      <button type="button" class="tag-t" title={`Show everything with ${tag}`} aria-label={`Show items tagged ${tag}`} onClick={() => onShow(tag)}>{tag}</button>
      <button type="button" class="tag-x" title={`Remove ${tag}`} aria-label={`Remove tag ${tag}`} onClick={() => onRemove(tag)}><Icon name="x" size={11} /></button>
    </span>)}
    {!open && !full && <Button size="sm" kind="ghost" icon="tag" class="tag-add" onClick={() => setAdding(true)}>Add tag</Button>}
    {open && <TagBox tags={all} has={sorted} onAdd={onAdd} onClose={() => setAdding(false)} label="New tag for this item" />}
  </div>;
}
