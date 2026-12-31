// The same things by where they are: a card for each place, and what is inside one. From there a place gets another name, things move
// to another place, and what is in it is copied or printed.
import { BusyButton, Button, Checkbox, Chip, ChipGroup, Dialog, ErrorNote, Field, IconButton, MenuItem, Popover, SearchField, useFieldId } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import { explain } from "./api";
import { toKept } from "./money";
import { faces, NOWHERE, noteText, type Place, placeProblem, sameName, thingsText } from "./placeList";
import type { ThingRow } from "./rows";
import { fold } from "./thing";
import { Thumb } from "./ThingList";
import { sayMoney } from "./viewMoney";

const FACES = 4;
const MENU = 220;
/** Below this every row of the form is in sight. */
const SEARCH_FROM = 9;
const CHIPS = 6;

export const placeName = (p: Place): string => p.name || "No place yet";
const priced = (n: number): string => (n === 1 ? "1 has no price" : `${n} have no price`);

/** Every place, with a few of the things in it. */
export function PlaceCards({ places, currency, version, onOpen }: { places: readonly Place[]; currency: string; version: number; onOpen: (key: string) => void }) {
  const named = places.filter((p) => p.key !== NOWHERE).length, worth = places.reduce((n, p) => n + p.worth, 0), unpriced = places.reduce((n, p) => n + p.unpriced, 0);
  return (
    <section class="bl-places" aria-labelledby="bl-places">
      <h2 id="bl-places" class="sr-only">Places</h2>
      <p class="muted">{[`${named} ${named === 1 ? "place" : "places"}`, worth && `${sayMoney(worth, currency)} in all`, worth && unpriced && priced(unpriced)].filter(Boolean).join(", ")}</p>
      {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
      <ul role="list" class="bl-place-grid">{places.map((p) => {
        const note = noteText(p);
        return (
          <li key={p.key}>
            <button type="button" class="bl-place mini-home-card" data-place={p.key || "nowhere"} onClick={() => onOpen(p.key)}>
              <span class="bl-faces" data-count={Math.min(FACES, p.things.length)} aria-hidden="true">{faces(p, FACES).map((r) => <Thumb key={r.id} row={r} version={version} />)}</span>
              <span class="bl-place-name">{placeName(p)}</span><span class="sr-only">, </span>
              <span class="bl-place-line">{[thingsText(p.things.length), p.worth && sayMoney(p.worth, currency)].filter(Boolean).join(", ")}</span>
              {note && <><span class="sr-only">, </span><span class="bl-place-note">{note}</span></>}
            </button>
          </li>
        );
      })}</ul>
    </section>
  );
}

/** The head of one place, above the list of what is in it. */
export function PlaceHead({ place, currency, onLeave, onMove, onRename, onCopy, onPrint }: { place: Place; currency: string; onLeave: () => void; onMove: () => void; onRename: () => void; onCopy: () => void; onPrint: () => void }) {
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null), title = useRef<HTMLHeadingElement>(null);
  // It takes the place of the card that was pressed, so the keyboard goes along.
  useEffect(() => { title.current?.focus({ preventScroll: true }); }, [place.key]);
  const pick = (what: () => void) => () => { setMenu(null); what(); };
  return (
    <header class="bl-room">
      <IconButton icon="left" label="All places" onClick={onLeave} />
      <div class="bl-room-words">
        <h2 ref={title} tabIndex={-1}>{placeName(place)}</h2>
        <p class="muted">{[thingsText(place.things.length), place.worth && sayMoney(place.worth, currency), place.worth && place.unpriced && priced(place.unpriced)].filter(Boolean).join(", ")}</p>
      </div>
      <Button size="sm" haspopup="dialog" onClick={onMove}>{place.key ? "Move things" : "Say where they are"}</Button>
      <IconButton icon="more" label={`More for ${placeName(place)}`} haspopup="menu" onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu({ x: Math.max(8, r.right - MENU), y: r.bottom + 4 }); }} />
      {menu && <Popover x={menu.x} y={menu.y} width={MENU} label={`More for ${placeName(place)}`} onClose={() => setMenu(null)}>
        {place.key !== NOWHERE && <MenuItem icon="edit" onClick={pick(onRename)}>Rename…</MenuItem>}
        <MenuItem icon="copy" onClick={pick(onCopy)}>Copy as a list</MenuItem>
        <MenuItem icon="print" onClick={pick(onPrint)}>Print</MenuItem>
      </Popover>}
    </header>
  );
}

export function RenameDialog({ place, places, onSave, onClose }: { place: Place; places: readonly Place[]; onSave: (name: string) => Promise<void>; onClose: () => void }) {
  const [name, setName] = useState(place.name), [error, setError] = useState(""), [busy, setBusy] = useState(false), errorId = useFieldId("bl-error");
  const other = sameName(places, name, place.key);
  async function save() {
    if (busy) return;
    const wrong = placeProblem(name);
    setError(wrong);
    if (wrong) return;
    if (name.trim() === place.name) { onClose(); return; }
    setBusy(true);
    try { await onSave(name.trim()); } catch (e) { setError(explain(e)); setBusy(false); }
  }
  return (
    <Dialog title="Rename the place" sub={`${thingsText(place.things.length)} in it`} width={400} typed={[name]} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} busyLabel="Saving…" onClick={() => void save()}>{other ? "Put them together" : "Rename"}</BusyButton></>}>
      <form class="bl-form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <Field label="Name" value={name} onInput={(v) => { setName(v); setError(""); }} invalid={!!error} describedBy={errorId} placeholder="Kitchen" onEnter={() => void save()} autoFocus />
        {other && <p class="hint" role="status">{`There is a place called ${other.name} already. Its ${thingsText(other.things.length)} and these become one place.`}</p>}
        <ErrorNote id={errorId} error={error} />
      </form>
    </Dialog>
  );
}

/** Which things go, and where to. */
export function MoveDialog({ place, places, currency, onSave, onClose }: { place: Place; places: readonly Place[]; currency: string; onSave: (all: ThingRow[], to: string) => Promise<void>; onClose: () => void }) {
  const [picks, setPicks] = useState<ReadonlySet<string>>(() => new Set(place.things.length === 1 ? place.things.map((t) => t.id) : []));
  const [to, setTo] = useState(""), [query, setQuery] = useState(""), [error, setError] = useState(""), [busy, setBusy] = useState(false), errorId = useFieldId("bl-error");
  const shown = place.things.filter((t) => fold(t.name).includes(fold(query.trim()))), all = shown.length > 0 && shown.every((t) => picks.has(t.id));
  const chosen = place.things.filter((t) => picks.has(t.id)), others = places.filter((p) => p.key && p.key !== place.key);
  const put = (ids: string[], on: boolean) => { setError(""); setPicks((was) => { const next = new Set(was); for (const id of ids) if (on) next.add(id); else next.delete(id); return next; }); };
  const where = placeProblem(to) || (fold(to.trim()) === place.key ? `They are in ${placeName(place)} already. Choose another place.` : "");
  async function save() {
    if (busy) return;
    const wrong = !chosen.length ? "Choose at least one thing." : where;
    setError(wrong);
    if (wrong) return;
    setBusy(true);
    // A place that is there already keeps the way it was written.
    try { await onSave(chosen, sameName(places, to, place.key)?.name ?? to.trim()); } catch (e) { setError(explain(e)); setBusy(false); }
  }
  return (
    <Dialog title={place.key ? "Move things" : "Say where they are"} {...(place.key ? { sub: `From ${place.name}` } : {})} width={440} typed={[[...picks].sort(), to]} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} busyLabel="Moving…" onClick={() => void save()}>{chosen.length > 1 ? `Move ${chosen.length} things` : "Move"}</BusyButton></>}>
      <form class="bl-form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <div class="bl-field">
          <Field label="Where to" value={to} onInput={(v) => { setTo(v); setError(""); }} invalid={!!error && !!chosen.length && !!where} describedBy={errorId} placeholder="A place you use, or a new one" onEnter={() => void save()} autoFocus />
          {others.length > 0 && <ChipGroup label="Places you use">{others.slice(0, CHIPS).map((p) => <Chip key={p.key} size="sm" pressed={fold(to.trim()) === p.key} onClick={() => { setTo(p.name); setError(""); }}>{p.name}</Chip>)}</ChipGroup>}
        </div>
        <fieldset class="bl-field"><legend class="lbl">Which things</legend>
          {place.things.length >= SEARCH_FROM && <SearchField label={`Search in ${placeName(place)}`} placeholder="Search" value={query} onInput={setQuery} />}
          <span class="sr-only" role="status">{!query.trim() ? "" : shown.length ? `${thingsText(shown.length)} found` : "Nothing fits."}</span>
          {shown.length > 1 && <div class="bl-all"><Checkbox checked={all} onChange={(on) => put(shown.map((t) => t.id), on)} label={query.trim() ? `All ${shown.length} found` : `All ${shown.length}`} /></div>}
          <div class="bl-picks bl-move">{shown.map((t) => <Checkbox key={t.id} checked={picks.has(t.id)} onChange={(on) => put([t.id], on)} label={t.name} sub={[[t.maker, t.model].filter(Boolean).join(" "), t.price ? sayMoney(toKept(t.price), currency) : "", t.lent && `lent to ${t.lent.to}`].filter(Boolean).join(", ") || undefined} />)}</div>
          {shown.length === 0 && <p class="hint">Nothing fits.</p>}
        </fieldset>
        <ErrorNote id={errorId} error={error} />
      </form>
    </Dialog>
  );
}
