// A list of fields to edit by hand: each with its name and kind, the words of a choice under it, and the rest (its place, whether it
// must be filled in, taking it away) behind More. Used by the Fields panel and by "Start with your own list"; it knows nothing of
// apps (core/fieldRows.ts). Alt with an arrow key moves the row or the word that has the keyboard.
import { Button, formatShortcut, Icon, IconButton, MenuItem, MenuSep, Popover, useListMotion } from "@mini/kit";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { canBeOnly, canRequire, type FieldRow, type FieldWord, guessWork, kindLabel, KINDS, looksFor, looksForWords, MAX_LABEL, MAX_WORD, moved, named, newRow, newWord, type RowKind, rowProblem, usedBy, withKind, workWords } from "../core/fieldRows";
import { WorkedOut } from "./WorkedOut";
import "./FieldRows.css";

export interface FieldRowsProps {
  rows: readonly FieldRow[];
  onChange: (rows: readonly FieldRow[]) => void;
  /** What the list is of, for a screen reader: "Fields of each customer". */
  label: string;
  /** The word for taking a field away: "Hide" where it stays with what people have. "Remove" otherwise. */
  removeWord?: (row: FieldRow) => "Hide" | "Remove";
  /** More fields may be added. */
  max?: number;
  /** Problems show, also of names left empty: after a first try to go on. */
  strict?: boolean;
  /** Extra words under a row. */
  note?: (row: FieldRow) => string | undefined;
  /** A new line may be worked out from others. With what stands under such a line: an example of it. */
  worked?: (row: FieldRow) => string | undefined;
  /** A new line may hold a record of another app. */
  records?: boolean;
}

export function FieldRows({ rows, onChange, label, removeWord = () => "Remove", max = 30, strict = false, note, worked, records = false }: FieldRowsProps) {
  const root = useRef<HTMLDivElement>(null);
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const [said, setSaid] = useState("");
  // A field added, moved or taken away is followed by the eye, and the rows under one that opens slide with it.
  const list = useRef<HTMLUListElement>(null);
  useListMotion(list, rows.map((r) => r.id), { selector: ".bd-row", layout: rows.map((r) => `${r.type}${open.has(r.id) ? "+" : ""}`).join(" ") });
  /** The lines whose kind was picked by hand: a new name no longer changes it. */
  const picked = useRef(new Set<string>());
  /** What gets the keyboard once the next list is drawn, by its `data-at`. */
  const next = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (!next.current) return;
    const place = root.current?.querySelector<HTMLElement>(`[data-at="${next.current}"]`);
    const at = place?.matches("span") ? place.querySelector<HTMLElement>("button") : place;
    next.current = null;
    if (at && at !== document.activeElement) at.focus();
    // How a field is worked out is seen whole, with its example.
    (at?.closest(".bd-calc")?.closest("li") ?? at)?.scrollIntoView?.({ block: "nearest" });
  });

  const put = (id: string, to: (r: FieldRow) => FieldRow) => onChange(rows.map((r) => (r.id === id ? to(r) : r)));
  const words = (id: string, to: (all: readonly FieldWord[]) => readonly FieldWord[]) => put(id, (r) => ({ ...r, options: to(r.options ?? []) }));
  const nameOf = (r: FieldRow) => r.label.trim() || "The new field";
  const move = (from: number, by: number, at: string) => {
    const r = rows[from], to = moved(rows, from, from + by);
    if (!r || to === rows) return;
    next.current = at;
    setSaid(`${nameOf(r)} is now ${from + by + 1} of ${rows.length}`);
    onChange(to);
  };
  const add = () => { const r = newRow(); next.current = `name-${r.id}`; onChange([...rows, r]); };
  const remove = (r: FieldRow) => {
    const i = rows.indexOf(r), near = rows[i + 1] ?? rows[i - 1];
    next.current = near ? `name-${near.id}` : "add";
    setSaid(`${nameOf(r)} is taken away`);
    onChange(rows.filter((x) => x !== r));
  };
  const kind = (r: FieldRow, type: RowKind) => {
    picked.current.add(r.id);
    if (type === "worked") {
      setOpen(new Set([...open, r.id]));
      next.current = `side-a-${r.id}`;
      put(r.id, (x) => guessWork(x, rows));
      return;
    }
    if (type === "choice") {
      setOpen(new Set([...open, r.id]));
      const to = withKind(r, type);
      next.current = `word-${to.options?.[0]?.id}`;
      put(r.id, () => to);
    } else {
      if (type === "record") next.current = `finds-${r.id}`;
      put(r.id, (x) => withKind(x, type));
    }
  };
  const menuRow = menu ? rows.find((r) => r.id === menu.id) : undefined;
  const user = menuRow && usedBy(menuRow, rows);
  const staying = menuRow?.stays ?? (user && `${nameOf(user)} is worked out from it`);
  /** The menu gives the keyboard back to its button first; then the change is made, and says where the keyboard goes. */
  const closing = (act: () => void) => { setMenu(null); setTimeout(act, 0); };

  return (
    <div class="bd-rows" ref={root}>
      <ul ref={list} class="bd-rows-list" aria-label={label}>
        {rows.map((r, i) => {
          const wrong = strict && !r.label.trim() ? "Give it a name." : rowProblem(r, rows);
          const kinds = r.kinds ?? [...KINDS.map((k) => k.type), ...(worked ? ["worked" as const] : []), ...(records ? ["record" as const] : [])];
          const all = kinds.includes(r.type) ? kinds : [r.type, ...kinds];
          const isOpen = open.has(r.id);
          return (
            <li key={r.id} class="bd-row" data-flip-key={r.id}
              onKeyDown={(e) => {
                if (!e.altKey || e.ctrlKey || e.metaKey || (e.key !== "ArrowUp" && e.key !== "ArrowDown") || e.target instanceof HTMLSelectElement) return;
                e.preventDefault();
                move(i, e.key === "ArrowUp" ? -1 : 1, (e.target as HTMLElement).dataset.at ?? `name-${r.id}`);
              }}>
              <div class="bd-row-line">
                <input class="inp" data-at={`name-${r.id}`} value={r.label} maxLength={MAX_LABEL} placeholder="Name of the field" autocomplete="off"
                  aria-label={`Name of field ${i + 1}`} aria-invalid={wrong ? true : undefined} aria-describedby={wrong ? `bd-row-${r.id}` : undefined}
                  onInput={(e) => { const label = e.currentTarget.value.replace(/[<>]/g, ""); // The first line is what each one is called by, so it stays as it is.
                    put(r.id, (x) => (i > 0 && !picked.current.has(r.id) ? named(x, label) : { ...x, label })); }}
                  onKeyDown={(e) => {
                    if (e.key !== "Enter" || e.isComposing) return;
                    e.preventDefault();
                    const after = rows[i + 1];
                    if (after) root.current?.querySelector<HTMLElement>(`[data-at="name-${after.id}"]`)?.focus();
                    else if (r.label.trim() && rows.length < max) add();
                  }} />
                {all.length > 1
                  ? (
                    <select class="inp" data-at={`kind-${r.id}`} aria-label={`Kind of ${r.label.trim() || `field ${i + 1}`}`} value={r.type}
                      onChange={(e) => kind(r, e.currentTarget.value as RowKind)}>
                      {all.map((t) => <option key={t} value={t} selected={t === r.type}>{kindLabel(t)}</option>)}
                    </select>
                  )
                  : <span class="bd-row-kind muted ell" title={r.kindWords ?? kindLabel(r.type)}>{r.kindWords ?? kindLabel(r.type)}</span>}
                <IconButton icon="more" size={16} label={`More for ${r.label.trim() || `field ${i + 1}`}`} haspopup expanded={menu?.id === r.id}
                  onClick={(e) => { const b = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu({ id: r.id, x: b.right - MENU, y: b.bottom + 4 }); }} />
              </div>
              {r.type === "choice" && !r.fixed && (isOpen
                ? <Words row={r} onWords={(to) => words(r.id, to)} say={setSaid} focus={(at) => { next.current = at; }}
                    onDone={() => { setOpen(new Set([...open].filter((x) => x !== r.id))); next.current = `words-${r.id}`; }} />
                : (
                  <button type="button" class="bd-row-words" data-at={`words-${r.id}`} aria-label={`Change the words of ${nameOf(r)}`} title="Change the words"
                    onClick={() => { setOpen(new Set([...open, r.id])); next.current = `word-${r.options?.[0]?.id}`; }}>
                    <span class="ell">{(r.options ?? []).map((o) => o.word.trim()).filter(Boolean).join(", ") || "No words yet"}</span>
                    <Icon name="edit" size={13} />
                  </button>
                ))}
              {r.type === "worked" && (isOpen
                ? <WorkedOut row={r} rows={rows} onRow={(to) => put(r.id, () => to)} focus={(at) => { next.current = at; }}
                    onDone={() => { setOpen(new Set([...open].filter((x) => x !== r.id))); next.current = `work-${r.id}`; }} />
                : (
                  <button type="button" class="bd-row-words" data-at={`work-${r.id}`} aria-label={`Change how ${nameOf(r)} is worked out: ${workWords(r.work, rows)}`} title="Change how it is worked out"
                    onClick={() => { setOpen(new Set([...open, r.id])); next.current = `side-a-${r.id}`; }}>
                    <span class="ell">{workWords(r.work, rows)}</span>
                    <Icon name="edit" size={13} />
                  </button>
                ))}
              {r.type === "record" && all.length > 1 && (
                <label class="bd-row-finds">
                  <span>Finds</span>
                  <input class="inp" data-at={`finds-${r.id}`} value={r.kind ?? ""} maxLength={40} placeholder={looksFor(r).replace(/-/g, " ") || "customer"} autocomplete="off"
                    aria-label={`What ${nameOf(r)} finds in your other apps`} onInput={(e) => { const kind = e.currentTarget.value.replace(/[<>:|]/g, ""); put(r.id, (x) => ({ ...x, kind })); }} />
                </label>
              )}
              {r.type === "record" && !wrong && <p class="bd-row-note">{looksForWords(r)}</p>}
              {r.type === "worked" && !wrong && worked?.(r) && <p class="bd-row-note" role={isOpen ? "status" : undefined}>{worked(r)}</p>}
              {(wrong || note?.(r) || r.required || r.unique) && (
                <p id={`bd-row-${r.id}`} class={wrong ? "bd-row-wrong" : "bd-row-note"} role={wrong ? "alert" : undefined}>
                  {wrong ?? note?.(r) ?? [r.required ? "Must be filled in" : "", r.unique ? "No two the same" : ""].filter(Boolean).join(" · ")}
                </p>
              )}
            </li>
          );
        })}
      </ul>
      {rows.length < max && <span data-at="add"><Button size="sm" kind="ghost" icon="plus" onClick={add}>Add a field</Button></span>}
      <span class="sr-only" role="status">{said}</span>
      {menu && menuRow && (
        <Popover x={menu.x} y={menu.y} width={MENU} label={`More for ${nameOf(menuRow)}`} onClose={() => setMenu(null)}>
          <MenuItem icon="up" shortcut={formatShortcut("Alt+ArrowUp")} disabled={rows.indexOf(menuRow) === 0} onClick={() => closing(() => move(rows.indexOf(menuRow), -1, `name-${menuRow.id}`))}>Move up</MenuItem>
          <MenuItem icon="down" shortcut={formatShortcut("Alt+ArrowDown")} disabled={rows.indexOf(menuRow) === rows.length - 1} onClick={() => closing(() => move(rows.indexOf(menuRow), 1, `name-${menuRow.id}`))}>Move down</MenuItem>
          {canRequire(menuRow.type) && menuRow.type !== "link" && <MenuItem check={menuRow.required === true} disabled={menuRow.required === true && menuRow.stays !== undefined} onClick={() => closing(() => put(menuRow.id, ({ required, ...x }) => (required ? x : { ...x, required: true })))}>Must be filled in</MenuItem>}
          {canBeOnly(menuRow.type) && <MenuItem check={menuRow.unique === true} onClick={() => closing(() => put(menuRow.id, ({ unique, ...x }) => (unique ? x : { ...x, unique: true })))}>No two the same</MenuItem>}
          <MenuSep />
          <MenuItem icon={removeWord(menuRow) === "Hide" ? "eyeoff" : "trash"} disabled={staying !== undefined} {...(staying ? { sub: staying } : {})} onClick={() => closing(() => remove(menuRow))}>{removeWord(menuRow)}</MenuItem>
        </Popover>
      )}
    </div>
  );
}
const MENU = 240;

/** The words of one choice, one to a line. */
function Words({ row, onWords, say, focus, onDone }: { row: FieldRow; onWords: (to: (all: readonly FieldWord[]) => readonly FieldWord[]) => void; say: (s: string) => void; focus: (at: string) => void; onDone: () => void }) {
  const all = row.options ?? [], list = useRef<HTMLOListElement>(null);
  useListMotion(list, all.map((w) => w.id));
  const add = (after: number) => { const w = newWord(); focus(`word-${w.id}`); onWords((l) => [...l.slice(0, after + 1), w, ...l.slice(after + 1)]); };
  const move = (i: number, by: number, at: string) => {
    const w = all[i];
    if (!w || moved(all, i, i + by) === all) return;
    focus(at);
    say(`${w.word.trim() || "The word"} is now ${i + by + 1} of ${all.length}`);
    onWords((l) => moved(l, i, i + by));
  };
  const remove = (i: number) => {
    const near = all[i + 1] ?? all[i - 1];
    focus(near ? `word-${near.id}` : `add-word-${row.id}`);
    say(`${all[i]?.word.trim() || "The word"} is taken away`);
    onWords((l) => l.filter((_, n) => n !== i));
  };
  const name = row.label.trim() || "this field";
  return (
    <div class="bd-words">
      <ol ref={list} aria-label={`Words of ${name}, in order`}>
        {all.map((w, i) => (
          <li key={w.id} data-flip-key={w.id}>
            <input class="inp" data-at={`word-${w.id}`} value={w.word} maxLength={MAX_WORD} placeholder={i === 0 ? "First word" : "Next word"} autocomplete="off" aria-label={`Word ${i + 1} of ${name}`}
              onInput={(e) => { const word = e.currentTarget.value.replace(/[|<>]/g, ""); onWords((l) => l.map((x) => (x.id === w.id ? { ...x, word } : x))); }}
              onKeyDown={(e) => {
                if (e.altKey && !e.ctrlKey && !e.metaKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) { e.preventDefault(); e.stopPropagation(); move(i, e.key === "ArrowUp" ? -1 : 1, `word-${w.id}`); }
                else if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); if (w.word.trim()) add(i); }
                else if (e.key === "Backspace" && w.word === "" && all.length > 2) { e.preventDefault(); remove(i); }
              }} />
            <span data-at={`up-${w.id}`}><IconButton icon="up" size={14} label={`Move ${w.word.trim() || `word ${i + 1}`} up`} disabled={i === 0} onClick={() => move(i, -1, i > 1 ? `up-${w.id}` : `word-${w.id}`)} /></span>
            <IconButton icon="x" size={14} label={`Take ${w.word.trim() || `word ${i + 1}`} away`} disabled={all.length <= 2} onClick={() => remove(i)} />
          </li>
        ))}
      </ol>
      <div class="bd-words-acts">
        <span data-at={`add-word-${row.id}`}><Button size="sm" kind="ghost" icon="plus" onClick={() => add(all.length - 1)}>Add a word</Button></span>
        <Button size="sm" kind="ghost" onClick={onDone}>Done</Button>
      </div>
    </div>
  );
}
