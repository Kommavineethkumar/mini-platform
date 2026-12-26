// What a person's own chores and the shared ones both draw: one chore beside the list or over it, the search above it, and the
// messages that take a change back.
import { Chip, EmptyPanel, SearchField, IconButton, markActed, Select, Sheet, ToastStack, useKeepFocus, useListMotion, type StackToast, textPx } from "@mini/kit";
import { useBesidePlace } from "@mini/kit/src/besidePlace";
import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Beside } from "./Beside";
import { ChoreList, type Held, type ListedChore, type RowActions } from "./ChoreList";
import { capital } from "./days";
import { Counted, useSettled } from "./motion";
import { explain } from "./useChores";

/** Long enough to read and to take back; the stack waits while it is pointed at or has the keyboard. */
const TOAST_MS = 8000;
/** Below this the whole list is in sight, and a search box is one more thing to read. */
const SEARCH_FROM = 11;
/** Below this one's own turns are seen at a glance. */
const TURNS_FROM = 6;

export const focusRow = (id: string) => document.querySelector<HTMLElement>(`li[data-id="${CSS.escape(id)}"] button`)?.focus();

/** Enter saves from any box of a form, the number and date ones too. */
export const onEnter = (save: () => void) => (e: KeyboardEvent) => { if (e.key === "Enter" && !e.isComposing && !e.repeat && e.target instanceof HTMLInputElement && e.target.type !== "radio") { e.preventDefault(); save(); } };

export function useMessages() {
  const [held, setHeld] = useState<Held>(new Map());
  const [toasts, setToasts] = useState<(StackToast & { holds?: string })[]>([]);
  const last = useRef(0);
  const hold = (id: string, row?: ListedChore) => setHeld((all) => { const next = new Map(all); if (row) next.set(id, row); else next.delete(id); return next; });
  function drop(id: StackToast["id"]) {
    const holds = toasts.find((t) => t.id === id)?.holds;
    if (holds) {
      // The chore goes to its new place only now, so nothing moved under a second press. That is still the answer to the press
      // that marked it done, so it is seen to go there, unless someone is typing.
      if (!document.activeElement?.matches("input, textarea")) markActed();
      hold(holds);
    }
    setToasts((all) => all.filter((t) => t.id !== id));
  }
  const failed = (e: unknown) => setToasts((all) => [...all, { id: ++last.current, text: explain(e), kind: "warn", duration: TOAST_MS }]);
  /** `holds`: the row that keeps its old place until this message goes. Gives back the message's id. */
  function say(text: string, sub?: string, back?: () => Promise<unknown>, holds?: string, /** One more thing to do about it, beside Undo. */ more?: { label: string; run: () => void }): number {
    const id = ++last.current;
    const run = back && (async () => {
      try { await back(); } catch (e) { failed(e); }
      if (holds) hold(holds);
      setToasts((all) => all.filter((t) => t.id !== id));
    });
    setToasts((all) => [...all, { id, text, duration: TOAST_MS, ...(sub ? { sub } : {}), ...(holds ? { holds } : {}), ...(run ? { actions: [{ label: "Undo", run }, ...(more ? [{ label: more.label, run: () => { setToasts((now) => now.filter((t) => t.id !== id)); more.run(); } }] : [])] } : {}) }]);
    return id;
  }
  /** Runs a change made outside a dialog, where a problem has no form to show in. */
  const attempt = async (work: () => Promise<void>) => { try { await work(); } catch (e) { failed(e); } };
  return { held, hold, say, drop, failed, attempt, stack: <ToastStack items={toasts} label="Messages" center pauseOnHover pauseWhenHidden onDismiss={drop} /> };
}

/** The line over the list, and what comes next when nothing is due. */
export function Summary({ due, text, next, children }: { due: number; text: string; next: string; children: ComponentChildren }) {
  // The last one done: what the line says settles, and what comes next with it.
  const sum = useRef<HTMLParagraphElement>(null), line = useRef<HTMLParagraphElement>(null);
  useSettled(sum, due > 0);
  useSettled(line, due ? "" : next, true);
  return (
    <>
      <header class="ch-head"><p ref={sum} class="ch-sum mini-home-figure"><Counted text={due ? text : "Nothing due"} /></p>{children && <span class="ch-head-acts">{children}</span>}</header>
      {!due && next && <p ref={line} class="ch-next">{next}</p>}
    </>
  );
}

/** `added`: the newest one added, which is shown whatever was looked for before. `above`: the words over the list, which push it when they come or go. */
export function FilteredList({ rows, places, added, above, held, openId, onAdd, onPlace, ...on }: RowActions & { /** Adds what was looked for and is not there. */ onAdd?: (name: string) => void; /** The place on show, "" for all: a chore that is added goes there. */ onPlace?: (place: string) => void; added: string; above: string; rows: readonly ListedChore[]; places: readonly string[]; held: Held; openId: string | null }) {
  const [query, setQuery] = useState("");
  const [place, setPlace] = useState("");
  const [mineOnly, setMineOnly] = useState(false);
  const here = places.includes(place) ? place : "";
  useEffect(() => { onPlace?.(here); }, [here]);
  useEffect(() => () => onPlace?.(""), []);
  // One just marked done keeps its place here too, though the turn has gone to the next person.
  const isMine = (r: ListedChore) => !!(held.get(r.id) ?? r).mine, mine = rows.filter(isMine).length;
  const turns = mineOnly || (rows.length >= TURNS_FROM && mine > 0 && mine < rows.length);
  const all = () => { setQuery(""); setPlace(""); setMineOnly(false); };
  const shown = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    return rows.filter((r) => (!mineOnly || isMine(r)) && (!here || r.place?.toLowerCase() === here.toLowerCase()) && words.every((w) => `${r.name} ${r.place ?? ""} ${r.notes ?? ""}`.toLowerCase().includes(w)));
  }, [rows, query, here, mineOnly, held]);
  const there = rows.some((r) => r.id === added);
  useEffect(() => { if (there && !shown.some((r) => r.id === added)) all(); }, [added, there]);
  const search = rows.length >= SEARCH_FROM || !!query;
  return (
    <>
      {(search || turns || places.length > 1) && <div class="ch-filters">
        {search && <SearchField label="Search chores" placeholder="Search" value={query} onInput={setQuery} />}
        {turns && <Chip pressed={mineOnly} onClick={() => setMineOnly(!mineOnly)}>Your turns</Chip>}
        {places.length > 1 && <Select ariaLabel="Place" width={textPx(140)} value={here} onChange={setPlace} options={[{ value: "", label: "All places" }, ...places.map((p) => ({ value: p, label: p }))]} />}
      </div>}
      <p class="sr-only" role="status">{(query.trim() || here || mineOnly) && shown.length ? `${shown.length} ${shown.length === 1 ? "chore fits" : "chores fit"}` : ""}</p>
      {shown.length === 0
        ? <EmptyPanel size="compact" icon="search" announce title={mineOnly && !mine ? "Nothing is your turn just now" : query.trim() ? `No chores fit “${query.trim()}”` : "No chores fit"} action={{ label: "Show all", onClick: all }} secondary={onAdd && query.trim() ? { label: `Add “${capital(query.trim())}”`, onClick: () => onAdd(capital(query.trim())), haspopup: "dialog" } : undefined} />
        : <ChoreList rows={shown} view={`${here}${mineOnly ? "/turns" : ""}`} above={above} finding={!!query.trim()} held={held} openId={openId} showPlace={!here} {...on} />}
    </>
  );
}

/** The page: the list, with the open chore beside it in a wide pane and in a sheet over a narrow one. `view`: undefined until the
 *  list is here, then which page of it shows. */
export function Frame({ wide, view, open, page, onClose, children, rest }: { wide: boolean; view: string | undefined; open?: { id: string; name: string }; page: ComponentChildren; onClose: () => void; children: ComponentChildren; rest: ComponentChildren }) {
  const root = useRef<HTMLElement>(null), main = useRef<HTMLDivElement>(null);
  // The page opens after the whole list, so a chore opened with the keyboard takes it along; Escape brings it back.
  const beside = useRef<HTMLElement>(null), along = useRef(false);
  useEffect(() => { if (along.current) beside.current?.focus(); along.current = false; }, [wide && open?.id]);
  // The open chore was deleted or shared from its page, which had the keyboard: it goes back to its row, and on to the next one with it (ChoreList), or to
  // the one that took its place when the row went at once.
  const near = useRef<string[]>([]);
  useLayoutEffect(() => {
    if (wide && open) {
      const ids = [...main.current?.querySelectorAll<HTMLElement>("li[data-id]") ?? []].map((li) => li.dataset.id ?? ""), at = ids.indexOf(open.id);
      near.current = [open.id, ...ids.slice(at + 1), ...ids.slice(0, Math.max(at, 0)).reverse()];
      return;
    }
    const left = near.current;
    near.current = [];
    if (!document.hasFocus()) return;
    for (const id of left) { if (document.activeElement && document.activeElement !== document.body) return; focusRow(id); }
  });
  useKeepFocus(main);
  // The first chore, and the last one gone: another page. Rows are moved by the list (ChoreList.tsx).
  useListMotion(main, [], { view, ready: !!view });
  useBesidePlace(root, ".ch-main", wide ? open?.id : null);
  // A chore opens beside the list: the list slides to the side it makes room on.
  useListMotion(root, ["list"], { selector: ":scope > .ch-main", aside: true, layout: wide && open ? "beside" : "alone", ready: !!view });
  return (
    <main ref={root} class="mini-root chores" data-beside={wide && open ? "" : undefined} data-page-scroll>
      <h1 class="sr-only">Chores</h1>
      <div ref={main} class="ch-main" onClickCapture={(e) => { along.current = e.detail === 0; }}>{children}</div>
      {wide && open && (
        // Escape puts the chore away, as it does the sheet a narrow pane shows it in.
        <aside ref={beside} tabIndex={-1} class="ch-beside" aria-label={open.name} onKeyDown={(e) => { if (e.key === "Escape" && !e.defaultPrevented) onClose(); }}>
          <Beside id={open.id}><header class="ch-beside-head"><h2>{open.name}</h2><IconButton icon="x" label="Close" onClick={onClose} /></header>
          {page}</Beside>
        </aside>
      )}
      <p class="sr-only" role="status">{wide && open ? `${open.name} is open beside the list` : ""}</p>
      {!wide && open && <Sheet title={open.name} width={420} scrim onClose={onClose}>{page}</Sheet>}
      {rest}
    </main>
  );
}
