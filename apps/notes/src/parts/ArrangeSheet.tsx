// "Move and split parts of a note" (labs): the note as its headings, to put in order. Nothing is written from here: every step
// is on a copy (model.ts), each with its Undo, and "Update note" hands the whole result to useParts.tsx at once. The rows are
// drawn only where they show, so a note of thousands of parts opens as fast as one of ten.
import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Banner, Button, Icon, IconButton, MenuItem, Popover, Sheet, formatShortcut, isApplePlatform, useListMotion } from "@mini/kit";
import { titleOf } from "../core";
import { plainTitle } from "../outline/headings";
import { copyText } from "./copyText";
import { drop, keepHere, moveBy, moveLevel, moveTo, partText, placeWords, placesFor, readParts, rowsOf, takeOut, todosOf, topCount, wordsOf, write, writeSplit, type Doc, type Moved, type Part, type Row, type Step, type Work, type Written } from "./model";
import "./parts.css";

const WIDTH = 560;
/** Notes made in one go: more than this is hard to look through first, and to take back. */
export const SPLIT_MOST = 100;
/** A note with more parts than this opens with only its top ones showing. */
const FOLD_FROM = 120;
const AROUND = 8;

export interface ArrangeSheetProps {
  title: string;
  work: Work; keep: (work: Work) => void;
  /** The titles there are already: a new note does not take one of them. */
  titles: readonly string[];
  /** The note is not the text this began with any more, or may not be changed now. */
  stale: boolean; fixed: boolean;
  /** How many new notes are made so far, while the note is being updated. */
  busy: { done: number; of: number } | null;
  /** Why the last try changed nothing; `newer` when there is a newer version to show. */
  failed: { why: string; newer?: boolean } | null;
  onNewer: () => void;
  onApply: (written: Written, doc: Doc, pick: number | null) => void;
  onAgain: () => void; onClose: () => void;
}

export function ArrangeSheet({ title, work: first, keep, titles, stale, fixed, busy, failed, onNewer, onApply, onAgain, onClose }: ArrangeSheetProps) {
  const [work, setWork] = useState(first);
  const [splitting, setSplitting] = useState(false);
  const step = work.steps[work.steps.length - 1] as Step, { doc } = step;
  const change = (steps: readonly Step[]) => { const next = { ...work, steps }; keep(next); setWork(next); };
  const written = useMemo(() => write(doc, titles), [doc, titles]);
  const changed = work.steps.length > 1 && written.text !== work.base;
  const empty = !written.text.trim();
  const now = plainTitle(titleOf(written.text)), named = !empty && now !== plainTitle(titleOf(work.base));
  const blocked = stale || fixed || busy !== null;
  const tops = useMemo(() => topCount(doc.parts), [doc]);

  // Nothing done yet: a newer text takes the place of this one without a word.
  useEffect(() => { if (stale && work.steps.length === 1 && !busy) onAgain(); }, [stale]);

  const notices = (
    <>
      {stale && <Banner tone="warn" title="This note changed while you were arranging it" action={<Button size="sm" onClick={onAgain}>Start again</Button>}>Your arrangement is of the text as it was, so it can't be used on the new one. Start again to arrange the note as it is now.</Banner>}
      {failed && !stale && <Banner tone="warn" action={failed.newer && <Button size="sm" onClick={onNewer}>Show the newer version</Button>}>{failed.why}</Banner>}
    </>
  );
  const making = busy && <span class="arr-said" role="status">{busy.of ? `Making note ${Math.min(busy.done + 1, busy.of)} of ${busy.of}…` : "Updating the note…"}</span>;

  if (splitting) {
    return (
      <SplitView title={title} doc={doc} titles={titles} notices={notices} making={making} blocked={blocked} onClose={onClose}
        onBack={() => setSplitting(false)} onSplit={(w) => onApply(w, doc, null)} />
    );
  }
  return (
    <Sheet title="Arrange the parts" sub={title} width={WIDTH} scrim onClose={onClose} footer={
      <>
        {tops > 1 && !busy && <span class="arr-left"><Button kind="ghost" disabled={blocked} onClick={() => setSplitting(true)}>Split into notes…</Button></span>}
        {making}
        <Button onClick={onClose}>{busy?.of ? "Stop" : "Cancel"}</Button>
        <Button kind="primary" disabled={!changed || empty || blocked} busy={!!busy} onClick={() => onApply(written, doc, step.pick)}>Update note</Button>
      </>}>
      <div class="arr">
        {notices}
        <PartList step={step} canUndo={work.steps.length > 1} fixed={blocked} names={new Map(written.notes.map((n) => [n.id, n.name]))}
          onStep={(s) => change([...work.steps, s])} onPick={(pick) => change([...work.steps.slice(0, -1), { ...step, pick }])}
          onUndo={() => { const back = work.steps[work.steps.length - 2]; if (back) change([...work.steps.slice(0, -2), { ...back, said: "Undone." }]); }} />
        {(empty || named) && <p class="arr-note" role="status">{empty ? "Nothing would be left in this note, so it can't be updated like this. To delete the note itself, use More, Delete note." : <>The note will be called <b dir="auto">{now}</b>, after its new first line.</>}</p>}
      </div>
    </Sheet>
  );
}

interface Seen { part: Part; row: Row; i: number; folded: boolean }

function PartList({ step, canUndo, fixed, names, onStep, onPick, onUndo }: {
  step: Step; canUndo: boolean; fixed: boolean; names: ReadonlyMap<number, string>;
  onStep: (s: Step) => void; onPick: (id: number) => void; onUndo: () => void;
}) {
  const { doc, said } = step, { parts, lead } = doc;
  const rows = useMemo(() => rowsOf(parts), [parts]);
  const [closed, setClosed] = useState<ReadonlySet<number>>(() => new Set(parts.length > FOLD_FROM ? parts.filter((_p, i) => (rows[i]?.end ?? 0) > i + 1).map((p) => p.id) : []));
  const seen = useMemo(() => {
    const out: Seen[] = [];
    for (let i = 0; i < parts.length;) {
      const part = parts[i], row = rows[i];
      if (!part || !row) break;
      const folded = closed.has(part.id) && row.end > i + 1;
      out.push({ part, row, i, folded });
      i = folded ? row.end : i + 1;
    }
    return out;
  }, [parts, rows, closed]);
  const at = Math.max(0, seen.findIndex((s) => s.part.id === step.pick)), here = seen[at];
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [told, setTold] = useState<string | null>(null);
  useEffect(() => setTold(null), [step]);

  const tree = useRef<HTMLDivElement>(null), box = useRef<HTMLDivElement>(null);
  // Every row is as tall as the first: where one is follows from its number, also for those that are not drawn.
  const [size, setSize] = useState({ row: 0, view: 0, top: 0 });
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const read = () => setSize({ row: el.querySelector<HTMLElement>("[role=treeitem]")?.offsetHeight ?? 0, view: el.clientHeight, top: el.scrollTop });
    read();
    el.addEventListener("scroll", read, { passive: true });
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => { el.removeEventListener("scroll", read); ro.disconnect(); };
  }, []);
  const from = size.row ? Math.max(0, Math.floor(size.top / size.row) - AROUND) : 0;
  const to = size.row ? Math.min(seen.length, Math.ceil((size.top + size.view) / size.row) + AROUND) : seen.length;
  const leadTop = () => (tree.current?.offsetTop ?? 0);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || !size.row) return;
    const y = leadTop() + at * size.row;
    if (y < el.scrollTop) el.scrollTop = at ? y - size.row / 2 : 0;
    else if (y + size.row > el.scrollTop + el.clientHeight) el.scrollTop = y + size.row * 1.5 - el.clientHeight;
  }, [at, step, size.row]);
  useListMotion(tree, useMemo(() => seen.map((s) => String(s.part.id)), [seen]), { layout: [...closed].length.toString() });

  // The keyboard starts in the list, and comes back to it from a button that has nothing left to do.
  useEffect(() => { tree.current?.focus({ preventScroll: true }); }, []);
  useEffect(() => {
    const on = document.activeElement;
    if (!on || on === document.body || (on as HTMLButtonElement).disabled) tree.current?.focus({ preventScroll: true });
  }, [step]);

  // ---------------------------------------------------------------- the steps
  const put = (next: Moved | null, words: (parts: readonly Part[], at: number) => string) => {
    if (!next || fixed) return;
    const part = next.parts[next.at];
    if (part) { openTo(next.parts, next.at); onStep({ doc: { ...doc, parts: next.parts }, pick: part.id, said: words(next.parts, next.at) }); }
  };
  /** What now holds the part is opened, so it is not lost from sight. */
  const openTo = (all: readonly Part[], i: number) => {
    const into = rowsOf(all), ids: number[] = [];
    for (let k = into[i]?.parent ?? -1; k >= 0; k = into[k]?.parent ?? -1) ids.push(all[k]?.id ?? -1);
    if (ids.some((id) => closed.has(id))) setClosed(new Set([...closed].filter((id) => !ids.includes(id))));
  };
  const name = here?.part.title ?? "";
  const nowAt = (all: readonly Part[], i: number) => `“${name}” is now ${placeWords(all, i)}.`;
  const move = (by: -1 | 1) => here && put(moveBy(parts, here.i, by), nowAt);
  const level = (way: "in" | "out") => here && put(moveLevel(parts, here.i, way), (all, i) => `“${name}” is ${way === "in" ? "a level in" : "a level out"}, ${placeWords(all, i)}.`);
  const own = () => here && !fixed && onStep({ doc: { ...doc, parts: takeOut(parts, here.i) }, pick: here.part.id, said: `“${name}” will be its own note, with a link here.` });
  const stay = () => here && !fixed && onStep({ doc: { ...doc, parts: keepHere(parts, here.i) }, pick: here.part.id, said: `“${name}” stays in this note.` });
  const remove = () => {
    if (!here || fixed) return;
    const next = drop(doc, here.i), pick = next.parts[here.i] ?? next.parts[next.parts.length - 1];
    onStep({ doc: next, pick: pick?.id ?? -1, said: `“${name}” is deleted${here.row.end > here.i + 1 ? " with everything under it" : ""}.` });
  };
  const copy = async () => { if (here) setTold(await copyText(partText(doc, here.i)) ? `Copied “${name}”.` : "Could not copy."); };
  const fold = (s: Seen, shut: boolean) => { const next = new Set(closed); if (shut) next.add(s.part.id); else next.delete(s.part.id); setClosed(next); };

  const can = useMemo(() => {
    if (!here || fixed) return { up: false, down: false, in: false, out: false };
    const places = placesFor(parts, here.i), k = places.indexOf(here.i);
    return { up: k > 0, down: k < places.length - 1, in: !!moveLevel(parts, here.i, "in"), out: !!moveLevel(parts, here.i, "out") };
  }, [parts, here?.i, fixed]);

  const onKey = (e: KeyboardEvent) => {
    if (e.isComposing) return;
    const mod = isApplePlatform() ? e.metaKey : e.ctrlKey, plain = !e.altKey && !e.metaKey && !e.ctrlKey && !e.shiftKey;
    if (mod && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "z") { if (canUndo && !fixed) onUndo(); }
    else if (e.target !== tree.current) return;
    else if (e.altKey && !mod && (e.key === "ArrowUp" || e.key === "ArrowDown")) move(e.key === "ArrowUp" ? -1 : 1);
    else if (e.altKey && !mod && (e.key === "ArrowLeft" || e.key === "ArrowRight")) level(e.key === "ArrowLeft" ? "out" : "in");
    else if (mod && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "c" && here && !here.part.took) void copy();
    else if (!plain || !here) return;
    else if (e.key === "ArrowUp" || e.key === "ArrowDown") pick(at + (e.key === "ArrowUp" ? -1 : 1));
    else if (e.key === "Home" || e.key === "End") pick(e.key === "Home" ? 0 : seen.length - 1);
    else if (e.key === "ArrowLeft") { if (here.row.end > here.i + 1 && !here.folded) fold(here, true); else pick(seen.findIndex((s) => s.i === here.row.parent)); }
    else if (e.key === "ArrowRight") { if (here.folded) fold(here, false); else if (here.row.end > here.i + 1) pick(at + 1); }
    else if (e.key === "Delete" || e.key === "Backspace") remove();
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  const pick = (k: number) => { const s = seen[k]; if (s) onPick(s.part.id); };

  // ---------------------------------------------------------------- dragging
  const [drag, setDrag] = useState<{ i: number; to: number; y: number; depth: number } | null>(null);
  const letGo = useRef<(() => void) | null>(null);
  useEffect(() => () => letGo.current?.(), []);
  const onDown = (e: PointerEvent) => {
    const el = (e.target as HTMLElement).closest<HTMLElement>("[data-part]"), s = seen.find((x) => String(x.part.id) === el?.dataset.part), view = box.current;
    if (!s || !view || e.button !== 0 || (e.target as HTMLElement).closest(".arr-fold")) return;
    onPick(s.part.id);
    // A finger on a row scrolls the list; on the handle it moves the part.
    if (fixed || !size.row || (e.pointerType === "touch" && !(e.target as HTMLElement).closest(".arr-grip"))) return;
    const places = placesFor(parts, s.i), end = rows[s.i]?.end ?? s.i + 1, startY = e.clientY;
    const spots = places.map((i) => ({ i, k: i === parts.length ? seen.length : seen.findIndex((x) => x.i === i) })).filter((p) => p.k >= 0);
    let y = startY, on = false, frame = 0, target = s.i;
    const follow = () => {
      const r = view.getBoundingClientRect(), edge = size.row;
      const push = y < r.top + edge ? y - r.top - edge : y > r.bottom - edge ? y - r.bottom + edge : 0;
      if (push) view.scrollTop += push / 6;
      const line = (y - r.top + view.scrollTop - leadTop()) / size.row;
      let best = spots[0];
      for (const p of spots) if (best && Math.abs(p.k - line) < Math.abs(best.k - line)) best = p;
      if (best) {
        target = best.i;
        const mine = parts[s.i]?.level ?? 1;
        let over = best.i - 1;
        while (over >= 0 && ((over >= s.i && over < end) || (parts[over]?.level ?? 0) >= mine)) over--;
        setDrag({ i: s.i, to: best.i, y: best.k * size.row, depth: over < 0 ? 0 : (rows[over]?.depth ?? 0) + 1 });
      }
      frame = requestAnimationFrame(follow);
    };
    const onMove = (m: PointerEvent) => { y = m.clientY; if (!on && Math.abs(y - startY) > 4) { on = true; follow(); } if (on) m.preventDefault(); };
    const stop = () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("pointermove", onMove); window.removeEventListener("pointerup", onUp); window.removeEventListener("pointercancel", stop); window.removeEventListener("keydown", onEsc, true);
      letGo.current = null;
      setDrag(null);
    };
    const onUp = () => { stop(); if (on && target !== s.i && target !== end) put(moveTo(parts, s.i, target), (all, i) => `“${s.part.title}” is now ${placeWords(all, i)}.`); };
    const onEsc = (k: KeyboardEvent) => { if (on && k.key === "Escape") { k.preventDefault(); k.stopPropagation(); stop(); } };
    window.addEventListener("pointermove", onMove); window.addEventListener("pointerup", onUp); window.addEventListener("pointercancel", stop); window.addEventListener("keydown", onEsc, true);
    letGo.current = stop;
  };

  const words = told ?? said;
  const leadWords = lead.body.trim();
  const inPick = (i: number) => !!here && i > here.i && i < here.row.end;
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: keys of the list and of the buttons over it, which are the controls
    <div class="arr-list" onKeyDown={onKey}>
      <div class="arr-tools" role="toolbar" aria-label={name ? `Change ${name}` : "Change the part"}>
        <Button size="sm" icon="up" title={`Move up (${formatShortcut("Alt+ArrowUp")})`} disabled={!can.up} onClick={() => move(-1)}>Up</Button>
        <Button size="sm" icon="down" title={`Move down (${formatShortcut("Alt+ArrowDown")})`} disabled={!can.down} onClick={() => move(1)}>Down</Button>
        <span class="arr-gap" />
        <Button size="sm" icon="left" title={`A level out (${formatShortcut("Alt+ArrowLeft")})`} disabled={!can.out} onClick={() => level("out")}>Out</Button>
        <Button size="sm" icon="right" title={`A level in, under the part before it (${formatShortcut("Alt+ArrowRight")})`} disabled={!can.in} onClick={() => level("in")}>In</Button>
        <span class="arr-gap" />
        {here?.part.took ? <Button size="sm" disabled={fixed} onClick={stay}>Keep it in this note</Button> : (
          <>
            <Button size="sm" icon="note" disabled={fixed || !here} onClick={own}>Make its own note</Button>
            <IconButton icon="more" label="More for this part" haspopup="menu" expanded={!!menu} disabled={!here} onClick={(e) => { const b = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu(menu ? null : { x: Math.max(8, b.right - 200), y: b.bottom + 4 }); }} />
          </>
        )}
      </div>
      <div class="arr-say">
        <span role="status" title={words || undefined}>{words}</span>
        {!words && <span class="arr-hint">Drag a part, or hold {isApplePlatform() ? "⌥" : "Alt"} and press an arrow key. What is under a part moves with it.</span>}
        {canUndo && <Button size="sm" kind="ghost" disabled={fixed} onClick={onUndo}>Undo</Button>}
      </div>
      <div class="arr-scroll" ref={box}>
        {leadWords && (
          <div class="arr-lead">
            <span class="arr-text"><span class="arr-title" dir="auto">{plainTitle(titleOf(lead.body))}</span><span class="arr-first">Stays at the top</span></span>
          </div>
        )}
        <div ref={tree} class="arr-tree" role="tree" aria-label="Parts of the note" tabIndex={0} aria-activedescendant={here ? `part-${here.part.id}` : undefined} data-dragging={drag ? "" : undefined} onPointerDown={onDown}
          style={size.row ? { paddingTop: from * size.row, paddingBottom: (seen.length - to) * size.row } : undefined}>
          {seen.slice(from, to).map((s) => (
            <PartRow key={s.part.id} seen={s} picked={s === here} under={inPick(s.i)} moving={!!drag && s.i >= drag.i && s.i < (rows[drag.i]?.end ?? 0)} name={names.get(s.part.id)} onFold={() => fold(s, !s.folded)} />
          ))}
          {drag && <div class="arr-drop" aria-hidden="true" style={{ top: drag.y, "--depth": drag.depth }} />}
        </div>
        {!parts.length && <p class="arr-none">No parts are left. Undo brings them back.</p>}
      </div>
      {menu && (
        <Popover x={menu.x} y={menu.y} width={200} label="More for this part" onClose={() => setMenu(null)}>
          <MenuItem icon="copy" shortcut={formatShortcut("Mod+C")} onClick={() => { setMenu(null); void copy(); }}>Copy this part</MenuItem>
          <MenuItem icon="trash" danger disabled={fixed} onClick={() => { setMenu(null); remove(); }}>Delete this part</MenuItem>
        </Popover>
      )}
    </div>
  );
}

function PartRow({ seen: { part, row, i, folded }, picked, under, moving, name, onFold }: { seen: Seen; picked: boolean; under: boolean; moving: boolean; name: string | undefined; onFold: () => void }) {
  const holds = row.end > i + 1;
  return (
    // biome-ignore lint/a11y/useFocusableInteractive: the tree has the keyboard and names the row it is at (aria-activedescendant)
    <div id={`part-${part.id}`} class="arr-row" role="treeitem" data-part={part.id} data-flip-key={part.id} aria-level={row.depth + 1} aria-posinset={row.pos} aria-setsize={row.size} aria-selected={picked} aria-expanded={holds ? !folded : undefined}
      data-under={under ? "" : undefined} data-moving={moving ? "" : undefined} style={{ "--depth": row.depth }}>
      <span class="arr-grip" aria-hidden="true" title="Drag to move" />
      <span class="arr-fold" aria-hidden="true" onClick={holds ? onFold : undefined}>{part.took ? <Icon name="note" size={14} /> : holds && <Icon name={folded ? "right" : "down"} size={14} />}</span>
      <span class="arr-text">
        <span class="arr-title" dir="auto" title={part.title}>{part.took ? name ?? part.title : part.title}</span>
        <span class="arr-first" dir="auto">{part.took ? "Its own note, with a link here" : part.first}</span>
      </span>
      <span class="arr-meta"><span>{wordsOf(row.words)}</span>{row.open > 0 && <span>{todosOf(row.open)}</span>}</span>
    </div>
  );
}

const LINKS_SHOWN = 6;

function SplitView({ title, doc, titles, notices, making, blocked, onBack, onSplit, onClose }: {
  title: string; doc: Doc; titles: readonly string[]; notices: ComponentChildren; making: ComponentChildren; blocked: boolean;
  onBack: () => void; onSplit: (w: Written) => void; onClose: () => void;
}) {
  const written = useMemo(() => writeSplit(doc, titles), [doc, titles]);
  // The ones that are listed in the note: a part already taken out of another is not.
  const notes = written.notes, links = written.text.split("\n").flatMap((l) => /^- \[\[(.+)\]\]\r?$/.exec(l)?.[1] ?? []).slice(-topCount(doc.parts));
  const many = notes.length > SPLIT_MOST, before = readParts(written.text).lead.body || written.text;
  const intro = before.split(/\r?\n/).slice(1).find((l) => l.trim() && !/^- \[\[/.test(l)) ?? "";
  const go = useRef<HTMLDivElement>(null);
  useEffect(() => { go.current?.focus({ preventScroll: true }); }, []);
  return (
    <Sheet title="Split into notes" sub={title} width={WIDTH} scrim onClose={onClose} footer={
      <>
        <span class="arr-left"><Button kind="ghost" icon="left" disabled={blocked && !!making} onClick={onBack}>Back</Button></span>
        {making}
        {making && <Button onClick={onClose}>Stop</Button>}
        <Button kind="primary" disabled={blocked || many} busy={!!making} onClick={() => onSplit(written)}>{`Make ${notes.length.toLocaleString()} notes`}</Button>
      </>}>
      {notices}
      <p class="split-say">{many ? `That would be ${notes.length.toLocaleString()} notes. Up to ${SPLIT_MOST} can be made at once, so put some parts under others first.` : "Each part becomes a note of its own, with everything under it. This note keeps its beginning and a link to each."}</p>
      <section class="split-part" aria-label="New notes" tabIndex={-1} ref={go}>
        <h3 class="split-cap">New notes</h3>
        <ul class="split-list">
          {notes.slice(0, SPLIT_MOST).map((n) => (
            <li key={n.id}>
              <span class="arr-fold" aria-hidden="true"><Icon name="note" size={14} /></span>
              <span class="arr-text"><span class="arr-title" dir="auto">{n.name}</span><span class="arr-first" dir="auto">{n.first}</span></span>
              <span class="arr-meta"><span>{wordsOf(n.words)}</span>{n.open > 0 && <span>{todosOf(n.open)}</span>}</span>
            </li>
          ))}
        </ul>
      </section>
      <section class="split-part" aria-label="What stays in this note">
        <h3 class="split-cap">What stays in this note</h3>
        <div class="split-stays">
          <b dir="auto">{plainTitle(titleOf(written.text))}</b>
          {intro && <p dir="auto">{intro}</p>}
          <ul>
            {links.slice(0, LINKS_SHOWN).map((l) => <li key={l} dir="auto"><span>{l}</span></li>)}
            {links.length > LINKS_SHOWN && <li class="split-more">{`and ${links.length - LINKS_SHOWN} more links`}</li>}
          </ul>
        </div>
      </section>
    </Sheet>
  );
}
