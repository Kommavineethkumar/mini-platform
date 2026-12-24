// "Which collection?": one field that finds a collection or names a new one, with the list under it. Used by "Add to collection" and by
// "Move to another collection". The one used last is on top and chosen, so Enter puts the next card beside the last one.
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Icon, useFieldId } from "@mini/kit";
import { countWords, pickFor, pickOrder, type Collection } from "../core/collections";
import { lastCollection, type Target } from "../collections";
import { StoredPicture } from "./StoredPicture";

/** The picker's choice as a target, or null while there is none. `blocked`: why the chosen one cannot take the card. */
export function useCollectionChoice(all: readonly Collection[], blockedFor: (c: Collection) => string) {
  const [typed, setTyped] = useState("");
  // Chosen by a press or the arrows; until then the first row stands.
  const [picked, setPicked] = useState<string | null>(null);
  const list = pickOrder(all, lastCollection.value), found = pickFor(list, typed);
  const rows: { id: string; name: string; c?: Collection }[] = [...found.rows.map((c) => ({ id: c.id, name: c.name, c })), ...(found.create ? [{ id: "new", name: found.create }] : [])];
  // While typing, the first match that can take the card stands; with nothing typed, the first that can.
  const first = rows.find((r) => r.c && !blockedFor(r.c)) ?? rows.find((r) => !r.c) ?? rows[0];
  const at = rows.find((r) => r.id === picked) ?? (found.exact ? rows.find((r) => r.id === found.exact?.id) : undefined) ?? first;
  const target: Target | null = !at ? null : at.c ? { id: at.c.id } : { name: at.name };
  return {
    typed, rows, at, target, blocked: at?.c ? blockedFor(at.c) : "",
    type: (v: string) => { setTyped(v); setPicked(null); },
    pick: setPicked,
  };
}
export type CollectionChoice = ReturnType<typeof useCollectionChoice>;

export function CollectionPicker({ choice, none, onEnter, disabled, blockedFor }: { choice: CollectionChoice; /** There are no collections yet: the field only names the first one. */ none: boolean; onEnter(): void; disabled?: boolean; blockedFor(c: Collection): string }) {
  const id = useFieldId("collection"), { rows, at } = choice;
  const list = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: "nearest" }); }, [at?.id, rows.length]);
  const step = (by: number) => {
    const i = rows.findIndex((r) => r.id === at?.id), next = rows[Math.max(0, Math.min(rows.length - 1, i + by))];
    if (next) choice.pick(next.id);
  };
  const open = !none && rows.length > 0;
  return (
    <div class="cp">
      <label class="lbl" for={id}>{none ? "Name of the collection" : "Collection"}</label>
      <input id={id} class="inp" type="text" value={choice.typed} disabled={disabled} spellcheck={false} autocomplete="off" placeholder={none ? "Trip, kitchen, presents" : "Find a collection, or type a new name"}
        {...(none ? {} : { role: "combobox" as const, "aria-expanded": open, "aria-controls": `${id}-list`, "aria-autocomplete": "list" as const, "aria-activedescendant": at && open ? `${id}-${at.id}` : undefined })}
        onInput={(e) => choice.type(e.currentTarget.value)}
        onKeyDown={(e) => {
          if (e.isComposing || e.keyCode === 229 || e.altKey || e.ctrlKey || e.metaKey) return;
          if (e.key === "Enter") { e.preventDefault(); if (!e.repeat) onEnter(); return; }
          if (none || (e.key !== "ArrowDown" && e.key !== "ArrowUp")) return;
          e.preventDefault();
          step(e.key === "ArrowDown" ? 1 : -1);
        }} />
      {open && (
        <div ref={list} id={`${id}-list`} class="cp-list" role="listbox" aria-label="Collections">
          {rows.map((r) => {
            const cover = r.c?.cards.find((x) => x.pic)?.pic, sub = r.c ? blockedFor(r.c) || countWords(r.c.cards.length) : "";
            return (
              // biome-ignore lint/a11y/useKeyWithClickEvents: the field above keeps the keyboard and moves through the list (aria-activedescendant).
              <div key={r.id} id={`${id}-${r.id}`} class="cp-row" role="option" tabIndex={-1} aria-selected={r.id === at?.id} aria-label={r.c ? `${r.name}, ${sub}` : `New collection “${r.name}”`}
                onMouseDown={(e) => e.preventDefault()} onClick={() => { if (!disabled) choice.pick(r.id); }}>
                {cover ? <StoredPicture pic={cover} class="cp-pic" /> : <span class="cp-pic" aria-hidden="true"><Icon name={r.c ? "layers" : "plus"} size={14} /></span>}
                <span class="cp-name" dir="auto">{r.c ? r.name : <>New collection “{r.name}”</>}</span>
                {sub && <span class="cp-sub">{sub}</span>}
                <span class="cp-check" aria-hidden="true">{r.id === at?.id && <Icon name="check" size={14} />}</span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
