// The list of "Find support for this" (support/): the words looked for, to change, and the passages that say them, the closest first,
// each with its matching words marked, where it is from, and "Add under the sentence". A press or Enter on a passage opens it at its
// place. Nothing here says that a passage backs the sentence: that is for the person to judge, and the panel says so.
import type { RefObject } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { wordsToFind } from "@mini/sdk/passages";
import { mini } from "@mini/sdk";
import { Button, Chip, ChipGroup, EmptyPanel, Field, Icon, ListRow, Skeleton } from "@mini/kit";
import type { NoteView } from "../core";
import "../gather/gather.css";
import { kindsOf, usedIn, whereOf, type Gathered, type GatherKind } from "../gather/model";
import { onToNew } from "../keepFocus";
import type { Support } from "./model";
import { useSupport } from "./useSupport";
import "./support.css";

/** Rows drawn before "Show more". */
const PAGE = 20;
/** The apps answer one by one: the list waits this long, so it does not move under the pointer as it opens. */
const SETTLE_MS = 700;
const ICON: Record<GatherKind, string> = { web: "globe", pdf: "doc", notes: "note", app: "box" };

/** The passage as text, with the words that match marked. */
function Marked({ row: { text, marks, before, after } }: { row: Support }) {
  const parts: (string | { mark: string })[] = [];
  let at = 0;
  for (const [a, b] of marks) { parts.push(text.slice(at, a), { mark: text.slice(a, b) }); at = b; }
  return <>{before && "…"}{parts.map((p, i) => (typeof p === "string" ? p : <mark key={i}>{p.mark}</mark>))}{text.slice(at)}{after && "…"}</>;
}

export interface SupportListProps {
  notes: readonly NoteView[] | null; openId: string | null;
  sentence: string;
  /** The note as it is now, which says what is in it already. */
  text: string;
  shared: boolean;
  onAdd: (row: Support, whole: (g: Gathered) => Promise<Gathered>) => Promise<void>;
  onOpen: (row: Support) => void;
  field: RefObject<HTMLDivElement>;
}

export function SupportList({ notes, openId, sentence, text, shared, onAdd, onOpen, field }: SupportListProps) {
  const [words, setWords] = useState(() => wordsToFind(sentence));
  const [chosen, setChosen] = useState<GatherKind | null>(null);
  const [most, setMost] = useState(PAGE);
  const [stop, setStop] = useState("");
  const [ready, setReady] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const { rows, pdfs, loading, trouble, retry, whole } = useSupport({ notes, openId, words, sentence });
  useEffect(() => { const t = setTimeout(() => setReady(true), SETTLE_MS); return () => clearTimeout(t); }, []);
  const asked = useRef(false);
  if (loading) asked.current = true;
  useEffect(() => { if (asked.current && !loading) setReady(true); }, [loading]);

  const kinds = useMemo(() => kindsOf(rows.map((r) => r.g)), [rows]);
  const kind = kinds.some((k) => k.kind === chosen) ? chosen : null;
  const of = kind ? rows.filter((r) => r.g.kind === kind) : rows, shown = of.slice(0, most);
  const used = useMemo(() => usedIn(text), [text]);
  const at = Math.max(0, shown.findIndex((r) => r.g.key === stop));

  const onKey = (e: KeyboardEvent) => {
    if (e.isComposing || e.altKey || e.ctrlKey || e.metaKey) return;
    const all = [...(list.current?.querySelectorAll<HTMLElement>(".support-row .mini-lr") ?? [])], input = field.current?.querySelector("input");
    const inField = !!input && document.activeElement === input, i = all.indexOf(document.activeElement as HTMLElement);
    if (!all.length || (i < 0 && !inField)) return;
    // From the words, Down or Enter goes to the first passage: what Enter opens next is then in plain sight.
    const to = e.key === "ArrowDown" ? Math.min(all.length - 1, i + 1) : e.key === "ArrowUp" && !inField ? i - 1 : e.key === "Enter" && inField ? 0
      : e.key === "Home" && !inField ? 0 : e.key === "End" && !inField ? all.length - 1 : null;
    if (to === null) return;
    e.preventDefault();
    if (to < 0) input?.focus(); else all[to]?.focus();
  };

  const waiting = !!words.trim() && (!ready || (loading && !shown.length));
  // Which PDFs were looked in is said with every answer: one the Reader never opened is not found here.
  const looked = pdfs === null || waiting || !words.trim() ? null : loading && pdfs > 0 ? "Still looking in your PDFs…" : pdfs === 0 ? "None of your PDFs was looked in yet. Search once with Find in all PDFs in Reader, and they are found here too."
    : `Looked in the ${pdfs === 1 ? "one PDF" : `${pdfs} PDFs`} that Reader has read. Find in all PDFs there reads the rest.`;
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the arrow keys of the search and the rows in it, each of which is a control
    <div class="gather-body support" ref={list} onKeyDown={onKey}>
      <blockquote class="support-of"><span class="sr-only">Your sentence: </span>{sentence}</blockquote>
      <div ref={field} class="gather-search"><Field ariaLabel="Words to look for" placeholder="Words to look for" icon="search" type="search" value={words} onInput={(w) => { setWords(w); setMost(PAGE); }} /></div>
      {kinds.length > 0 && !waiting && (
        <ChipGroup label="Show" class="gather-kinds">
          <Chip size="sm" pressed={kind === null} onClick={() => setChosen(null)}>All</Chip>
          {kinds.map((k) => <Chip key={k.kind} size="sm" pressed={kind === k.kind} onClick={() => setChosen(k.kind)}>{k.label}</Chip>)}
        </ChipGroup>
      )}
      <div class="gather-rows" aria-busy={waiting ? "true" : undefined}>
        {waiting ? <div class="gather-skel">{[0, 1, 2].map((i) => <div key={i}><Skeleton width="92%" /><Skeleton width="84%" /><Skeleton width="48%" height={10} /></div>)}</div>
          : !words.trim() ? <EmptyPanel size="compact" icon="search" title="Type the words to look for" />
          : !shown.length ? <EmptyPanel size="compact" icon="search" title="Nothing close was found" body="Try fewer words, or other words for the same thing." announce />
          : <>
              <p class="gather-note">These share its words. Whether they back it or speak against it is yours to judge.{shared ? " Everyone who can open this note sees what you add." : ""}</p>
              <ul aria-label="Passages, the closest first">
                {shown.map((r, i) => {
                  const here = used(r.g), where = whereOf(r.g), name = r.text.slice(0, 80);
                  return (
                    <li key={r.g.key} class="support-row">
                      <ListRow wrap class="gather-row" lead={<Icon name={ICON[r.g.kind]} size={14} />} title={<span class="support-words"><Marked row={r} /></span>}
                        sub={<span class="gather-where"><span class="gather-from">{where}</span></span>} tip="Open where it is" tabIndex={i === at ? 0 : -1}
                        onFocus={() => setStop(r.g.key)} onClick={() => onOpen(r)} />
                      <div class="support-act">{here ? <span class="gather-here"><Icon name="check" size={11} /> In this note</span>
                        : <Button size="sm" kind="ghost" icon="plus" label={`Add under the sentence: ${name}`} onClick={() => void onAdd(r, whole)}>Add under the sentence</Button>}</div>
                    </li>
                  );
                })}
              </ul>
              {of.length > shown.length && <Button size="sm" kind="ghost" onClick={(e) => { onToNew(e, ".gather-rows", ".support-row .mini-lr"); setMost(most + PAGE); }}>Show more</Button>}
            </>}
        {trouble && !waiting && <p class="gather-note">{trouble.words}. {trouble.retry && <Button size="sm" kind="ghost" onClick={retry}>Try again</Button>}</p>}
        {looked && <p class="gather-note support-looked">{looked} {!(loading && pdfs) && <Button size="sm" kind="ghost" onClick={() => mini.ui.openView({ app: "dev.mini.reader", view: "main" })}>Open Reader</Button>}</p>}
      </div>
    </div>
  );
}
