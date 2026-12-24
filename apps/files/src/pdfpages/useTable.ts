// Arrange PDF pages (Labs): the files on the table. Opens them one after another, then draws their pages, the ones on
// screen first, and gives everything back when the sheet goes.
import type { RefObject } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { PhotoProblem } from "../papers/draw";
import type { Item } from "../papers/plan";
import { MOST_PAGES, pagesOf, type Deck, type Page, type Source } from "./deck";
import { PdfProblem } from "./pdf/objects";
import { lookAt, openFile, Stopped, type Drawn, type Opened } from "./read";
import type { Seen } from "./see";

export interface NotIn { name: string; why: string }
export interface Table {
  sources: readonly Source[];
  opened: ReadonlyMap<string, Opened>;
  looks: ReadonlyMap<string, Drawn>;
  seen: ReadonlyMap<string, Seen>;
  notIn: readonly NotIn[];
  /** The file being opened now, and how many are left with it. */
  opening: { name: string; share: number; left: number } | undefined;
  add: (items: readonly Item[]) => void;
}
/** One look for each page of a file, however often it lies on the table. */
export const lookKey = (page: Pick<Page, "source" | "at">): string => `${page.source}:${page.at}`;

export function useTable(start: readonly Item[], deck: Deck, arrived: (pages: Page[]) => void, list: RefObject<HTMLElement>): Table {
  const [sources, setSources] = useState<Source[]>([]), [notIn, setNotIn] = useState<NotIn[]>([]), [opening, setOpening] = useState<Table["opening"]>();
  const [looks, setLooks] = useState<ReadonlyMap<string, Drawn>>(new Map()), [seen, setSeen] = useState<ReadonlyMap<string, Seen>>(new Map());
  const opened = useRef(new Map<string, Opened>()), live = useRef(true), waiting = useRef<Item[]>([]), busy = useRef(false), drawing = useRef(false), done = useRef(new Set<string>());
  const count = useRef({ files: 0, pages: 0, bytes: 0 }), now = useRef({ deck, arrived });
  now.current = { deck, arrived };

  const open = async () => {
    if (busy.current) return;
    busy.current = true;
    try {
      for (let item = waiting.current.shift(); item && live.current; item = waiting.current.shift()) {
        const { path, name } = item, left = waiting.current.length + 1, go = () => live.current;
        setOpening({ name, share: 0, left });
        try {
          const got = await openFile(path, count.current.bytes, go, (share) => { if (live.current) setOpening({ name, share, left }); });
          const pages = got.file.pages.length;
          if (count.current.pages + pages > MOST_PAGES) { got.close(); throw new PdfProblem("large", `It has ${pages.toLocaleString()} pages. Up to ${MOST_PAGES} can be arranged at once.`); }
          const source: Source = { id: String(count.current.files), path, name, pages, hue: count.current.files % 8 }, home = count.current.pages;
          count.current = { files: count.current.files + 1, pages: home + pages, bytes: count.current.bytes + got.bytes };
          opened.current.set(source.id, got);
          setSources((all) => [...all, source]);
          now.current.arrived(pagesOf(source, home));
        } catch (e) {
          if (e instanceof Stopped || !live.current) return;
          const why = e instanceof PdfProblem || e instanceof PhotoProblem ? e.message : "Mini could not read it.";
          setNotIn((all) => [...all, { name, why }]);
        }
      }
    } finally { busy.current = false; if (live.current) setOpening(undefined); }
  };
  const add = (items: readonly Item[]) => { waiting.current.push(...items); void open(); };
  useEffect(() => {
    live.current = true;
    add(start);
    return () => { live.current = false; waiting.current = []; for (const one of opened.current.values()) one.close(); opened.current.clear(); };
  }, []);

  /** The next page without a picture: one that can be seen now, else the first. */
  const next = (): Page | undefined => {
    const bare = now.current.deck.pages.filter((p) => !done.current.has(lookKey(p)) && opened.current.has(p.source));
    if (bare.length < 2) return bare[0];
    const want = new Set(bare.map((p) => p.id)), view = list.current?.closest(".db")?.getBoundingClientRect();
    if (view) for (const el of list.current?.querySelectorAll<HTMLElement>("[data-flip-key]") ?? []) {
      if (!want.has(el.dataset.flipKey ?? "")) continue;
      const box = el.getBoundingClientRect();
      if (box.bottom > view.top && box.top < view.bottom) return bare.find((p) => p.id === el.dataset.flipKey);
    }
    return bare[0];
  };
  const drawAll = async () => {
    if (drawing.current) return;
    drawing.current = true;
    // Shown a few at a time once the first are there: with hundreds of pages, showing each one alone takes longer than drawing it.
    let ready: [string, { look: Drawn; seen: Seen }][] = [], shown = 0, count = 0;
    const show = () => {
      if (!ready.length || !live.current) return;
      const these = ready;
      ready = []; shown = performance.now();
      setLooks((all) => new Map([...all, ...these.map(([key, { look }]) => [key, look] as const)]));
      setSeen((all) => new Map([...all, ...these.map(([key, { seen }]) => [key, seen] as const)]));
    };
    try {
      for (let page = next(); page && live.current; page = next()) {
        const key = lookKey(page), from = opened.current.get(page.source);
        done.current.add(key);
        try {
          const got = from && (await lookAt(from, page.at));
          if (!live.current || !got) return;
          ready.push([key, got]);
          if (++count <= 12 || performance.now() - shown > 500) show();
        } catch { /* a page that can't be drawn keeps its blank card and its number: it is copied all the same */ }
        // Presses and the scroll come before the next page.
        await new Promise((ok) => setTimeout(ok));
      }
    } finally { drawing.current = false; show(); }
  };
  useEffect(() => { void drawAll(); }, [deck.pages, sources]);
  return { sources, opened: opened.current, looks, seen, notIn, opening, add };
}
