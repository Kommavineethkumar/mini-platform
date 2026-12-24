// "Move words to another note" (labs): the one question it asks. Which note they go to (found by its title, with a new note as
// the last row), what goes, and what stays in its place. It shows exactly what will be moved and how the line it leaves will read.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Checkbox, Dialog, ErrorNote, Icon, Segmented, Select, ago, useFieldId, useScrollEdges } from "@mini/kit";
import { canLink, linksIn } from "../connections/model";
import { findNoteByTitle, kindOf, titleOf, type NoteView } from "../core";
import { Markdown } from "../markdown";
import type { Heading } from "../outline/headings";
import { namer } from "../parts/model";
import { applied, fitted, leaving, linkFor, placesIn, titleFor, type Offer, type Part } from "./model";

export type Target = { title: string } | { id: string; title: string; under: { heading: Heading; index: number } | null };
export interface Plan { part: Part; to: Target; link: boolean; copy: boolean }

const ROWS = 5;
const letters = (s: string) => s.normalize("NFD").replace(/\p{M}+/gu, "").toLowerCase();
/** The title a new note would get: what was typed, or what the part is about. Named as "Arrange the parts" names one. Null: none. */
export function newTitle(notes: readonly NoteView[], part: Part, query: string): string | null {
  const typed = query.trim();
  // The very title typed: that note is in the list.
  if (typed && findNoteByTitle(notes as NoteView[], typed)) return null;
  const title = titleOf(`# ${namer(notes.map((n) => n.title))(typed || titleFor(part))}`);
  return canLink(title) && title !== "Untitled" ? title : null;
}

/** Notes whose title holds every word of `query`, that very title first and then those that start with it; without one, the ones edited last. */
export function pickable(notes: readonly NoteView[], from: string | null, query: string): NoteView[] {
  const q = letters(query).trim(), words = q.split(/\s+/);
  // A recipe or a notebook is run from its text, and a title a link can't say could not be found again from here.
  const all = notes.filter((n) => n.id !== from && !["recipe", "notebook"].includes(kindOf(n)) && canLink(n.title) && (!q || words.every((w) => letters(n.title).includes(w))));
  const fits = (n: NoteView) => { const t = letters(n.title); return !q ? 0 : t === q ? 2 : t.startsWith(q) ? 1 : 0; };
  return all.sort((a, b) => fits(b) - fits(a) || b.updatedAt - a.updatedAt).slice(0, ROWS);
}

export interface MovePanelProps {
  text: string; offer: Offer; noteId: string | null; notes: readonly NoteView[];
  /** Notes older than the ones here, by title. Absent when every note is here. */
  find?: (query: string) => Promise<NoteView[]>;
  /** Why nothing was moved, or null when it was. */
  onMove: (plan: Plan) => Promise<string | null>; onClose: () => void;
}

export function MovePanel({ text, offer, noteId, notes, find, onMove, onClose }: MovePanelProps) {
  const [which, setWhich] = useState(offer.first);
  const part = (offer.parts[which] ?? offer.parts[0]) as Part;
  const [query, setQuery] = useState("");
  /** The row the person went to, by a press or the arrows. Until then it is the best match for what they typed. */
  const [hand, setHand] = useState<NoteView | "new" | null>(null);
  const [under, setUnder] = useState({ id: "", at: "" });
  const [link, setLink] = useState(true);
  const [older, setOlder] = useState<{ query: string; notes: NoteView[] } | null>(null);
  const [busy, setBusy] = useState<"move" | "copy" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const goes = useRef<HTMLDivElement>(null);
  const id = useFieldId("move-to");
  // Text cut off by the edge of its box fades there, so what shows does not read as all of it.
  useScrollEdges(goes, which);
  useEffect(() => { field.current?.focus(); }, []);

  useEffect(() => {
    if (!find || query.trim().length < 2) return;
    let live = true;
    const t = setTimeout(() => find(query).then((l) => { if (live) setOlder({ query, notes: l }); }, () => { /* the ones here are still shown */ }), 200);
    return () => { live = false; clearTimeout(t); };
  }, [find, query]);
  const all = useMemo(() => {
    const known = new Set(notes.map((n) => n.id));
    return older?.query === query ? [...notes, ...older.notes.filter((n) => !known.has(n.id))] : notes;
  }, [notes, older, query]);
  const found = useMemo(() => pickable(all, noteId, query), [all, noteId, query]);
  const made = useMemo(() => newTitle(all, part, query), [all, part, query]);
  const rows: readonly (NoteView | "new")[] = made ? [...found, "new"] : found;
  const picked = hand === "new" ? (made ? hand : null) : hand ?? (query.trim() ? rows[0] ?? null : null);
  const active = picked === null ? -1 : rows.findIndex((r) => r === picked || (r !== "new" && picked !== "new" && r.id === picked.id));

  const target = picked === "new" ? null : picked;
  const places = useMemo(() => (target ? placesIn(target.text) : []), [target]);
  const place = under.id === target?.id && under.at ? places[Number(under.at)] : undefined;
  const to: Target | null = target ? { id: target.id, title: target.title, under: place ? { heading: place, index: Number(under.at) } : null } : picked && made ? { title: made } : null;
  // The line that stays, as it will read.
  const name = to?.title;
  const stays = useMemo(() => {
    if (!link || !name) return null;
    const e = leaving(text, part, linkFor(text, part, name)), now = applied(text, e);
    const row = now.slice(now.lastIndexOf("\n", e.selFrom - 1) + 1).split("\n")[0] ?? "", key = name.trim().toLowerCase();
    return linksIn(row).find((l) => l.key === key) ?? null;
  }, [link, name, text, part]);

  const go = async (copy: boolean) => {
    if (!to || busy) return;
    setBusy(copy ? "copy" : "move"); setError(null);
    const why = await onMove({ part, to, link, copy });
    if (why) { setError(why); setBusy(null); }
  };
  const search = (v: string) => { setQuery(v); setHand(null); };
  const keys = (e: KeyboardEvent) => {
    if (e.isComposing || e.keyCode === 229) return;
    if ((e.key === "ArrowDown" || e.key === "ArrowUp") && rows.length) {
      e.preventDefault();
      const down = e.key === "ArrowDown";
      setHand(rows[active < 0 ? (down ? 0 : rows.length - 1) : (active + (down ? 1 : rows.length - 1)) % rows.length] ?? null);
    } else if (e.key === "Enter" && !e.repeat) { e.preventDefault(); void go(false); }
    else if (e.key === "Escape" && query) { e.preventDefault(); e.stopPropagation(); search(""); }
  };
  return (
    <Dialog title="Move to another note" width={440} onClose={onClose} class="move-panel" footer={
      <>
        <Button kind="ghost" class="move-copy" busy={busy === "copy"} disabled={!to || !!busy} title="Put it there too, and leave this note as it is" onClick={() => void go(true)}>Copy instead</Button>
        <Button onClick={onClose}>Cancel</Button>
        <Button kind="primary" busy={busy === "move"} disabled={!to || !!busy} onClick={() => void go(false)}>Move</Button>
      </>}>
      {error && <ErrorNote error={error} />}
      <div class="move-where">
        <div class="move-find">
          <Icon name="search" size={14} />
          <input ref={field} class="inp" type="text" role="combobox" aria-label="Find a note by its title" placeholder="Find a note by its title" autocomplete="off" spellcheck={false} value={query}
            aria-expanded={rows.length > 0} aria-controls={id} aria-autocomplete="list" aria-activedescendant={active >= 0 ? `${id}-${active}` : undefined}
            onInput={(e) => search(e.currentTarget.value)} onKeyDown={keys} />
        </div>
        <div class="move-notes" id={id} role="listbox" aria-label={query.trim() ? "Notes" : "Notes edited last"}>
          {rows.map((r, i) => (
            // biome-ignore lint/a11y/useFocusableInteractive: the keyboard stays in the box, which names the row it is on (aria-activedescendant)
            // biome-ignore lint/a11y/useKeyWithClickEvents: the box's arrows choose a row, and its Enter moves
            <div key={r === "new" ? "" : r.id} id={`${id}-${i}`} class={r === "new" ? "move-new" : undefined} role="option" aria-selected={i === active} onPointerDown={(e) => e.preventDefault()} onMouseDown={(e) => e.preventDefault()} onClick={() => setHand(r)}>
              {r === "new" ? <><Icon name="plus" size={13} /><span class="move-title">New note “{made}”</span></> : <><span class="move-title">{r.title}</span><span class="move-age">{ago(r.updatedAt)}</span></>}
              {i === active && <Icon name="check" size={13} />}
            </div>
          ))}
        </div>
        {target && places.length > 0 && (
          <Select label={`Where in “${target.title}”`} value={place ? under.at : ""} onChange={(at) => setUnder({ id: target.id, at })} options={[{ value: "", label: "At the end" }, ...places.map((h, i) => ({ value: String(i), label: `${"\u2003".repeat(Math.max(0, h.depth))}Under “${h.title}”` }))]} />
        )}
      </div>
      <section class="move-what" aria-label="What goes">
        <div class="move-head">
          <span class="lbl">What goes</span>
          {offer.parts.length > 1 && <Segmented kind="choice" label="How much goes" value={String(which)} onChange={(v) => setWhich(Number(v))} items={offer.parts.map((p, i) => ({ value: String(i), label: p.label }))} />}
        </div>
        <div class="move-text">
          {/* biome-ignore lint/a11y/noNoninteractiveTabindex: long text scrolls here, and the keyboard has to reach it */}
          <div ref={goes} class="mini-scroll-fade" role="document" aria-label="The text that goes" tabIndex={0}><Markdown text={part.kind === "words" ? part.text : fitted(part.text, 2)} readOnly /></div>
        </div>
      </section>
      <Checkbox checked={link} onChange={setLink} label="Leave a link in its place" sub={stays && <span class="move-stays">{stays.before}<b>{stays.words}</b>{stays.after}</span>} />
    </Dialog>
  );
}
