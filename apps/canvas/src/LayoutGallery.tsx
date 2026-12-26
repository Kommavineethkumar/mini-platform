// "Start from a layout…": every layout in one dialog, to look through by group or by words, with a larger picture before it goes on
// the board. Beside ours (starters.ts) stand the ones kept in this workspace or project (KeptLayouts.tsx) and a timeline.
//
// One card is picked at a time and has the picture beside it. On a wide pane the list and the picture stand side by side, and
// Enter or a double press adds the layout; on a narrow one a press opens the picture over the list, with the way back above it.
import type { JSX } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Dialog, Empty, SearchField, Select } from "@mini/kit";
import { StarterSketch } from "./FirstRun";
import { LayoutPicture } from "./LayoutPicture";
import { findStarters, starterById, starterDrawing, STARTER_GROUPS, STARTERS, type StarterGroup, type StarterId } from "./starters";
import { TIMELINE_BLURB } from "./TimelinePanels";
import "./gallery.css";

type CardId = StarterId | "timeline";
export type GalleryView = "all" | "own" | StarterGroup;
interface Card { id: CardId; label: string; blurb: string }
interface Section { name: string | null; key: string; cards: Card[] }

const TIMELINE: Card = { id: "timeline", label: "Timeline", blurb: TIMELINE_BLURB };
const TIMELINE_WORDS = "timeline dates weeks calendar gantt schedule plan";

const matches = (q: string): boolean => typeof window.matchMedia === "function" && window.matchMedia(q).matches;
/** Whether the pane is this narrow now, followed as it changes. */
function useMedia(q: string): boolean {
  const [on, setOn] = useState(() => matches(q));
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const m = window.matchMedia(q), changed = () => setOn(m.matches);
    changed();
    m.addEventListener("change", changed);
    return () => m.removeEventListener("change", changed);
  }, [q]);
  return on;
}

/** What the gallery lists for a group and what was typed: in sections while all of it shows. */
export function gallerySections(view: GalleryView, query: string, recent: readonly StarterId[], timeline: boolean): Section[] {
  const typed = query.trim();
  const asCard = ({ id, label, blurb }: Card): Card => ({ id, label, blurb });
  const dated = timeline && (!typed || typed.toLowerCase().split(/\s+/).every((w) => TIMELINE_WORDS.split(" ").some((t) => t.startsWith(w))));
  const of = (g: StarterGroup | null): Card[] => [...findStarters(typed, g).map(asCard), ...(dated && (g === null || g === "planning") ? [TIMELINE] : [])];
  if (view === "own") return [];
  if (view !== "all") return [{ name: null, key: view, cards: of(view) }];
  if (typed) return [{ name: null, key: "found", cards: of(null) }];
  const last = recent.flatMap((id) => { const s = starterById(id); return s ? [asCard(s)] : []; });
  return [...(last.length ? [{ name: "Used last", key: "recent", cards: last }] : []), ...STARTER_GROUPS.map(([g, name]) => ({ name, key: g, cards: of(g) }))];
}

export interface LayoutGalleryProps {
  onPick(id: StarterId): void;
  timeline?: (() => void) | undefined;
  /** The layouts kept here, narrowed to what was typed (KeptLayouts.tsx); `alone` when they are all that shows. */
  own?: { name: string; count: number; offered: boolean; found(query: string): number; list(query: string, alone: boolean): JSX.Element } | undefined;
  recent?: readonly StarterId[];
  /** What it opens on. */
  first?: GalleryView;
  onClose(): void;
}

export function LayoutGallery({ onPick, timeline, own, recent = [], first = "all", onClose }: LayoutGalleryProps) {
  const [view, setView] = useState<GalleryView>(first), [query, setQuery] = useState(""), [chosen, setChosen] = useState<string | null>(null), [open, setOpen] = useState(false);
  const narrow = useMedia("(max-width: 640px)"), tight = useMedia("(max-width: 900px)");
  // What was used last stays where it is while the dialog is open.
  const [before] = useState(recent);
  const sections = useMemo(() => gallerySections(view, query, before, !!timeline), [view, query, before, !!timeline]);
  const keys = sections.flatMap((s) => s.cards.map((c) => `${s.key}/${c.id}`)), at = chosen && keys.includes(chosen) ? chosen : keys[0] ?? null;
  const id = at?.slice(at.indexOf("/") + 1) as CardId | undefined, card = id === "timeline" ? TIMELINE : id ? starterById(id) : undefined;
  const list = useRef<HTMLDivElement>(null), add = useRef<HTMLDivElement>(null);
  const button = (key: string | null | undefined) => (key ? list.current?.querySelector<HTMLElement>(`[data-card="${key}"]`) : null);
  useLayoutEffect(() => { if (list.current) list.current.scrollTop = 0; }, [view, query]);

  const place = (which: CardId | undefined) => {
    if (!which) return;
    onClose();
    if (which === "timeline") timeline?.(); else onPick(which);
  };
  const look = (key: string) => {
    setChosen(key);
    if (narrow) { setOpen(true); requestAnimationFrame(() => add.current?.querySelector<HTMLElement>(".btn.primary")?.focus()); }
  };
  const back = () => { setOpen(false); requestAnimationFrame(() => button(at)?.focus()); };
  /** Arrow keys go from card to card as they stand: along a row, and to the nearest one above or below. */
  const step = (e: JSX.TargetedKeyboardEvent<HTMLElement>) => {
    const from = (e.target as HTMLElement).closest<HTMLElement>("[data-card]"), all = [...(list.current?.querySelectorAll<HTMLElement>("[data-card]") ?? [])];
    if (!from || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === "Enter" && !narrow) { e.preventDefault(); place(from.dataset.card?.split("/")[1] as CardId); return; }
    const i = all.indexOf(from), here = from.getBoundingClientRect();
    const row = (down: boolean) => {
      const rows = (down ? all.slice(i + 1) : all.slice(0, i).reverse()).map((c) => ({ c, r: c.getBoundingClientRect() })).filter(({ r }) => (down ? r.top >= here.bottom - 1 : r.bottom <= here.top + 1));
      const y = rows[0]?.r.top;
      return rows.filter(({ r }) => Math.abs(r.top - (y ?? 0)) < 2).sort((a, b) => Math.abs(a.r.left - here.left) - Math.abs(b.r.left - here.left))[0]?.c;
    };
    const to = e.key === "ArrowRight" ? all[i + 1] : e.key === "ArrowLeft" ? all[i - 1] : e.key === "ArrowDown" ? row(true) : e.key === "ArrowUp" ? row(false) : e.key === "Home" ? all[0] : e.key === "End" ? all[all.length - 1] : null;
    if (to === null) return;
    e.preventDefault();
    if (!to) { if (e.key === "ArrowUp") (e.currentTarget.closest(".gallery")?.querySelector<HTMLElement>("input"))?.focus(); return; }
    setChosen(to.dataset.card ?? null);
    to.focus();
  };

  const views: { value: GalleryView; label: string }[] = [{ value: "all", label: "All layouts" }, ...STARTER_GROUPS.map(([value, label]) => ({ value, label })), ...(own?.offered ? [{ value: "own" as const, label: own.name }] : [])];
  const go = (v: GalleryView) => { setView(v); setChosen(null); };
  const found = keys.length + (view === "all" && query.trim() ? own?.found(query) ?? 0 : 0), mine = own?.offered && (view === "own" || (view === "all" && own.count > 0));
  const said = !query.trim() ? "" : found === 1 ? "1 layout found" : `${found} layouts found`;
  const preview = card && view !== "own" && (
    <section class="gallery-look" aria-label="The layout you picked" ref={add}>
      {narrow && <div><Button kind="ghost" size="sm" icon="left" onClick={back}>All layouts</Button></div>}
      <div class="gallery-picture">{card.id === "timeline" ? <StarterSketch id="timeline" /> : <LayoutPicture drawing={starterDrawing(card.id)} pad={18} label={`Picture of ${card.label}`} />}</div>
      <div class="gallery-about"><h3>{card.label}</h3><p>{card.blurb}.</p></div>
      <Button kind="primary" onClick={() => place(card.id)}>Add to the board</Button>
    </section>
  );
  const cards = (s: Section) => (
    <section key={s.key} class="gallery-group" aria-label={s.name ?? views.find((v) => v.value === view)?.label ?? "Layouts"}>
      {s.name && <h3>{s.name}</h3>}
      <div class="gallery-cards">
        {s.cards.map((c) => {
          const key = `${s.key}/${c.id}`;
          return (
            <button key={key} type="button" class="gallery-card" data-card={key} data-starter={c.id} aria-pressed={narrow ? undefined : key === at} tabIndex={key === at ? 0 : -1}
              onClick={() => look(key)} onDblClick={() => { if (!narrow) place(c.id); }}>
              <span class="gallery-thumb">{c.id === "timeline" ? <StarterSketch id="timeline" /> : <LayoutPicture drawing={starterDrawing(c.id)} />}</span>
              <span class="gallery-name">{c.label}</span>
              <span class="gallery-blurb">{c.blurb}</span>
            </button>
          );
        })}
      </div>
    </section>
  );
  return (
    <Dialog title="Start from a layout" sub="Added in the middle of the view, clear of what is there." width={1020} first=".mini-search input, input" onClose={onClose} canEscape={() => !document.activeElement?.matches(".layout-rename")} class="canvas-gallery">
      <div class="gallery" data-tight={tight ? "" : undefined} data-narrow={narrow ? "" : undefined}>
        {!(narrow && open) && (
          <search class="gallery-find" onKeyDown={(e) => { if (e.key === "ArrowDown" && (e.target as HTMLElement).matches("input")) { e.preventDefault(); button(at)?.focus(); } }}>
            <SearchField label="Search layouts" value={query} onInput={(t) => { setQuery(t); setChosen(null); if (view === "own" && !own?.count) setView("all"); }} onEnter={() => button(at)?.focus()} />
            {tight && <Select ariaLabel="Show" value={view} options={views} onChange={go} width={narrow ? "100%" : 190} />}
          </search>
        )}
        <div class="gallery-main">
          {!tight && (
            <nav class="gallery-views" aria-label="Groups of layouts">
              {views.map((v) => <button key={v.value} type="button" aria-current={v.value === view ? "true" : undefined} onClick={() => go(v.value)}>{v.label}</button>)}
            </nav>
          )}
          {!(narrow && open) && (
            // biome-ignore lint/a11y/noStaticElementInteractions: the keys are the cards' own, heard here once for all of them
            <div class="gallery-list" ref={list} onKeyDown={step}>
              {mine && view === "all" && own.list(query, false)}
              {sections.filter((s) => s.cards.length).map(cards)}
              {view === "own" && own?.list(query, true)}
              {view !== "own" && !found && <Empty icon="search" level={3} title="No layout has these words" sub="Try another word, or look through all of them." action={<Button onClick={() => { setQuery(""); go("all"); }}>Show all {String(STARTERS.length)}</Button>} />}
            </div>
          )}
          {(!narrow || open) && preview}
        </div>
        <span class="sr-only" role="status">{said}</span>
      </div>
    </Dialog>
  );
}
