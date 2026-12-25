// Make a how-to guide (Labs, `labsGuide`): the editor over the page area. It reads as the guide will read: the title, then each step with its
// sentence to write in and its picture under it. A picture opens large to change its covers, its ring or its crop (PictureEditor.tsx).
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { mini } from "../mini";
import { BusyButton, Button, Dialog, Icon, IconButton, mayWriteHere, MenuItem, MenuSep, useFlip } from "@mini/kit";
import { coveredCount } from "../markup/out";
import { covers, keptArea, meet, type Doc, type Rect } from "../markup/model";
import { occlude } from "../shell";
import { activeTab } from "../state";
import { anchorBelow, Popup } from "../ui/common";
import { askTask, copySteps, drop, editGuide, guide, hasUnsaved, openNote, openTask, redoGuide, saveAsPage, saveToNotes, setPicture, undoGuide, type GuideShot, type GuideState } from "./live";
import { PictureEditor } from "./PictureEditor";
import { TaskDialog } from "./TaskDialog";
import { dropStep, joinStep, moveStep, setStep, setText, TEXT_MAX, TITLE_MAX, type Step } from "./steps";
import { steps as howMany } from "./GuideBar";
import "../markup/markup.css";
import "./guide.css";

export function GuideEditor() {
  const g = guide.value, tab = activeTab.value;
  if (g?.phase !== "edit" || (g.tabId !== null && g.tabId !== tab?.id)) return null;
  return <Editor key={g.id} g={g} />;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.tagName === "TEXTAREA" || t.tagName === "INPUT");
/** A text field as tall as its words. */
function useTall(value: string) {
  const box = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const size = () => { el.style.height = "auto"; el.style.height = `${el.scrollHeight}px`; };
    size();
    let w = el.clientWidth;
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => { if (el.clientWidth !== w) { w = el.clientWidth; size(); } });
    ro?.observe(el);
    return () => ro?.disconnect();
  }, [value]);
  return box;
}

function Editor({ g }: { g: GuideState }) {
  useLayoutEffect(() => occlude("Your how-to guide"), []);
  const root = useRef<HTMLDivElement>(null), list = useRef<HTMLOListElement>(null), title = useTall(g.history.now.title);
  const [asking, setAsking] = useState(false), [more, setMore] = useState<{ x: number; y: number } | null>(null);
  const [menu, setMenu] = useState<{ i: number; x: number; y: number } | null>(null), [open, setOpen] = useState<number | null>(null), [also, setAlso] = useState("");
  const now = g.history.now, busy = !!g.busy;
  useFlip(now.steps.map((s) => s.id), list);
  // The name is the first thing to get right, and Mini can only guess it.
  useEffect(() => { title.current?.focus({ preventScroll: true }); title.current?.select(); }, []);

  const covered = now.steps.reduce((n, s) => { const shot = s.shot && !s.bare ? g.shots[s.shot] : undefined; return n + (shot ? coveredCount(s.doc, keptArea(shot.area, s.doc.cut)) : 0); }, 0);
  const pictures = now.steps.filter((s) => s.shot && !s.bare).length;
  const leave = () => { if (busy) return; if (hasUnsaved(g)) setAsking(true); else drop(); };
  const change = (next: typeof now, tag?: string) => { setAlso(""); editGuide(next, tag); };
  const focusStep = (i: number) => requestAnimationFrame(() => list.current?.querySelectorAll<HTMLTextAreaElement>(".gd-step textarea")[i]?.focus());
  const move = (i: number, to: number) => { const next = moveStep(now, i, to); if (next !== now) { change(next); focusStep(to); } };

  const onKey = (e: KeyboardEvent) => {
    if (e.defaultPrevented || e.isComposing || e.keyCode === 229 || asking || more || menu || g.task || open !== null) return;
    const mod = e.metaKey || e.ctrlKey, key = e.key.toLowerCase(), take = () => { e.preventDefault(); e.stopPropagation(); };
    if (e.key === "Escape" && !mod) { take(); if (e.repeat) return; if (typing(e.target)) root.current?.focus({ preventScroll: true }); else leave(); return; }
    if (mod && !e.altKey && key === "z") { take(); setAlso(""); if (e.shiftKey) redoGuide(); else undoGuide(); return; }
    if (mod && !e.altKey && !e.shiftKey && key === "y") { take(); setAlso(""); redoGuide(); }
  };
  const keyed = useRef(onKey);
  keyed.current = onKey;
  // Escape still leaves when focus fell to the page itself.
  useEffect(() => { const f = (e: KeyboardEvent) => { if (e.target === document.body) keyed.current(e); }; window.addEventListener("keydown", f); return () => window.removeEventListener("keydown", f); }, []);

  const at = open !== null ? now.steps[open] : undefined, atShot = at?.shot ? g.shots[at.shot] : undefined;
  const chosen = menu ? now.steps[menu.i] : undefined;
  return (
    <div ref={root} class="gd" role="dialog" aria-label="Your how-to guide" tabIndex={-1} onKeyDown={onKey}>
      <div class="gd-bar">
        <span class="gd-bar-t">{howMany(now.steps.length)}</span>
        <IconButton icon="undo" label="Undo" shortcut="Mod+Z" disabled={busy || !g.history.past.length} onClick={() => { setAlso(""); undoGuide(); }} />
        <IconButton icon="redo" label="Redo" shortcut="Mod+Shift+Z" disabled={busy || !g.history.next.length} onClick={() => { setAlso(""); redoGuide(); }} />
        <IconButton icon="x" label="Close" disabled={busy} onClick={leave} />
      </div>
      <div class="gd-scroll" data-under={at ? "" : undefined}>
        <div class="gd-sheet">
          {g.why && <p class="gd-why"><Icon name="info" size={14} /><span>{g.why}</span></p>}
          <textarea ref={title} class="gd-title" rows={1} value={now.title} maxLength={TITLE_MAX} disabled={busy} aria-label="What this guide is called" placeholder="How to…"
            onInput={(e) => change({ ...now, title: e.currentTarget.value.replace(/[\r\n]+/g, " ") }, "title")}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); focusStep(0); } }} />
          {pictures > 0 && (
            <p class="gd-care"><Icon name="eyeoff" size={14} /><span>{covered > 0 ? `${plural(covered, "place")} covered. ` : ""}Mini can’t tell names from other words, so look the pictures over before you share them.</span></p>
          )}
          {now.steps.length === 0 && <div class="gd-none"><p>No steps are left.</p><Button size="sm" onClick={() => undoGuide()}>Bring the last one back</Button></div>}
          <ol ref={list} class="gd-list">
            {now.steps.map((s, i) => (
              <StepRow key={s.id} step={s} n={i + 1} shot={s.shot ? g.shots[s.shot] : undefined} disabled={busy}
                onText={(v) => change(setText(now, i, v), `text:${s.id}`)} onNext={() => { if (i + 1 < now.steps.length) focusStep(i + 1); else root.current?.focus({ preventScroll: true }); }}
                onMove={(by) => move(i, i + by)} onPicture={() => setOpen(i)} onView={(cut) => change(setStep(now, i, { doc: { ...s.doc, cut } }))}
                onMenu={(el) => { const p = anchorBelow(el, 232); setMenu({ i, x: p.x, y: p.y }); }} />
            ))}
          </ol>
        </div>
      </div>
      <div class="gd-foot">
        <p class="gd-said" role="status" data-kind={g.problem && !g.task ? "problem" : undefined}>
          {/* While its dialog is open, a task's news is said there. */}
          <span>{g.task ? "" : g.problem?.text ?? (g.busy === "notes" ? (g.far ? `Keeping picture ${g.far.n} of ${g.far.of}…` : "Saving the note…") : g.busy === "page" ? "Making the page…" : g.done?.text ?? also)}</span>
          {g.done?.task && <Button size="sm" onClick={() => { if (g.done?.task) openTask(g.done.task); }}>Open the task</Button>}
          {!g.task && g.problem?.bare && <Button size="sm" onClick={() => void saveToNotes(false)}>Save without the pictures</Button>}
        </p>
        <div class="gd-acts">
          {/* Saved, and nothing changed since: a second press must not make a second note. */}
          {g.note?.of === now ? <Button kind="primary" icon="note" onClick={() => { if (g.note) openNote(g.note.id); }}>Open the note</Button> : <BusyButton kind="primary" icon="note" busy={g.busy === "notes"} disabled={busy || !now.steps.length} onClick={() => { setAlso(""); void saveToNotes(); }}>Save to Notes</BusyButton>}
          <IconButton icon="more" label="More ways to keep it" haspopup="menu" expanded={!!more} disabled={busy || !now.steps.length} onClick={(e) => { const el = e.currentTarget as HTMLElement; setMore({ x: anchorBelow(el, 232).x, y: Math.max(8, el.getBoundingClientRect().top - 107) }); }} />
        </div>
      </div>
      {more && (
        <Popup label="More ways to keep it" x={more.x} y={more.y} width={232} onClose={() => setMore(null)}>
          {mayWriteHere(mini) && <MenuItem icon="kanban" onClick={() => { setMore(null); setAlso(""); askTask(); }}>Add as a task…</MenuItem>}
          <MenuItem icon="doc" onClick={() => { setMore(null); setAlso(""); void saveAsPage(); }}>Save as a page</MenuItem>
          <MenuItem icon="copy" onClick={() => { setMore(null); setAlso(""); void copySteps(); }}>Copy the steps as text</MenuItem>
        </Popup>
      )}
      {menu && chosen && (
        <Popup label={`Step ${menu.i + 1}`} x={menu.x} y={menu.y} width={232} onClose={() => setMenu(null)}>
          {menu.i > 0 && <MenuItem icon="up" shortcut="Alt+↑" onClick={() => { setMenu(null); move(menu.i, menu.i - 1); }}>Move up</MenuItem>}
          {menu.i < now.steps.length - 1 && <MenuItem icon="down" shortcut="Alt+↓" onClick={() => { setMenu(null); move(menu.i, menu.i + 1); }}>Move down</MenuItem>}
          {menu.i > 0 && <MenuItem icon="layers" onClick={() => { setMenu(null); change(joinStep(now, menu.i)); focusStep(menu.i - 1); }}>Join with the step above</MenuItem>}
          {chosen.shot && <MenuItem icon="image" onClick={() => { setMenu(null); change(setStep(now, menu.i, { bare: chosen.bare ? undefined : true })); }}>{chosen.bare ? "Show the picture again" : "Leave out the picture"}</MenuItem>}
          <MenuSep />
          <MenuItem icon="trash" danger onClick={() => { setMenu(null); change(dropStep(now, menu.i)); focusStep(Math.min(menu.i, now.steps.length - 2)); }}>Delete this step</MenuItem>
        </Popup>
      )}
      {at && atShot && open !== null && (
        <PictureEditor shot={atShot} step={at} n={open + 1} onDone={(doc) => { const n = setPicture(open, doc); setAlso(n ? `Covered in ${plural(n, "other picture")} too` : ""); setOpen(null); requestAnimationFrame(() => list.current?.querySelectorAll<HTMLElement>(".gd-step")[open]?.querySelector<HTMLElement>(".gd-pic")?.focus({ preventScroll: true })); }} />
      )}
      {g.task && <TaskDialog g={g} task={g.task} />}
      {asking && (
        <Dialog alert width={380} title="Leave without saving the guide?" onClose={() => setAsking(false)}
          footer={<><Button onClick={() => setAsking(false)}>Keep working on it</Button><Button kind="danger" onClick={() => { setAsking(false); drop(); }}>Leave and drop it</Button></>}>
          <p class="gd-ask">Its {howMany(now.steps.length)} and their pictures are only here. They are gone once you leave.</p>
        </Dialog>
      )}
    </div>
  );
}

interface RowProps {
  step: Step; n: number; shot: GuideShot | undefined; disabled: boolean;
  onText(v: string): void; onNext(): void; onMove(by: 1 | -1): void; onPicture(): void; onView(cut: Rect | null): void; onMenu(el: HTMLElement): void;
}
function StepRow({ step, n, shot, disabled, onText, onNext, onMove, onPicture, onView, onMenu }: RowProps) {
  const box = useTall(step.text), whole = !step.doc.cut;
  return (
    <li class="gd-step">
      <span class="gd-num" aria-hidden="true">{n}</span>
      <div class="gd-main">
        <div class="gd-line">
          <textarea ref={box} class="gd-text" rows={1} value={step.text} maxLength={TEXT_MAX} disabled={disabled} aria-label={`Step ${n}`} placeholder="Say what to do"
            onInput={(e) => onText(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.isComposing || e.keyCode === 229) return;
              if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); onNext(); }
              else if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) { e.preventDefault(); e.stopPropagation(); onMove(e.key === "ArrowUp" ? -1 : 1); }
            }} />
          <IconButton icon="more" label={`More for step ${n}`} haspopup="menu" disabled={disabled} onClick={(e) => onMenu(e.currentTarget as HTMLElement)} />
        </div>
        {shot && !step.bare && (
          <figure class="gd-fig">
            <button type="button" class="gd-pic" disabled={disabled} onClick={onPicture} aria-label={`Picture of step ${n}. Change what is covered, the ring or the crop`}><Shown shot={shot} doc={step.doc} /></button>
            <figcaption class="gd-cap">
              {step.late === "late" && <span class="gd-late"><Icon name="info" size={14} /><span>The page changed just before this press, so the picture may not show it.</span></span>}
              <Button size="sm" kind="ghost" icon="eyeoff" disabled={disabled} onClick={onPicture}>Covers and crop</Button>
              {(step.part || !whole) && <Button size="sm" kind="ghost" icon="search" disabled={disabled} onClick={() => onView(whole ? step.part : null)}>{whole ? "Closer" : "Whole view"}</Button>}
            </figcaption>
          </figure>
        )}
        {step.late === "none" && !step.bare && <p class="gd-late"><Icon name="info" size={14} /><span>There was no time to picture this step.</span></p>}
      </div>
    </li>
  );
}

/** A step's picture as it will be saved: cut, covered, with its ring. */
function Shown({ shot, doc }: { shot: GuideShot; doc: Doc }) {
  const a = keptArea(shot.area, doc.cut), pct = (v: number, of: number) => `${(v / of) * 100}%`;
  return (
    <span class="gd-paper mini" style={{ aspectRatio: `${a.w} / ${a.h}`, maxWidth: a.w }}>
      <img src={shot.src} alt="" draggable={false} style={{ width: pct(shot.area.w, a.w), left: pct(shot.area.x - a.x, a.w), top: pct(shot.area.y - a.y, a.h) }} />
      <svg viewBox={`${a.x} ${a.y} ${a.w} ${a.h}`} aria-hidden="true">
        {covers(doc).map((c) => { const r = meet(c.rect, a); return r && <rect key={c.id} class="mkp-cover" x={r.x} y={r.y} width={r.w} height={r.h} />; })}
        {doc.marks.map((m) => m.kind === "box" && (
          <g key={m.id}>{(["mkp-halo", "mkp-line"] as const).map((k) => <rect key={k} class={k} x={m.rect.x} y={m.rect.y} width={m.rect.w} height={m.rect.h} rx={4} stroke-width={k === "mkp-halo" ? 6.5 : 3} vector-effect="non-scaling-stroke" />)}</g>
        ))}
      </svg>
    </span>
  );
}
