// Photos of papers to a PDF (Labs): the pages in their order as they will be, a name, and one button.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Banner, Button, Disclosure, EmptyPanel, Field, ProgressLine, Segmented, Sheet } from "@mini/kit";
import { api, explain } from "../api";
import { dayInName } from "../inside/dates";
import { finishedPage, lookAt, pagePicture, Stopped, type Looked } from "./draw";
import { WHOLE } from "./geometry";
import { LeftOut, OutPhoto, PageCard, useLeftOut, usePageDrag, type Shown } from "./PageCard";
import { PageEditor } from "./PageEditor";
import { PackMade, type PackFrom } from "./PackMade";
import { pageFor, writePdf, type Paper, type PdfPage } from "./pdf";
import { change, fileNameOf, leaveOut, leftWords, lookOf, LOOKS, MAX_PAGES, movePage, nameProblem, pagesWord, pdfName, putIn, shareOf, turnPage, type Item, type Pack, type Page, type Setup } from "./plan";
import type { Look } from "./tone";
import "./papers.css";

export interface Start {
  folder: string;
  pages: readonly Item[];
  /** Offered under the pages, not in the PDF. */
  out: readonly Item[];
  /** What was picked and is no photo. */
  left?: readonly Item[];
  /** The photos are a guess: those that turn out to be no papers are left out. */
  sift?: boolean;
}

const SIZES: { value: Paper; label: string }[] = [{ value: "auto", label: "Automatic" }, { value: "a4", label: "A4" }, { value: "letter", label: "Letter" }];
/** Pixels of a page on its card, about 190 across at twice the density. */
const CARD_PIXELS = 190_000;

const asPage = ({ path, name, size }: Item): Page => ({ path, name, size, state: "waiting", setup: { quad: WHOLE, turn: 0, look: "clean" } });
const drawnAs = ({ quad, turn, look }: Setup): string => JSON.stringify([quad, turn, look]);

export function PapersSheet({ start, save, onClose, onUndo, onOpen }: {
  start: Start;
  /** Write the PDF beside the photos. Answers where it is, or throws why not in words. */
  save: (folder: string, name: string, pdf: Uint8Array, photos: readonly string[]) => Promise<string>;
  onClose: () => void; onUndo: () => void; onOpen: (path: string) => void;
}) {
  const [pack, setPack] = useState<Pack>(() => ({ pages: start.pages.map(asPage), out: start.out.map(asPage) }));
  const [shown, setShown] = useState<ReadonlyMap<string, Shown>>(new Map());
  const [before, setBefore] = useState(false);
  const [open, setOpen] = useState<string>();
  const [paper, setPaper] = useState<Paper>("auto");
  const [typed, setTyped] = useState<string>();
  const [names, setNames] = useState<string[]>([]);
  const [making, setMaking] = useState<{ done: number; total: number; stopping?: boolean }>();
  const [trouble, setTrouble] = useState("");
  const [said, setSaid] = useState("");
  const [made, setMade] = useState<{ path: string; pages: number; bytes: number; from: PackFrom[] }>();
  const looked = useRef(new Map<string, Looked>()), now = useRef(pack), live = useRef(true), busy = useRef(false), stop = useRef(false), list = useRef<HTMLUListElement>(null);
  now.current = pack;

  useEffect(() => {
    live.current = true;
    void api.list(start.folder, true).then((all) => { if (live.current) setNames(all.entries.map((e) => e.name)); }, () => {});
    return () => { live.current = false; stop.current = true; looked.current.clear(); };
  }, [start.folder]);

  // One photo at a time: looked into, then drawn as it will be. A page that changes is drawn again.
  const drawings = useRef(new Map<string, string>());
  const work = async () => {
    if (busy.current) return;
    busy.current = true;
    try {
      while (live.current) {
        const waiting = now.current.pages.find((p) => p.state === "waiting"), stale = waiting ?? now.current.pages.find((p) => p.state === "ready" && drawings.current.get(p.path) !== drawnAs(p.setup));
        if (!stale) break;
        if (stale.state === "waiting") {
          try {
            const got = await lookAt(stale.path, stale.name, stale.size);
            if (!live.current) return;
            looked.current.set(stale.path, got);
            setShown((all) => new Map(all).set(stale.path, { photo: got.photo, w: got.small.w, h: got.small.h }));
            const ready = (p: Page): Page => ({ ...p, state: "ready", ...(got.quad ? { found: got.quad } : {}), setup: { quad: got.quad ?? WHOLE, turn: 0, look: got.paper ? "clean" : "photo" } });
            now.current = change(now.current, stale.path, ready);
            // Only a photo of something else goes: one whose edges were not found may still be a paper.
            if (start.sift && !got.paper) now.current = leaveOut(now.current, stale.path);
          } catch (e) {
            if (!live.current) return;
            now.current = change(now.current, stale.path, (p) => ({ ...p, state: "failed", why: e instanceof Error ? e.message : "It could not be opened." }));
          }
          setPack(now.current);
        } else {
          const from = looked.current.get(stale.path), page = from && pagePicture(from.small, stale.setup, CARD_PIXELS);
          drawings.current.set(stale.path, drawnAs(stale.setup));
          if (page) setShown((all) => { const old = all.get(stale.path); return old ? new Map(all).set(stale.path, { ...old, page }) : all; });
        }
        await new Promise((ok) => setTimeout(ok));
      }
    } finally { busy.current = false; }
  };
  useEffect(() => { void work(); }, [pack]);

  const ready = pack.pages.filter((p) => p.state === "ready"), waiting = pack.pages.filter((p) => p.state === "waiting").length;
  // The newest day among the photos, so the name does not change when pages only change places.
  const day = pack.pages.map((p) => looked.current.get(p.path)?.day ?? dayInName(p.name)?.day).filter((d) => !!d).sort((a, b) => b.y - a.y || b.m - a.m || b.d - a.d)[0];
  const offered = useMemo(() => pdfName(pack.pages.map((p) => p.name), start.folder, names, day), [pack.pages.map((p) => p.path).join("\n"), names, day?.y, day?.m, day?.d, start.folder]);
  const name = typed ?? offered, wrong = typed === undefined ? undefined : nameProblem(typed);
  const act = (next: (pack: Pack) => Pack) => { setTrouble(""); setPack((was) => next(was)); };
  const focusOn = useRef<string>();
  const focusCard = (path: string | undefined) => [...list.current?.querySelectorAll<HTMLElement>("[data-flip-key]") ?? []].find((el) => el.dataset.flipKey === path)?.querySelector<HTMLElement>("button")?.focus({ preventScroll: false });
  // A card that changes place is taken out of the page and put back, which drops the focus; and the button that leaves a page out goes with it.
  useLayoutEffect(() => { if (focusOn.current !== undefined) { focusCard(focusOn.current); focusOn.current = undefined; } }, [pack, open]);
  const move = (path: string, to: number) => {
    const from = pack.pages.findIndex((p) => p.path === path);
    if (from < 0 || to < 0 || to >= pack.pages.length || to === from) return;
    act((was) => ({ ...was, pages: movePage(was.pages, from, to) }));
    setSaid(`Now page ${to + 1} of ${pack.pages.length}`);
  };
  const out = (path: string) => {
    const at = pack.pages.findIndex((p) => p.path === path), next = pack.pages[at + 1] ?? pack.pages[at - 1];
    act((was) => leaveOut(was, path));
    setSaid(`Left out. ${pagesWord(pack.pages.length - 1)} in the PDF`);
    focusOn.current = next?.path;
  };
  const drag = usePageDrag(list, pack.pages.map((p) => p.path), move), leftOut = useLeftOut(pack.out.map((page) => page.path), waiting > 0);

  const make = async () => {
    if (making || waiting || !ready.length || nameProblem(name)) return;
    setTrouble(""); setSaid(""); stop.current = false;
    setMaking({ done: 0, total: ready.length });
    // Where the pages stand now, so they can come together from there.
    const from: PackFrom[] = ready.map((page) => {
      const sheet = [...list.current?.querySelectorAll<HTMLElement>("[data-flip-key]") ?? []].find((el) => el.dataset.flipKey === page.path)?.querySelector("img")?.getBoundingClientRect(), drawing = shown.get(page.path);
      return { url: drawing?.page?.url ?? drawing?.photo ?? "", ...(sheet ? { x: sheet.x, y: sheet.y, w: sheet.width, h: sheet.height } : { x: 0, y: 0, w: 0, h: 0 }) };
    });
    const go = () => live.current && !stop.current;
    try {
      const pages: PdfPage[] = [];
      let used = 0;
      for (const [i, page] of ready.entries()) {
        setMaking((was) => was && { ...was, done: i });
        let one: Awaited<ReturnType<typeof finishedPage>>;
        try { one = await finishedPage(page.path, page.name, page.size, page.setup, shareOf(used, ready.length - i), go); }
        catch (e) { if (e instanceof Stopped) throw e; throw new Error(`Page ${i + 1}, ${page.name}: ${e instanceof Error ? e.message : "it could not be made."}`); }
        used += one.jpeg.length + 600;
        pages.push({ jpeg: one.jpeg, ...pageFor(one.w, one.h, paper) });
      }
      if (!go()) throw new Stopped();
      const file = fileNameOf(name), pdf = writePdf(pages, file.replace(/\.pdf$/i, "")), path = await save(start.folder, file, pdf, ready.map((page) => page.path));
      if (live.current) setMade({ path, pages: pages.length, bytes: pdf.length, from });
    } catch (e) {
      if (!live.current) return;
      if (e instanceof Stopped) setSaid("Stopped. No PDF was made."); else setTrouble(e instanceof Error ? e.message : explain(e));
    } finally { if (live.current) setMaking(undefined); }
  };

  const halt = () => { stop.current = true; setMaking((was) => was && { ...was, stopping: true }); };

  if (made) return <PackMade {...made} folder={start.folder} onClose={onClose} onUndo={onUndo} onOpen={() => onOpen(made.path)} />;

  const editing = ready.find((p) => p.path === open);
  // Done went to the top of the sheet, away from the page that was looked at.
  if (editing) return <PageEditor key={editing.path} page={editing} at={ready.indexOf(editing)} total={ready.length} small={looked.current.get(editing.path)} photo={shown.get(editing.path)?.photo ?? ""}
    onChange={(setup) => act((was) => change(was, editing.path, (p) => ({ ...p, setup })))} onGo={(by) => setOpen(ready[ready.indexOf(editing) + by]?.path)} onDone={() => { focusOn.current = editing.path; setOpen(undefined); }} />;

  const look = lookOf(ready), left = leftWords(start.left ?? []), full = pack.pages.length >= MAX_PAGES, nothing = !pack.pages.length;
  const failed = pack.pages.length - ready.length - waiting;
  const footer = making ? <div class="papers-making">
    <span>{making.stopping ? "Stopping…" : `Making page ${Math.min(making.done + 1, making.total)} of ${making.total}…`}</span>
    <Button disabled={making.stopping} onClick={halt}>Stop</Button>
    <ProgressLine value={making.done / making.total} label="Making the PDF" color="var(--ink2)" />
  </div> : !nothing && <div class="papers-foot">
    <Field label="Name" value={name} onInput={setTyped} onEnter={() => void make()} error={wrong} trailing={<span class="papers-ending" aria-hidden="true">.pdf</span>} />
    <Button kind="primary" disabled={!ready.length || waiting > 0 || !!wrong} onClick={() => void make()}>{waiting ? `Looking at photo ${pack.pages.length - waiting + 1} of ${pack.pages.length}…` : `Make PDF, ${pagesWord(ready.length)}`}</Button>
  </div>;

  return <Sheet title="Make a PDF from photos" sub="Papers are found, straightened and cleaned on this device. The photos stay as they are." width={640} scrim onClose={making ? halt : onClose} footer={footer}>
    <span class="sr-only" role="status">{said || (waiting ? "Looking at the photos" : making ? "Making the PDF" : nothing ? "" : `${pagesWord(ready.length)} ready`)}</span>
    {trouble && <Banner tone="danger" role="alert" dismissLabel="Dismiss message" onDismiss={() => setTrouble("")}>{trouble}</Banner>}
    {left && <Banner tone="info">{left}</Banner>}
    {!nothing && <div class="papers-bar">
      <Segmented kind="choice" label="Look of all pages" items={LOOKS} value={look ?? ("" as Look)} onChange={(next) => act((was) => ({ ...was, pages: was.pages.map((p) => ({ ...p, setup: { ...p.setup, look: next } })) }))} />
      <Button size="sm" icon={before ? "doc" : "image"} disabled={!!making} onClick={() => setBefore(!before)}>{before ? "Show the pages" : "Show the photos"}</Button>
    </div>}
    {nothing && <EmptyPanel size="compact" icon="doc" title={start.sift ? "No papers in these photos" : "No pages yet"} body="Press a photo below to put it in the PDF." />}
    <ul ref={list} class="papers-pages" data-busy={making ? "" : undefined} aria-label="Pages, in order" {...drag.on}>
      {pack.pages.map((page, i) => <PageCard key={page.path} page={page} at={i} number={page.state === "failed" ? undefined : pack.pages.slice(0, i + 1).filter((p) => p.state !== "failed").length} total={pack.pages.length - failed} shown={shown.get(page.path)} before={before} still={!!making} held={drag.held === page.path}
        done={!!making && ready.indexOf(page) >= 0 && ready.indexOf(page) < making.done}
        onOpen={() => { if (!drag.justDropped()) setOpen(page.path); }} onTurn={() => { act((was) => change(was, page.path, turnPage)); setSaid(`${page.name} turned`); }} onOut={() => out(page.path)} onMove={(to) => { focusOn.current = page.path; move(page.path, to); }} />)}
    </ul>
    {!nothing && <p class="papers-hint">{failed ? `${failed === 1 ? "1 photo" : `${failed} photos`} could not be opened and will not be in the PDF. ` : ""}Press a page to set its corners.{pack.pages.length > 1 ? " Drag pages to change their order, or press Shift and an arrow key." : ""}</p>}
    <LeftOut motion={leftOut} label="Not in the PDF" title="Not in the PDF" says={full ? `A PDF holds up to ${MAX_PAGES} pages.` : "Press a photo to add it."} some={pack.out.length > 0}>
      {pack.out.map((page) => <OutPhoto key={page.path} page={page} photo={shown.get(page.path)?.photo} disabled={full || !!making} onAdd={() => { act((was) => putIn(was, page.path)); setSaid(`${page.name} is in the PDF`); }} />)}
    </LeftOut>
    {!nothing && <Disclosure title="More options">
      <div class="papers-size"><span id="papers-size">Paper size</span><Segmented kind="choice" label="Paper size" items={SIZES} value={paper} onChange={setPaper} />
        <p>{paper === "auto" ? "Each page keeps its own shape: A4 or Letter where the paper is that, and a receipt stays long and narrow." : `Every page is ${paper === "a4" ? "A4" : "Letter"}. A paper of another shape stands in the middle.`}</p></div>
    </Disclosure>}
  </Sheet>;
}
