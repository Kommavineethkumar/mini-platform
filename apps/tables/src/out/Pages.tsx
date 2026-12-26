/** biome-ignore-all lint/a11y/noNoninteractiveTabindex: a place that scrolls has to be reached with the keyboard */
// The pages before they are printed, in the dialog: the very pages of paper.ts, made smaller to fit, and only those in sight drawn.
import { Checkbox, ProgressLine, Segmented, useDelayed } from "@mini/kit";
import { Work } from "@mini/tables/file";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { useRoom } from "../views/calendar/Weeks";
import { count } from "../words";
import { EDGE_PX, type Paper, PAPER_CSS, type PaperHow, paperPages } from "./paper";
import { measuring } from "./print";
import type { OutSheet } from "./sheets";

const GAP = 14;

/** The pages for a sheet, laid out anew when it or the paper changes. The ones before stay in sight until the new ones are there; `fresh` says that they are. */
export function usePaper(on: boolean, sheet: OutSheet, how: PaperHow, title: string, sub: string): { paper: Paper | null; fresh: boolean; done: number } {
  const [paper, setPaper] = useState<Paper | null>(null), [done, setDone] = useState(0), [fresh, setFresh] = useState(false);
  useEffect(() => {
    if (!on) return;
    const stop = new AbortController();
    setFresh(false); setDone(0);
    void paperPages(sheet, how, { title, sub }, measuring(), new Work(stop.signal, setDone)).then((p) => { if (!stop.signal.aborted) { setPaper(p); setFresh(true); } }, () => { /* the dialog went on to something else */ });
    return () => stop.abort();
  }, [on, sheet, how.wide, how.size, how.fit, title, sub]);
  return { paper: on ? paper : null, fresh, done };
}

function Page({ html, scale, label }: { html: string; scale: number; label: string }) {
  const host = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { const el = host.current; if (!el) return; (el.shadowRoot ?? el.attachShadow({ mode: "open" })).innerHTML = `<style>${PAPER_CSS}</style>${html}`; }, [html]);
  return <div ref={host} class="out-page-in" role="img" aria-label={label} style={{ transform: `scale(${scale})`, left: EDGE_PX * scale, top: EDGE_PX * scale }} />;
}

export function Pages({ paper, done, how, onHow, rows }: { paper: Paper | null; done: number; how: PaperHow; onHow: (how: PaperHow) => void; rows: number }) {
  const box = useRef<HTMLElement>(null), room = useRoom(box), [top, setTop] = useState(0), slow = useDelayed(!paper, 250);
  const w = paper?.size.w ?? 1, scale = Math.min(1, Math.max(120, (room.w || 420) - 2 * GAP) / w), high = (paper?.size.h ?? 1) * scale + GAP, all = paper?.pages.length ?? 0;
  const from = Math.max(0, Math.floor(top / high) - 1), to = Math.min(all, Math.ceil((top + (room.h || 440)) / high) + 1);
  // Other pages begin at the first one again.
  useLayoutEffect(() => { if (box.current) box.current.scrollTop = 0; setTop(0); }, [paper]);
  const notes = !paper ? [] : [
    paper.rows < rows ? `Only the first ${paper.rows.toLocaleString("en-US")} of ${count(rows, "row")} are printed: ${all} pages are the most. Keep fewer rows first, or save an Excel file to have all of them.` : "",
    paper.sets > 1 ? `The columns stand on ${paper.sets} pages side by side, each with the first column again.` : "",
    paper.cut ? `${count(paper.cut, "cell")} ${paper.cut === 1 ? "holds" : "hold"} more than a page and ${paper.cut === 1 ? "is" : "are"} cut there.` : "",
  ].filter(Boolean);
  return (
    <div class="out-paper">
      <div class="out-how">
        <Segmented kind="choice" label="Which way up" items={[{ value: "tall", label: "Portrait" }, { value: "wide", label: "Landscape" }]} value={how.wide ? "wide" : "tall"} onChange={(v) => onHow({ ...how, wide: v === "wide" })} />
        <Segmented kind="choice" label="Size of the paper" items={[{ value: "a4", label: "A4" }, { value: "letter", label: "Letter" }]} value={how.size} onChange={(v) => onHow({ ...how, size: v as PaperHow["size"] })} />
        <Checkbox size="sm" checked={how.fit} onChange={(fit) => onHow({ ...how, fit })} label="Fit all columns on the page" />
      </div>
      <section ref={box} class="out-pages" data-scrolls="" aria-label="Preview of the pages" tabIndex={0} onScroll={(e) => setTop(e.currentTarget.scrollTop)}>
        {paper ? <div class="out-stack" style={{ height: all * high + GAP }}>
          {paper.pages.slice(from, to).map((p, i) => <div key={from + i} class="out-page" style={{ top: GAP + (from + i) * high, width: w * scale, height: high - GAP, marginInlineStart: -(w * scale) / 2 }}><Page html={paper.html(from + i)} scale={scale} label={`Page ${from + i + 1} of ${all}, ${p.to - p.from === 1 ? `row ${p.to}` : `rows ${p.from + 1} to ${p.to}`}`} /></div>)}
        </div> : slow ? <div class="out-wait" role="status"><ProgressLine value={done} color="var(--accent)" label="Laying out the pages" style={{ width: 180 }} /><span>Laying out the pages…</span></div> : null}
      </section>
      <p class="out-count" role="status">{paper ? `${count(all, "page")}. To get a PDF, choose “Save as PDF” in the print window.` : ""}</p>
      {notes.map((n) => <p key={n} class="out-note">{n}</p>)}
    </div>
  );
}
