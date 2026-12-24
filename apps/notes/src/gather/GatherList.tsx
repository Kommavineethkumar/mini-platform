// The list of "Your sources" (gather/): a search, a choice of kind when there is more than one, and a row for each thing with
// its words and where they are from. A press or Enter adds the row to the note and the keyboard stays on it, so several can be
// added in a row; Shift+Enter or the small button opens it where it is kept. The same list stands beside the text and in a sheet.
import type { RefObject } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Chip, ChipGroup, EmptyPanel, Field, Icon, ListRow, Skeleton } from "@mini/kit";
import type { NoteView } from "../core";
import { kitIcon } from "../shelf/model";
import { blockOf, saidWords } from "./edit";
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
  /** Add the row to the note (or show it there when it holds it already). */
  onAdd: (g: Gathered, whole: (g: Gathered) => Promise<Gathered>) => void;
  onOpen: (g: Gathered) => void;
  field: RefObject<HTMLDivElement>;
}

export function GatherList({ notes, openId, basis, text, shared, onAdd, onOpen, field }: GatherListProps) {
  const [query, setQuery] = useState("");
  const [chosen, setChosen] = useState<GatherKind | null>(null);
  const [most, setMost] = useState(PAGE);
  const [stop, setStop] = useState("");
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
  const { related, rest } = useMemo(() => {
    const of = kind ? matched.filter((g) => g.kind === kind) : matched;
    return searching ? { related: [], rest: of } : forNote(of, basis);
  }, [matched, kind, searching, basis]);
  const used = useMemo(() => usedIn(text), [text]);
  const shownRest = rest.slice(0, Math.max(0, most - related.length));
  const shown = [...related, ...shownRest];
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

  const row = (g: Gathered, i: number) => {
    const here = used(g), words = saidWords(g), name = words || g.title, where = whereOf(g);
    return (
      <li key={g.key}>
        <ListRow wrap class="gather-row" lead={<Icon name={g.kind === "app" ? kitIcon(g.icon) : ICON[g.kind]} size={14} />}
          title={<span class={words ? "gather-words" : "gather-words plain"}>{name}</span>}
          sub={<span class="gather-where">{here && <span class="gather-here"><Icon name="check" size={11} /> In this note</span>}{where && <span class="gather-from">{where}</span>}{g.kind === "app" && <span role="img" aria-label="Only you can see this" title="Only you can see this" class="gather-lock"><Icon name="lock" size={11} /></span>}</span>}
          tip={here ? "Show it in the note" : "Add to the note"} tabIndex={i === at ? 0 : -1} aria-keyshortcuts="Shift+Enter"
          draggable={!here} onDragStart={(e) => { e.dataTransfer?.setData("text/plain", `\n\n${blockOf(g, shared)}\n\n`); if (e.dataTransfer) e.dataTransfer.effectAllowed = "copy"; }}
          onFocus={() => setStop(g.key)}
          onKeyDown={(e) => { if (e.key === "Enter" && e.shiftKey) { e.preventDefault(); e.stopPropagation(); onOpen(g); } }}
          onClick={() => onAdd(g, whole)}
          actions={<button type="button" class="ib mini-ib" tabIndex={i === at ? 0 : -1} aria-label={`Open: ${name.slice(0, 80)}`} title="Open where it is kept (Shift+Enter)" onClick={() => onOpen(g)}><Icon name="popout" size={14} /></button>} />
      </li>
    );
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
            : <EmptyPanel size="compact" icon="bookmark" title="Nothing kept yet" body="Bookmarks, highlights and PDF excerpts you keep show here, ready to add to a note." />)
          : <>
              {related.length > 0 && <h3 class="gather-cap" id="gather-related">Goes with this note</h3>}
              {related.length > 0 && <ul aria-labelledby="gather-related">{related.map((g, i) => row(g, i))}</ul>}
              {related.length > 0 && shownRest.length > 0 && <h3 class="gather-cap" id="gather-newest">Newest</h3>}
              {shownRest.length > 0 && <ul aria-label={searching ? "Results" : "Newest"}>{shownRest.map((g, i) => row(g, related.length + i))}</ul>}
              {rest.length > shownRest.length && <Button size="sm" kind="ghost" onClick={() => setMost(most + PAGE)}>Show more</Button>}
            </>}
        {trouble && !waiting && <p class="gather-note">{trouble.words}. {trouble.retry && <Button size="sm" kind="ghost" onClick={retry}>Try again</Button>}</p>}
      </div>
    </div>
  );
}
