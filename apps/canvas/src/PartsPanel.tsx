// The library of parts beside the board (parts.ts): find one, put a copy of it on the board by pressing it or dragging it there,
// name it, delete it, go to its original. On top, when a copy is selected, what that copy has of its own and how to give it back.
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { agoInline, Badge, Button, Dialog, EmptyState, Field, IconButton, MenuItem, Popover, Skeleton } from "@mini/kit";
import { cleanTitle, TITLE_MAX } from "./boards";
import { hintText } from "./CommandMenu";
import type { ShapeId } from "./model";
import { changeWords, findParts, PART_LARGE, partLeftWords, type Changed, type Part, type PartDrawing } from "./parts";
import type { PartActs } from "./PartBar";
import { PartGlyph, PartPicture } from "./PartPicture";
import type { Palette } from "./render";
import type { Pt } from "./tools";
import { leavingProps, PANE_EXIT_MS, useLeaving } from "./useLeaving";
import type { PartHere } from "./useParts";
import type { PartsStore } from "./usePartsRoom";

const TILE = { w: 112, h: 80 };
/** How far a press moves before it drags the part instead of placing it. */
const DRAG = 6;

export function MakePartDialog({ given, drawing, shapes, left, large, wrap, store, busy, palette, onMake, onClose }: {
  given: string; drawing: PartDrawing; shapes: number; left: number; large: boolean; /** The shapes get a frame of their own. */ wrap: boolean;
  store: PartsStore; busy: boolean; palette: () => Palette | null; onMake(title: string): void; onClose(): void;
}) {
  const [title, setTitle] = useState(given), name = cleanTitle(title);
  const taken = store.list.some((p) => p.title.toLocaleLowerCase() === name.toLocaleLowerCase());
  const ready = !busy && !large && !!name && store.state === "ready" && store.live, make = () => { if (ready) onMake(name); };
  return (
    <Dialog title="Make a part" sub={store.team ? `Everyone in ${store.where} can place copies of it on any board.` : "Place copies of it on any board. They all follow this one."} width={400} onClose={onClose} first="input" class="canvas-make-part"
      footer={<><Button kind="ghost" onClick={onClose}>Cancel</Button><Button kind="primary" disabled={!ready} busy={busy} onClick={make}>Make part</Button></>}>
      <div class="part-well part-well-wide"><PartPicture drawing={drawing} w={340} h={148} palette={palette} /></div>
      <Field label="Name" value={title} placeholder="Button, card, header…" onInput={(t) => setTitle(t.slice(0, TITLE_MAX))} onEnter={make} hint={taken ? "Another part has this name already." : undefined} />
      <p class="part-note">{wrap ? `${shapes === 1 ? "This shape gets" : "These shapes get"} a see-through frame, which is the original. ` : "This frame is the original. "}Change it and every copy follows.</p>
      {left > 0 && <p class="part-note">{partLeftWords(left)}</p>}
      {large && <p class="part-note" role="alert">{PART_LARGE}</p>}
      {store.state === "failed" && <p class="part-note" role="alert">Parts could not be read here, so nothing can be kept now.</p>}
      {store.state === "ready" && !store.live && <p class="part-note" role="alert">You are offline. A part can be made when you are back online.</p>}
    </Dialog>
  );
}

function Rename({ was, onDone }: { was: string; onDone(title: string | null, back: boolean): void }) {
  const field = useRef<HTMLInputElement>(null), ended = useRef(false);
  useEffect(() => { field.current?.focus(); field.current?.select(); }, []);
  const end = (keep: boolean, back: boolean) => { if (!ended.current) { ended.current = true; onDone(keep ? field.current?.value ?? null : null, back); } };
  return <input ref={field} class="inp part-rename" aria-label="Part name" defaultValue={was} maxLength={TITLE_MAX} onBlur={() => end(true, false)}
    onKeyDown={(e) => { if (e.isComposing || (e.key !== "Enter" && e.key !== "Escape")) return; e.preventDefault(); e.stopPropagation(); end(e.key === "Enter", true); }} />;
}

export interface PartsPanelProps {
  open: boolean; store: PartsStore; canEdit: boolean; canMake: boolean; palette: () => Palette | null;
  /** How many of a part stand on this board. */
  counts(key: string): number;
  here: PartHere | null; changes: readonly Changed[];
  acts: (Omit<PartActs, "reset"> & { reset(ids?: readonly ShapeId[]): void; pick(id: ShapeId): void }) | null;
  nameOf(id: ShapeId): string; boardName(board: string | null): string | undefined; board: string | null;
  onMake(): void; onPlace(p: Part, at?: Pt): void; onEdit(p: Part): void; onRename(p: Part, title: string): void; onRemove(p: Part): void;
  /** A point on screen as a point of the board, or null when it is not over the board. */
  toBoard(client: Pt): Pt | null;
  onClose(): void;
}

export function PartsPanel(p: PartsPanelProps): ComponentChildren {
  const still = typeof document !== "undefined" && document.documentElement.dataset.motion === "reduced";
  const pane = useLeaving(p.open, still ? 0 : PANE_EXIT_MS);
  return pane.mounted ? <Pane {...p} leaving={pane.leaving} /> : null;
}

function Pane(p: PartsPanelProps & { leaving: boolean }) {
  const { store, here } = p;
  const [query, setQuery] = useState(""), [naming, setNaming] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; of: Part } | null>(null);
  const [drag, setDrag] = useState<{ part: Part; x: number; y: number; over: boolean } | null>(null);
  const press = useRef<{ part: Part; x: number; y: number; moved: boolean } | null>(null), root = useRef<HTMLElement>(null);
  const shown = findParts(store.list, query), any = store.list.length > 0;
  const back = (key: string) => requestAnimationFrame(() => root.current?.querySelector<HTMLElement>(`[data-part="${key}"]`)?.focus());
  // The tile that had the keyboard was deleted: the first one takes it, or the panel, so it does not fall out of it.
  const before = useRef(store.list.length);
  useEffect(() => {
    const fewer = store.list.length < before.current;
    before.current = store.list.length;
    if (fewer && !naming && (!document.activeElement || document.activeElement === document.body)) (root.current?.querySelector<HTMLElement>(".part-tile") ?? root.current)?.focus();
  }, [store.list.length]);
  // Arrow keys go from tile to tile as they stand, two in a row.
  const walk = (e: KeyboardEvent) => {
    const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: 2, ArrowUp: -2 }[e.key];
    const tiles = [...(root.current?.querySelectorAll<HTMLElement>(".part-tile") ?? [])], at = tiles.indexOf(e.target as HTMLElement);
    if (step === undefined || at < 0) return;
    e.preventDefault(); e.stopPropagation();
    tiles[Math.max(0, Math.min(tiles.length - 1, at + step))]?.focus();
  };
  const sub = (part: Part): string => {
    const n = p.counts(part.key), mine = part.home?.board === p.board;
    return n ? `${n} on this board` : !mine && part.home ? p.boardName(part.home.board) ?? "Another board" : `Changed ${agoInline(part.at)}`;
  };
  return (
    <section ref={root} class="layers-pane parts-pane" aria-label="Parts" tabIndex={-1} {...leavingProps(p.leaving)} onKeyDown={(e) => {
      if (e.key !== "Escape" || e.defaultPrevented || e.isComposing || e.repeat || p.leaving) return;
      e.preventDefault(); e.stopPropagation();
      p.onClose();
    }}>
      <header class="layers-head chat-head"><h2 class="chat-title">Parts{any && <span class="layers-total"><span class="sr-only">, </span><Badge>{String(store.list.length)}</Badge></span>}</h2><IconButton icon="x" label="Close parts" onClick={p.onClose} /></header>
      <div class="parts-body">
        {here && p.acts && <Selected p={p} here={here} acts={p.acts} />}
        {store.state === "waiting" && <div class="parts-grid" role="status" aria-label="Looking for parts">{[0, 1, 2, 3].map((i) => <span key={i} class="part-cell"><span class="part-well"><Skeleton width="60%" height={28} radius={6} /></span><Skeleton width="70%" height={9} /></span>)}</div>}
        {store.state === "failed" && <div class="panel-empty"><EmptyState icon="cloudoff" title="Parts could not be read" sub="The copies on this board stay as they are." action={<Button size="sm" onClick={store.retry}>Try again</Button>} /></div>}
        {store.state === "ready" && !store.live && any && <p class="part-note parts-line" role="status">You are offline. Copies can be placed; parts can be changed when you are back online.</p>}
        {store.state === "ready" && !any && (
          <div class="panel-empty"><EmptyState icon="puzzle" title="No parts yet" sub={p.canEdit ? "Draw something you will use again, a button or a card. Select it and make it a part: every copy follows the original." : "Nobody has made a part here yet."}
            action={p.canEdit ? <Button kind="primary" size="sm" disabled={!p.canMake} onClick={p.onMake}>Make a part</Button> : undefined} />
            {p.canEdit && !p.canMake && <p class="part-note parts-hint">Select a shape or a frame first.</p>}
          </div>
        )}
        {store.state === "ready" && any && <>
          {(store.list.length > 4 || query) && <div class="layers-find"><Field icon="search" ariaLabel="Find a part" placeholder="Find a part" value={query} onInput={setQuery} /></div>}
          {!shown.length && <p class="part-note parts-line" role="status">No part matches “{query.trim()}”.</p>}
          <ul class="parts-grid" onKeyDown={walk}>
            {shown.map((part) => (
              <li key={part.key} class="part-cell" data-dragging={drag?.part.key === part.key ? "" : undefined}>
                <button type="button" class="part-tile" data-part={part.key} disabled={!p.canEdit} title={p.canEdit ? "Press to place a copy, or drag it onto the board" : undefined} aria-label={`Place a copy of ${part.title}, ${sub(part)}`}
                  onPointerDown={(e) => { if (e.button !== 0 || !p.canEdit) return; press.current = { part, x: e.clientX, y: e.clientY, moved: false }; if (e.pointerType !== "touch") e.currentTarget.setPointerCapture?.(e.pointerId); }}
                  onPointerMove={(e) => {
                    const at = press.current;
                    if (!at || e.pointerType === "touch" || (!at.moved && Math.hypot(e.clientX - at.x, e.clientY - at.y) < DRAG)) return;
                    at.moved = true;
                    setDrag({ part, x: e.clientX, y: e.clientY, over: !!p.toBoard({ x: e.clientX, y: e.clientY }) });
                  }}
                  onPointerUp={(e) => {
                    const at = press.current, to = at?.moved ? p.toBoard({ x: e.clientX, y: e.clientY }) : null;
                    setDrag(null);
                    if (to) p.onPlace(part, to);
                    // The click that follows a drag places nothing more.
                    if (at?.moved) setTimeout(() => { press.current = null; }, 0); else press.current = null;
                  }}
                  onPointerCancel={() => { press.current = null; setDrag(null); }}
                  onKeyDown={(e) => { if (e.key === "Escape" && drag) { e.preventDefault(); e.stopPropagation(); press.current = null; setDrag(null); } }}
                  onClick={() => { if (!press.current?.moved) p.onPlace(part); }}>
                  <span class="part-well"><PartPicture drawing={part.drawing} w={TILE.w} h={TILE.h} palette={p.palette} /></span>
                </button>
                {naming === part.key ? <Rename was={part.title} onDone={(t, keys) => { setNaming(null); if (keys) back(part.key); if (t !== null && cleanTitle(t) && cleanTitle(t) !== part.title) p.onRename(part, t); }} />
                  : <span class="part-label"><span class="part-title" title={part.title}>{part.title}</span><span class="part-sub">{sub(part)}</span></span>}
                <span class="part-more"><IconButton icon="more" label={`More for ${part.title}`} haspopup="menu" onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu({ x: r.right - 200, y: r.bottom + 4, of: part }); }} /></span>
              </li>
            ))}
          </ul>
          {p.canEdit && <div class="parts-foot"><Button size="sm" icon="plus" disabled={!p.canMake} title={p.canMake ? undefined : "Select a shape or a frame first"} onClick={p.onMake}>Make a part of the selection</Button></div>}
        </>}
      </div>
      {menu && (
        <Popover x={menu.x} y={menu.y} width={200} label={`More for ${menu.of.title}`} onClose={() => setMenu(null)}>
          {p.canEdit && <MenuItem icon="plus" onClick={() => { setMenu(null); p.onPlace(menu.of); }}>Place a copy</MenuItem>}
          <MenuItem icon="edit" onClick={() => { setMenu(null); p.onEdit(menu.of); }}>{p.canEdit ? "Edit original" : "Go to original"}</MenuItem>
          {store.mayWrite && <MenuItem icon="text" disabled={!store.live} onClick={() => { setMenu(null); setNaming(menu.of.key); }}>Rename</MenuItem>}
          {store.mayWrite && <MenuItem icon="trash" danger disabled={!store.live} onClick={() => { setMenu(null); p.onRemove(menu.of); }}>{store.team ? "Delete for everyone" : "Delete part"}</MenuItem>}
        </Popover>
      )}
      {drag && <div class="part-ghost" data-over={drag.over ? "" : undefined} style={{ left: drag.x, top: drag.y }} aria-hidden="true"><PartPicture drawing={drag.part.drawing} w={TILE.w} h={TILE.h} palette={p.palette} /></div>}
    </section>
  );
}

/** What the selected copy has of its own, each with its way back; for an original, that others follow it. */
function Selected({ p, here, acts }: { p: PartsPanelProps; here: PartHere; acts: NonNullable<PartsPanelProps["acts"]> }) {
  const known = p.store.state === "ready", title = here.part?.title ?? p.nameOf(here.root), MOST = 6;
  const [all, setAll] = useState(false), rows = all ? p.changes : p.changes.slice(0, MOST);
  return (
    <section class="part-here" aria-label={here.copy ? `This copy of ${title}` : `The original of ${title}`}>
      <h3 class="part-here-title"><PartGlyph copy={here.copy} /><span>{here.copy ? `Copy of ${title}` : `${title}, the original`}</span></h3>
      {!here.copy ? <p class="part-note">{known && !here.part ? "It is not in Parts any more, so copies no longer follow it." : "Change it and every copy follows, on this board and on others."}</p>
        : known && !here.part ? <p class="part-note">This part was deleted. The copy stays as it is.</p>
        : !p.changes.length ? <p class="part-note">Same as the original. {p.canEdit ? `Double-click its words, or hold ${hintText("Mod")} and click a piece, to change them on this copy only.` : ""}</p>
        : <ul class="part-changes">
          {rows.map((c) => (
            <li key={c.id}>
              <button type="button" class="part-change" onClick={() => acts.pick(c.id)}><span class="part-change-name">{p.nameOf(c.id)}</span><span class="part-change-what">{changeWords(c.what)}</span></button>
              {p.canEdit && <IconButton icon="undo" size={14} label={`Reset ${p.nameOf(c.id)}`} onClick={() => acts.reset([c.id])} />}
            </li>
          ))}
        </ul>}
      {!all && p.changes.length > MOST && <Button size="sm" kind="ghost" onClick={() => setAll(true)}>Show all {String(p.changes.length)}</Button>}
      <div class="part-here-acts">
        {here.copy && here.part && <Button size="sm" onClick={acts.edit}>Edit original</Button>}
        {here.copy && p.canEdit && p.changes.length > 1 && <Button size="sm" kind="ghost" onClick={() => acts.reset()}>Reset all</Button>}
        {here.copy && p.canEdit && <Button size="sm" kind="ghost" onClick={acts.detach}>Detach</Button>}
        {!here.copy && here.part && p.canEdit && <Button size="sm" onClick={acts.place}>Place a copy</Button>}
      </div>
    </section>
  );
}
