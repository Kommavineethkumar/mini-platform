// The list of "Your sources" (gather/): a search, a choice of kind when there is more than one, and a row for each thing with
// its words and where they are from. A press or Enter adds the row to the note and the keyboard stays on it, so several can be
// added in a row; Shift+Enter or the small button opens it where it is kept. What came from one page or PDF stands under its name,
// where several can be ticked and added together. The same list stands beside the text and in a sheet.
import type { RefObject } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Chip, ChipGroup, EmptyPanel, Field, Icon, ListRow, Skeleton } from "@mini/kit";
import { words as termsOf, type NoteView } from "../core";
import { onToNew } from "../keepFocus";
import { Highlight } from "../NoteRow";
import "../picknotes/pick.css";
import { kitIcon } from "../shelf/model";
import { blockOf } from "./edit";
import { firstGroups, groupRows, shownFor, whereInGroup, withSiblings, type GatherGroup } from "./groups";
import { forNote, kindsOf, searchRows, usedIn, whereOf, type Gathered, type GatherKind } from "./model";
import { useGather } from "./useGather";
import "./gather.css";

/** Rows drawn before "Show more". */
const PAGE = 40;
/** Apps answer one by one: the list waits this long for them, so it does not move under the pointer as it opens. */
const SETTLE_MS = 600;
const ICON: Record<GatherKind, string> = { web: "globe", pdf: "doc", notes: "note", app: "box" };

export interface GatherListProps {
  notes: readonly NoteView[] | null; openId: string | null;
  /** The note as the list opened, which decides what is shown first, and as it is now, which says what is in it already. */
  basis: string; text: string;
  shared: boolean;
  /** Add the rows to the note (or show one there when it holds it already). Answers whether they are in it. */
  onAdd: (rows: readonly Gathered[], whole: (g: Gathered) => Promise<Gathered>) => Promise<boolean>;
  onOpen: (g: Gathered) => void;
  /** Ask the Agent about the ticked rows. Answers whether it opened. */
  onAsk: (rows: readonly Gathered[], whole: (g: Gathered) => Promise<Gathered>) => Promise<boolean>;
  field: RefObject<HTMLDivElement>;
}

export function GatherList({ notes, openId, basis, text, shared, onAdd, onOpen, onAsk, field }: GatherListProps) {
  const [query, setQuery] = useState("");
  const [chosen, setChosen] = useState<GatherKind | null>(null);
  const [most, setMost] = useState(PAGE);
  const [stop, setStop] = useState("");
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [ready, setReady] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const { rows, found, loading, trouble, retry, whole } = useGather({ notes, openId, text: basis, query, shared });
  useEffect(() => { const t = setTimeout(() => setReady(true), SETTLE_MS); return () => clearTimeout(t); }, []);
  const asked = useRef(false);
  if (loading) asked.current = true;
  useEffect(() => { if (asked.current && !loading) setReady(true); }, [loading]);

  const searching = query.trim() !== "";
  const matched = useMemo(() => searchRows(rows, query, found), [rows, query, found]);
  const kinds = useMemo(() => kindsOf(matched), [matched]);
  const kind = kinds.some((k) => k.kind === chosen) ? chosen : null;
  const terms = useMemo(() => termsOf(query), [query]);
  const { related, rest } = useMemo(() => {
    const of = kind ? matched.filter((g) => g.kind === kind) : matched;
    const parts = searching ? { related: [], rest: of } : withSiblings(forNote(of, basis)), order = new Map(rows.map((g, i) => [g.key, i]));
    return { related: groupRows(parts.related, order), rest: groupRows(parts.rest, order) };
  }, [rows, matched, kind, searching, basis]);
  const used = useMemo(() => usedIn(text), [text]);
  const sum = (list: readonly GatherGroup[]) => list.reduce((n, g) => n + g.rows.length, 0);
  const shownRest = firstGroups(rest, Math.max(0, most - sum(related)));
  const shown = [...related, ...shownRest].flatMap((g) => g.rows);
  const at = Math.max(0, shown.findIndex((g) => g.key === stop));

  const mains = () => [...(list.current?.querySelectorAll<HTMLElement>(".mini-lr-main") ?? [])];
  const onKey = (e: KeyboardEvent) => {
    if (e.isComposing || e.altKey || e.ctrlKey || e.metaKey) return;
    const all = mains(), i = all.indexOf(document.activeElement as HTMLElement), input = field.current?.querySelector("input");
    const inField = !!input && document.activeElement === input;
    if (!all.length || (i < 0 && !inField)) return;
    // From the search, Down or Enter goes to the first row: what Enter adds next is then in plain sight.
    const to = e.key === "ArrowDown" ? Math.min(all.length - 1, i + 1) : e.key === "ArrowUp" && !inField ? i - 1 : e.key === "Enter" && inField ? 0
      : e.key === "Home" && !inField ? 0 : e.key === "End" && !inField ? all.length - 1 : null;
    if (to === null) return;
    e.preventDefault();
    if (to < 0) input?.focus(); else all[to]?.focus();
  };

  // What is ticked stays ticked while the search changes, and only what is still there and not in the note counts.
  const picked = rows.filter((g) => ticked.has(g.key) && !used(g));
  const tick = (list: readonly Gathered[], on: boolean) => setTicked((was) => { const next = new Set(was); for (const g of list) if (on) next.add(g.key); else next.delete(g.key); return next; });
  const inOrder = () => groupRows(picked, new Map(rows.map((g, i) => [g.key, i]))).flatMap((g) => g.rows);
  const addTicked = async () => {
    const order = inOrder();
    const back = mains()[at];
    if (await onAdd(order, whole)) { setTicked(new Set()); back?.focus({ preventScroll: true }); }
  };
  const box = (list: readonly Gathered[], label: string, stopHere: boolean) => {
    const free = list.filter((g) => !used(g)), on = free.filter((g) => ticked.has(g.key)).length, all = free.length > 0 && on === free.length;
    return (
      // biome-ignore lint/a11y/useSemanticElements: the box of a page is half ticked while some of its quotes are, and both are drawn as the note list's
      <button type="button" role="checkbox" class="gather-box" aria-checked={all ? true : on ? "mixed" : false} aria-label={label} disabled={!free.length} tabIndex={stopHere ? 0 : -1} onClick={() => tick(free, !all)}>
        <i class="pick-tick" aria-hidden="true" data-on={on ? "" : undefined}>{all ? <Icon name="check" size={11} /> : on ? <b /> : null}</i>
      </button>
    );
  };

  const row = (g: Gathered, inGroup: boolean) => {
    const i = shown.indexOf(g), here = used(g), { words, line } = shownFor(g, terms), name = words || g.title, where = inGroup ? whereInGroup(g) : whereOf(g);
    return (
      <li key={g.key} class={inGroup ? "gather-in" : undefined}>
        {inGroup && (g.words ? box([g], `Choose: ${name.slice(0, 80)}`, i === at) : <span class="gather-box" />)}
        <ListRow wrap class="gather-row" lead={inGroup ? undefined : <Icon name={g.kind === "app" ? kitIcon(g.icon) : ICON[g.kind]} size={14} />}
          title={<><span class={words ? "gather-words" : "gather-words plain"} data-found={searching ? "" : undefined}><Highlight text={name} query={query} /></span>
            {line && <span class="gather-line"><Highlight text={line} query={query} /></span>}</>}
          sub={(here || where || g.kind === "app") && <span class="gather-where">{here && <span class="gather-here"><Icon name="check" size={11} /> In this note</span>}{where && <span class="gather-from"><Highlight text={where} query={query} /></span>}{g.kind === "app" && <span role="img" aria-label="Only you can see this" title="Only you can see this" class="gather-lock"><Icon name="lock" size={11} /></span>}</span>}
          tip={here ? "Show it in the note" : "Add to the note"} tabIndex={i === at ? 0 : -1} aria-keyshortcuts="Shift+Enter"
          draggable={!here} onDragStart={(e) => { e.dataTransfer?.setData("text/plain", `\n\n${blockOf(g, shared)}\n\n`); if (e.dataTransfer) e.dataTransfer.effectAllowed = "copy"; }}
          onFocus={() => setStop(g.key)}
          onKeyDown={(e) => { if (e.key === "Enter" && e.shiftKey) { e.preventDefault(); e.stopPropagation(); onOpen(g); } }}
          onClick={() => void onAdd([g], whole)}
          actions={<button type="button" class="ib mini-ib" tabIndex={i === at ? 0 : -1} aria-label={`Open: ${name.slice(0, 80)}`} title="Open where it is kept (Shift+Enter)" onClick={() => onOpen(g)}><Icon name="popout" size={14} /></button>} />
      </li>
    );
  };
  const group = (g: GatherGroup) => {
    if (g.rows.length === 1) return g.rows.map((r) => row(r, false));
    const quotes = g.rows.filter((r) => r.words);
    return [
      <li key={g.key} class="gather-group">
        <div class="gather-in gather-head-row">
          {quotes.length > 1 ? box(quotes, `Choose all from ${g.title || g.site}`, g.rows.some((r) => shown.indexOf(r) === at)) : <span class="gather-box" />}
          <span class="gather-name"><strong><Highlight text={g.title || g.site} query={query} /></strong>{g.site && g.title && <span><Highlight text={g.site} query={query} /></span>}</span>
        </div>
        <ul aria-label={g.title || g.site}>{g.rows.map((r) => row(r, true))}</ul>
      </li>,
    ];
  };
  const waiting = !ready || (loading && !shown.length);
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the arrow keys of the search and the rows in it, each of which is a control
    <div class="gather-body" ref={list} onKeyDown={onKey}>
      <div ref={field} class="gather-search"><Field ariaLabel="Search your sources" placeholder="Search what you kept" icon="search" type="search" value={query} onInput={(q) => { setQuery(q); setMost(PAGE); }} /></div>
      {kinds.length > 0 && !waiting && (
        <ChipGroup label="Show" class="gather-kinds">
          <Chip size="sm" pressed={kind === null} onClick={() => setChosen(null)}>All</Chip>
          {kinds.map((k) => <Chip key={k.kind} size="sm" pressed={kind === k.kind} onClick={() => setChosen(k.kind)}>{k.label}</Chip>)}
        </ChipGroup>
      )}
      {shared && <p class="gather-note">Everyone who can open this note sees what you add.</p>}
      <div class="gather-rows" aria-busy={waiting ? "true" : undefined}>
        {waiting ? <div class="gather-skel">{[0, 1, 2, 3].map((i) => <div key={i}><Skeleton width="92%" /><Skeleton width="48%" height={10} /></div>)}</div>
          : !shown.length ? (searching
            ? <EmptyPanel size="compact" icon="search" title="Nothing matches that" body="Try other words from it, or the name of the page." announce />
            : <EmptyPanel size="compact" icon="bookmark" title="Nothing kept yet" body="Bookmarks, saved articles, highlights and PDF excerpts you keep show here, ready to add to a note." />)
          : <>
              {related.length > 0 && <h3 class="gather-cap" id="gather-related">Goes with this note</h3>}
              {related.length > 0 && <ul aria-labelledby="gather-related">{related.flatMap(group)}</ul>}
              {related.length > 0 && shownRest.length > 0 && <h3 class="gather-cap" id="gather-newest">Newest</h3>}
              {shownRest.length > 0 && <ul aria-label={searching ? "Results" : "Newest"}>{shownRest.flatMap(group)}</ul>}
              {rest.length > shownRest.length && <Button size="sm" kind="ghost" onClick={(e) => { onToNew(e, ".gather-rows", ".mini-lr-main"); setMost(most + PAGE); }}>Show more</Button>}
            </>}
        {trouble && !waiting && <p class="gather-note">{trouble.words}. {trouble.retry && <Button size="sm" kind="ghost" onClick={retry}>Try again</Button>}</p>}
      </div>
      {picked.length > 0 && (
        <div class="gather-chosen">
          <span role="status">{picked.length} chosen</span>
          <Button size="sm" kind="ghost" onClick={() => { mains()[at]?.focus({ preventScroll: true }); /* The bar goes with it. */ setTicked(new Set()); }}>Clear</Button>
          <Button size="sm" title="Opens the Agent with these sources. Nothing is sent until you ask." onClick={() => void onAsk(inOrder(), whole)}>Ask about these</Button>
          <Button size="sm" kind="primary" onClick={() => void addTicked()}>Add to note</Button>
        </div>
      )}
    </div>
  );
}
