// Make a how-to guide (Labs, `labsGuide`): one step's picture, large, to change what is covered, where the ring is, and which part is kept.
// The picture and the pointer are Mark up a page's own (markup/Stage.tsx). Leaving it keeps what was done; the guide's Undo takes it back.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Icon, IconButton, SvgIcon } from "@mini/kit";
import { addMarks, covers, edit, keptArea, markInMiddle, meet, moveMark, redo, removeMark, replaceMark, resizeMark, startHistory, undo, type Doc, type Tool } from "../markup/model";
import { Stage, type StageHandle } from "../markup/Stage";
import type { GuideShot } from "./live";
import type { Step } from "./steps";

const glyph = (d: string) => `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
const TOOLS: { id: "cover" | "cut" | "box"; label: string; key: string; svg: string; tip: string }[] = [
  { id: "cover", label: "Cover", key: "c", tip: "Hide something", svg: glyph('<rect x="2.5" y="4.5" width="11" height="7" rx="1" fill="currentColor"/>') },
  { id: "cut", label: "Crop", key: "x", tip: "Keep only a part of the picture", svg: glyph('<path d="M4.5 1.5v10h10M1.5 4.5h10v10"/>') },
  { id: "box", label: "Ring", key: "r", tip: "Draw a ring around what to press", svg: glyph('<rect x="2.5" y="3.5" width="11" height="9" rx="2"/>') },
];
let serial = 0;
const newId = () => `c${Date.now().toString(36)}${(serial++).toString(36)}`;

export function PictureEditor({ shot, step, n, onDone }: { shot: GuideShot; step: Step; n: number; onDone(doc: Doc): void }) {
  const root = useRef<HTMLDivElement>(null), stage = useRef<StageHandle>(null);
  const [h, setH] = useState(() => startHistory<Doc>(step.doc)), [tool, setTool] = useState<Tool>("cover"), [picked, setPicked] = useState<string | null>(null), [narrow, setNarrow] = useState(false);
  const doc = h.now, area = keptArea(shot.area, doc.cut), change = (next: Doc, tag?: string) => setH((was) => edit(was, next, tag));
  const hasRing = doc.marks.some((m) => m.kind === "box");
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    el.focus({ preventScroll: true });
    const size = () => setNarrow(el.clientWidth > 0 && el.clientWidth < 620);
    size();
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(size);
    ro?.observe(el);
    return () => ro?.disconnect();
  }, []);
  useEffect(() => { if (picked && !doc.marks.some((x) => x.id === picked)) setPicked(null); }, [doc, picked]);
  const remove = (id: string) => { change(removeMark(doc, id)); setPicked(null); root.current?.focus({ preventScroll: true }); };
  /** One ring: a new one takes the old one's place. */
  const put = (next: Doc, tag?: string) => { const rings = next.marks.filter((m) => m.kind === "box"); change(rings.length > 1 ? { ...next, marks: next.marks.filter((m) => m.kind !== "box" || m === rings.at(-1)) } : next, tag); };
  const onKey = (e: KeyboardEvent) => {
    if (e.defaultPrevented) return;
    const mod = e.metaKey || e.ctrlKey, key = e.key.toLowerCase(), take = () => { e.preventDefault(); e.stopPropagation(); }, button = e.target instanceof HTMLElement && !!e.target.closest("button");
    if (e.key === "Escape") { take(); if (e.repeat || stage.current?.stop()) return; if (picked) { setPicked(null); root.current?.focus({ preventScroll: true }); } else if (tool === "cut") setTool("none"); else onDone(doc); return; }
    if (mod && !e.altKey && key === "z") { take(); setH(e.shiftKey ? redo(h) : undo(h)); return; }
    if (mod && !e.altKey && key === "y") { take(); setH(redo(h)); return; }
    if (mod || e.altKey) return;
    const pick = TOOLS.find((t) => t.key === key);
    if (pick && !e.shiftKey) { take(); setTool(tool === pick.id ? "none" : pick.id); return; }
    const mark = doc.marks.find((m) => m.id === picked);
    if (e.key === "Enter" && !button && !mark && (tool === "cover" || tool === "box") && stage.current) { take(); const v = stage.current.view(), m = markInMiddle(tool, newId(), v.view, v.unit); put(addMarks(doc, m)); setPicked(m.id); return; }
    if (!mark || button) return;
    if (e.key === "Delete" || e.key === "Backspace") { take(); remove(mark.id); return; }
    const by = 8 * (stage.current?.view().unit ?? 1), dx = e.key === "ArrowRight" ? by : e.key === "ArrowLeft" ? -by : 0, dy = e.key === "ArrowDown" ? by : e.key === "ArrowUp" ? -by : 0;
    if (dx || dy) { take(); change(replaceMark(doc, e.shiftKey ? resizeMark(mark, dx, dy, area) : moveMark(mark, dx, dy, area)), `keys:${mark.id}`); }
  };
  const hidden = covers(doc).filter((c) => meet(c.rect, area)).length;
  return (
    <div ref={root} class="mkp gd-large" role="dialog" aria-label={`Picture of step ${n}`} tabIndex={-1} data-narrow={narrow ? "" : undefined} onKeyDown={onKey}>
      <div class="mkp-bar">
        {/* biome-ignore lint/a11y/useSemanticElements: a group of tools, not of form fields */}
        <div class="mkp-tools" role="group" aria-label="Tools">
          {TOOLS.map((t) => (
            <button key={t.id} type="button" class="mkp-tool" aria-pressed={tool === t.id} aria-keyshortcuts={t.key.toUpperCase()} title={`${t.tip} (${t.key.toUpperCase()})`} onClick={() => { setTool(tool === t.id ? "none" : t.id); setPicked(null); }}>
              <SvgIcon svg={t.svg} size={15} />{t.id === "box" && hasRing ? "New ring" : t.label}
            </button>
          ))}
        </div>
        <div class="mkp-steps">
          <IconButton icon="rotate-left" label="Undo" shortcut="Mod+Z" disabled={!h.past.length} onClick={() => setH(undo(h))} />
          <IconButton icon="rotate-right" label="Redo" shortcut="Mod+Shift+Z" disabled={!h.next.length} onClick={() => setH(redo(h))} />
        </div>
        {doc.cut && tool !== "cut" && <Button size="sm" kind="ghost" onClick={() => change({ ...doc, cut: null })}>Whole view</Button>}
        <Button size="sm" kind="primary" onClick={() => onDone(doc)}>Done</Button>
      </div>
      <div class="mkp-main">
        <Stage ref={stage} shot={shot} doc={doc} area={area} tool={tool} picked={picked} still={false} narrow={narrow} numbers={false} newId={newId}
          hint={tool === "cover" ? "Drag over what to hide" : tool === "cut" ? "Drag over the part to keep" : tool === "box" ? "Drag a ring around what to press" : ""}
          onPick={setPicked} onChange={put} onMade={(id) => { setPicked(id); if (tool === "box") setTool("none"); }} onRemove={remove}
          onCut={(cut) => { change({ ...doc, cut }); setTool("none"); setPicked(null); root.current?.focus({ preventScroll: true }); }} />
      </div>
      <p class="gd-large-say"><Icon name="eyeoff" size={14} /><span>{hidden ? "Press a cover to move or remove it. " : ""}What you cover here is covered in the other pictures too, wherever the same words are.</span></p>
    </div>
  );
}
