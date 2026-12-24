// One page while it is being filled in: the form's boxes where they stand, open for typing, and what the person put on the page.
// Laid over the page's picture, which is drawn without the boxes' own contents meanwhile (PageView's `forms`). Presses that meet
// nothing here go through to the page, so its words can still be selected and its links and marks opened.
import type { JSX } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Icon } from "@mini/kit";
import type { Rotation } from "../core";
import type { PdfDocument, PdfPage } from "../pdf";
import type { PageBox } from "../view/layout";
import { LINE, PAD, STROKES, STROKE_WIDTH, fitWords, moved, perPoint, toPage, toScreen, turnedBy, widgetPlace, type PageMap } from "./layout";
import { canFill, cleanTyped, ITEM_SIZE, todayWords, withinMax, type Field, type FieldValue, type Item, type MarkShape, type Turn, type Widget } from "./model";
import { FACE, footOnScreen, measureOnScreen, MONO, monoOnScreen } from "./picture";
import type { FillStore, Tool } from "./store";
import { useStore } from "./useStore";

export interface FillView {
  store: FillStore;
  /** Bring a box of the form to the person: its page, then the box, with the keyboard in it. */
  goTo(widget: string): void;
  /** Put the keyboard back on the page. */
  leave(): void;
  say(text: string): void;
  /** Pages on screen, for putting something down with the keyboard. */
  pages: Map<number, { el: HTMLElement; map: PageMap }>;
}

const px = (n: number) => `${Math.round(n * 100) / 100}px`;
const newId = (): string => `i${Date.now().toString(36)}${Math.floor(Math.random() * 46656).toString(36)}`;

/** Puts a new thing on a page, with its middle (or, for words, the start of the line) at a point of the page on screen. */
export function placeAt(view: FillView, tool: Tool, page: number, m: PageMap, x: number, y: number): boolean {
  const { store } = view, turn = (((m.rotation % 360) + 360) % 360) as Turn, words = tool === "words" || tool === "date";
  const size = words ? store.wordsSize : ITEM_SIZE.mark, foot = words ? footOnScreen() * size * perPoint(m) : 0;
  const at = { id: newId(), page, ...toPage(m, x, y + foot), turn, size };
  const ok = store.add(words ? { ...at, kind: "words", text: tool === "date" ? todayWords(new Date()) : "" } : { ...at, kind: tool }, tool === "words");
  if (!ok) { view.say("There is no room for more on this PDF."); return false; }
  // One press puts one text down; ticks and crosses go on until the tool is put away.
  if (words) store.arm(null);
  view.say(tool === "words" ? "Type your words" : tool === "date" ? "Date added. Arrow keys move it" : tool === "tick" ? "Tick added" : "Cross added");
  return true;
}

export function FillPage({ view, doc, box, rotation, label }: { view: FillView; doc: PdfDocument; box: PageBox; rotation: Rotation; label: string }) {
  const { store } = view, n = box.page;
  const [page, setPage] = useState<PdfPage | null>(null);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let live = true;
    doc.getPage(n).then((p) => { if (live) setPage(p); }, () => { /* the page says itself that it cannot be shown */ });
    return () => { live = false; };
  }, [doc, n]);
  const map = useMemo(() => (page ? (page.getViewport({ scale: box.scale, rotation: (page.rotate + rotation) % 360 }) as unknown as PageMap) : null), [page, box.scale, rotation]);
  useStore(store, (s) => s.fields);
  const tool = useStore(store, (s) => s.tool);
  const items = useStore(store, (s) => s.items());
  useLayoutEffect(() => {
    const el = root.current;
    if (!map || !el) return;
    const mine = { el, map };
    view.pages.set(n, mine);
    return () => { if (view.pages.get(n) === mine) view.pages.delete(n); };
  }, [map, n, view]);
  const boxes = useMemo(() => store.fields.flatMap((f) => f.widgets.filter((w) => w.page === n).map((w) => ({ f, w }))), [store.fields, n]);
  const frame = { left: px(box.x), top: px(box.y), width: px(box.w), height: px(box.h) };
  if (!map) return <div class="fill-page" style={frame} />;
  const here = items.filter((it) => it.page === n);
  return (
    <div ref={root} class="fill-page" data-fill-page={n} data-armed={tool ?? undefined} role="group" aria-label={`Fill in page ${label}`} style={frame}
      onKeyDown={(e) => onBoxKey(e, view)}
      onClick={(e) => {
        if (!tool) return;
        e.stopPropagation();
        if (!root.current || e.target !== root.current) return;
        const r = root.current.getBoundingClientRect();
        placeAt(view, tool, n, map, e.clientX - r.left, e.clientY - r.top);
      }}>
      {boxes.map(({ f, w }) => <Box key={w.id} view={view} f={f} w={w} map={map} />)}
      <div class="fill-clip">{here.map((it) => <Put key={it.id} view={view} it={it} map={map} label={label} />)}</div>
      {here.map((it) => <PutTools key={it.id} view={view} it={it} map={map} />)}
    </div>
  );
}

/** Tab goes through the boxes in the form's own order, across pages; Enter goes on from a line of text; Escape leaves the form. */
function onBoxKey(e: KeyboardEvent, view: FillView) {
  if (e.isComposing || e.keyCode === 229 || e.defaultPrevented) return;
  const el = e.target instanceof HTMLElement ? e.target : null, id = el?.dataset.box;
  if (!id) return;
  if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); view.leave(); return; }
  const next = e.key === "Tab" && !e.altKey && !e.ctrlKey && !e.metaKey, on = e.key === "Enter" && el instanceof HTMLInputElement && el.type === "text" && !e.ctrlKey && !e.metaKey;
  if (!next && !on) return;
  const to = view.store.step(id, e.shiftKey ? -1 : 1);
  if (!to) return;
  e.preventDefault();
  view.goTo(to);
}

// ---- a box of the form ---------------------------------------------------------------------------------------------------------------------

function Box({ view, f, w, map }: { view: FillView; f: Field; w: Widget; map: PageMap }) {
  const { store } = view;
  const v = useStore(store, () => store.value(f)), wanted = useStore(store, (s) => s.wanted === w.id);
  const field = useRef<HTMLInputElement & HTMLTextAreaElement & HTMLSelectElement>(null);
  useEffect(() => {
    if (!wanted || !field.current) return;
    store.wanted = null;
    focusBox(field.current);
  }, [wanted]);
  const at = widgetPlace(map, w), k = perPoint(map);
  const place = { left: px(at.x - at.w / 2), top: px(at.y - at.h / 2), width: px(at.w), height: px(at.h), ...(at.angle ? { transform: `rotate(${at.angle}deg)` } : {}) };
  if (f.kind === "sign") return <div class="fill-box fill-sign" style={place} title={`${f.label}: left empty for you to sign`}><span style={{ fontSize: px(Math.min(9 * k, 12)) }}>Left empty for you to sign</span></div>;
  const locked = !canFill(f), empty = v.length === 0;
  const shared = {
    ref: field as never, "data-box": w.id, "aria-label": w.answer ? `${f.label ? `${f.label}: ` : ""}${w.answer}` : f.label, "aria-required": f.required || undefined,
    "aria-description": f.hint || undefined, tabIndex: locked ? -1 : 0, onFocus: () => store.visit(f.key),
  };
  const type = (el: HTMLInputElement | HTMLTextAreaElement, composing: boolean) => {
    const typed = cleanTyped(el.value, f.multi), cut = composing ? { text: typed, left: 0 } : withinMax(typed, f.max);
    if (cut.left) view.say(`Only ${f.max} characters fit here. ${cut.left} left out.`);
    if (el.value !== cut.text && !composing) { const p = el.selectionStart; el.value = cut.text; if (p !== null) el.setSelectionRange(p, p); }
    store.setValue(f, cut.text);
  };
  return (
    <div class="fill-box" data-kind={f.kind} data-empty={empty ? "" : undefined} data-needed={f.required && empty && !locked ? "" : undefined} data-locked={locked ? "" : undefined} style={place}
      onPointerDown={(e) => { if (e.button === 0) e.stopPropagation(); /* the hand tool leaves typing alone */ }}>
      <Answer f={f} w={w} v={v} k={k} at={at} locked={locked} shared={shared} type={type} set={(x) => store.setValue(f, x)} />
    </div>
  );
}

/** The keyboard goes to a box at once, so that the next key typed lands in it; a line of text is selected, as Tab does. */
export function focusBox(el: HTMLElement) {
  el.focus({ preventScroll: true });
  if (el instanceof HTMLInputElement && el.type === "text") el.select();
  bringIn(el);
}

/** Into view, clear of the toolbar over the page and of a panel under it; not moved when it is there already. */
function bringIn(el: HTMLElement) {
  const stage = el.closest<HTMLElement>(".stage");
  if (!stage) return;
  const r = el.getBoundingClientRect(), s = stage.getBoundingClientRect();
  if (r.top < s.top + 64 || r.bottom > s.bottom - 24) stage.scrollTop += r.top + r.height / 2 - (s.top + s.height / 2);
  if (r.left < s.left + 8) stage.scrollLeft += r.left - s.left - 24;
  else if (r.right > s.right - 8) stage.scrollLeft += Math.min(r.left - s.left - 24, r.right - s.right + 24);
}

type Shared = JSX.HTMLAttributes<HTMLElement> & Record<string, unknown>;
interface AnswerProps { f: Field; w: Widget; v: FieldValue; k: number; at: { w: number; h: number }; locked: boolean; shared: Shared; type(el: HTMLInputElement | HTMLTextAreaElement, composing: boolean): void; set(v: FieldValue): void }

function Answer({ f, w, v, k, at, locked, shared, type, set }: AnswerProps) {
  const align = (["left", "center", "right"] as const)[w.align], text = typeof v === "string" ? v : "";
  const input = { onInput: (e: Event) => type(e.currentTarget as HTMLInputElement, (e as InputEvent).isComposing), onCompositionEnd: (e: Event) => type(e.currentTarget as HTMLInputElement, false), readOnly: locked, spellcheck: false, autocomplete: "off", dir: "auto" as const };
  if (f.kind === "check" || f.kind === "radio") {
    const on = v !== "" && v === w.on;
    return (
      <>
        <input {...(shared as object)} type={f.kind === "check" ? "checkbox" : "radio"} name={f.kind === "radio" ? `fill-${f.key}` : undefined} checked={on} disabled={locked}
          onChange={(e) => { const now = (e.currentTarget as HTMLInputElement).checked; set(now ? w.on ?? "Yes" : ""); }}
          onKeyDown={(e) => { if (f.kind === "radio" && on && !locked && (e.key === "Backspace" || e.key === "Delete")) { e.preventDefault(); set(""); } }} />
        {on && <Mark shape={w.shape ?? (f.kind === "radio" ? "dot" : "tick")} color={w.color} />}
      </>
    );
  }
  if (f.kind === "list") {
    const size = Math.max(4, Math.min(w.size || 11, 40)) * k;
    return (
      <select {...(shared as object)} multiple disabled={locked} style={{ fontSize: px(size), fontFamily: FACE, color: w.color }}
        onChange={(e) => { const all = Array.from((e.currentTarget as HTMLSelectElement).selectedOptions, (o) => o.value); set(f.many ? all : all.slice(-1)); }}>
        {f.options.map((o) => <option key={o.value} value={o.value} selected={(v as string[]).includes(o.value)}>{o.label}</option>)}
      </select>
    );
  }
  const shown = f.kind === "select" ? f.options.find((o) => o.value === text)?.label ?? text : text;
  const to = fitWords(shown || " ", { w: at.w / k, h: at.h / k, border: w.border, want: w.size, multi: f.multi }, measureOnScreen), side = px((w.border + PAD) * k);
  const font = { fontFamily: FACE, fontSize: px(to.size * k), color: w.color, textAlign: align };
  if (f.kind === "select" && !f.editable) {
    return (
      <>
        <select {...(shared as object)} disabled={locked} value={text} style={{ ...font, lineHeight: px(at.h), paddingLeft: side }} onChange={(e) => set((e.currentTarget as HTMLSelectElement).value)}>
          <option value="" />
          {text && !f.options.some((o) => o.value === text) && <option value={text}>{text}</option>}
          {f.options.filter((o) => o.value !== "").map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
        {!locked && <span class="fill-arrow" aria-hidden="true"><Icon name="down" size={11} /></span>}
      </>
    );
  }
  if (f.comb) {
    const cell = at.w / f.max, size = Math.max(4 * k, Math.min((w.size || 12) * k, at.h * 0.72, cell * 1.1)), one = size * monoOnScreen();
    return (
      <input {...(shared as object)} {...input} type="text" value={text} class="fill-comb" onScroll={(e) => { (e.currentTarget as HTMLInputElement).scrollLeft = 0; }}
        style={{ fontFamily: MONO, fontSize: px(size), color: w.color, lineHeight: px(at.h), letterSpacing: px(cell - one), paddingLeft: px((cell - one) / 2), width: `calc(100% + ${px(2 * cell)})` }} />
    );
  }
  if (f.multi) return <textarea {...(shared as object)} {...input} value={text} style={{ ...font, lineHeight: LINE, padding: `${side} ${side} 0` }} />;
  const listId = f.editable ? `fill-list-${w.id}` : undefined;
  return (
    <>
      <input {...(shared as object)} {...input} type="text" value={shown} list={listId} style={{ ...font, lineHeight: px(at.h), padding: `0 ${side}` }}
        {...(f.editable ? { onInput: (e: Event) => { const typed = cleanTyped((e.currentTarget as HTMLInputElement).value, false); set(f.options.find((o) => o.label === typed)?.value ?? typed); } } : {})} />
      {listId && <datalist id={listId}>{f.options.map((o) => <option key={o.value} value={o.label} />)}</datalist>}
    </>
  );
}

function Mark({ shape, color }: { shape: MarkShape; color: string }) {
  return (
    <svg class="fill-mark" aria-hidden="true" viewBox="-0.625 -0.625 1.25 1.25" style={{ color }}>
      {shape === "tick" || shape === "cross" ? <Strokes kind={shape} />
        : shape === "dot" ? <circle r="0.32" fill="currentColor" />
          : shape === "square" ? <rect x="-0.32" y="-0.32" width="0.64" height="0.64" fill="currentColor" />
            : shape === "diamond" ? <path d="M.32 0 0-.32-.32 0 0 .32z" fill="currentColor" />
              : <path d={`M${Array.from({ length: 10 }, (_, i) => { const d = i % 2 ? 0.16 : 0.384, t = -Math.PI / 2 + (i * Math.PI) / 5; return `${(d * Math.cos(t)).toFixed(3)} ${(d * Math.sin(t)).toFixed(3)}`; }).join("L")}z`} fill="currentColor" />}
    </svg>
  );
}
const Strokes = ({ kind }: { kind: "tick" | "cross" }) => (
  <>{STROKES[kind].map((line, i) => <polyline key={i} points={line.map((p) => p.join(",")).join(" ")} fill="none" stroke="currentColor" stroke-width={STROKE_WIDTH} stroke-linecap="round" stroke-linejoin="round" />)}</>
);

// ---- something put on the page ---------------------------------------------------------------------------------------------------------------

const SLOP = 3;

/**
 * Words, a tick or a cross on the page. One press picks it up (a second one on words types in them), a drag moves it. With the
 * keyboard: arrows move it, plus and minus size it, Enter types, Delete removes.
 */
function Put({ view, it, map, label }: { view: FillView; it: Item; map: PageMap; label: string }) {
  const { store } = view;
  const picked = useStore(store, (s) => s.selected === it.id), editing = useStore(store, (s) => s.editing === it.id);
  const el = useRef<HTMLDivElement>(null), area = useRef<HTMLTextAreaElement>(null);
  const drag = useRef<{ x: number; y: number; from: { x: number; y: number }; size: number; on: boolean; grip: boolean } | null>(null);
  useLayoutEffect(() => {
    if (editing) { area.current?.focus({ preventScroll: true }); const n = area.current?.value.length ?? 0; area.current?.setSelectionRange(n, n); }
    else if (picked && !el.current?.contains(document.activeElement)) el.current?.focus({ preventScroll: true });
  }, [picked, editing]);
  const k = perPoint(map), p = toScreen(map, it.x, it.y), angle = turnedBy(map, it.turn), size = it.size * k;
  const words = it.kind === "words", up = words ? (LINE / 2 + footOnScreen()) * size : 0;
  const step = (dx: number, dy: number) => store.patch(it.id, moved(map, it, dx * k, dy * k));
  const resize = (by: number) => { store.patch(it.id, { size: it.size + by }); view.say(`Size ${store.item(it.id)?.size ?? ""}`); };
  const onKey = (e: KeyboardEvent) => {
    if (e.isComposing || e.keyCode === 229) return;
    if (editing) {
      e.stopPropagation();
      if (e.key !== "Escape") return;
      e.preventDefault();
      if (words && !it.text.trim()) { store.remove(it.id); view.leave(); } else { store.select(it.id); el.current?.focus({ preventScroll: true }); }
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const by = e.shiftKey ? 10 : 1;
    const act: Record<string, () => void> = {
      ArrowLeft: () => step(-by, 0), ArrowRight: () => step(by, 0), ArrowUp: () => step(0, -by), ArrowDown: () => step(0, by),
      "+": () => resize(1), "=": () => resize(1), "-": () => resize(-1), _: () => resize(-1),
      Delete: () => { store.remove(it.id); view.leave(); }, Backspace: () => { store.remove(it.id); view.leave(); },
      Escape: () => { if (store.tool) store.arm(null); else { store.select(null); view.leave(); } }, ...(words ? { Enter: () => store.select(it.id, true) } : {}),
    };
    const run = act[e.key];
    if (!run) return;
    e.preventDefault();
    e.stopPropagation();
    run();
  };
  const onDown = (e: PointerEvent) => {
    if (e.button !== 0 || editing) return;
    e.stopPropagation();
    drag.current = { x: e.clientX, y: e.clientY, from: { x: it.x, y: it.y }, size: it.size, on: false, grip: (e.target as HTMLElement).dataset.grip !== undefined };
    el.current?.setPointerCapture(e.pointerId);
  };
  const onMove = (e: PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.x, dy = e.clientY - d.y;
    if (!d.on && Math.hypot(dx, dy) < SLOP) return;
    d.on = true;
    if (!d.grip) { store.patch(it.id, moved(map, d.from, dx, dy)); return; }
    const r = (angle * Math.PI) / 180, out = dx * Math.cos(r) + dy * Math.sin(r);
    const wide = Math.max(8, (el.current?.offsetWidth ?? 20));
    store.patch(it.id, { size: d.size * Math.max(0.2, 1 + out / Math.max(wide * (d.size / it.size), 8)) });
  };
  const onUp = () => {
    const d = drag.current;
    drag.current = null;
    if (!d || d.on) { if (d) store.select(it.id); return; }
    store.select(it.id, words && picked);
  };
  const says = words ? `Words: ${it.text.trim() || "empty"}` : it.kind === "tick" ? "Tick" : "Cross";
  const at = words ? { left: px(p.x), top: px(p.y), transform: `rotate(${angle}deg) translateY(${px(-up)})`, fontSize: px(size), lineHeight: LINE, fontFamily: FACE }
    : { left: px(p.x), top: px(p.y), width: px(size), height: px(size), transform: `rotate(${angle}deg) translate(-50%, -50%)` };
  const typing = editing ? { onPointerDown: (e: Event) => e.stopPropagation() } : {};
  return (
    <div ref={el} class="fill-put" data-put={it.id} data-kind={it.kind} data-picked={picked ? "" : undefined} data-editing={editing ? "" : undefined} role="group" tabIndex={0}
      aria-roledescription="item on the page" aria-label={`${says}, page ${label}`}
      aria-description={editing ? undefined : `Arrow keys move it, plus and minus change its size, Delete removes it${words ? ", Enter changes the words" : ""}`} style={at}
      onKeyDown={onKey} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={() => { drag.current = null; }}
      onFocus={() => { if (!editing) store.select(it.id); }} onClick={(e) => e.stopPropagation()}
      onBlur={(e) => { const to = e.relatedTarget; if (to instanceof Element && to.closest("[data-put-tools]")) return; if (!el.current?.contains(to as Node | null)) setTimeout(() => { if (store.selected === it.id && !el.current?.contains(document.activeElement) && !document.activeElement?.closest("[data-put-tools]")) store.select(null); }, 0); }}>
      {words ? (
        <span class="fill-words" dir="auto">
          <span class={editing ? "fill-ghost" : undefined} aria-hidden={editing || undefined}>{it.text ? (it.text.endsWith("\n") ? `${it.text} ` : it.text) : editing ? "Type here" : " "}</span>
          {editing && <textarea ref={area} rows={1} dir="auto" value={it.text} placeholder="Type here" aria-label="Words on the page" spellcheck={false} {...typing}
            onInput={(e) => store.patch(it.id, { text: cleanTyped((e.currentTarget as HTMLTextAreaElement).value, true) })} />}
        </span>
      ) : <svg class="fill-mark" aria-hidden="true" viewBox="-0.5 -0.5 1 1"><Strokes kind={it.kind} /></svg>}
      {picked && !editing && <span class="fill-grip" data-grip="" aria-hidden="true" />}
    </div>
  );
}

/** What can be done with the thing that is picked up, above it on the page. */
function PutTools({ view, it, map }: { view: FillView; it: Item; map: PageMap }) {
  const { store } = view;
  const picked = useStore(store, (s) => s.selected === it.id);
  if (!picked) return null;
  const p = toScreen(map, it.x, it.y), size = it.size * perPoint(map), lines = it.kind === "words" ? it.text.split("\n").length : 1;
  const above = p.y - size - 46, low = above < 4;
  const top = low ? p.y + (it.kind === "words" ? (lines - 0.6) * LINE * size : size / 2) + 12 : above;
  const by = (n: number) => store.patch(it.id, { size: it.size + n });
  return (
    <div class="fill-tools" data-put-tools="" role="toolbar" aria-label="Change what you put on the page" style={{ left: px(Math.max(0, Math.min(map.width - 112, p.x - (it.kind === "words" ? 4 : 52)))), top: px(top) }}
      onClick={(e) => e.stopPropagation()} onPointerDown={(e) => e.stopPropagation()} onMouseDown={(e) => e.preventDefault()}
      onBlur={(e) => { const to = e.relatedTarget; if (!(to instanceof Element && (e.currentTarget.contains(to) || to.closest("[data-put]")))) store.select(null); }}
      onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); store.select(null); view.leave(); } }}>
      <button type="button" class="tool plain" aria-label="Smaller" title="Smaller (-)" disabled={it.size <= ITEM_SIZE.min} onClick={() => by(-1)}><Icon name="minus" size={14} /></button>
      <button type="button" class="tool plain" aria-label="Larger" title="Larger (+)" disabled={it.size >= ITEM_SIZE.max} onClick={() => by(1)}><Icon name="plus" size={14} /></button>
      <button type="button" class="tool plain" aria-label="Remove" title="Remove (Delete)" onClick={() => { store.remove(it.id); view.leave(); }}><Icon name="trash" size={14} /></button>
    </div>
  );
}
