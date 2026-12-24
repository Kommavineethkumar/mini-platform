// "Sources in this note", from the note's More menu: a side sheet with every page and PDF the note quotes, once each, and the
// quotes taken from it. It opens a source, or all of them (openAll.ts), keeps copies of the pages (useCopies.ts), goes to a quote in the note, writes a source list at the note's end the way typing
// does, and copies that list. Its References side does the same with a reference list in the style the person uses
// (references.ts), for which the Reader is asked what it knows of the note's PDFs. Nothing else is read but the note's own text
// and, from Articles, which of its pages have a copy.
import type { ComponentChildren } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { SourceRef } from "@mini/sdk";
import { START_TABLE } from "@mini/sdk/readingTable";
import { formatReferences } from "@mini/sdk/cite";
import { Button, ListRow, Portal, Segmented, Sheet, useMakesRoom } from "@mini/kit";
import { MAX_TEXT, titleOf } from "../core";
import type { Edit } from "../insert/rules";
import { applyEdit } from "../insert/textEdit";
import { lineStart, showSpot } from "../placeView";
import { focusMore } from "../ui/EditorMenus";
import type { Ref, Sel } from "../ui/types";
import { CopyLine, QuoteFound, SourceTools, useOpenAll, usePick } from "./SourceTools";
import { detailOf, hasList, listEdit, listMarkdown, listSources, offersPanel, type ListedSource } from "./list";
import { listBooks, type ListedBook } from "./books";
import { booksOf, citesOf, type Quote } from "./parse";
import { ReferencesList } from "./ReferencesList";
import { hasReferences, referenceLines, referencesEdit } from "./references";
import { useCopies } from "./useCopies";
import { useReferences } from "./useReferences";
import "./sources.css";

/** Quotes shown under a source before "Show all". */
const QUOTES = 4;

/** The rest of a source's quotes come in under the first few, and the sources below make room. */
function Quotes({ label, all, children }: { label: string; all: boolean; children: ComponentChildren }) {
  const list = useRef<HTMLUListElement>(null);
  useMakesRoom(list, all ? "all" : "", `:scope > :nth-child(n + ${QUOTES + 1})`);
  return <ul ref={list} class="sources-quotes" aria-label={label}>{children}</ul>;
}

export interface SourcesPanelProps {
  sel: Sel;
  /** The note's text, and the copy of it the preview draws (a moment behind while typing). */
  draft: string; text: string;
  taRef: Ref<HTMLTextAreaElement | null>; previewRef: Ref<HTMLElement | null>;
  composition: Ref<HTMLTextAreaElement | null>;
  /** The text is not the person's to change now: the sources can still be opened and copied. */
  fixed: boolean;
  /** Other people can open this note. */
  shared?: boolean;
  /** An earlier version is drawn in place of the note. */
  previewing: boolean;
  onInput: (text: string) => void;
  onOpen: (source: SourceRef) => void;
  /** Ask the Agent about exactly these (askset/ask.ts). Answers whether it opened. */
  onAsk?: (sources: readonly ListedSource[]) => Promise<boolean>;
  /** Start a reading table with them as its rows (readtable/; labs). Answers whether it opened. */
  onTable?: (sources: readonly ListedSource[]) => boolean;
}

export function useSourcesPanel({ sel, draft, text, taRef, previewRef, composition, fixed, shared = false, previewing, onInput, onOpen, onAsk, onTable }: SourcesPanelProps): { start?: () => void; sheet: ComponentChildren } {
  const key = sel.kind === "note" ? sel.id : sel.kind;
  const [open, setOpen] = useState<string | null>(null);
  const offered = useMemo(() => { const cites = citesOf(text); return offersPanel(cites) || cites.length + booksOf(text).length >= 2; }, [text]) && (sel.kind === "note" || sel.kind === "new") && !previewing;
  // A new note gets its id on its first save: the sheet over it stays.
  const was = useRef(key);
  useEffect(() => {
    if (was.current === "new" && sel.kind === "note" && open === "new") setOpen(key);
    was.current = key;
  }, [key, sel.kind, open]);
  const shown = open !== null && (open === key || (open === "new" && was.current === "new"));

  /** The text becomes what `edit` makes it, through the text box where there is one, so its own Undo has the step too. */
  const write = (edit: Edit): { before: string; after: string } | null => {
    if (fixed || composition.current) return null;
    const ta = taRef.current, before = ta?.value ?? draft;
    const after = before.slice(0, edit.from) + edit.insert + before.slice(edit.to);
    if (after.length > MAX_TEXT) return null;
    if (!ta) { onInput(after); return { before, after }; }
    const at = [ta.selectionStart, ta.selectionEnd] as const, top = ta.scrollTop, back = document.activeElement as HTMLElement | null;
    applyEdit(ta, edit);
    ta.setSelectionRange(Math.min(at[0], ta.value.length), Math.min(at[1], ta.value.length));
    ta.scrollTop = top;
    if (back?.isConnected && back !== ta) back.focus({ preventScroll: true });
    return { before, after: ta.value };
  };
  const goTo = (q: Quote) => {
    setOpen(null);
    // The sheet gives the keyboard back as it closes; the note takes it after that.
    setTimeout(() => {
      const now = taRef.current?.value ?? draft, at = lineStart(now, q.from), last = lineStart(now, q.to), end = now.indexOf("\n", last);
      showSpot(now, at, end < 0 ? now.length : end, taRef.current, previewRef.current);
    }, 0);
  };
  return {
    start: offered ? () => setOpen(key) : undefined,
    sheet: shown && (
      <Portal>
        <SourcesSheet text={draft} shared={shared} now={() => taRef.current?.value ?? draft} write={fixed ? undefined : write} goTo={goTo} onOpen={onOpen} onAsk={onAsk && ((list) => void onAsk(list).then((ok) => { if (ok) setOpen(null); }))} onTable={onTable && ((list) => { if (onTable(list)) setOpen(null); })}
          onClose={() => { setOpen(null); setTimeout(focusMore, 0); }} />
      </Portal>
    ),
  };
}

function SourcesSheet({ text, shared, now, write, goTo, onOpen, onAsk, onTable, onClose }: {
  text: string; shared: boolean; now: () => string;
  /** Make an edit of the note; answers what it was and became, or null when it was not made. Absent where the note is view only. */
  write?: (edit: Edit) => { before: string; after: string } | null;
  goTo: (q: Quote) => void; onOpen: (source: SourceRef) => void; onAsk?: (sources: readonly ListedSource[]) => void; onTable?: (sources: readonly ListedSource[]) => void; onClose: () => void;
}) {
  const sources = useMemo(() => listSources(citesOf(text)), [text]), books = useMemo(() => listBooks(booksOf(text)), [text]), total = sources.length + books.length;
  const [all, setAll] = useState<ReadonlySet<string>>(new Set());
  const copies = useCopies(sources), [did, setDid] = useState("");
  const [said, setSaid] = useState("");
  const [made, setMade] = useState<{ before: string; after: string } | null>(null);
  const [side, setSide] = useState<"sources" | "references">("sources");
  const refs = useReferences(sources, side === "references", books), citing = side === "references";
  const listed = useMemo(() => (citing ? hasReferences(text, refs.works, refs.wrote) : hasList(text)), [text, citing, refs.works, refs.wrote]);
  const current = citing ? !referencesEdit(text, refs.works, refs.style, refs.wrote) : listed && !listEdit(text, sources, books);
  // The offer to take it back stands while the note is as the list left it.
  const openAll = useOpenAll({ name: titleOf(text), onOpen, say: setDid }), pick = usePick(sources, (list) => void openAll.open(list));
  const undo = made && write && text === made.after ? made : null;

  const add = () => {
    const at = now(), edit = listEdit(at, listSources(citesOf(at)), listBooks(booksOf(at)));
    if (!edit || !write) return;
    const had = hasList(at), done = write(edit);
    setMade(done);
    setSaid(done ? (had ? "The source list is up to date." : "Added at the end of the note.") : "The list was not added. Finish typing, or shorten the note, then try again.");
  };
  const [adding, setAdding] = useState(false);
  const addReferences = async () => {
    if (!write || adding) return;
    setAdding(true);
    const works = await refs.settled(listSources(citesOf(now())), listBooks(booksOf(now())));
    setAdding(false);
    // The note as it is now: it may have changed while the Reader was asked.
    const at = now(), edit = referencesEdit(at, works, refs.style, refs.wrote), had = hasReferences(at, works, refs.wrote);
    if (!edit) { setSaid("The reference list is up to date."); return; }
    const done = write(edit);
    if (done) refs.keep(referenceLines(works, refs.style));
    setMade(done);
    setSaid(done ? (had ? "The reference list is up to date." : "Added at the end of the note.") : "The list was not added. Finish typing, or shorten the note, then try again.");
  };
  const takeBack = () => {
    if (!undo || !write) return;
    // Only what the list changed: the text before and after it is left alone.
    const { before, after } = undo;
    let from = 0, end = 0;
    const least = Math.min(before.length, after.length);
    while (from < least && before[from] === after[from]) from++;
    while (end < least - from && before[before.length - 1 - end] === after[after.length - 1 - end]) end++;
    const insert = before.slice(from, before.length - end);
    if (!write({ from, to: after.length - end, insert, selFrom: from, selTo: from })) return;
    setMade(null);
    setSaid("Taken back. The note is as it was.");
  };
  const copy = async () => {
    const list = citing ? formatReferences(refs.works, refs.style).join(refs.style === "bibtex" ? "\n\n" : "\n") : listMarkdown(sources, books);
    try {
      try { await navigator.clipboard.writeText(list); }
      catch { if (!copyByHand(list)) throw new Error("copy blocked"); }
      setSaid("Copied, ready to paste.");
    } catch { setSaid("Could not copy. Add the list to the note and copy it from there."); }
  };

  const quotesOf = (key: string, title: string, list: readonly Quote[], s?: ListedSource) => {
    const quotes = all.has(key) ? list : list.slice(0, QUOTES);
    return quotes.length > 0 && (
      <Quotes label={`Quotes from ${title}`} all={all.has(key)}>
        {quotes.map((quote, i) => (
          <li key={quote.from}><button type="button" class="sources-quote" title="Go to this quote in the note" onClick={() => goTo(quote)}><span>{quote.text}</span>{s && <QuoteFound s={s} i={i} copies={copies} />}</button></li>
        ))}
        {quotes.length < list.length && <li><Button size="sm" kind="ghost" onClick={() => setAll(new Set([...all, key]))}>{`Show all ${list.length} quotes`}</Button></li>}
      </Quotes>
    );
  };
  const row = (s: ListedSource) => (
    <li key={s.key}>
      <ListRow wrap icon={s.open.kind === "page" ? "globe" : "doc"} title={s.title} sub={detailOf(s)} trail={s.open.kind === "page" ? "Open" : "Open in Reader"} onClick={() => onOpen(s.open)} />
      <CopyLine s={s} copies={copies} onOpen={onOpen} say={setDid} />
      {quotesOf(s.key, s.title, s.quotes.map((q) => q.quote), s)}
    </li>
  );
  // A book cannot be opened from here, so its row is no button.
  const bookRow = (b: ListedBook) => (
    <li key={b.key}>
      <ListRow wrap icon="book" title={b.title} sub={[b.author, `${b.quotes.length} ${b.quotes.length === 1 ? "quote" : "quotes"}`].filter(Boolean).join(" · ")} />
      {quotesOf(b.key, b.title, b.quotes)}
    </li>
  );
  return (
    <Sheet title="Sources in this note" sub={`${total} ${total === 1 ? "source" : "sources"}`} width={440} scrim onClose={onClose} footer={(!citing && pick.foot) ||
      <>
        <span class="sources-said" role="status">{said}</span>
        {undo && <Button kind="ghost" onClick={takeBack}>Undo</Button>}
        <Button icon="copy" disabled={!total} onClick={() => void copy()}>{citing ? "Copy references" : "Copy sources"}</Button>
        {write && !current && total > 0 && (citing
          ? <Button kind="primary" disabled={adding} onClick={() => void addReferences()}>{listed ? "Update the reference list" : "Add a reference list"}</Button>
          : <Button kind="primary" onClick={add}>{listed ? "Update the source list" : "Add a source list at the end"}</Button>)}
      </>}>
      {total ? <>
        <div class="sources-sides"><Segmented label="Show" items={[{ value: "sources", label: "Sources" }, { value: "references", label: "References" }]} value={side} onChange={(v) => { setSide(v); setSaid(""); }} />
          {!citing && onAsk && sources.length > 0 && <Button size="sm" kind="ghost" icon="agent" title="Opens the Agent with these sources. Nothing is sent until you ask." onClick={() => onAsk(sources)}>Ask about these</Button>}
          {!citing && onTable && <Button size="sm" kind="ghost" icon="grid" onClick={() => onTable(sources)}>{START_TABLE}</Button>}
        </div>
        {citing ? <ReferencesList refs={refs} canAdd={!!write} /> : pick.body || <><SourceTools sources={sources} copies={copies} shared={shared} all={openAll} onOpen={onOpen} say={setDid} said={did} onPick={pick.start} /><ul class="sources-list">{sources.map(row)}{books.map(bookRow)}</ul></>}
      </> : <p class="muted">This note names no sources now.</p>}
    </Sheet>
  );
}

/** Copy without the clipboard API: where the page may not use it, a text box that is gone again at once still can. */
function copyByHand(text: string): boolean {
  const ta = document.createElement("textarea"), back = document.activeElement as HTMLElement | null;
  ta.value = text;
  Object.assign(ta.style, { position: "fixed", left: "-9999px", top: "0" });
  document.body.append(ta);
  ta.select();
  let ok = false;
  try { ok = document.execCommand("copy"); } catch { ok = false; }
  ta.remove();
  back?.focus({ preventScroll: true });
  return ok;
}
