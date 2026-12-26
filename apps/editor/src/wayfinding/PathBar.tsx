// The path over the text: the folders, the file, and what the person is inside of. Each part opens a list of where else to go
// from there; the arrow keys walk from one list to the next. In a narrow pane the middle of the path folds into "…".
import type { RefObject } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { FsEntry } from "@mini/sdk";
import { Icon } from "@mini/kit";
import { fileIcon } from "../fileIcon";
import { FileName } from "../fileName";
import { lazyModule } from "../lazy";
import { join } from "../paths";
import type { JumpTo } from "./JumpMenu";
import { KIND_NAME, KIND_SIGN, type Section } from "./sections";
import type { Wayfinding } from "./useWayfinding";
import "./wayfinding.css";

const LazyJumpMenu = lazyModule(() => import("./JumpMenu").then((m) => m.JumpMenu));

export function KindSign({ kind }: { kind: Section["kind"] }) { return <span class={`way-kind ${kind}`} role="img" aria-label={KIND_NAME[kind]}>{KIND_SIGN[kind]}</span>; }

interface Crumb { key: string; label: string; to: JumpTo; part: "dir" | "file" | "section"; section?: Section; /** Stands for these, folded. */ folded?: string[] }

/** How far the path is folded: nothing, the folders between the first and the last, all folders, all but the innermost section, and last that one alone (the tab names the file), cut to what fits. */
const FOLDS = 5;
/** Narrower than this, two names cut to fit say less than one. */
const TIGHT = 220;
export function foldedCrumbs(all: readonly Crumb[], fold: number): Crumb[] {
  const dirs = all.filter((c) => c.part === "dir"), file = all.filter((c) => c.part === "file"), sections = all.filter((c) => c.part === "section");
  const wrap = (list: readonly Crumb[], keepFirst: number, keepLast: number): Crumb[] => {
    const mid = list.slice(keepFirst, list.length - keepLast), last = mid.at(-1);
    return mid.length < 1 || !last || (mid.length === 1 && keepFirst + keepLast > 0) ? [...list] : [...list.slice(0, keepFirst), { ...last, key: `${last.key}…`, folded: mid.map((c) => c.label) }, ...list.slice(list.length - keepLast)];
  };
  const last = sections.at(-1);
  if (fold >= FOLDS) return last ? [last] : file;
  const d = fold === 0 ? dirs : fold === 1 ? wrap(dirs, 1, 1) : dirs.length ? wrap(dirs, 0, 0) : dirs;
  return [...d, ...file, ...(fold < 3 ? sections : sections.length > 1 ? wrap(sections, 0, 1) : sections)];
}

export function PathBar({ path, name, draft, way, text, list, onOpen, view }: {
  path: string; name: string; draft: boolean; way: Wayfinding;
  /** The file's own text is on screen, so the path goes on into it. */
  text: boolean;
  list(dir: string): Promise<FsEntry[]>;
  onOpen(path: string): void;
  view: RefObject<{ focus(): void }>;
}) {
  const [place, setPlace] = useState(way.place.now), [open, setOpen] = useState<{ key: string; x: number; y: number } | null>(null), [fold, setFold] = useState(0);
  const row = useRef<HTMLElement>(null), wide = useRef(0);
  useEffect(() => { const read = () => setPlace(way.place.now()); read(); return way.place.subscribe(read); }, [way.place]);
  const dirs = draft ? [] : path.split("/").slice(0, -1);
  const chain = text ? place.chain.flatMap((at) => { const s = place.list[at]; return s ? [{ at, s }] : []; }) : [];
  const all: Crumb[] = [
    ...dirs.map((label, i): Crumb => ({ key: `d${i}`, label, part: "dir", to: { what: "folder", dir: dirs.slice(0, i + 1).join("/"), next: dirs[i + 1] ?? name } })),
    { key: "f", label: name, part: "file", to: text && place.list.length ? { what: "sections", up: null } : { what: "folder", dir: dirs.join("/"), next: name } },
    ...chain.map(({ at, s }): Crumb => ({ key: `s${s.depth}`, label: s.name, part: "section", section: s, to: { what: "sections", up: s.parent, at } })),
  ];
  const crumbs = foldedCrumbs(all, fold), said = all.map((c) => c.label).join(" › ");
  // Laid out from the whole path each time it, or the room for it, changes; folded one step further until it fits.
  useLayoutEffect(() => { setFold(0); }, [said]);
  useLayoutEffect(() => { const el = row.current; if (el && fold < FOLDS && (fold < FOLDS - 1 ? el.scrollWidth > el.clientWidth + 1 : el.clientWidth < TIGHT)) setFold(fold + 1); });
  useEffect(() => {
    const el = row.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(([e]) => { const w = Math.round(e?.contentRect.width ?? 0); if (w !== wide.current) { wide.current = w; setFold(0); } });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const show = (key: string) => { const b = row.current?.querySelector<HTMLElement>(`[data-crumb="${key}"]`); if (!b) return; const r = b.getBoundingClientRect(); setOpen({ key, x: Math.max(8, r.left - 6), y: r.bottom + 5 }); };
  const at = open ? crumbs.findIndex((c) => c.key === open.key) : -1, here = crumbs[at];
  // What the list was opened from is gone (the caret moved on): so is the list.
  useEffect(() => { if (open && !here) setOpen(null); }, [open, here]);

  return <>
    <nav ref={row} class={`path way-path${fold >= FOLDS - 1 ? " tight" : ""}`} aria-label="Where you are" title={draft ? name : undefined}>
      {crumbs.map((c, i) => (
        <span key={c.key} class={`way-step ${c.part}`}>
          {i > 0 && <span class="way-sep" aria-hidden="true"><Icon name="right" size={10} /></span>}
          <button type="button" class="way-crumb" data-crumb={c.key} aria-haspopup="dialog" aria-expanded={open?.key === c.key} title={c.folded ? c.folded.join(" › ") : c.part === "section" ? `${KIND_NAME[c.section?.kind ?? "function"]} ${c.label}` : c.part === "file" ? path : c.to.what === "folder" ? c.to.dir : undefined}
            onClick={() => { if (open?.key === c.key) setOpen(null); else show(c.key); }}>
            {c.folded ? <><span aria-hidden="true">…</span><span class="sr-only">{c.folded.join(", ")}</span></> : <>
              {c.part === "file" ? <Icon name={fileIcon(c.label)} size={13} /> : c.section ? <KindSign kind={c.section.kind} /> : null}
              {c.part === "file" ? <b><FileName name={c.label} /></b> : <span class="t">{c.label}</span>}
            </>}
          </button>
        </span>
      ))}
    </nav>
    {open && here && <LazyJumpMenu key={here.key} x={open.x} y={open.y} to={here.to} path={path} sections={place.list} way={way} list={list}
      onStep={(dir) => { const next = crumbs[at + dir]; if (next) show(next.key); }}
      onOpen={(p) => { setOpen(null); onOpen(p); }} onGo={(s) => { setOpen(null); requestAnimationFrame(() => way.goTo(s)); }}
      onClose={() => { way.peekBack(); setOpen(null); }} onHere={() => { setOpen(null); requestAnimationFrame(() => view.current?.focus()); }} join={join} />}
  </>;
}
