// Entries in their days, each day with its total. The whole list is one stop for Tab: the arrow keys move from entry to entry,
// Enter opens one, Delete deletes it (with an undo). Several can be chosen (picking.ts) and handled together (SelectBar.tsx).
import { Button, Icon, KindTile, ListRow, listStep, MenuItem, Popover, RollingTally, useKeepFocus, useListMotion } from "@mini/kit";
import { windowOpen } from "@mini/bring/brought";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { EntryOut } from "./answers";
import { nameOf } from "./answers";
import { lookOf } from "./categoryLook";
import { dayTitle } from "./days";
import { byDay } from "./month";
import { Sum, useChanged } from "./motion";
import { usePicking } from "./picking";
import { SelectBar } from "./SelectBar";
import { entriesWord } from "./importPlan";
import { type Desk, minorOf, signedOf, spending } from "./shared";
import { SplitDialog } from "./SplitDialog";
import { columnDecimals } from "@mini/sdk/view-money";

/** Entries drawn at first; a button draws the rest. */
const FIRST = 300;
/** The entry menu's width: it opens under its button, lined up on the right. */
const MENU = 200;

export function EntryList({ desk, entries, newest, plainCategory, further = 0, onFurther, pick = 0 }: {
  desk: Desk; entries: readonly EntryOut[];
  /** The entry just added, marked for a moment. */
  newest?: string | null;
  /** All entries are of one category, so it is not repeated on each. */
  plainCategory?: boolean;
  /** How many there are beyond `entries`, and what brings them. */
  further?: number; onFurther?: () => void;
  /** Goes up when the person asks, from outside the list, to choose entries. */
  pick?: number;
}) {
  const { money, today } = desk;
  const box = useRef<HTMLDivElement>(null);
  useKeepFocus(box);
  const [at, setAt] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const [menu, setMenu] = useState<{ entry: EntryOut; x: number; y: number } | null>(null);
  const shown = useMemo(() => (all ? entries : entries.slice(0, FIRST)), [entries, all]);
  const days = useMemo(() => byDay(entries, (e) => signedOf(e, money)), [entries, money]);
  const decimals = useMemo(() => columnDecimals(entries.map((e) => minorOf(e.amount, money)), money.cash), [entries, money]);
  // When the entry the keyboard was on is gone, the one that took its place is next.
  const place = useRef(0);
  const found = shown.findIndex((e) => e.id === at);
  if (found >= 0) place.current = found;
  const stop = shown[Math.min(place.current, shown.length - 1)]?.id;
  const drawn = new Set(shown);
  const picking = usePicking(shown.map((e) => e.id)), picked = picking.on ? entries.filter((e) => picking.has(e.id)) : [];
  const [splitting, setSplitting] = useState<EntryOut | null>(null);
  const asked = useRef(pick), focusRow = (id: string | undefined, o?: FocusOptions): void => box.current?.querySelector<HTMLElement>(`[data-entry="${id}"] .mini-lr-main`)?.focus(o);
  // Asked for in the menu: once that is closed, the keyboard goes to the list.
  useEffect(() => { if (pick === asked.current) return; asked.current = pick; picking.start(); const t = setTimeout(() => focusRow(stop), 0); return () => clearTimeout(t); }, [pick]);
  const done = (): void => { picking.stop(); focusRow(stop, { preventScroll: true }); };
  // With the keyboard elsewhere on the page, Escape ends it too.
  const last = useRef(done);
  last.current = done;
  useEffect(() => {
    if (!picking.on) return;
    const onKey = (e: KeyboardEvent): void => { if (e.key === "Escape" && !e.defaultPrevented && !e.isComposing && !windowOpen()) last.current(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [picking.on]);

  const removing = useRef(false), [deleting, setDeleting] = useState(false);
  async function removePicked(): Promise<void> {
    if (!picked.length || removing.current) return;
    removing.current = true;
    setDeleting(true);
    try {
      const r = await spending.call("spending.delete.many.v1", { ids: picked.map((e) => e.id) });
      picking.stop();
      desk.tell(`Deleted ${entriesWord(r.deleted)}, ${money.say(minorOf(r.total, money))} in all${r.stopped ? `, then it stopped. ${r.stopped}` : "."}`, r.undo);
      await desk.refresh();
    } catch (e) { desk.fail(e); } finally { removing.current = false; setDeleting(false); }
  }
  async function together(e: EntryOut): Promise<void> {
    try {
      const r = await spending.call("spending.split.undo.v1", { id: e.id });
      desk.tell(`${nameOf(r.entry)} is one entry of ${money.say(minorOf(r.entry.amount, money))} again.`, r.undo);
      await desk.refresh();
    } catch (x) { desk.fail(x); }
  }
  // An entry that is added, moved to another day or taken away, with its day when it is the only one. The rest of a long list, asked for, is simply there.
  useListMotion(box, shown.flatMap((e, i) => (e.date === shown[i - 1]?.date ? [e.id] : [e.date, e.id])), { still: useChanged(all) });

  // The one just added is brought into view, without taking the keyboard from the entry line.
  useEffect(() => { if (newest) box.current?.querySelector(`[data-entry="${newest}"]`)?.scrollIntoView?.({ block: "nearest" }); }, [newest, entries]);

  function onKeyDown(e: KeyboardEvent): void {
    if (picking.on && e.key === "Escape") { e.preventDefault(); done(); return; }
    if (picking.on && (e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === "a") { e.preventDefault(); picking.all(); return; }
    const row = (e.target as HTMLElement).closest<HTMLElement>("[data-entry]");
    const i = shown.findIndex((x) => x.id === row?.dataset.entry);
    const here = shown[i];
    if (!here || e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key === "Delete") { e.preventDefault(); if (picking.on) void removePicked(); else desk.remove(here); return; }
    const next = shown[listStep(e.key, i, shown.length) ?? -1];
    if (!next) return;
    e.preventDefault();
    if (e.shiftKey) picking.reach(next.id, here.id);
    setAt(next.id);
    focusRow(next.id);
  }

  /** Where the keyboard was before a press moved it: a press with Shift takes in all from there. */
  const from = useRef<string | undefined>(undefined);
  /** A press opens an entry, or takes it in or out while entries are chosen. Shift and Ctrl or ⌘ begin choosing. */
  function press(e: EntryOut, ev: { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }): void {
    if (ev.shiftKey) picking.reach(e.id, from.current ?? e.id);
    else if (picking.on || ev.ctrlKey || ev.metaKey) picking.toggle(e.id);
    else desk.edit(e);
  }

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the arrow keys move between the buttons inside; nothing here is pressed
    <div ref={box} onKeyDown={onKeyDown}>
      <div class="days" data-picking={picking.on || undefined}>
      {days.map((d) => {
        const rows = d.entries.filter((e) => drawn.has(e));
        return rows.length > 0 && (
          <section key={d.date} class="day">
            <h3 class="day-head mini-home-label" data-flip-key={d.date}><span>{dayTitle(d.date, today)}</span><span class="num" title="This day in all"><Sum money={money} minor={d.total} decimals={decimals} about=" in all" /></span></h3>
            {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
            <ul role="list" class="mini-home-list">
              {rows.map((e) => {
                const category = e.what && !plainCategory ? e.category : "", part = e.partOf === undefined ? "" : `part of ${money.say(minorOf(e.partOf, money))}`, rest = [e.moneyBack ? "money back" : "", part, e.note ?? "", e.addedBy ? `from ${e.addedBy}` : ""].filter(Boolean).join(" · ");
                const about = [category, rest].filter(Boolean).join(" · ");
                const amount = money.say(minorOf(e.amount, money)), said = [nameOf(e), e.moneyBack ? `${amount} money back` : amount, e.what && !plainCategory ? e.category : "", part, e.note, e.addedBy ? `from ${e.addedBy}` : ""].filter(Boolean).join(", ");
                return (
                  <li key={e.id} data-entry={e.id} data-flip-key={e.id} data-new={e.id === newest || undefined} data-picked={picking.has(e.id) || undefined}>
                    <ListRow wrap tabIndex={e.id === stop ? 0 : -1} aria-label={said} aria-keyshortcuts="Delete Shift+ArrowDown" aria-pressed={picking.on ? picking.has(e.id) : undefined} onMouseDown={() => { from.current = stop; }} onFocus={() => setAt(e.id)} onClick={(ev) => press(e, ev)}
                      lead={picking.on ? <span class="pick-mark"><Icon name="check" size={13} /></span> : <KindTile {...lookOf(e.category, e.what)} />}
                      tip={about ? `${nameOf(e)}, ${about}` : nameOf(e)}
                      title={<span class="row-line"><span class="row-name">{nameOf(e)}</span>{category && <span class="row-about"> {category}</span>}{rest && <span class="row-about row-rest">{category ? " · " : " "}{rest}</span>}</span>}
                      trail={<span class="num row-amount"><RollingTally key={decimals} value={money.column(signedOf(e, money), decimals)} /></span>}
                      actions={
                        <button type="button" class="ib mini-ib" aria-label={`More for ${nameOf(e)}`} title="More" aria-haspopup="menu" aria-expanded={menu?.entry.id === e.id} tabIndex={e.id === stop ? 0 : -1} onFocus={() => setAt(e.id)}
                          onClick={(ev) => { const r = ev.currentTarget.getBoundingClientRect(); setMenu({ entry: e, x: r.right - MENU, y: r.bottom + 4 }); }}><Icon name="more" size={16} /></button>
                      } />
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
      {shown.length < entries.length + further && <Button kind="ghost" onClick={() => { setAll(true); onFurther?.(); }}>{`Show ${entries.length + further - shown.length} more`}</Button>}
      </div>
      {picking.on && <SelectBar desk={desk} picked={picked} shown={shown.length} deleting={deleting} onAll={picking.all} onNone={picking.none} onDone={done} remove={() => void removePicked()} />}
      {splitting && <SplitDialog key={splitting.id} desk={desk} entry={splitting} onClose={() => setSplitting(null)} />}
      {menu && (
        <Popover label={`More for ${nameOf(menu.entry)}`} x={menu.x} y={menu.y} width={MENU} onClose={() => setMenu(null)}>
          <MenuItem icon="edit" onClick={() => { setMenu(null); desk.edit(menu.entry); }}>Edit</MenuItem>
          <MenuItem icon="copy" onClick={() => { setMenu(null); desk.again(menu.entry); }}>Add the same today</MenuItem>
          {menu.entry.partOf === undefined ? <MenuItem icon="columns" onClick={() => { setMenu(null); setSplitting(menu.entry); }}>Split…</MenuItem>
            : menu.entry.allParts && <MenuItem icon="undo" onClick={() => { setMenu(null); void together(menu.entry); }}>Put back together</MenuItem>}
          <MenuItem icon="check" onClick={() => { setMenu(null); picking.start(menu.entry.id); setTimeout(() => focusRow(menu.entry.id), 0); }}>Select</MenuItem>
          <MenuItem icon="trash" danger shortcut="Delete" onClick={() => { setMenu(null); desk.remove(menu.entry); }}>Delete</MenuItem>
        </Popover>
      )}
    </div>
  );
}
