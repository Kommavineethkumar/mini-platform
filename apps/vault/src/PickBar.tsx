// The bar over the list while items are selected: favourite, tag or delete all of them. It is there only then.
import { Button, Icon, IconButton } from "@mini/kit";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import type { Item } from "./core";
import { focusFell } from "./focus";
import { hasTag, howMany, tagTone, type OrderChange, type Tag } from "./orderCore";
import { TagBox } from "./TagEdit";
import "./order.css";

export type PickAsk = "tag" | "delete" | null;
export function PickBar({ items, all, total, keeps, ask, setAsk, onChange, onDelete, onAll, onClose }: {
  items: readonly Item[];
  all: readonly Tag[];
  /** How many the list shows. */
  total: number;
  keeps: boolean;
  ask: PickAsk;
  setAsk: (ask: PickAsk) => void;
  onChange: (change: OrderChange) => void;
  onDelete: () => void;
  onAll: () => void;
  onClose: () => void;
}) {
  const none = !items.length;
  const starred = !none && items.every(item => item.favourite);
  const box = useRef<HTMLFieldSetElement>(null);
  // A tag made here stays in sight while the box is open.
  const [typing, setTyping] = useState(false);
  const shape = `${ask}|${typing}`;
  const was = useRef(shape);
  useLayoutEffect(() => { if (was.current === shape) return; was.current = shape; if (focusFell()) box.current?.querySelector<HTMLElement>(ask === "delete" ? ".pick-keep" : ask === "tag" ? ".tag-press, input" : ".pick-tag")?.focus({ preventScroll: true }); }, [shape]);
  const shown = [...all].sort((a, b) => Number(items.some(i => hasTag(i, b.name))) - Number(items.some(i => hasTag(i, a.name))) || b.count - a.count).slice(0, 8);
  const boxOpen = ask === "tag" && (typing || !all.length);
  return <fieldset ref={box} class="pick-bar" aria-label="Selected items" onKeyDown={e => { if (e.key !== "Escape" || e.isComposing) return; e.stopPropagation(); if (ask) { setAsk(null); setTyping(false); } else onClose(); }}>
    {ask === "delete" && !none ? <div class="pick-line">
      <span class="pick-n" role="status">Delete {howMany(items.length)}?{keeps ? ` ${items.length === 1 ? "It stays" : "They stay"} in Recently deleted for 30 days.` : ""}</span>
      <Button size="sm" kind="danger" onClick={onDelete}>{`Delete ${howMany(items.length)}`}</Button>
      <Button size="sm" kind="ghost" class="pick-keep" onClick={() => setAsk(null)}>Cancel</Button>
    </div> : <div class="pick-line">
      <IconButton icon="x" label="Stop selecting" onClick={onClose} />
      <span class="pick-n">{none ? "Select items" : `${items.length} selected`}</span>
      {items.length < total && <Button size="sm" kind="ghost" onClick={onAll}>{`Select all ${total}`}</Button>}
      <Button size="sm" kind="ghost" icon="star" disabled={none} onClick={() => onChange({ favourite: !starred })}>{starred ? "Remove favourite" : "Favourite"}</Button>
      <Button size="sm" kind="ghost" icon="tag" class="pick-tag" disabled={none} expanded={ask === "tag"} onClick={() => { setTyping(false); setAsk(ask === "tag" ? null : "tag"); }}>Tag</Button>
      <Button size="sm" kind="ghost" icon="trash" class="danger-text" disabled={none} onClick={() => setAsk("delete")}>Delete</Button>
    </div>}
    {ask === "tag" && !none && <div class="pick-tags">
      {shown.map(({ name }) => {
        const n = items.filter(item => hasTag(item, name)).length, on = n === items.length;
        return <button key={name} type="button" class="tag mini-tone tag-press" data-tone={tagTone(name)} data-on={on ? "all" : n ? "some" : undefined} aria-pressed={on ? "true" : n ? "mixed" : "false"}
          title={on ? `Take ${name} off all of them` : n ? `${n} of ${items.length} have ${name}. Press to add it to the rest` : `Add ${name}`} onClick={() => onChange(on ? { removeTags: [name] } : { addTags: [name] })}>
          {n > 0 && <Icon name={on ? "check" : "minus"} size={11} />}<span class="tag-t">{name}</span></button>;
      })}
      {boxOpen ? <TagBox tags={all} has={shown.map(t => t.name)} label="New tag for the selected items" onAdd={tag => onChange({ addTags: [tag] })} onClose={() => { setTyping(false); if (!all.length) setAsk(null); }} />
        : <Button size="sm" kind="ghost" icon="plus" onClick={() => setTyping(true)}>{all.length > shown.length ? "Another tag" : "New tag"}</Button>}
    </div>}
  </fieldset>;
}
