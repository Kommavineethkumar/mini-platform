// What "Sources in this note" can do with all of its sources at once: open them, keep copies of the pages, and look for the quotes
// again; the list to pick from when there are many; and the line under each page that says whether there is a copy of it.
import { useState } from "preact/hooks";
import { mini, type SourceRef } from "@mini/sdk";
import { Button, Checkbox } from "@mini/kit";
import { ARTICLES, STOP_WORDS, checkWords, checkedAll, dayOf, foundAt, isWebPdf, keptWords, pageOf, phraseOf } from "./copies";
import type { ListedSource } from "./list";
import { ASK_ABOVE, MOST_PAGES, countWords, isPage, openPages, openedWords, pdfAt } from "./openAll";
import type { Copies } from "./useCopies";
import "./copies.css";

/** A kept copy opens in Articles, with the words of its first quote found and marked. */
function openCopy(id: string, words?: string): void {
  mini.ui.openView({ app: ARTICLES, view: "main", slot: "pane", params: { saved: id, ...(words ? { find: phraseOf(words) } : {}) } });
}
/** Reader gets a PDF of the web itself, and asks first (docs/design/cross-app-flow.md). */
const getPdf = (url: string) => mini.ui.openView({ app: "dev.mini.reader", view: "main", slot: "pane", params: { web: { url, at: Date.now() } } });

export interface SourceToolsProps { sources: readonly ListedSource[]; name: string; copies: Copies; /** Other people can open this note. */ shared: boolean; onOpen: (source: SourceRef) => void; say: (text: string) => void; onPick: () => void }

/** What the first press opened, for "Show in Browser" and the PDFs that wait their turn. */
export interface Opening { show: ListedSource | null; pdfs: readonly ListedSource[]; next: number }
export function useOpenAll({ name, onOpen, say }: Pick<SourceToolsProps, "name" | "onOpen" | "say">) {
  const [opening, setOpening] = useState<Opening | null>(null), [busy, setBusy] = useState(false);
  const nextPdf = (o: Opening) => { const s = o.pdfs[o.next]; if (s) onOpen(pdfAt(s)); setOpening({ ...o, next: o.next + 1 }); };
  return {
    opening, busy,
    open: async (list: readonly ListedSource[]) => {
      if (busy) return;
      const pages = list.filter(isPage), pdfs = list.filter((s) => !isPage(s));
      setBusy(true);
      const r = pages.length ? await openPages(name, pages) : null;
      setBusy(false);
      say([r && openedWords(r), pdfs.length > 1 && "Reader shows one PDF at a time."].filter(Boolean).join(" "));
      const o: Opening = { show: r && !("problem" in r) ? pages[0] ?? null : null, pdfs, next: 0 };
      // Reader can take the place of the note. With several PDFs and pages opened, what was opened is read first and the PDFs wait.
      if (pdfs.length && !(pages.length && pdfs.length > 1)) nextPdf(o); else setOpening(o);
    },
    next: () => { if (opening) nextPdf(opening); },
  };
}
export type OpenAll = ReturnType<typeof useOpenAll>;

export function SourceTools({ sources, copies: c, shared, onOpen, say, said, onPick, all }: Omit<SourceToolsProps, "name"> & { /** What the last press here came to. */ said: string; all: OpenAll }) {
  const { opening } = all, waiting = opening ? opening.pdfs.length - opening.next : 0, quoted = c.pages.some((s) => s.quotes.length);
  const keep = async () => { const r = await c.keep(c.left); if (r) say(r.stopped ? `Stopped. ${r.kept ? keptWords(r.kept, r.not) : "No copy was kept."}` : keptWords(r.kept, r.not)); };
  const check = async () => { const r = await c.check(); if (r) say(r.stopped ? "Stopped." : checkedAll(r.results)); };
  return (
    <div class="sources-tools">
      {sources.length > 1 && (waiting > 0 && opening
        ? <Button size="sm" title={opening.pdfs[opening.next]?.title} onClick={all.next}>{`Open PDF ${opening.next + 1} of ${opening.pdfs.length}`}</Button>
        : <Button size="sm" busy={all.busy} disabled={all.busy} title={sources.some(isPage) ? "Pages open in the background, in one tab group named after this note." : undefined}
            onClick={() => (sources.length > ASK_ABOVE ? onPick() : void all.open(sources))}>{`Open ${countWords(sources)}${sources.length > ASK_ABOVE ? "…" : ""}`}</Button>)}
      {opening?.show && <Button size="sm" kind="ghost" onClick={() => opening.show && onOpen(opening.show.open)}>Show in Browser</Button>}
      {c.working ? <>
        <span class="sources-working" role="status">{`${c.working.what === "keep" ? "Keeping" : "Checking"} ${c.working.done + 1} of ${c.working.of}`}</span>
        <Button size="sm" kind="ghost" onClick={c.stop}>Stop</Button>
      </> : c.here && <>
        {c.left.length > 0 && <Button size="sm" title="Saves the words of these pages on this device, in Articles, so you can check a quote after its page changes." onClick={() => void keep()}>{c.left.length < c.pages.length ? `Keep ${c.left.length} more ${c.left.length === 1 ? "copy" : "copies"}` : "Keep copies"}</Button>}
        {quoted && <Button size="sm" kind="ghost" title="Reads the pages again and looks for your quotes." onClick={() => void check()}>Check the quotes</Button>}
      </>}
      <p class="sources-result" role="status">{said}</p>
      {shared && c.here && c.pages.length > 0 && <p class="sources-yours">Copies are yours, on this device. Other people in this note do not get them.</p>}
    </div>
  );
}

/** Which ones to open, when there are more than a person is likely to want at once: the list, and its buttons for the panel's foot. */
export function usePick(sources: readonly ListedSource[], open: (list: ListedSource[]) => void) {
  const [on, setOn] = useState<ReadonlySet<string> | null>(null);
  const list = on ? sources.filter((s) => on.has(s.key)) : [], full = list.filter(isPage).length > MOST_PAGES, all = list.length === sources.length;
  return {
    start: () => setOn(new Set(sources.slice(0, ASK_ABOVE).map((s) => s.key))),
    body: on && (
      <section class="sources-pick" aria-label="Which ones to open">
        <p class="sources-pick-head">{`This note has ${countWords(sources)}. Which ones do you want to open?`}</p>
        <ul>
          {sources.map((s) => (
            <li key={s.key}><Checkbox size="sm" checked={on.has(s.key)} label={s.title} sub={s.where || (isPage(s) ? "" : "PDF")} onChange={(v) => { const next = new Set(on); if (v) next.add(s.key); else next.delete(s.key); setOn(next); }} /></li>
          ))}
        </ul>
      </section>
    ),
    foot: on && <>
      <span class="sources-said" role="status">{full ? `The Browser opens up to ${MOST_PAGES} pages at once.` : ""}</span>
      <Button kind="ghost" onClick={() => setOn(null)}>Back</Button>
      <Button kind="ghost" onClick={() => setOn(all ? new Set() : new Set(sources.map((s) => s.key)))}>{all ? "Clear all" : "Select all"}</Button>
      <Button kind="primary" disabled={!list.length || full} onClick={() => { setOn(null); open(list); }}>{list.length ? `Open ${countWords(list)}` : "Open"}</Button>
    </>,
  };
}

/** Under a page: its copy or why there is none, and what the last check found. */
export function CopyLine({ s, copies: c, onOpen, say }: { s: ListedSource; copies: Copies; onOpen: (source: SourceRef) => void; say: (text: string) => void }) {
  const page = pageOf(s);
  if (!page) return null;
  const stop = c.stops.get(s.key), copy = c.copies.get(s.key), checked = c.checked.get(s.key), busy = c.working?.key === s.key;
  if (isWebPdf(s, stop)) return <div class="sources-copy"><span>A PDF on the web.</span><Button size="sm" kind="ghost" title="Reader saves the PDF in this workspace. It asks first." onClick={() => getPdf(page.url)}>Get the PDF</Button></div>;
  if (!c.here) return null;
  const keep = async (newer: boolean) => { const r = await c.keep([s], newer); if (r && !r.stopped) say(keptWords(r.kept, r.not)); };
  const why = stop && STOP_WORDS[stop], day = copy && dayOf(copy.at), lost = copy?.missing ?? 0;
  return (
    <>
      <div class="sources-copy">
        {copy
          ? <Button size="sm" kind="ghost" title="Open the copy in Articles. You can remove it there." onClick={() => openCopy(copy.id, lost < s.quotes.length ? s.quotes[0]?.quote.text : undefined)}>{`Copy kept ${day}`}</Button>
          : <span>{busy && c.working?.what === "keep" ? "Keeping a copy…" : "No copy"}</span>}
        {!copy && !busy && <Button size="sm" kind="ghost" label={`Keep a copy of ${s.title}`} disabled={!!c.working} onClick={() => void keep(false)}>{why ? "Try again" : "Keep a copy"}</Button>}
        {copy && lost > 0 && <span>{lost === s.quotes.length ? (lost === 1 ? "Your quote is not in it." : "Your quotes are not in it.") : `${lost} of your ${s.quotes.length} quotes ${lost === 1 ? "is" : "are"} not in it.`}</span>}
        {copy && lost > 0 && !busy && <Button size="sm" kind="ghost" title={`Takes the place of the copy from ${day}.`} disabled={!!c.working} onClick={() => void keep(true)}>Keep a newer copy</Button>}
      </div>
      {why && !checked && <p class="sources-why">{why.text}{why.open && <>{" Open it and choose Read later there to keep what you see. "}<Button size="sm" kind="ghost" onClick={() => onOpen(s.open)}>Open the page</Button></>}</p>}
      {checked && <p class={`sources-why${checked.page?.every(Boolean) ? "" : " mind"}`}>{checkWords(checked)}</p>}
    </>
  );
}

/** Beside a quote after a check: where its words were found, when that is not on the page. */
export function QuoteFound({ s, i, copies }: { s: ListedSource; i: number; copies: Copies }) {
  const checked = copies.checked.get(s.key);
  if (!checked?.page || checked.page[i] || s.quotes.length < 2) return null;
  return <span class="sources-found">{foundAt(checked, i) === "copy" ? "Not on the page now, in your copy" : "Not on the page now"}</span>;
}
