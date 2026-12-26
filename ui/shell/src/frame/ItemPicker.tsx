// The one way to choose an item from any app that takes part in links (docs/design/item-links.md): a search box over a list grouped by
// app, with a preview of the row that is chosen. The keyboard stays in the box: the arrow keys, Home and End move, Enter chooses.
// It draws and searches; what a choice does is for whoever shows it. The names come from each item's own app and are kept nowhere.
import { useEffect, useId, useRef, useState } from "preact/hooks";
import { Button, ErrorNote, Icon, ListRow } from "@mini/kit";
import type { LinkedRow } from "@mini/types/linkedItem";
import { explain } from "../api/client";
import { announce } from "../state/announce";
import type { FoundItems } from "../state/linkedItems";
import { ItemPreview, aboutItem, itemIcon } from "./ItemPreview";
import "./itemPicker.css";

/** Long enough that a word is not looked up letter by letter. */
const TYPING_MS = 220;
const listed = (names: readonly string[]): string => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);

/** The rows by app: the app with the closest name first, and in each app the order they were found in. */
export function byApp(rows: readonly LinkedRow[]): { app: string; appName: string; rows: LinkedRow[] }[] {
  const groups = new Map<string, { app: string; appName: string; rows: LinkedRow[] }>();
  for (const r of rows) { const g = groups.get(r.app); if (g) g.rows.push(r); else groups.set(r.app, { app: r.app, appName: r.appName, rows: [r] }); }
  return [...groups.values()];
}

export interface ItemPickerProps {
  /** What a press does, for the box's name and in front of each row's: "Link". */
  verb: string;
  find: (words: string) => Promise<FoundItems>;
  /** Looks again when this changes: something was chosen, so it is no longer among what can be. */
  version?: unknown;
  /** A word to try before anything is typed. What it finds is offered as a suggestion. */
  suggest?: string | null;
  /** The words of what went wrong, or null: then the box is empty again for the next one. */
  onPick: (r: LinkedRow) => Promise<string | null>;
  onDone: () => void;
}

export function ItemPicker({ verb, find, version, suggest, onPick, onDone }: ItemPickerProps) {
  const id = useId(), field = useRef<HTMLInputElement>(null), list = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState(""), [at, setAt] = useState(0), [again, setAgain] = useState(0);
  const [found, setFound] = useState<(FoundItems & { words: string }) | null>(null), [failed, setFailed] = useState<string | null>(null), [busy, setBusy] = useState(false);
  const typed = query.trim(), words = typed || suggest || "";
  const looks = useRef(find);
  looks.current = find;
  useEffect(() => { field.current?.focus(); }, []);
  useEffect(() => {
    if (!words) { setFound(null); setFailed(null); return; }
    let live = true;
    const t = setTimeout(() => void looks.current(words).then((f) => {
      if (!live) return;
      setFound({ ...f, words }); setFailed(null); setAt(0);
      if (typed) announce(f.rows.length ? `${f.rows.length} found` : "Nothing found");
    }, (e) => { if (live) { setFound(null); setFailed(explain(e)); } }), typed ? TYPING_MS : 0);
    return () => { live = false; clearTimeout(t); };
  }, [words, version, again]);

  const groups = byApp(found?.rows ?? []), rows = groups.flatMap((g) => g.rows), chosen = rows[Math.min(at, rows.length - 1)];
  // Still looking for the newest words: what stands there is of the words before, so Enter must not choose from it.
  const stale = !!words && found?.words !== words, waiting = stale && !failed;
  const idOf = (r: LinkedRow) => `${id}-o${rows.indexOf(r)}`;
  const go = (to: number) => {
    if (!rows.length) return;
    const n = (to + rows.length) % rows.length;
    setAt(n);
    requestAnimationFrame(() => list.current?.querySelector(`[id="${id}-o${n}"]`)?.scrollIntoView({ block: "nearest" }));
  };
  const pick = async (r: LinkedRow) => {
    if (busy) return;
    setBusy(true); setFailed(null);
    const no = await onPick(r);
    setBusy(false);
    if (no) setFailed(no); else setQuery("");
    field.current?.focus();
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.isComposing || e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onDone(); return; }
    if (e.target !== field.current) return;
    if (e.key === "ArrowDown") { e.preventDefault(); go(at + 1); }
    else if (e.key === "ArrowUp") { e.preventDefault(); go(at - 1); }
    else if (e.key === "Home" && !typed) { e.preventDefault(); go(0); }
    else if (e.key === "End" && !typed) { e.preventDefault(); go(rows.length - 1); }
    else if (e.key === "Enter") { e.preventDefault(); if (chosen && !stale) void pick(chosen); }
  };
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the keys belong to the box inside
    <div class="item-picker" role="search" aria-label={`${verb} an item`} onKeyDown={onKey}>
      <div class="item-picker-field">
        <span class="item-picker-glass" aria-hidden="true"><Icon name="search" size={14} /></span>
        <input ref={field} class="inp" type="search" maxLength={200} role="combobox" aria-label="Find an item by its name" aria-autocomplete="list" aria-expanded={rows.length > 0} aria-controls={`${id}-list`}
          aria-activedescendant={chosen ? idOf(chosen) : undefined} aria-describedby={chosen ? `${id}-preview` : undefined} aria-busy={waiting} placeholder="Name of a note, an event, a bill…" value={query} onInput={(e) => setQuery(e.currentTarget.value)} />
        <Button size="sm" onClick={onDone}>Done</Button>
      </div>
      {failed && <div class="item-picker-note"><ErrorNote error={failed} />{!found && <Button size="sm" onClick={() => setAgain((n) => n + 1)}>Try again</Button>}</div>}
      {waiting && !found && <div class="item-picker-wait" aria-hidden="true">{[0, 1, 2].map((n) => <span key={n} />)}</div>}
      {!typed && rows.length > 0 && <p class="item-picker-hint">{`These have “${words}” in their name.`}</p>}
      {/* biome-ignore lint/a11y/useFocusableInteractive: the box above keeps the keyboard and names the row it is on */}
      <div ref={list} id={`${id}-list`} class="item-picker-list" role="listbox" aria-label="Found" hidden={!rows.length} data-stale={stale || undefined}>
        {groups.map((g) => (
          // biome-ignore lint/a11y/useSemanticElements: a fieldset can't be in a listbox
          <div key={g.app} role="group" aria-label={g.appName}>
            <div class="item-picker-app" aria-hidden="true">{g.appName}</div>
            {g.rows.map((r) => (
              <ListRow key={r.key} id={idOf(r)} size="lg" role="option" lead={itemIcon(r.app)} title={r.title} sub={[r.kind, r.detail].filter(Boolean).join(" · ")} aria-label={`${verb} ${r.title}, ${aboutItem(r)}`}
                selected={r === chosen} active={r === chosen} onPointerMove={() => { const n = rows.indexOf(r); if (n !== at) setAt(n); }} onClick={() => void pick(r)} />
            ))}
          </div>
        ))}
      </div>
      {chosen && <div id={`${id}-preview`}><ItemPreview item={chosen} /></div>}
      {found && !stale && !rows.length && <p class="item-picker-hint">{typed ? `Nothing ${version ? "else " : ""}is called “${found.words}”.` : "Type a word of its name. Notes, events, bills, trips and more can be found."}</p>}
      {!words && <p class="item-picker-hint">Type a word of its name. Notes, events, bills, trips and more can be found.</p>}
      {found && !stale && found.silent.length > 0 && (
        <div class="item-picker-note"><p class="item-picker-hint">{`${listed(found.silent)} did not answer, so more may be there.`}</p><Button size="sm" onClick={() => setAgain((n) => n + 1)}>Try again</Button></div>
      )}
    </div>
  );
}
