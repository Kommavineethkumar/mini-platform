// The notes list: search, tag chips, the rows (or what stands in for them) and the footer that opens Trash.
//
// Four pieces rather than one component: test/pointParts.test.ts reads App.tsx for the regions the part map names
// (`note-list`, `note-list/header`, `note-list/items`), so the three elements that carry those marks stay in App.tsx and
// these are what goes inside and between them. Every piece takes the same `NoteListProps`.
import { Component, type ComponentChildren } from "preact";
import { useEffect, useMemo, useRef, useState, type Dispatch, type StateUpdater } from "preact/hooks";
import { mini } from "@mini/sdk";
import type { CollabScope } from "@mini/types";
import { Badge, Button, Chip, Empty, ErrorNote, Field, Icon, IconButton, Kbd, Skeleton, Spinner, type CollabRoomState, Waiting, formatShortcut, useMakesRoom } from "@mini/kit";
import { BY_KEY } from "@mini/kit/src/rowStops";
import type { NotesArrangement, NotesRoom } from "../collab";
import type { Note, NoteKind, NoteView, SearchHit } from "../core";
import { ALL_KINDS_LABEL, KIND_PLURAL, type KindFilter } from "../kinds";
import { unquoted } from "../accents";
import { nearQueries } from "../find/near";
import { TAG_LIMIT, visibleTags } from "./tagChips";
import { QUICK_LABEL, type QuickFilter } from "../quickFilters";
import { NoteRow } from "../NoteRow";
import { walkRows } from "../shelf/ShelfRail";
import { MoreNotesLine, type MoreNotes } from "./moreNotes";
import type { PurgeChoice, Ref, Sel } from "./types";
import type { Picking } from "../picknotes/usePickNotes";
import type { Cards } from "../cards/useCards";

type Hits = { query: string; kind: NoteKind | null; list: SearchHit[]; error?: string };
type Shown = NoteView & { snippet?: string };
type Peer = CollabRoomState<Note, NotesArrangement, NotesRoom>["peers"][number];

export interface NoteListProps {
  /** Looking at Trash (a personal workspace only). */
  inTrash: boolean;
  notes: NoteView[] | null; trash: NoteView[] | null; shown: Shown[] | null; sections: { label: string; items: Shown[]; /** The project whose notes these are (labs): its colour. */ color?: string }[];
  sel: Sel; query: string; setQuery: (query: string) => void;
  hits: Hits | null; setHits: (hits: Hits | null) => void; retryableSearch: Ref<Hits | undefined>; setSearchAttempt: Dispatch<StateUpdater<number>>;
  tags: { tag: string; count: number }[]; tag: string | null; /** Every tag the list is filtered by: one, or more with a kept list (labs). */ tagsOn: readonly string[]; setTag: (tag: string | null) => void; pickTag: (tag: string) => void;
  /** The kind filters on offer (none for a library of plain notes), and the one in use. */
  kinds: KindFilter[]; kind: NoteKind | null; setKind: (kind: NoteKind | null) => void;
  /** The quick filter in use (pinned notes, or notes with open tasks) and how many notes each would show. */
  quick: QuickFilter | null; setQuick: (quick: QuickFilter | null) => void; quickCount: Record<QuickFilter, number>;
  error: string | null; setError: (e: string | null) => void; listError: string | null; setListError: (e: string | null) => void; trashError: string | null;
  load: () => Promise<void>; loadTrash: () => Promise<void>;
  /** Show what was deleted here lately (a team's notes). */
  showDeleted?: () => void;
  room: NotesRoom | null; scope: CollabScope | null; team: boolean; personalCopy: boolean; readOnly: boolean; compact: boolean;
  workspace: Ref<string | undefined>;
  sortBy: () => "recent" | "title"; toggleSort: () => Promise<void>; startNew: () => Promise<boolean>; /** Open the import window; absent where importing does not apply. */ importNotes?: () => void;
  /** A new note with these words as its title. */
  startNamed: (title: string) => Promise<boolean>;
  /** What Trash is looked through for. */
  trashQuery: string; setTrashQuery: (query: string) => void;
  /** Trash may hold more than the list does; `olderTrash` brings the rest in, where it can. */
  trashFull: boolean; olderTrash?: () => Promise<void>;
  closeTrash: () => void; openTrash: () => Promise<void>; purging: boolean; setConfirmPurge: (choice: PurgeChoice | null) => void;
  /** The shared notes a teammate changed since this person last read them (since/). */
  changedSince: ReadonlySet<string>;
  /** The notes a teammate asked this person to read (labs), with the words that say so. */
  askedToRead?: ReadonlyMap<string, string>;
  peerByNote: Map<string, Peer>; pickRow: (n: NoteView, trash: boolean) => void;
  /** The keyboard goes on into the open note; false where there is none to go into. */
  toNote: () => boolean;
  /** The empty library's ways to begin, for a narrow pane that shows the list alone. */
  firstNote?: ComponentChildren;
  /** The row the keyboard (or the open note) was last on, kept while a narrow pane shows the note in the list's place. */
  lastRow: Ref<{ id: string; at: number; trash: boolean }>;
  /** The sources rail beside the list, or its button above it, holds the kind filters, so the chips are not drawn. */
  railOn?: boolean;
  /** How many notes there are when the list holds fewer, and the way to more. */
  moreNotes: MoreNotes;
  /** Where a kept list (labs) looked: this many of the newest notes, every one (null), or the ones listed here. */
  through?: number | null;
  /** A note for today (labs): the way into it. */
  todayRow?: ComponentChildren;
  /** Lists you keep (labs): the name of the list that is on, over its filters; the row that clears, narrows or keeps what is showing; what stands in for a kept list's rows when
   *  it finds nothing; and what New note makes while a list for a tag is on. */
  listName?: ComponentChildren; looks?: ComponentChildren; nothing?: ComponentChildren; newLabel?: string;
  /** Ask your notes (labs): what the search box says while it is empty, and its keys, and the way in where nothing was found. */
  ask?: { placeholder: string; onKeyDown: (e: KeyboardEvent) => void; offer: ComponentChildren };
  /** Bring a note back later (labs): the way into those that wait, and the day of each. */
  backChip?: ComponentChildren; backDays?: ReadonlyMap<string, string>;
  /** Pick several notes (labs): each row's box and whether it is picked. */
  pick?: Picking;
  /** See your notes as cards (labs): the choice beside the order, and while the cards show, how they are arranged. */
  cards?: Cards["head"];
}

/** The rows of notes under the search. */
const ROWS = ".scroll button.item:not([data-exit])";

/** From this many deleted notes on, Trash has a search of its own. */
const TRASH_FIND = 6;

/** Inside the header of the notes: search, the sort (my own in a room) and New note. */
export function NoteListHead({ notes, hits, query, setQuery, room, sortBy, toggleSort, readOnly, startNew, newLabel, ask, cards, compact }: NoteListProps) {
  const box = useRef<HTMLDivElement>(null);
  const clear = () => { setQuery(""); box.current?.querySelector("input")?.focus(); };
  return (
    <>
    {/* biome-ignore lint/a11y/noStaticElementInteractions: hears the search box's own Enter and Escape; the row under it and the button in it do the same */}
    <div ref={box} class="grow" onKeyDown={(e) => { if (e.key === "Escape" && query && !e.isComposing) { e.preventDefault(); clear(); return; }
      // From the words on to what they found: the arrows walk the rows from there (walkRows).
      if (e.key === "ArrowDown" && !e.isComposing && !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && e.target instanceof HTMLInputElement) {
        const row = box.current?.closest(".list")?.querySelector<HTMLElement>(ROWS);
        if (row) { e.preventDefault(); row.focus(BY_KEY); return; }
      }
      ask?.onKeyDown(e);
      // Enter opens the first of what was found, and the keyboard is on its row: Right goes on into the note.
      if (e.key === "Enter" && !e.defaultPrevented && !e.isComposing && !e.repeat && !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && query.trim() && e.target instanceof HTMLInputElement) {
        const row = hits?.query === query ? box.current?.closest(".list")?.querySelector<HTMLElement>(ROWS) : null;
        if (row) { e.preventDefault(); row.focus(BY_KEY); row.click(); }
      } }}>
      {/* "/" anywhere outside a text box jumps here (App.tsx); the keycap says so while the box is empty. */}
      <Field value={query} onInput={setQuery} placeholder={ask?.placeholder ?? "Search notes"} icon="search" trailing={query ? <IconButton icon="x" label="Clear search" size={13} onClick={clear} /> : <span class="search-key" aria-hidden="true" title="Press / to search"><Kbd>/</Kbd></span>} />
    </div>
    {/* "sliders", not the funnel: the chips below are the filters, and this one changes the order. Not over one note: there is nothing to order. Keyed, so leaving Trash turns its back button into New note (keeping focus) rather than into this one. */}
    {cards?.wide ? cards.arrange : ((notes?.length ?? 0) > 1 || sortBy() === "title") && <IconButton key="sort" icon="sliders" label={room ? (sortBy() === "title" ? "Sort my view by most recent" : "Sort my view by title") : (sortBy() === "title" ? "Sort by most recent" : "Sort by title")} onClick={() => void toggleSort()} />}
    {cards?.toggle}
    {cards?.wide && !compact
      ? <Button kind="primary" icon={readOnly ? "lock" : "plus"} title={readOnly ? "View only: you can't add notes here" : undefined} onClick={startNew} disabled={readOnly}>New note</Button>
      : <IconButton icon={readOnly ? "lock" : "plus"} label={newLabel ?? "New note"} title={readOnly ? "View only: you can't add notes here" : undefined} onClick={startNew} disabled={readOnly} />}
    </>
  );
}

/** Inside the header of Trash: the way back, and Empty Trash. */
export function TrashListHead({ closeTrash, setConfirmPurge, trash, purging, trashError }: NoteListProps) {
  const trashCount = trash?.length ?? 0;
  return (
    <>
      <IconButton icon="left" label="Show all notes" onClick={closeTrash} />
      <span class="grow trash-title"><Icon name="trash" size={13} /> Trash</span>
      <Button size="sm" kind="danger" onClick={() => setConfirmPurge({ kind: "all", reviewed: (trash ?? []).map(({ id, trashedAt }) => ({ id, trashedAt })) })} disabled={!trashCount || purging || !!trashError}>Empty Trash</Button>
    </>
  );
}

/** Between the header and the rows: the kind and tag chips, and whatever could not be read (with its retry). */
export function NoteListNotices({ trash, trashQuery, setTrashQuery, moreNotes, todayRow, backChip, inTrash, railOn, kinds, kind, setKind, quick, setQuick, quickCount, tags, tag, tagsOn, pickTag, setTag, listName, looks, error, setError, load, loadTrash, listError, setListError, notes, hits, query, retryableSearch, workspace, setHits, setSearchAttempt, trashError }: NoteListProps) {
  // The most-used tags show; "+N more" opens the rest in place.
  const [allTags, setAllTags] = useState(false);
  const { shown: shownTags, hidden: hiddenTags } = visibleTags(tags, tagsOn, allTags);
  // The chip that was pressed goes away, so the keyboard moves on: to the first tag that came into view, or back to "+N more".
  const tagsRef = useRef<HTMLDivElement>(null);
  const moved = useRef(false);
  useEffect(() => {
    if (!moved.current) return;
    moved.current = false;
    const group = tagsRef.current;
    (allTags ? group?.querySelectorAll<HTMLElement>("button[aria-pressed]")[TAG_LIMIT] : group?.querySelector<HTMLElement>('button[aria-expanded="false"]'))?.focus();
  }, [allTags]);
  // The rest of the tags come in under the first ones, and the list slides down for them.
  useMakesRoom(tagsRef, allTags ? "all" : "", `:scope > :nth-child(n + ${TAG_LIMIT + 1})`);
  const foldTags = (all: boolean) => { moved.current = true; setAllTags(all); };
  // Of a part of the library, a count of what is in it would be a wrong number.
  const counted = (n: number) => (n > 0 && moreNotes.total === undefined ? n : undefined);
  // A quick filter with nothing to show is hidden, unless it is the one in use.
  const quickShown = (["pinned", "tasks"] as const).filter((q) => quick === q || quickCount[q] > 0);
  return (
    <>
      {inTrash && ((trash?.length ?? 0) >= TRASH_FIND || trashQuery) && (
        // biome-ignore lint/a11y/noStaticElementInteractions: hears the search box's own keys, as the one over the notes does
        <div class="trash-find" onKeyDown={(e) => {
          if (e.isComposing || !(e.target instanceof HTMLInputElement)) return;
          if (e.key === "Escape" && trashQuery) { e.preventDefault(); setTrashQuery(""); return; }
          const row = e.key === "ArrowDown" || e.key === "Enter" ? e.currentTarget.closest(".list")?.querySelector<HTMLElement>(ROWS) : null;
          if (row) { e.preventDefault(); row.focus(BY_KEY); if (e.key === "Enter") row.click(); }
        }}><Field value={trashQuery} onInput={setTrashQuery} placeholder="Search Trash" icon="search" trailing={trashQuery ? <IconButton icon="x" label="Clear search" size={13} onClick={() => setTrashQuery("")} /> : undefined} /></div>
      )}
      {!inTrash && todayRow}
      {!inTrash && listName}
      {!inTrash && !railOn && kinds.length > 0 && (
        // biome-ignore lint/a11y/useSemanticElements: the same labelled group as the tag filters below; a fieldset would restyle the chips
        <div class="tags kinds" role="group" aria-label="Filter by kind" data-mini-region="note-list/kinds" data-mini-region-label="Kind filters">
          <Chip pressed={kind === null} onClick={() => setKind(null)}>{ALL_KINDS_LABEL}</Chip>
          {kinds.map((k) => (
            <Chip key={k.kind} icon={k.icon} pressed={kind === k.kind} count={counted(k.count)} onClick={() => setKind(kind === k.kind ? null : k.kind)}>{k.label}</Chip>
          ))}
        </div>
      )}
      {!inTrash && (quickShown.length > 0 || backChip) && (
        // biome-ignore lint/a11y/useSemanticElements: the same labelled group as the kind and tag filters; a fieldset would restyle the chips
        <div class="tags quick" role="group" aria-label="Quick filters" data-mini-region="note-list/quick" data-mini-region-label="Quick filters">
          {quickShown.map((q) => (
            <Chip key={q} icon={q === "pinned" ? "pin" : undefined} pressed={quick === q} count={counted(quickCount[q])} onClick={() => setQuick(quick === q ? null : q)}>{QUICK_LABEL[q]}</Chip>
          ))}
          {backChip}
        </div>
      )}
      {!inTrash && tags.length > 0 && (
        <div ref={tagsRef} class="tags" role="group" aria-label="Filter by tag" data-mini-region="note-list/tags" data-mini-region-label="Tag filters">
          {shownTags.map((t) => (
            <Chip key={t.tag} pressed={tagsOn.includes(t.tag)} count={counted(t.count)} onClick={() => pickTag(t.tag)}>#{t.tag}</Chip>
          ))}
          {hiddenTags > 0 && <Chip expanded={false} title={`Show all ${tags.length} tags`} onClick={() => foldTags(true)}>+{hiddenTags} more</Chip>}
          {allTags && tags.length > TAG_LIMIT + 1 && <Chip expanded onClick={() => foldTags(false)}>Show fewer</Chip>}
          {tag && !looks && <Chip icon="x" onClick={() => setTag(null)}>Clear filter</Chip>}
        </div>
      )}
      {!inTrash && looks}
      {error && <div class="pad"><ErrorNote error={error} /><div style={{ marginTop: "var(--sp-2)" }}><Button size="sm" icon="refresh" onClick={() => { setError(null); void load(); void loadTrash(); }}>Try again</Button></div></div>}
      {!inTrash && listError && <div class="pad">
        <ErrorNote error={notes === null ? listError : `${listError} Showing your last confirmed notes.`} />
        <Button size="sm" icon="refresh" onClick={() => { setListError(null); void load(); }}>Retry notes</Button>
      </div>}
      {!inTrash && hits?.query === query && hits.error && <div class="pad">
        <ErrorNote error={hits.error} />
        <Button size="sm" icon="refresh" onClick={() => {
          if (retryableSearch.current !== hits || workspace.current !== mini.context?.workspace) return;
          retryableSearch.current = undefined;
          setHits(null);
          setSearchAttempt(n => n + 1);
        }}>Retry search</Button>
      </div>}
      {inTrash && trashError !== null && <div class="pad">
        <ErrorNote error={`Could not open Trash: ${trashError}`} />
        <Button size="sm" icon="refresh" onClick={() => void loadTrash()}>Open Trash again</Button>
      </div>}
    </>
  );
}

/** What stands in for a search that found nothing: whether a filter hides matches, a spelling that does find one, or a new note. */
function NoMatches({ query, setQuery, notes, tag, tagsOn, setTag, kind, setKind, quick, setQuick, readOnly, startNamed, ask }: Pick<NoteListProps, "ask" | "query" | "setQuery" | "notes" | "tag" | "tagsOn" | "setTag" | "kind" | "setKind" | "quick" | "setQuick" | "readOnly" | "startNamed">) {
  const tagged = tagsOn.map((t) => `#${t}`).join(" and ");
  const asked = query.trim(), filtered = !!(tag || kind || quick);
  const near = useMemo(() => (filtered ? [] : nearQueries(asked, (notes ?? []).map((n) => n.text))), [asked, filtered, notes]);
  // The press takes its button away: the keyboard goes back to the search, which holds what it asked for.
  const go = (e: MouseEvent, act: () => void) => {
    const field = (e.currentTarget as HTMLElement).closest(".list")?.querySelector<HTMLInputElement>(".list-head input");
    act();
    field?.focus({ preventScroll: true });
  };
  // Its own quotation marks are not said twice.
  const said = unquoted(asked) || asked;
  const inside = quick ? `No note with ${tag || kind ? "these filters" : quick === "pinned" ? "a pin" : "open to-dos"} has “${said}”.`
    : kind ? `Nothing in your ${KIND_PLURAL[kind].toLowerCase()}${tag ? ` tagged ${tagged}` : ""} has “${said}”.` : tag ? `Nothing tagged ${tagged} has “${said}”.` : `Nothing in your notes has “${said}”.`;
  return (
    <Empty icon="search" title="No matches" sub={inside} action={<div class="no-match">
      {near.length > 0 && <p class="near"><span>Did you mean</span>{near.map((w) => <Chip key={w} icon="search" onClick={(e) => go(e, () => setQuery(w))}>{w}</Chip>)}</p>}
      {filtered ? <Button size="sm" onClick={(e) => go(e, () => { setTag(null); setKind(null); setQuick(null); })}>Search all notes</Button>
        : ask?.offer ? ask.offer : !readOnly && <Button size="sm" kind="ghost" icon="plus" onClick={() => void startNamed(said)}>New note “{said.length > 24 ? `${said.slice(0, 23)}…` : said}”</Button>}
    </div>} />
  );
}

/** Inside the scrolling region: the rows, by section, or the skeleton or empty state that stands in for them. */
export function NoteListItems({ inTrash, trash, trashFull, olderTrash, trashQuery, setTrashQuery, trashError, shown, hits, query, setQuery, startNamed, notes, listError, error, room, readOnly, compact, firstNote, tag, tagsOn, setTag, nothing, kind, setKind, quick, setQuick, sections, sel, peerByNote, changedSince, askedToRead, pickRow, toNote, lastRow, sortBy, pick, moreNotes, through, backDays, ask }: NoteListProps) {
  // Most recent first is what a list of notes is expected to be; the other order says so over the rows.
  const tagged = tagsOn.map((t) => `#${t}`).join(" and ");
  const byTitle = !inTrash && !query.trim() && sortBy() === "title";
  // One Tab stop for the whole list: the row last on, else the row that took its place, else the open note's.
  const [, redraw] = useState(0);
  // The rows say how long ago, all by this one clock. It moves once a minute, so typing costs no row anything. No timer while the frame is parked.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const tick = () => setNow(Date.now());
    if (typeof mini.activeInterval === "function") return mini.activeInterval(tick, 60_000, { resume: "always" });
    const id = setInterval(tick, 60_000);
    return () => clearInterval(id);
  }, []);
  const on = (id: string) => { if (lastRow.current.id !== id) { lastRow.current = { ...lastRow.current, id }; redraw((n) => n + 1); } };
  const openId = sel.kind === "note" || sel.kind === "trash" ? sel.id : undefined;
  const opened = useRef(openId);
  if (opened.current !== openId) { opened.current = openId; if (openId) lastRow.current = { ...lastRow.current, id: openId }; }
  const ids = sections.flatMap((s) => s.items.map((n) => n.id));
  const last = lastRow.current;
  const found = ids.indexOf(last.id);
  const stopAt = found >= 0 ? found : openId && ids.includes(openId) ? ids.indexOf(openId) : last.trash === inTrash ? Math.min(last.at, ids.length - 1) : 0;
  if (ids.length) lastRow.current = { id: last.id, at: stopAt, trash: inTrash };
  return (
    <>
      {(inTrash && trashError !== null && !shown?.length) || (!inTrash && ((hits?.query === query && hits.error) || (notes === null && listError))) ? null : shown === null || (!inTrash && notes === null) ? (
        <Waiting class="skel skel-rows" role="status" aria-busy="true" aria-label="Loading notes">{[0, 1, 2, 3, 4, 5].map((i) => <div key={i}><Skeleton width={i % 2 ? "70%" : "55%"} height={11} /><div style={{ height: 6 }} /><Skeleton height={9} /></div>)}</Waiting>
      ) : inTrash && shown.length === 0 && trashQuery.trim() ? (
        <Empty icon="search" title="No matches" sub={`Nothing in Trash has “${trashQuery.trim()}”.`} action={<Button size="sm" onClick={() => setTrashQuery("")}>Show all of Trash</Button>} />
      ) : inTrash && shown.length === 0 ? (
        <Empty icon="trash" title="Trash is empty" sub="Deleted notes wait here until you restore them or delete them for good." />
      ) : !inTrash && room?.status === "offline" && notes?.length === 0 && !error && !listError ? (
        <Empty icon="note" title="No cached notes to show" sub="Reconnect to check the shared library." />
      ) : !inTrash && notes?.length === 0 && !error && !listError ? (
        // One invitation, not two: beside the editor's (FirstNote.tsx) the list only says that it is empty.
        compact && !readOnly && firstNote ? firstNote : <p class="list-none">No notes yet</p>
      ) : shown.length === 0 && nothing && !inTrash && !error && !listError ? (
        nothing
      ) : shown.length === 0 && query.trim() && !error && !listError ? (
        <NoMatches {...{ query, setQuery, notes, tag, tagsOn, setTag, kind, setKind, quick, setQuick, readOnly, startNamed, ask }} />
      ) : shown.length === 0 && quick && !error && !listError ? (
        <Empty icon={quick === "pinned" ? "pin" : "check"} title={quick === "pinned" ? "No pinned notes here" : "No open to-dos here"} sub={quick === "pinned" ? "Pin a note to keep it at the top." : `Press ${formatShortcut("Mod+Enter")} on a line of a note to make it a to-do.`} action={<Button size="sm" onClick={() => { setQuick(null); setKind(null); setTag(null); }}>Show all notes</Button>} />
      ) : shown.length === 0 && kind && !error && !listError ? (
        <Empty icon="filter" title={`No ${KIND_PLURAL[kind].toLowerCase()}${tag ? ` tagged ${tagged}` : ""}`} sub={moreNotes.total === undefined ? "Nothing in this library matches the filters." : undefined} action={<Button size="sm" onClick={() => { setKind(null); setTag(null); }}>Show all notes</Button>} />
      ) : shown.length === 0 && tag && !error && !listError ? (
        <Empty icon="tag" title={`No notes tagged ${tagged}`} sub="Write the tag anywhere in a note to file it here." action={<Button size="sm" onClick={() => setTag(null)}>Show all notes</Button>} />
      ) : (
        sections.map((s, i) => (
          // biome-ignore lint/a11y/noStaticElementInteractions: arrow keys move between the row buttons inside; those buttons stay the keyboard path
          <div key={s.label || "all"} onKeyDown={(e) => {
            const list = e.currentTarget.closest(".list"), first = list?.querySelector(ROWS);
            // On the open note's own row, Right goes on into its text, and so does a second Enter; with a search, that one goes back to its words.
            const plain = !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && !e.repeat && !inTrash;
            if (plain && (e.key === "ArrowRight" || (e.key === "Enter" && !query.trim())) && openId && (e.target as HTMLElement).dataset.row === openId && toNote()) { e.preventDefault(); return; }
            walkRows(e, e.currentTarget.closest(".scroll"), "button.item:not([data-exit])");
            // Up from the first row is back in the search, as Down from there came in.
            if (e.key === "ArrowUp" && !e.defaultPrevented && !e.altKey && !e.ctrlKey && !e.metaKey && first && document.activeElement === first) {
              const field = list?.querySelector<HTMLInputElement>(".list-head input");
              if (field) { e.preventDefault(); field.focus(); }
            }
          }}
            onFocusIn={(e) => { const id = (e.target as HTMLElement).dataset.row; if (id) on(id); }}>
            {(s.label || byTitle) && <h2 class="sec" data-flip-key={`sec:${s.label || "Notes"}`}>{s.color && <i class="mini-project-dot" style={{ background: s.color }} aria-hidden="true" />}<span class={s.color ? "sec-project" : undefined}>{s.label || "Notes"}</span>{byTitle && i === 0 && <span class="sec-order">Sorted by title</span>}</h2>}
            <ul class="rows" aria-label={s.label || (inTrash ? "Deleted notes" : "Notes")}>
              <Rows items={s.items} now={now} pick={pick} query={inTrash ? trashQuery : query} openId={openId} inTrash={inTrash} stop={ids[stopAt]}
                peers={inTrash ? undefined : peerByNote} changed={inTrash ? undefined : changedSince} asked={inTrash ? undefined : askedToRead} back={inTrash ? undefined : backDays} onPick={pickRow} />
            </ul>
          </div>
        ))
      )}
      {!inTrash && notes && !query.trim() && quick !== "pinned" && <MoreNotesLine here={notes.length} more={moreNotes} filtered={!!(tag || kind || quick)} through={through} />}
      {inTrash && trashFull && trash && <OlderTrash here={trash.length} older={olderTrash} />}
    </>
  );
}

interface RowsProps {
  items: readonly (NoteView & { snippet?: string })[]; now: number; pick?: Picking; query: string; openId?: string; inTrash: boolean; /** The row that is the list's one Tab stop. */ stop?: string;
  peers?: ReadonlyMap<string, Peer>; changed?: ReadonlySet<string>; asked?: ReadonlyMap<string, string>; back?: ReadonlyMap<string, string>; onPick: NoteListProps["pickRow"];
}
/** Nothing in either is as good as the same one. */
const alike = (a?: { size: number }, b?: { size: number }): boolean => a === b || (!a?.size && !b?.size);
/** The rows of one part of the list. A list can hold thousands, and a letter typed in the open note changes none of them, so then they are not gone through at all. */
export class Rows extends Component<RowsProps> {
  /** Every prop must be compared here: a prop left out would leave the rows stale. */
  shouldComponentUpdate(next: RowsProps) {
    const p = this.props;
    return next.now !== p.now || next.pick !== p.pick || next.query !== p.query || next.openId !== p.openId || next.inTrash !== p.inTrash || next.stop !== p.stop || next.onPick !== p.onPick
      || !alike(next.peers, p.peers) || !alike(next.changed, p.changed) || !alike(next.asked, p.asked) || !alike(next.back, p.back)
      || (next.items !== p.items && (next.items.length !== p.items.length || next.items.some((n, i) => n !== p.items[i])));
  }
  render({ items, now, pick, query, openId, inTrash, stop, peers, changed, asked, back, onPick }: RowsProps) {
    return <>{items.map((n) => (
      <li key={n.id} class={pick ? "pickable" : undefined} data-picked={pick?.has(n.id) ? "" : undefined}><NoteRow note={n} now={now} picked={pick?.has(n.id)} query={query} selected={openId === n.id} inTrash={inTrash} tabStop={n.id === stop} peer={peers?.get(n.id)} changed={!!changed?.has(n.id)} asked={asked?.get(n.id)} back={back?.get(n.id)} onPick={onPick} />{pick?.box(n)}</li>
    ))}</>;
  }
}

/** Under the last row of Trash when it may hold more: the notes deleted long ago can be reached too. */
function OlderTrash({ here, older }: { here: number; older?: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  return (
    <div class="list-more">
      <p>These are the {here.toLocaleString("en-US")} notes deleted last. {older ? "" : "Older ones come up here when you empty Trash."}</p>
      {older && <Button size="sm" onClick={() => { if (busy) return; setBusy(true); void older().finally(() => setBusy(false)); }}>{busy ? <><Spinner /> Getting older notes…</> : "Show older notes"}</Button>}
    </div>
  );
}

/** Under the rows of a personal workspace: the way into Trash. */
export function NoteListFoot({ inTrash, room, openTrash, trash, trashFull, showDeleted }: NoteListProps) {
  const trashCount = trash?.length ?? 0;
  if (room && showDeleted) return (
      <div class="list-foot" data-mini-region="note-list/footer" data-mini-region-label="Notes list footer">
        <button type="button" class="btn sm ghost trash-open" aria-haspopup="dialog" onClick={showDeleted}><Icon name="trash" size={13} />Recently deleted</button>
      </div>
  );
  if (!(!inTrash && !room)) return null;
  return (
      <div class="list-foot" data-mini-region="note-list/footer" data-mini-region-label="Notes list footer">
        <button type="button" class="btn sm ghost trash-open" onClick={() => void openTrash()}>
          <Icon name="trash" size={13} />Trash{trashCount > 0 && <Badge>{trashCount}{trashFull && "+"}</Badge>}
        </button>
      </div>
  );
}
