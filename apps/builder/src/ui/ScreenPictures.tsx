// The app's screens in pictures (docs/design/builder-no-code.md, "App first"): the list down the side of the working screen and
// the map of all of them. One copy of the app out of sight visits each screen in turn and sends back how it looks
// (core/screens.ts); what is shown is that markup with everything that could run taken out (core/pictures.ts), in a frame that
// allows nothing. So a big app costs one running copy for a moment, not one for every picture.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Icon, useRovingGrid } from "@mini/kit";
import { SMOKE_FRAME_STYLE } from "../core/app/smoke";
import { pictureDoc } from "../core/pictures";
import { buildAppDoc } from "../core/preview";
import { readShot, type ScreenLink } from "../core/screens";
import type { Kept } from "../core/appDetails";
import { drawFrame } from "./repaint";

/** The page a picture is taken of, in CSS pixels: a common window for an app. */
export const SHOT_WIDTH = 900;
export const SHOT_HEIGHT = 590;
/** A copy that has not finished by then is let go; what it sent so far is shown. */
const SHOTS_DEADLINE_MS = 12_000;
/** Pictures of this many versions are kept, so Undo, Redo and going back show theirs at once. */
const KEPT_SETS = 6;

export interface ScreenPicture { name: string; doc: string }
const kept = new Map<string, readonly ScreenPicture[]>();

/**
 * Pictures of the app's screens, in the order of its tabs. While a new version's are taken, the ones before stay; `null` turns
 * it off. `ready` false waits (the sample data is still being made).
 */
export function useScreenPictures(html: string | undefined, theme: "light" | "dark", kv: Record<string, string> | undefined, ready = true): readonly ScreenPicture[] {
  const [shown, setShown] = useState<readonly ScreenPicture[]>([]);
  const key = html ? `${theme}|${kv ? JSON.stringify(kv) : ""}|${html}` : "";
  const first = useRef(true);
  const latest = useRef({ html, kv });
  latest.current = { html, kv };
  useEffect(() => {
    const { html: page, kv: data } = latest.current;
    if (!page) { first.current = true; setShown([]); return; }
    const had = kept.get(key);
    if (had) { first.current = false; setShown(had); return; }
    if (!ready) return;
    const channel = crypto.getRandomValues(new Uint32Array(4)).join("-");
    const frame = document.createElement("iframe");
    frame.title = "Pictures of your app";
    frame.tabIndex = -1;
    frame.setAttribute("aria-hidden", "true");
    // Scripts only: this copy can open no dialog, save no file and reach nothing.
    frame.setAttribute("sandbox", "allow-scripts");
    // In view but unseen, so the browser does not slow its timers (as the smoke run's frame is).
    frame.style.cssText = `${SMOKE_FRAME_STYLE};width:${SHOT_WIDTH}px;height:${SHOT_HEIGHT}px`;
    const got: ScreenPicture[] = [];
    const close = () => {
      clearTimeout(deadline);
      window.removeEventListener("message", hear);
      frame.remove();
    };
    const done = () => {
      close();
      const all = got.filter(Boolean);
      if (!all.length) return;
      kept.set(key, all);
      while (kept.size > KEPT_SETS) kept.delete(kept.keys().next().value as string);
      first.current = false;
      setShown(all);
    };
    const hear = (e: MessageEvent) => {
      const env = e.data as Record<string, unknown> | null;
      if (!e.source || e.source !== frame.contentWindow || !env || env.miniPreview !== 1 || env.channel !== channel || typeof env.payload !== "string") return;
      let said: unknown;
      try { said = JSON.parse(env.payload); } catch { return; }
      const shot = readShot(said);
      if (shot) {
        got[shot.at] = { name: shot.name, doc: pictureDoc(shot.html) };
        // With none to look at yet, each is shown as it comes; a new version's take the old ones' place together.
        if (first.current) setShown(got.filter(Boolean));
      }
      else if ((said as Record<string, unknown> | null)?.type === "shots-done") done();
    };
    const deadline = setTimeout(done, SHOTS_DEADLINE_MS);
    window.addEventListener("message", hear);
    frame.srcdoc = buildAppDoc(page, { theme, ...(data ? { kv: data } : {}), shots: true }, channel);
    document.body.append(frame);
    return close;
  }, [key, ready]);
  return shown;
}

/** A frame whose page is not drawn yet is white, also in dark. It shows once its page is there; until then the card's own ground does. */
const showPicture = (frame: HTMLIFrameElement) => requestAnimationFrame(() => requestAnimationFrame(() => { frame.dataset.shown = ""; }));

/** One screen, small. A look only: the button around it has the name, and nothing in the picture can be pressed or read out. */
export function ScreenPictureFrame({ doc, width }: { doc?: string; width: number }) {
  return (
    <span class="bd-shot" aria-hidden="true" style={{ width: `${width}px`, height: `${Math.round((width * SHOT_HEIGHT) / SHOT_WIDTH)}px` }}>
      {doc && (
        <iframe title="Picture of a screen" tabIndex={-1} sandbox="" srcDoc={doc} referrerpolicy="no-referrer" onLoad={(e) => { drawFrame(e.currentTarget); showPicture(e.currentTarget); }}
          style={{ width: `${SHOT_WIDTH}px`, height: `${SHOT_HEIGHT}px`, transform: `scale(${width / SHOT_WIDTH})` }} />
      )}
    </span>
  );
}

const docOf = (pictures: readonly ScreenPicture[], name: string) => pictures.find((p) => p.name === name)?.doc;

const STARTS = "Writes the start of it in the box. You finish and send it.";

/** How wide a picture in the list is, in CSS pixels. */
const RAIL_WIDTH = 124;

/** The screens down the side of the working screen: a picture and a name each, the open one marked. Pressing one opens it. */
export function ScreenRail({ names, at, pictures, onOpen, onAdd, byHand = false }: {
  names: readonly string[]; at: number; pictures: readonly ScreenPicture[]; onOpen: (name: string) => void; onAdd: () => void;
  /** Adding one opens the panel beside the app; otherwise it starts an ask. */
  byHand?: boolean;
}) {
  const list = useRovingGrid<HTMLUListElement>(names.length, { columns: 1 });
  return (
    <nav class="bd-rail" aria-labelledby="bd-rail-h">
      <h2 id="bd-rail-h" class="bd-rail-h">Screens</h2>
      <ul {...list.props} class="bd-rail-list">
        {names.map((n, i) => (
          <li key={n} data-grid-cell>
            <button type="button" data-grid-focus tabIndex={list.tabIndex(i)} class="bd-rail-item" aria-current={i === at ? "page" : undefined} onClick={() => onOpen(n)}>
              <ScreenPictureFrame doc={docOf(pictures, n)} width={RAIL_WIDTH} />
              <span class="bd-rail-name ell">{n}</span>
            </button>
          </li>
        ))}
      </ul>
      <Button size="sm" kind="ghost" icon="plus" onClick={onAdd} title={byHand ? "Pick what it shows" : STARTS}>Add a screen</Button>
    </nav>
  );
}

export interface MapScreen { name: string; about: string }

interface Line { key: string; d: string; x: number; y: number; word: string }

/** The line from one card to another: side to side when they stand next to each other, else from the lower edge to the upper. */
export function linkPath(a: DOMRect | Rect, b: DOMRect | Rect): { d: string; x: number; y: number } {
  const beside = a.left + a.width <= b.left || b.left + b.width <= a.left;
  if (beside && Math.abs(a.top - b.top) < Math.max(a.height, b.height)) {
    const [l, r] = a.left < b.left ? [a, b] : [b, a];
    const x1 = l.left + l.width, y1 = l.top + l.height / 2, x2 = r.left, y2 = r.top + r.height / 2, m = (x1 + x2) / 2;
    return { d: `M${x1} ${y1}C${m} ${y1} ${m} ${y2} ${x2} ${y2}`, x: m, y: (y1 + y2) / 2 };
  }
  const [u, w] = a.top <= b.top ? [a, b] : [b, a];
  const x1 = u.left + u.width / 2, y1 = (u as Rect).foot ?? u.top + u.height, x2 = w.left + w.width / 2, y2 = w.top, m = (y1 + y2) / 2;
  return { d: `M${x1} ${y1}C${x1} ${m} ${x2} ${m} ${x2} ${y2}`, x: (x1 + x2) / 2, y: m };
}
interface Rect { left: number; top: number; width: number; height: number; /** Where the words under the picture end, which a line going down starts from, so it crosses no words. */ foot?: number }

/** The gap between two cards on the map, and the least width of one, in CSS pixels. */
const MAP_GAP = 96;
const MAP_CARD = 220;
const MAP_COLUMNS = 3;

/**
 * The map: every screen of the app on one board, each with what it is for. Pressing one opens it; Change starts an ask about it
 * in the box. A line joins two screens whose records belong together (a contact and its company), and only those.
 */
export function ScreenMap({ screens, at, pictures, links, keeps, onOpen, onChange, onAdd, onKeep, byHand = false, screensByHand = false }: {
  screens: readonly MapScreen[]; at: number; pictures: readonly ScreenPicture[]; links: readonly ScreenLink[]; keeps: readonly Kept[];
  onOpen: (name: string) => void; onChange: (name: string) => void; onAdd: () => void; onKeep: (list: string) => void;
  /** Pressing a list opens its fields; otherwise it starts an ask. */
  byHand?: boolean;
  /** Changing a screen, or adding one, opens the panel beside the app; otherwise it starts an ask. */
  screensByHand?: boolean;
}) {
  const board = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [lines, setLines] = useState<readonly Line[]>([]);
  const grid = useRovingGrid<HTMLUListElement>(screens.length + 1);
  const columns = width ? Math.max(1, Math.min(MAP_COLUMNS, Math.floor((width + MAP_GAP) / (MAP_CARD + MAP_GAP)))) : 0;
  const card = columns ? Math.min(340, Math.floor((width - MAP_GAP * (columns - 1)) / columns)) : 0;
  useLayoutEffect(() => {
    const el = board.current;
    if (!el) return;
    const read = () => setWidth(el.clientWidth);
    read();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const linkKey = useMemo(() => links.map((l) => `${l.from}-${l.to}-${l.word}`).join(), [links]);
  useLayoutEffect(() => {
    const el = board.current;
    if (!el || !card) { setLines([]); return; }
    const base = el.getBoundingClientRect();
    const box = (i: number): Rect | null => {
      const r = el.querySelector(`[data-screen="${i}"] .bd-shot`)?.getBoundingClientRect();
      const foot = el.querySelector(`[data-screen="${i}"] .bd-map-foot`)?.getBoundingClientRect().bottom;
      return r ? { left: r.left - base.left, top: r.top - base.top, width: r.width, height: r.height, ...(foot ? { foot: foot - base.top + 4 } : {}) } : null;
    };
    setLines(links.flatMap((l) => {
      const a = box(l.from), b = box(l.to);
      return a && b ? [{ key: `${l.from}-${l.to}`, word: l.word, ...linkPath(a, b) }] : [];
    }));
  }, [card, columns, linkKey, screens.length]);
  return (
    <section class="bd-map" aria-label="Map of your app's screens">
      <div class="bd-map-board" ref={board} style={{ "--bd-map-card": `${card}px`, "--bd-map-gap": `${MAP_GAP}px` }}>
        {lines.length > 0 && (
          <svg class="bd-map-lines" aria-hidden="true">{lines.map((l) => <path key={l.key} d={l.d} />)}</svg>
        )}
        {card > 0 && (
          <ul {...grid.props} class="bd-map-list">
            {screens.map((s, i) => (
              <li key={s.name} class="bd-map-card" data-screen={i} data-grid-cell>
                <button type="button" data-grid-focus tabIndex={grid.tabIndex(i)} class="bd-map-open" aria-current={i === at ? "page" : undefined} onClick={() => onOpen(s.name)} aria-label={`Open ${s.name}`}>
                  <ScreenPictureFrame doc={docOf(pictures, s.name)} width={card} />
                </button>
                <span class="bd-map-foot">
                  <span class="bd-map-text"><b class="ell">{s.name}</b>{s.about && <span class="bd-map-about muted">{s.about}</span>}</span>
                  <Button size="sm" tabIndex={grid.tabIndex(i)} onClick={() => onChange(s.name)} label={`Change ${s.name}`} title={screensByHand ? "Its name, its place and what it shows" : STARTS}>Change</Button>
                </span>
              </li>
            ))}
            <li class="bd-map-card" data-grid-cell>
              <button type="button" data-grid-focus tabIndex={grid.tabIndex(screens.length)} class="bd-map-add" style={{ height: `${Math.round((card * SHOT_HEIGHT) / SHOT_WIDTH)}px` }} onClick={onAdd}>
                <Icon name="plus" size={16} />Add a screen
              </button>
            </li>
          </ul>
        )}
        {lines.map((l) => <span key={l.key} class="bd-map-word" aria-hidden="true" style={{ left: `${l.x}px`, top: `${l.y}px` }}>{l.word}</span>)}
      </div>
      {keeps.length > 0 && (
        <div class="bd-map-keeps">
          <h2 class="bd-rail-h">What it keeps</h2>
          <ul>
            {keeps.map((k) => (
              <li key={k.name}><button type="button" class="bd-map-keep" title={`${k.fields}. Press to ${byHand ? "change them" : "keep one more detail"}.`} onClick={() => onKeep(k.name)}>{k.name}</button></li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
