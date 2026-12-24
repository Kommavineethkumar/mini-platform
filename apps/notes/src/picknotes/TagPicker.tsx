// Pick several notes (Labs): the tags of the picked notes. Every tag in use with a box that is full, half or empty by how many
// of them have it. Nothing changes until the button at the foot, which says how many notes it changes: one job, one Undo.
import { useMemo, useRef, useState } from "preact/hooks";
import { Button, Field, Icon, Popover } from "@mini/kit";
import { changesTags, cleanTag, heldTags, type TagChange } from "./tags";

/** Rows drawn at once; typing finds the rest. */
const ROWS = 60;

export function TagPicker({ at, texts, tags, onChange, onClose }: {
  at: { x: number; y: number }; texts: readonly string[];
  /** Every tag in use, the most used first. */
  tags: readonly { tag: string }[];
  onChange: (change: TagChange) => void; onClose: () => void;
}) {
  const [typed, setTyped] = useState("");
  /** What was asked for so far: on for all of them, or off. */
  const [want, setWant] = useState<ReadonlyMap<string, boolean>>(new Map());
  const list = useRef<HTMLDivElement>(null);
  const total = texts.length;
  const held = useMemo(() => heldTags(texts), [texts]);
  // The picked notes' own tags stand first, where taking one off starts.
  const known = useMemo(() => [...new Set([...[...held].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([tag]) => tag), ...tags.map((t) => t.tag)])], [held, tags]);
  const made = [...want.keys()].filter((tag) => !known.includes(tag));
  const all = [...made, ...known], find = typed.trim().replace(/^#+/, "").toLowerCase(), tag = cleanTag(typed);
  const found = find ? all.filter((t) => t.includes(find) || (tag && t.includes(tag))) : all;
  const isNew = !!tag && !all.includes(tag);
  const change: TagChange = { add: [...want].filter(([, on]) => on).map(([t]) => t), off: [...want].filter(([, on]) => !on).map(([t]) => t) };
  const changing = texts.filter((text) => changesTags(text, change)).length;

  const press = (t: string) => setWant((cur) => {
    const next = new Map(cur), has = held.get(t) ?? 0, now = next.get(t);
    // Some of them have it: all, then none, then as it was. All or none: the other, then as it was.
    if (now === undefined) next.set(t, has < total);
    else if (now && has > 0) next.set(t, false);
    else next.delete(t);
    return next;
  });
  const enter = () => {
    const only = isNew ? tag : all.includes(tag) ? tag : found.length === 1 ? found[0] : undefined;
    if (!only) { if (!find && changing) onChange(change); return; }
    if (want.get(only) === undefined) press(only);
    setTyped("");
  };
  const walk = (e: KeyboardEvent) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const rows = [...(list.current?.querySelectorAll<HTMLElement>("[role=checkbox]") ?? [])], i = rows.indexOf(document.activeElement as HTMLElement);
    const next = e.key === "ArrowDown" ? rows[i + 1] : i > 0 ? rows[i - 1] : e.currentTarget instanceof Element ? e.currentTarget.querySelector<HTMLElement>("input") : undefined;
    if (!next) return;
    e.preventDefault();
    next.focus();
  };
  const says = (t: string): string => {
    const has = held.get(t) ?? 0, now = want.get(t);
    if (now === true) return has ? `add to ${total - has} more` : "add";
    if (now === false) return "take off";
    return has === total ? "" : has ? `${has} of ${total}` : "";
  };
  const n = `${changing} ${changing === 1 ? "note" : "notes"}`;
  return <Popover up modal role="dialog" x={at.x} y={at.y} width={264} label={`Tags of ${total} picked ${total === 1 ? "note" : "notes"}`} onClose={onClose}>
    {/* biome-ignore lint/a11y/noStaticElementInteractions: arrow keys move between the boxes inside; Tab reaches each of them too */}
    <div class="pick-tags" onKeyDown={walk}>
      <Field ariaLabel="Find or make a tag" placeholder="Find or make a tag" icon="tag" value={typed} onInput={setTyped} onEnter={enter} />
      {find && !tag && !found.length && <p class="pick-note">A tag starts with a letter from A to Z, then letters, numbers, - or /.</p>}
      <div ref={list} class="pick-tag-rows">
        {/* biome-ignore lint/a11y/useSemanticElements: a whole row is the box, with a third state and the kit's ring; a native input has neither */}
        {isNew && <button type="button" class="pick-tag" role="checkbox" aria-checked={false} onClick={() => { press(tag); setTyped(""); }}>
          <i class="pick-tick" aria-hidden="true"><Icon name="plus" size={11} /></i><span class="pick-tag-name">New tag #{tag}</span>
        </button>}
        {found.slice(0, ROWS).map((t) => {
          const has = held.get(t) ?? 0, now = want.get(t), full = now ?? has === total, half = now === undefined && has > 0 && has < total;
          // biome-ignore lint/a11y/useSemanticElements: as the row above
          return <button key={t} type="button" class="pick-tag" role="checkbox" aria-checked={half ? "mixed" : full} data-changed={now === undefined ? undefined : ""} onClick={() => press(t)}>
            <i class="pick-tick" aria-hidden="true" data-on={full || half ? "" : undefined}>{full ? <Icon name="check" size={11} /> : half ? <b /> : null}</i>
            <span class="pick-tag-name">#{t}</span><span class="pick-tag-says">{says(t)}</span>
          </button>;
        })}
        {found.length > ROWS && <p class="pick-note">Type to find the other {found.length - ROWS}.</p>}
        {!all.length && !find && <p class="pick-note">No tags yet. Type a word to make the first one.</p>}
      </div>
      {change.off.length > 0 && <p class="pick-note">Where a tag is a word in a sentence, the word stays.</p>}
      <div class="pick-tags-foot">
        <Button size="sm" onClick={onClose}>Cancel</Button>
        <Button size="sm" kind="primary" disabled={!changing} onClick={() => onChange(change)}>{!changing ? "Change tags" : !change.off.length ? `Add to ${n}` : !change.add.length ? `Take off ${n}` : `Change ${n}`}</Button>
      </div>
    </div>
  </Popover>;
}
