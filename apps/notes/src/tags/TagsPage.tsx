// The Tags page (labs): every tag of the notes on this device, the ones that are nearly the same on top, and the notes of the tag
// that was pressed. What a change would do is shown in ChangeDialog before anything is written.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Banner, Button, EmptyPanel, Field, Icon, IconButton, MenuItem, MenuSep, Popover, ProgressLine, Skeleton, ago, useListMotion, useMakesRoom } from "@mini/kit";
import { scanLines, titleOf, type Note } from "../core";
import { onToNew } from "../keepFocus";
import { walkRows } from "../shelf/ShelfRail";
import { useSinceAsked, useSwapped } from "../ui/motion";
import { ChangeDialog, type Ask } from "./ChangeDialog";
import type { Left, Write } from "./job";
import { filterTags, lineTags, many, notesWith, pieces, sortTags, type Change, type Entry, type Library, type SortBy, type TagRow } from "./model";
import { nearlySame, type Pair } from "./nearly";
import type { Outcome, Reading, Running } from "./useTags";

export interface TagsPageProps {
  compact: boolean; shared: boolean;
  rows: readonly TagRow[]; library: Library; loading: boolean; reading: Reading; retry: () => void;
  /** The tag whose notes are shown; none: the list of tags. */
  tag: string | undefined; landing: string | undefined; pickTag: (tag: string | null) => void;
  openNote: (id: string) => void; showInList: (tag: string) => void;
  /** Every note with the tag is in the notes list, so the list can show them all. */
  listed: (tag: string) => boolean;
  /** The pairs kept apart; null while they are read. */
  apart: readonly string[] | null; keepApart: (change: (pairs: string[]) => string[]) => Promise<string | null>;
  read: (ids: readonly string[]) => Promise<Note[]>;
  running: Running | null; stop: () => void;
  run: (writes: readonly Write[], words: string, change: Change) => Promise<Outcome | null>;
  outcome: Outcome | null; dismiss: () => void; undo: () => Promise<Outcome | null>;
  onBack: () => void;
}

const PAGE = 200;
const NOTES = 40;
const PAIRS = 4;
/** The filter is offered from this many tags on. */
const FILTER_FROM = 8;

const Tag = ({ name }: { name: string }) => <span class="tag-name"><span class="tag-hash">#</span>{name}</span>;

export function TagsPage(p: TagsPageProps) {
  const { rows, library, reading, tag, compact } = p;
  const [query, setQuery] = useState("");
  const [by, setBy] = useState<SortBy>("count");
  const [limit, setLimit] = useState(PAGE);
  const [ask, setAsk] = useState<Ask | null>(null);
  const [menu, setMenu] = useState<{ row: TagRow; x: number; y: number } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [said, setSaid] = useState("");
  const root = useRef<HTMLElement>(null);
  const list = useRef<HTMLDivElement>(null);
  /** The tag whose row takes the keyboard once it is drawn. */
  const next = useRef<string | null>(null);
  const ready = reading.state === "ready";
  /** A change can be started: every note was read, and none is being written. */
  const free = ready && !p.running;
  const one = tag === undefined ? undefined : rows.find((r) => r.tag === tag);
  const shown = useMemo(() => filterTags(sortTags(rows, by), query), [rows, by, query]);
  const pairs = useMemo(() => (ready && p.apart ? nearlySame(rows, library, new Set(p.apart)) : []), [ready, rows, library, p.apart]);

  // Another tag, or back to all of them; tags that a change took away, renamed or counted anew; and what says how it went.
  useSwapped(root, tag ?? "", ":scope > .tags-scroll");
  const all = useRef<HTMLUListElement>(null), drawnLimit = useRef(limit), keeps = useRef(false);
  useListMotion(all, shown.slice(0, limit).map((r) => r.tag), { view: `${by} ${query}`, ready, still: drawnLimit.current !== limit });
  useEffect(() => { drawnLimit.current = limit; }, [limit]);
  useMakesRoom(root, p.running && !ask ? "running" : p.running ? "" : notice !== null || p.outcome ? "said" : "", ":scope > .tags-running");
  const near = pairs.length ? "pairs" : p.apart?.length ? "kept" : "";
  useMakesRoom(list, useSinceAsked(near, keeps.current), ":scope > .tags-near, :scope > .tags-kept");

  // Opened in a narrow pane, where the list went away with the button that was pressed, the page takes the keyboard.
  useEffect(() => { if (compact && !p.landing) root.current?.focus(); }, []);
  useEffect(() => {
    if (tag !== undefined || next.current === null) return;
    const row = [...(list.current?.querySelectorAll<HTMLElement>(".tag-open") ?? [])].find((r) => r.dataset.tag === next.current);
    next.current = null;
    (row ?? root.current)?.focus();
  });

  const start = (next: Ask) => { if (!free) return; p.dismiss(); setNotice(null); setAsk(next); };
  const finished = (to: string | null, from: string) => {
    setAsk(null);
    if (tag !== undefined && tag === from) { if (to) p.pickTag(to); else { next.current = ""; p.pickTag(null); } }
    else if (tag === undefined) next.current = to ?? "";
    else setTimeout(() => root.current?.focus(), 0);
  };
  const keep = async (pair: Pair) => {
    keeps.current = true;
    const why = await p.keepApart((had) => [...had, pair.key]);
    if (why) { setNotice(why); return; }
    setSaid(pair.from === pair.to ? `The spellings of #${pair.to.name} stay as they are.` : `#${pair.from.name} and #${pair.to.name} are kept apart.`);
    root.current?.focus();
  };
  const actions = (row: TagRow, close: () => void) => {
    const go = (kind: Ask["kind"]) => () => { close(); start({ kind, tag: row } as Ask); };
    return (
      <>
        <MenuItem icon="edit" disabled={!free} onClick={go("rename")}>Rename…</MenuItem>
        <MenuItem icon="link" disabled={!free || rows.length < 2} onClick={go("join")}>Join with another tag…</MenuItem>
        {p.listed(row.tag) && <MenuItem icon="filter" onClick={() => { close(); p.showInList(row.tag); }}>Show in the notes list</MenuItem>}
        <MenuSep />
        <MenuItem icon="trash" danger disabled={!free} onClick={go("remove")}>Take it off all notes…</MenuItem>
      </>
    );
  };
  const openMenu = (row: TagRow) => (e: MouseEvent) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu({ row, x: Math.max(8, r.right - 230), y: r.bottom + 4 }); };

  const filtering = query.trim() !== "";
  const head = (cols: SortBy, words: string) => (
    <button type="button" class={`tag-sort${by === cols ? " on" : ""}`} aria-pressed={by === cols} aria-label={cols === "name" ? "Sort by name" : "Sort by how many notes"} onClick={() => { setBy(cols); setSaid(cols === "name" ? "Sorted by name." : "Sorted by how many notes."); }}>
      {by === cols && cols === "count" && <Icon name="down" size={11} />}{words}{by === cols && cols === "name" && <Icon name="down" size={11} />}
    </button>
  );

  return (
    <section ref={root} class="editor tags-page" aria-label="Tags" tabIndex={-1} data-mini-region="tidy-tags" data-mini-region-label="Tags">
      <div class="bar" data-mini-region="tidy-tags/header" data-mini-region-label="Tags header">
        {tag !== undefined ? <IconButton icon="left" label="All tags" onClick={() => { next.current = tag; p.pickTag(null); }} />
          : compact && <IconButton icon="left" label="Back to notes" onClick={p.onBack} />}
        {tag !== undefined ? <h2 class="grow tags-title"><Tag name={one?.name ?? tag} />{one && <span class="tags-total">{many(one.count, "note")}</span>}</h2>
          : <h2 class="grow">Tags{rows.length > 0 && !p.shared && <span class="tags-total">{rows.length.toLocaleString()}</span>}</h2>}
        {one && <Button size="sm" disabled={!free} onClick={() => start({ kind: "rename", tag: one })}>Rename</Button>}
        {one && <IconButton icon="more" label={`More for #${one.name}`} haspopup="menu" expanded={menu !== null} onClick={openMenu(one)} />}
        {tag === undefined && !p.shared && (rows.length > FILTER_FROM || filtering) && <div class="tags-filter"><Field value={query} onInput={(q) => { setQuery(q); setLimit(PAGE); }} icon="search" placeholder="Filter tags" /></div>}
      </div>
      <div class="sr-only" role="status" aria-live="polite">{said}</div>
      <Notices {...p} notice={notice} setNotice={setNotice} asking={ask !== null} />
      {p.shared ? <EmptyPanel fill icon="tag" title="Tags are tidied in your own notes" body="These notes are shared with a team. Changing a tag here would change it for everyone, so they are left out. Your own notes are in your personal space." />
        : p.loading ? <div class="tags-scroll" role="status" aria-busy="true" aria-label="Loading tags">{["40%", "28%", "34%"].map((w) => <div key={w} class="tags-skel"><Skeleton width={w} height={11} /></div>)}</div>
        : tag !== undefined ? <TagNotes key={tag} {...p} tag={tag} ready={ready} />
        : rows.length === 0 ? (ready ? <EmptyPanel fill icon="tag" title="No tags yet" body="Write # and a word anywhere in a note, such as #recipes, and the tag shows here." /> : <div class="tags-scroll" />)
        : (
          // biome-ignore lint/a11y/noStaticElementInteractions: the arrows only move between the buttons inside, which stay in the Tab order
          <div ref={list} class="tags-scroll" onKeyDown={(e) => { if ((e.target as HTMLElement).matches(".tag-open")) walkRows(e, list.current, ".tag-open"); }}>
            {!filtering && <Nearly pairs={pairs} kept={p.apart?.length ?? 0} onJoin={(pair) => start(pair.from === pair.to ? { kind: "same", tag: pair.to } : { kind: "join", tag: pair.from, to: pair.to, pair: true })} onKeep={(pair) => void keep(pair)}
              onAskAgain={() => { keeps.current = true; void p.keepApart(() => []).then((why) => { if (why) setNotice(why); else setSaid("The pairs you kept are offered again."); root.current?.focus(); }); }} />}
            {shown.length === 0 ? <EmptyPanel announce icon="search" title="No matches" body={`No tag has “${query.trim()}” in it.`} secondary={{ label: "Show all tags", onClick: () => setQuery("") }} /> : (
              <section class="tags-all" aria-label="All tags">
                {/* biome-ignore lint/a11y/useSemanticElements: a plain group names the two sort buttons; a fieldset would restyle them */}
                <div class="tag-row tag-head" role="group" aria-label="Sort the tags">{head("name", "Tag")}{head("count", "Notes")}<span class="tag-last">Last used</span><span class="tag-end" /></div>
                <ul ref={all}>
                  {shown.slice(0, limit).map((r) => (
                    <li key={r.tag} data-flip-key={r.tag} class="tag-row">
                      <button type="button" class="tag-open" data-tag={r.tag} onClick={() => p.pickTag(r.tag)}>
                        <Tag name={r.name} /><span class="tag-count">{r.count.toLocaleString()}<span class="sr-only">{r.count === 1 ? " note" : " notes"}</span></span><span class="tag-last"><span class="sr-only">, last used </span>{ago(r.last)}</span>
                      </button>
                      <span class="tag-end"><IconButton icon="more" label={`More for #${r.name}`} haspopup="menu" expanded={menu?.row.tag === r.tag} onClick={openMenu(r)} /></span>
                    </li>
                  ))}
                </ul>
                {shown.length > limit && <Button size="sm" kind="ghost" onClick={(e) => { onToNew(e, "section", ".tag-open"); setLimit((n) => n + PAGE); }}>Show {Math.min(PAGE, shown.length - limit)} more</Button>}
                <p class="tags-foot">From the notes on this device. Notes shared with a team are left out.</p>
              </section>
            )}
          </div>
        )}
      {menu && <Popover x={menu.x} y={menu.y} width={230} label={`More for #${menu.row.name}`} onClose={() => setMenu(null)}>{actions(menu.row, () => setMenu(null))}</Popover>}
      {ask && <ChangeDialog ask={ask} rows={rows} library={library} read={p.read} running={p.running} stop={p.stop} run={p.run} onClose={() => setAsk(null)} onDone={finished} />}
    </section>
  );
}

/** What is being done, what was done with its Undo, or what could not be read: one at a time, the one that matters most now. */
function Notices(p: TagsPageProps & { notice: string | null; setNotice: (n: string | null) => void; asking: boolean }) {
  const { running, outcome, reading } = p;
  if (running) {
    if (p.asking) return null; // the dialog shows it
    return (
      <div class="tags-running" role="status">
        <span>{running.stopping ? "Stopping" : running.undo ? "Putting it back" : "Changing the tag"}, {running.done.toLocaleString()} of {running.total.toLocaleString()}</span>
        <Button size="sm" disabled={running.stopping} onClick={p.stop}>Stop</Button>
        <ProgressLine value={running.done / running.total} color="var(--progress)" label="Notes done" />
      </div>
    );
  }
  if (p.notice) return <Banner tone="warn" layout="bleed" onDismiss={() => p.setNotice(null)}>{p.notice}</Banner>;
  if (outcome) {
    const { title, more } = outcomeWords(outcome);
    return (
      <Banner tone={outcome.left.length || outcome.ended !== "done" ? "warn" : "ok"} toneLabel="" layout="bleed" title={title} onDismiss={p.dismiss}
        action={outcome.back.length > 0 ? <Button size="sm" onClick={() => void p.undo()}>{outcome.undo ? "Undo the rest" : "Undo"}</Button> : undefined}>{more}</Banner>
    );
  }
  if (reading.state === "error") return <Banner tone="danger" layout="bleed" title="Your notes could not all be read." action={<Button size="sm" onClick={p.retry}>Try again</Button>}>{reading.words}</Banner>;
  if (reading.state === "reading" && reading.total > 300) {
    return (
      <div class="tags-running" role="status">
        <span>Reading your notes, {reading.done.toLocaleString()} of {reading.total.toLocaleString()}</span>
        <ProgressLine value={reading.done / reading.total} color="var(--progress)" label="Notes read" />
      </div>
    );
  }
  return null;
}

const LEFT: Record<Left["why"], string> = { changed: "changed since", gone: "no longer here", open: "being written in", failed: "could not be saved" };
/** What a change did, in words, with every note it left alone. */
export function outcomeWords(o: Pick<Outcome, "words" | "undo" | "written" | "left" | "skipped" | "ended">): { title: string; more: string } {
  const n = o.written.length;
  const title = o.undo ? (n ? `Put back in ${many(n, "note")}.` : "Nothing was put back.") : n ? `${o.words} ${many(n, "note")}.` : "Nothing was changed.";
  const more: string[] = [];
  if (o.left.length) {
    const named = o.left.slice(0, 3).map((l) => `“${l.title}” (${LEFT[l.why]})`), rest = o.left.length - named.length;
    more.push(`Left alone: ${named.join(", ")}${rest ? `, and ${many(rest, "more", "more")}` : ""}.`);
    const why = o.left.find((l) => l.words)?.words;
    if (why) more.push(why);
  }
  if (o.skipped) {
    more.push(`${o.ended === "stopped" ? "You stopped it" : o.ended === "workspace" ? "The workspace changed" : "It stopped after several notes could not be saved"}, so ${many(o.skipped, "note")} ${o.skipped === 1 ? "was" : "were"} not reached.`);
  }
  return { title, more: more.join(" ") };
}

function Nearly({ pairs, kept, onJoin, onKeep, onAskAgain }: { pairs: readonly Pair[]; kept: number; onJoin: (p: Pair) => void; onKeep: (p: Pair) => void; onAskAgain: () => void }) {
  const [all, setAll] = useState(false), list = useRef<HTMLUListElement>(null);
  const shown = all ? pairs : pairs.slice(0, PAIRS);
  useListMotion(list, shown.map((p) => p.key));
  // "1 pair kept" comes in once the pairs above it have closed up.
  const box = useRef<HTMLElement>(null), foot = pairs.length > PAIRS || kept > 0;
  useMakesRoom(box, foot ? "foot" : "", ":scope > .near-more");
  if (!pairs.length) return kept ? <p class="tags-foot tags-kept">{many(kept, "pair")} kept as {kept === 1 ? "it is" : "they are"}. <button type="button" class="tags-link" onClick={onAskAgain}>Offer {kept === 1 ? "it" : "them"} again</button></p> : null;
  return (
    <section ref={box} class="tags-near" aria-labelledby="tags-near">
      <h3 id="tags-near">Nearly the same</h3>
      <ul ref={list}>
        {shown.map((p) => {
          const same = p.from === p.to;
          return (
            <li key={p.key} data-flip-key={p.key}>
              <div class="near-words">
                <div class="near-pair">
                  {same ? p.to.ways.slice(1).reverse().map((w) => <span key={w.name} class="near-tag"><Tag name={w.name} /><span class="near-count">{w.count}</span></span>) : <span class="near-tag"><Tag name={p.from.name} /><span class="near-count">{p.from.count.toLocaleString()}</span></span>}
                  <span class="near-tag"><span class="near-to"><Icon name="right" size={12} /><span class="sr-only">to</span></span><Tag name={p.to.name} /><span class="near-count">{(same ? p.to.ways[0]?.count ?? 0 : p.to.count).toLocaleString()}</span></span>
                </div>
                <div class="near-why">{p.why}</div>
              </div>
              <div class="near-acts">
                <Button size="sm" kind="ghost" label={same ? `Keep the spellings of #${p.to.name}` : `Keep both #${p.from.name} and #${p.to.name}`} onClick={() => onKeep(p)}>Keep both</Button>
                <Button size="sm" label={same ? `Write every one as #${p.to.name}` : `Join #${p.from.name} into #${p.to.name}`} haspopup="dialog" onClick={() => onJoin(p)}>{same ? "Write alike" : "Join"}</Button>
              </div>
            </li>
          );
        })}
      </ul>
      {foot && (
        <div class="near-more">
          {pairs.length > PAIRS && <Button size="sm" kind="ghost" expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show ${pairs.length - PAIRS} more`}</Button>}
          {kept > 0 && <span class="tags-foot">{many(kept, "pair")} kept. <button type="button" class="tags-link" onClick={onAskAgain}>Offer {kept === 1 ? "it" : "them"} again</button></span>}
        </div>
      )}
    </section>
  );
}

/** The notes of one tag: the title, the first line that has the tag, and when it was changed. */
function TagNotes({ tag, library, landing, read, openNote, ready }: TagsPageProps & { tag: string; ready: boolean }) {
  const notes = useMemo(() => notesWith(library, tag), [library, tag]);
  const [limit, setLimit] = useState(NOTES);
  const [lines, setLines] = useState<ReadonlyMap<string, { at: number; line: string }>>(new Map());
  const list = useRef<HTMLDivElement>(null);
  const drawn = notes.slice(0, limit);
  // The lines are read for the notes that are drawn, and again when one of them changes.
  const key = drawn.map((e) => `${e.id}@${e.updatedAt}`).join(" ");
  useEffect(() => {
    let live = true;
    const wanted = drawn.filter((e) => lines.get(e.id)?.at !== e.updatedAt).map((e) => e.id);
    if (wanted.length) void read(wanted).then((got) => { if (live) setLines((cur) => new Map([...cur, ...got.map((n) => [n.id, { at: n.updatedAt, line: firstLine(n.text, tag) }] as const)])); }, () => { /* the titles are enough */ });
    return () => { live = false; };
  }, [key]);
  useEffect(() => {
    const rows = [...(list.current?.querySelectorAll<HTMLElement>(".tag-note") ?? [])];
    const row = landing ? rows.find((r) => r.dataset.note === landing) : undefined;
    row?.scrollIntoView?.({ block: "center" });
    (row ?? rows[0])?.focus({ preventScroll: true });
  }, []);
  if (!notes.length) return ready ? <EmptyPanel fill icon="tag" title={`No note has #${tag}`} body="It was taken off, or the notes that had it are gone." /> : <div class="tags-scroll" />;
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the arrows only move between the buttons inside, which stay in the Tab order
    <div ref={list} class="tags-scroll" onKeyDown={(e) => walkRows(e, list.current, ".tag-note")}>
      <ul class="tag-notes" aria-label={`Notes with #${tag}`}>
        {drawn.map((e: Entry) => {
          const line = lines.get(e.id)?.line ?? "";
          return (
            <li key={e.id}>
              <button type="button" class="tag-note" data-note={e.id} onClick={() => openNote(e.id)}>
                <span class="tag-note-top"><span class="tag-note-title" dir="auto">{e.title}</span><span class="tag-note-when">{ago(e.updatedAt)}</span></span>
                {line && <span class="tag-note-line" dir="auto">{pieces(line, lineTags(line).filter((s) => s.tag === tag).map((s) => [s.at, s.end] as const), 140).map((x, i) => (x.mark ? <mark key={i}>{x.text}</mark> : x.text))}</span>}
              </button>
            </li>
          );
        })}
      </ul>
      {notes.length > limit && <Button size="sm" kind="ghost" onClick={(e) => { onToNew(e, ".tags-scroll", ".tag-note"); setLimit((n) => n + NOTES); }}>Show {Math.min(NOTES, notes.length - limit)} more</Button>}
    </div>
  );
}
/** The first line with the tag; nothing when that is the title, which stands over it already. */
function firstLine(text: string, tag: string): string {
  const line = scanLines(text).find((l) => !l.code && l.text.includes("#") && lineTags(l.text).some((s) => s.tag === tag))?.text.trim() ?? "";
  return line.endsWith(titleOf(text)) ? "" : line;
}
