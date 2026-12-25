// Find in all PDFs on the start screen: one field for a PDF's name and for the words inside every PDF of the folder, and one list of
// what was found, each PDF with up to three passages. Down goes from the field through the list, Enter opens, Escape goes back.
import { useLayoutEffect, useRef } from "preact/hooks";
import { Button, Field, Icon, IconButton, Spinner, useDelayed } from "@mini/kit";
import { onRowKey } from "../labs/PanelShell";
import { folderLabel } from "../openPdfs";
import { basename } from "../policy";
import { marksIn, type Passage, type Term } from "./match";
import type { FoundDoc, Progress, Unread } from "./run";
import { nameOf, rowKey, type FindAllApi } from "./useFindAll";
import "./findall.css";

/** Words with what was looked for marked in them. Text nodes only: the words are a stranger's. */
function Marked({ text, marks }: { text: string; marks: readonly (readonly [number, number])[] }) {
  let at = 0;
  return <>{marks.map(([a, b]) => { const before = text.slice(at, a); at = b; return <>{before}<mark>{text.slice(a, b)}</mark></>; })}{text.slice(at)}</>;
}

const pdfs = (n: number) => `${n} ${n === 1 ? "PDF" : "PDFs"}`;
const WHY: Record<Unread, string> = { none: "A scan, with no text to look in", locked: "Locked with a password", bad: "Could not be opened. It may be damaged." };
/** How the search went, for the line under the list and for a screen reader. */
export function wentLine(p: Progress): string {
  const n = p.total - p.unread.length;
  if (!p.total) return "There is no PDF in your workspace folder yet.";
  return `Looked in ${p.unread.length ? `${n} of ${pdfs(p.total)}` : p.total === 1 ? "1 PDF" : `all ${pdfs(p.total)}`}.${p.part ? ` ${p.part === 1 ? "One is" : `${p.part} are`} very long, so only the first pages were looked in.` : ""}${p.cut ? " Your folder is very large, so not every PDF is listed." : ""}`;
}

export function FindAll({ find, onPick }: { find: FindAllApi; /** Choose a PDF from this computer, for when the folder has none. */ onPick?: () => void }) {
  const root = useRef<HTMLDivElement>(null), slow = useDelayed(find.looking);
  const { progress: p } = find, shown = p?.found.slice(0, find.rows) ?? [];
  const field = () => root.current?.querySelector("input");
  const rows = () => [...root.current?.querySelectorAll<HTMLElement>("[data-row]") ?? []];
  // Back from a passage: on the row it was opened from, unless the keyboard is somewhere else by now (the page around the list is not).
  useLayoutEffect(() => {
    const row = find.last && rows().find((r) => r.dataset.row === find.last), on = root.current?.ownerDocument.activeElement;
    if (row && (!on || on.contains(row))) { row.focus({ preventScroll: true }); row.scrollIntoView?.({ block: "center" }); }
  }, []);
  /** Enter in the field: the PDF of that name, else the first passage. */
  const best = () => { const [first] = shown; if (first && find.current) find.open(first, first.named ? undefined : first.passages[0]); };
  const said = p?.done ? `${p.found.length ? `Found in ${pdfs(p.found.length)}.` : "Nothing found."} ${wentLine(p)}` : "";
  return (
    // biome-ignore lint/a11y/useSemanticElements: the <search> element is not known to the engines Mini still runs in
    <div class="find-all" ref={root} role="search" onKeyDown={(e) => {
      if (e.isComposing || e.keyCode === 229 || e.altKey || e.ctrlKey || e.metaKey) return;
      const all = rows(), inField = e.target === field(), at = all.indexOf(e.target as HTMLElement);
      if (e.key === "Escape" && find.asking) { e.preventDefault(); e.stopPropagation(); if (inField) find.type(""); else field()?.focus(); }
      else if (e.key === "ArrowDown" && inField && all[0]) { e.preventDefault(); all[0].focus(); }
      else if (e.key === "ArrowUp" && at === 0) { e.preventDefault(); e.stopPropagation(); field()?.focus(); }
    }}>
      <Field icon="search" value={find.typed} onInput={find.type} placeholder="Find a PDF, or words inside your PDFs" ariaLabel="Find a PDF by its name, or words inside your PDFs"
        onEnter={best}
        trailing={find.typed ? <IconButton icon="x" size={13} label="Clear search" onClick={() => { find.type(""); field()?.focus(); }} /> : undefined} />
      <p class="sr" role="status">{said}</p>
      {find.failed && <div class="find-all-none"><p role="alert">{find.failed}</p><Button size="sm" onClick={find.again}>Try again</Button></div>}
      {find.asking && p && shown.length > 0 && (
        // biome-ignore lint/a11y/noRedundantRoles: a list without bullets loses its role in Safari
        <ul role="list" class="find-all-list" aria-label="PDFs found" onKeyDown={onRowKey}>
          {shown.map((d) => <Doc key={d.path} doc={d} find={find} terms={find.terms} />)}
        </ul>
      )}
      {find.asking && p?.done && !p.found.length && p.total > 0 && <div class="find-all-none"><p>No PDF has these words.</p><p>Every word has to be on the same page. Try fewer words, or only the start of one.</p></div>}
      {find.asking && p && p.found.length > find.rows && <Button onClick={find.more}>Show more</Button>}
      {find.asking && !find.failed && <Went p={p} looking={find.looking} slow={slow} open={(path) => find.open({ path, title: "", named: true, passages: [], pages: 0 })} />}
      {find.asking && p?.done && !p.total && onPick && <Button kind="primary" icon="folder" onClick={onPick} style={{ alignSelf: "flex-start" }}>Open a PDF…</Button>}
    </div>
  );
}

function Doc({ doc, find, terms }: { doc: FoundDoc; find: FindAllApi; terms: readonly Term[] }) {
  const name = nameOf(doc), file = basename(doc.path), on = doc.pages > doc.passages.length ? `on ${doc.pages} pages` : "";
  const facts = [name === file.replace(/\.pdf$/i, "") ? "" : file, doc.path.includes("/") ? folderLabel(doc.path) : "", on].filter(Boolean).join(" · ");
  return (
    <li class="find-all-doc">
      <button type="button" class="find-all-name" data-row={rowKey(doc.path)} title={doc.path} onClick={() => find.open(doc)}>
        <span class="doc-badge" aria-hidden="true"><Icon name="doc" size={15} /></span>
        <span class="rbody"><span class="find-all-title" dir="auto"><Marked text={name} marks={doc.named ? marksIn(name, terms) : []} /></span>{facts && <span class="find-all-facts">{facts}</span>}</span>
      </button>
      {doc.passages.length > 0 && (
        // biome-ignore lint/a11y/noRedundantRoles: a list without bullets loses its role in Safari
        <ul role="list" aria-label={`Passages in ${name}`}>
          {doc.passages.map((at) => <PassageRow key={at.page} doc={doc} at={at} find={find} />)}
        </ul>
      )}
    </li>
  );
}

function PassageRow({ doc, at, find }: { doc: FoundDoc; at: Passage; find: FindAllApi }) {
  return (
    <li class="find-all-passage">
      <button type="button" data-row={rowKey(doc.path, at.page)} onClick={() => find.open(doc, at)}>
        <span class="find-all-page">Page {at.page}</span>
        <span class="find-all-words" dir="auto">{at.before && "…"}<Marked text={at.text} marks={at.marks} />{at.after && "…"}</span>
      </button>
      <span class="find-all-act"><IconButton icon="note" size={14} label={`Save this passage from page ${at.page} to Notes`} title="Save to Notes" onClick={() => void find.toNotes(doc, at)} /></span>
    </li>
  );
}

/** How far the search is, or how it went, and the PDFs it could not look in. */
function Went({ p, looking, slow, open }: { p: Progress | null; looking: boolean; slow: boolean; open: (path: string) => void }) {
  if (looking || !p?.done) return slow ? <p class="find-all-went"><Spinner size={12} label="" />{p ? `Looking in your PDFs: ${p.looked} of ${p.total}` : "Looking in your folder…"}</p> : null;
  return <>
    <p class="find-all-went">{wentLine(p)}</p>
    {p.unread.length > 0 && (
      <details class="more-opts find-all-unread">
        <summary>{pdfs(p.unread.length)} could not be looked in</summary>
        <ul>{p.unread.map((u) => <li key={u.path}><button type="button" class="find-all-name" title={u.path} onClick={() => open(u.path)}><span class="rbody"><span class="find-all-title">{basename(u.path)}</span><span class="find-all-facts">{WHY[u.why]}</span></span></button></li>)}</ul>
      </details>
    )}
  </>;
}
