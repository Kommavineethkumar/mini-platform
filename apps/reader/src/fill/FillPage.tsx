// Fill in and sign: what lies over one page while it is filled in: the form's own boxes to type in, the blanks a page only draws,
// and everything put on it. It is laid out in points on a sheet that turns with the page, so nothing moves with the zoom.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { ComponentChildren, JSX } from "preact";
import { Icon } from "@mini/kit";
import type { Rotation } from "../core";
import type { PageBox } from "../view/layout";
import type { Blank } from "./blanks";
import { runsRtl, measure, pngUrl } from "./canvas";
import { blankId, wantsSign, type FillDesk } from "./desk";
import { isPressed, type Field } from "./fields";
import { extent, fitted, stretched, type Item, type TextItem } from "./items";
import { svgPath } from "./look";
import { CROSS, TICK } from "./pdf/write";
import { BASE, LEAD, sizeThatFits } from "./text";

/** Shown again whenever the desk changes. */
export function useDesk(desk: FillDesk): FillDesk {
  const [, tick] = useState(0);
  useEffect(() => desk.subscribe(() => tick((n) => n + 1)), [desk]);
  return desk;
}
type Style = JSX.CSSProperties;
/** A label for a box the file gives no name: never the name a program would call it by. */
const named = (label: string, kind = "Box") => label || `${kind} with no name`;

export function FillPage({ desk, box, rotation }: { desk: FillDesk; box: PageBox; rotation: Rotation }) {
  useDesk(desk);
  const n = box.page, root = useRef<HTMLDivElement>(null), sheet = useRef<HTMLDivElement>(null);
  const [on, setOn] = useState<string | null>(null);
  const page = desk.pages.get(n);
  useEffect(() => { void desk.load(n); }, [desk, n]);
  // The keyboard lands on what was asked for once its page is here.
  useLayoutEffect(() => {
    const want = desk.focus && sheet.current?.querySelector<HTMLElement>(`[data-fill="${CSS.escape(desk.focus.id)}"]`);
    if (!want) return;
    desk.focus = null;
    want.focus({ preventScroll: true });
  });
  if (!page) return null;
  const k = box.scale, W = page.width * k, H = page.height * k;
  const turn = rotation === 90 ? `translate(${H}px, 0) rotate(90deg)` : rotation === 180 ? `translate(${W}px, ${H}px) rotate(180deg)` : rotation === 270 ? `translate(0, ${W}px) rotate(270deg)` : undefined;
  /** Where a pointer is on the page, in points. */
  const point = (e: { clientX: number; clientY: number }) => {
    const r = (root.current as HTMLDivElement).getBoundingClientRect(), u = (e.clientX - r.left) / r.width, v = (e.clientY - r.top) / r.height;
    const [x, y] = rotation === 90 ? [v, 1 - u] : rotation === 180 ? [1 - u, 1 - v] : rotation === 270 ? [1 - v, u] : [u, v];
    return { x: x * page.width, y: y * page.height };
  };
  const at = (b: { x: number; y: number; w: number; h: number }): Style => ({ left: `${b.x * k}px`, top: `${b.y * k}px`, width: `${b.w * k}px`, height: `${b.h * k}px` });
  const items = desk.filled.items.filter((i) => i.page === n && i.id !== desk.typing?.id), fields = desk.fields.filter((f) => f.page === n);
  const typing = desk.typing?.page === n ? desk.typing : null, chosen = desk.item(desk.chosen), here = chosen?.page === n ? chosen : null;
  const anywhere = desk.permits.place && (desk.tool !== "auto" || !desk.hasFields);
  const stops = [...fields.map((f) => ({ y: f.y + f.h, x: f.x, f, b: null })), ...(desk.permits.place ? page.blanks.map((b) => ({ y: b.y + b.h, x: b.x, f: null, b })) : [])];
  // The form's own order among its boxes; a drawn place to sign goes where the eye meets it.
  if (!fields.length || page.blanks.length) stops.sort((a, b) => (a.f && b.f ? fields.indexOf(a.f) - fields.indexOf(b.f) : Math.abs(a.y - b.y) < 7 ? a.x - b.x : a.y - b.y));

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: it only listens to what bubbles from the boxes and buttons inside it.
    <div ref={root} class="fill-page" data-tool={desk.tool} style={{ left: `${box.x}px`, top: `${box.y}px`, width: `${box.w}px`, height: `${box.h}px` }}
      onFocusIn={(e) => { const id = (e.target as HTMLElement).closest<HTMLElement>("[data-fill]")?.dataset.fill, f = desk.fields.find((o) => o.id === id) ?? page.blanks.find((b) => blankId(n, b) === id) ?? desk.item(id ?? null); if (f) desk.last = { page: n, x: f.x, y: f.y }; }}
      onKeyDown={(e) => { if (!e.ctrlKey && !e.metaKey && !e.altKey && e.key !== "Escape") e.stopPropagation(); /* the Reader's own single keys turn pages */ }}>
      <div ref={sheet} class="fill-sheet" style={{ width: `${W}px`, height: `${H}px`, transform: turn }}>
        {/* biome-ignore lint/a11y/noStaticElementInteractions: bare paper under the page's own boxes; from the keyboard, a tool in the bar puts its thing on the page. */}
        {/* biome-ignore lint/a11y/useKeyWithClickEvents: as above. */}
        {anywhere && <div class="fill-anywhere" onPointerDown={(e) => { if (e.button === 0) { e.preventDefault(); e.stopPropagation(); } }}
          onClick={(e) => { const p = point(e); desk.press({ page: n, ...p }); }} />}
        {/* biome-ignore lint/a11y/noStaticElementInteractions: pressing beside a thing lets go of it; Escape does the same. */}
        {/* biome-ignore lint/a11y/useKeyWithClickEvents: as above. */}
        {!anywhere && (here || desk.typing) && <div class="fill-anywhere" data-off="" onClick={() => { desk.commit(); desk.choose(null); }} />}
        <svg class="fill-ink" viewBox={`0 0 ${page.width} ${page.height}`} width={W} height={H} aria-hidden="true">{items.map((i) => <Ink key={i.id} i={i} />)}</svg>
        {stops.map(({ f, b }) => (f ? <FieldBox key={f.id} desk={desk} f={f} style={at(f)} k={k} onFocus={() => { desk.commit(); desk.choose(null); setOn(f.id); }} onBlur={(e) => { if (!(e.relatedTarget as HTMLElement | null)?.closest(".fill-offers")) setOn((o) => (o === f.id ? null : o)); }} />
          : b && <BlankBox key={blankId(n, b)} desk={desk} b={b} page={n} style={at(b)} />))}
        {items.map((i) => <ItemBox key={i.id} desk={desk} i={i} k={k} blanks={page.blanks} point={point} sheet={page} />)}
        {typing && <Typing key={typing.id} desk={desk} t={typing} k={k} room={page.width - typing.x - 4} blanks={page.blanks} />}
        {(here || typing) && <Tools desk={desk} i={(typing ?? here) as Item} k={k} />}
        {fields.map((f) => (f.id === on ? <Offers key={f.id} desk={desk} words={f.kind === "text" && desk.value(f) === "" ? desk.offersFor(f.label, f.key, f.comb) : []} style={{ left: `${f.x * k}px`, top: `${(f.y + f.h) * k}px` }} onPick={(w) => { desk.focus = { id: f.id }; desk.answer(f, w); }} /> : null))}
        {typing && !typing.text && typing.label && <Offers desk={desk} words={desk.offersFor(typing.label, "", typing.cells?.length ?? 0, page.blanks.find((b) => b.label === typing.label)?.hint)} style={{ left: `${typing.x * k}px`, top: `${(typing.y + Math.max(typing.h, typing.size * LEAD)) * k}px` }} onPick={(w) => { desk.focus = { id: typing.id }; desk.type(w); }} />}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- what is on the page, as it will be in the copy

function Ink({ i }: { i: Item }) {
  if (i.kind === "mark") return <path d={svgPath(i.mark === "tick" ? TICK : CROSS)} transform={`translate(${i.x} ${i.y}) scale(${Math.min(i.w, i.h)})`} class="fill-words" />;
  if (i.kind === "sign") return i.look.how === "drawn"
    ? <path d={svgPath(i.look.path)} transform={`translate(${i.x} ${i.y}) scale(${i.w / i.look.w})`} class="fill-pen" />
    : <InkPicture i={i} />;
  if (i.cells) {
    const from = i.cells[0]?.x ?? 0;
    return <g class="fill-words" style={{ fontSize: `${i.size}px` }}>{[...i.text].slice(0, i.cells.length).map((c, n) => { const cell = i.cells?.[n]; return cell && <text key={n} x={i.x + cell.x - from + cell.w / 2} y={i.y + BASE * i.size} text-anchor="middle">{c}</text>; })}</g>;
  }
  const { lines } = extent(i, measure);
  return <g class="fill-words" style={{ fontSize: `${i.size}px` }}>{lines.map((l, n) => <text key={n} x={i.x} y={i.y + (BASE + n * LEAD) * i.size} {...(runsRtl(l) ? { direction: "rtl", "text-anchor": "end" } : {})}>{l}</text>)}</g>;
}
/** The picture's ink takes the colour of the pen, so it is seen on a dark page too. */
function InkPicture({ i }: { i: Extract<Item, { kind: "sign" }> }) {
  if (i.look.how === "drawn") return null;
  const id = `ink-${i.id}`;
  return <><mask id={id} mask-type="alpha" style={{ maskType: "alpha" }}><image href={pngUrl(i.look.png)} x={i.x} y={i.y} width={i.w} height={i.h} preserveAspectRatio="none" /></mask><rect x={i.x} y={i.y} width={i.w} height={i.h} class="fill-pen" mask={`url(#${id})`} /></>;
}

// ---------------------------------------------------------------- the form's own boxes

function FieldBox({ desk, f, style, k, onFocus, onBlur }: { desk: FillDesk; f: Field; style: Style; k: number; onFocus(): void; onBlur(e: FocusEvent): void }) {
  const v = desk.value(f), off = f.locked || !desk.permits.fields, label = named(f.label), id = { "data-fill": f.id, class: "fill-field", onFocus, onBlur, "aria-required": f.required || undefined,
    onClickCapture: (e: MouseEvent) => { if (desk.tool !== "auto" && !off && desk.pressField(f, { x: f.x + f.w / 2, y: f.y + f.h / 2 })) { e.preventDefault(); e.stopPropagation(); } } };
  if (f.kind === "sign") {
    const signed = desk.filled.items.some((i) => i.kind === "sign" && i.page === f.page && i.x < f.x + f.w && i.x + i.w > f.x && i.y < f.y + f.h && i.y + i.h > f.y);
    if (off || !desk.permits.place || signed) return null;
    return <button type="button" {...id} class="fill-field sign" style={style} aria-label={`Sign: ${named(f.label, "Place to sign")}`} onClick={() => desk.sign("signature", { page: f.page, x: f.x, y: f.y, field: f })}><span aria-hidden="true">Sign here</span></button>;
  }
  if (f.kind === "tick" || f.kind === "radio") {
    const on = isPressed(f, desk.filled), s = Math.min(f.w, f.h), round = f.kind === "radio";
    return (
      <button type="button" {...id} class={`fill-field ${f.kind}`} style={style} {...{ role: round ? "radio" : "checkbox", "aria-checked": on }} aria-label={named(f.label)} disabled={off}
        onClick={() => desk.answer(f, round ? (on ? "" : f.on ?? "") : !on)}
        onKeyDown={(e) => { const next = round && RADIO[e.key]; if (next) { e.preventDefault(); inGroup(desk, f, next); } }}>
        {on && (round ? <i class="fill-dot" style={{ width: `${s * k * 0.5}px`, height: `${s * k * 0.5}px` }} /> : <svg viewBox="0 0 1 1" width={s * k * 0.92} height={s * k * 0.92} aria-hidden="true"><path d={svgPath(TICK)} class="fill-words" /></svg>)}
      </button>
    );
  }
  const words = typeof v === "string" ? v : "", most = f.size ?? Math.min(12, f.h * 0.72);
  const size = f.lines ? f.size ?? sizeThatFits(words, { w: f.w - 4, h: f.h - 4 }, 12, measure) : f.size ? sizeThatFits(words, { w: f.w - 4, h: f.h + 4 }, most, measure) : sizeThatFits(words, { w: f.w - 4, h: f.h }, most, measure);
  const look: Style = { ...style, fontSize: `${size * k}px`, textAlign: f.align === 1 ? "center" : f.align === 2 ? "right" : "left", padding: `0 ${2 * k}px` };
  if (f.kind === "choice" && f.editable) return <><input {...id} dir="auto" style={look} aria-label={label} disabled={off} value={words} list={`list-${f.id}`} onInput={(e) => desk.answer(f, e.currentTarget.value)} /><datalist id={`list-${f.id}`}>{f.options?.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</datalist></>;
  if (f.kind === "choice") {
    const now = Array.isArray(v) ? v : words ? [words] : [];
    return (
      <select {...id} style={look} aria-label={label} disabled={off} multiple={f.many} onChange={(e) => { const picked = [...e.currentTarget.selectedOptions].map((o) => o.value); desk.answer(f, f.many ? picked : picked[0] ?? ""); }}>
        {!f.many && !f.options?.some((o) => o.value === words) && <option value={words}>{words}</option>}
        {f.options?.map((o) => <option key={o.value} value={o.value} selected={now.includes(o.value)}>{o.label}</option>)}
      </select>
    );
  }
  if (f.lines) return <textarea {...id} dir="auto" style={{ ...look, lineHeight: LEAD, padding: `${2 * k}px` }} aria-label={label} readOnly={off} maxLength={f.most} value={words} onInput={(e) => desk.answer(f, e.currentTarget.value)} onKeyDown={(e) => offerKey(e)} />;
  const cell = f.comb ? (f.w * k) / f.comb : 0;
  return <input {...id} dir="auto" class={`fill-field${f.comb ? " comb" : ""}`} type={f.secret ? "password" : "text"} autocomplete="off" spellcheck={false} aria-label={label} readOnly={off} maxLength={f.most}
    style={f.comb ? { ...look, fontSize: `${Math.min(size, f.h * 0.72) * k}px`, letterSpacing: `calc(${cell}px - 1ch)`, padding: `0 0 0 calc(${cell / 2}px - .5ch)`, backgroundSize: `${cell}px 100%` /* style-ok: the form's own squares, at the page's scale */ } : look} value={words}
    onInput={(e) => desk.answer(f, e.currentTarget.value)}
    onKeyDown={(e) => { if (offerKey(e)) return; if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); onward(e.currentTarget, e.shiftKey); } }} />;
}
const RADIO: Record<string, 1 | -1> = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 };
function inGroup(desk: FillDesk, f: Field, dir: 1 | -1): void {
  const all = desk.fields.filter((o) => o.kind === "radio" && o.key === f.key && !o.locked), next = all[(all.indexOf(f) + dir + all.length) % all.length];
  if (!next) return;
  desk.focus = { id: next.id };
  desk.answer(next, next.on ?? "");
}
/** Down from an empty box goes into what is offered under it. */
function offerKey(e: KeyboardEvent): boolean {
  const el = e.currentTarget as HTMLInputElement | HTMLTextAreaElement, first = el.closest(".fill-sheet")?.querySelector<HTMLElement>(".fill-offers button");
  if (e.key !== "ArrowDown" || el.value || !first) return false;
  e.preventDefault();
  first.focus();
  return true;
}
/** Enter goes on to the next place to fill in, as Tab does. */
export function onward(from: HTMLElement, back = false): void {
  const all = [...document.querySelectorAll<HTMLElement>(".fill-page [data-fill]")].filter((e) => !(e as HTMLButtonElement).disabled), i = all.indexOf(from), next = all[i + (back ? -1 : 1)];
  if (i >= 0 && next) next.focus();
}

// ---------------------------------------------------------------- the blanks a page draws

function BlankBox({ desk, b, page, style }: { desk: FillDesk; b: Blank; page: number; style: Style }) {
  const had = desk.on(page, b), id = blankId(page, b), sign = b.kind !== "square" && wantsSign(b.label);
  // What stands on it takes the press from here on.
  if (desk.typing && desk.typing.page === page && Math.abs(desk.typing.x - b.x) < 6 && Math.abs(desk.typing.y + desk.typing.size - b.y - b.h) < b.h) return null;
  if (had && !(had.kind === "mark" && b.kind === "square")) return null;
  const ticked = had?.kind === "mark", label = named(b.label, b.kind === "square" ? "Square" : "Line");
  return (
    <button type="button" class="fill-blank" data-fill={id} data-kind={b.kind} data-sign={sign || undefined} style={style} {...(b.kind === "square" ? { role: "checkbox", "aria-checked": ticked } : {})}
      aria-label={b.kind === "square" ? label : sign ? `Sign: ${label}` : `Write: ${label}${b.row ? `, line ${b.row}` : ""}`}
      onPointerDown={(e) => { if (e.button === 0) e.stopPropagation(); }}
      onClick={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        desk.press({ page, x: b.x + b.w / 2, y: b.y + b.h / 2, blank: desk.tool === "tick" && b.kind !== "square" ? undefined : b });
        if (!r.width) return;
        if (b.kind === "square") desk.focus = { id };
      }}
      onKeyDown={(e) => {
        // A letter pressed on a line is the first letter written there.
        if (b.kind === "square" || sign || [...e.key].length !== 1 || e.key === " " || e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
        e.preventDefault();
        desk.press({ page, x: b.x + b.w / 2, y: b.y + b.h / 2, blank: b });
        desk.type(e.key);
      }}>
      {sign && <span aria-hidden="true">Sign here</span>}
    </button>
  );
}

// ---------------------------------------------------------------- typing on the page

function Typing({ desk, t, k, room, blanks }: { desk: FillDesk; t: TextItem; k: number; room: number; blanks: readonly Blank[] }) {
  const el = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => { const e = el.current; if (e) { e.focus({ preventScroll: true }); e.setSelectionRange(e.value.length, e.value.length); } }, []);
  const line = blanks.find((b) => b.kind === "line" && Math.abs(b.y + b.h - 2.4 - (t.y + BASE * t.size)) < 1 && t.x >= b.x - 1 && t.x < b.x + b.w);
  // Seen as it will stand: a long name gets smaller as it is typed, on its line.
  const now = line ? fitted(t, line.x + line.w - t.x, measure) : t, size = extent(now, measure), cell = t.cells ? ((t.cells.at(-1)?.x ?? 0) + (t.cells.at(-1)?.w ?? 0) - (t.cells[0]?.x ?? 0)) / t.cells.length * k : 0;
  const even = !!t.cells && t.cells.every((c, i) => i === 0 || Math.abs(c.x - (t.cells?.[i - 1]?.x ?? 0) - c.w) < 1.5);
  const next = t.cells?.[[...t.text].length];
  const single = !!line || !!t.cells || (now.w > 0 && t.h < 2 * t.size * LEAD);
  const w = t.cells ? t.w : now.w || Math.min(room, Math.max(line ? line.x + line.w - t.x : 60, size.w + t.size));
  const done = (back?: boolean) => {
    const put = desk.commit(), next = desk.next({ page: t.page, x: t.x, y: line ? line.y : t.y }, back);
    if (next && next.page === t.page) desk.goTo(next); else if (put) { desk.focus = { id: put.id }; desk.tell(); }
  };
  return (
    <>
      {t.cells && !even && <svg class="fill-ink" viewBox={`${t.x} ${t.y} ${t.w} ${t.h}`} style={{ left: `${t.x * k}px`, top: `${t.y * k}px` }} width={t.w * k} height={t.h * k} aria-hidden="true">{next && <rect class="fill-next" x={t.x + next.x - (t.cells[0]?.x ?? 0)} y={t.y - 1} width={next.w} height={t.h + 2} />}<Ink i={t} /></svg>}
      <textarea ref={el} dir="auto" class={`fill-typing${t.cells ? " comb" : ""}`} data-fill={t.id} data-gaps={t.cells && !even ? "" : undefined} rows={1} spellcheck={false} aria-label={t.label ? `Write: ${t.label}` : "Write here"} value={t.text}
        style={{ left: `${t.x * k}px`, top: `${now.y * k}px`, width: `${w * k}px`, height: `${Math.max(size.h, now.w && !single ? t.h : 0, now.size * LEAD) * k}px`, fontSize: `${now.size * k}px`, whiteSpace: now.w && !t.cells ? "pre-wrap" : "pre", ...(even ? { letterSpacing: `calc(${cell}px - 1ch)`, paddingLeft: `calc(${cell / 2}px - .5ch)` /* style-ok: the page's own squares */ } : {}) }}
        onInput={(e) => desk.type(e.currentTarget.value)}
        onBlur={(e) => { const to = e.relatedTarget as HTMLElement | null; if (!to?.closest(".fill-tools, .fill-offers")) desk.commit(); }}
        onKeyDown={(e) => {
          if (e.isComposing || offerKey(e)) return;
          if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); const put = desk.commit(); if (put) { desk.focus = { id: put.id }; desk.tell(); } }
          else if (e.key === "Tab" || (e.key === "Enter" && single && !e.shiftKey)) { e.preventDefault(); done(e.shiftKey); }
        }} />
    </>
  );
}

// ---------------------------------------------------------------- moving what is there

const ARROWS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
const said = (i: Item): string => (i.kind === "text" ? `Text: ${i.text.replace(/\n/g, " ").slice(0, 80)}` : i.kind === "mark" ? (i.mark === "tick" ? "Tick" : "Cross") : i.as === "initials" ? "Your initials" : "Your signature");

function ItemBox({ desk, i, k, blanks, point, sheet }: { desk: FillDesk; i: Item; k: number; blanks: readonly Blank[]; point(e: PointerEvent): { x: number; y: number }; sheet: { width: number; height: number } }) {
  const drag = useRef<{ x: number; y: number; from: Item; moved: boolean; corner: boolean } | null>(null);
  const size = i.kind === "text" ? extent(i, measure) : i, chosen = desk.chosen === i.id;
  // A tick in its square is that square's own button; only one put anywhere else is picked up here.
  if (i.kind === "mark" && blanks.some((b) => b.kind === "square" && Math.abs(b.x + b.w / 2 - i.x - i.w / 2) < 3 && Math.abs(b.y + b.h / 2 - i.y - i.h / 2) < 3)) return null;
  const start = (e: PointerEvent, corner: boolean) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    drag.current = { ...point(e), from: i, moved: false, corner };
    try { (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); } catch { /* a pointer that is gone already */ }
  };
  const move = (e: PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const p = point(e), dx = p.x - d.x, dy = p.y - d.y;
    if (!d.moved && Math.hypot(dx, dy) * k < 4) return;
    d.moved = true;
    desk.change(d.corner ? stretched(d.from, dx, dy, sheet) : { ...d.from, x: d.from.x + dx, y: d.from.y + dy }, `${d.corner ? "size" : "move"}:${i.id}`);
    if (desk.chosen !== i.id) desk.choose(i.id);
  };
  const end = () => { const d = drag.current; drag.current = null; if (d?.moved) { if (!d.corner) desk.move(i.id, 0, 0); desk.settle(i.id); justMoved.current = true; } };
  const justMoved = useRef(false);
  return (
    <>
      <button type="button" class="fill-item" data-fill={i.id} data-chosen={chosen ? "" : undefined} aria-label={said(i)} aria-pressed={chosen}
        style={{ left: `${i.x * k}px`, top: `${i.y * k}px`, width: `${Math.max(size.w, 8) * k}px`, height: `${size.h * k}px` }}
        onPointerDown={(e) => { justMoved.current = false; start(e, false); }} onPointerMove={move} onPointerUp={end} onPointerCancel={end}
        onClick={() => { if (justMoved.current) { justMoved.current = false; return; } if (i.kind === "text" && desk.tool !== "tick") desk.edit(i.id); else desk.choose(chosen ? null : i.id); }}
        onKeyDown={(e) => {
          const by = ARROWS[e.key];
          if (e.ctrlKey || e.metaKey) return;
          if (by) { e.preventDefault(); desk.choose(i.id); desk.move(i.id, by[0] * (e.shiftKey ? 10 : 1), by[1] * (e.shiftKey ? 10 : 1)); }
          else if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); const el = e.currentTarget; onward(el, true); desk.remove(i.id); }
          else if (e.key === "+" || e.key === "=") { e.preventDefault(); desk.resize(i.id, 1); } else if (e.key === "-") { e.preventDefault(); desk.resize(i.id, -1); }
        }} />
      {chosen && !(i.kind === "text" && i.cells) && <span class="fill-corner" aria-hidden="true" style={{ left: `${(i.x + size.w) * k}px`, top: `${(i.y + size.h) * k}px` }}
        onPointerDown={(e) => start(e, true)} onPointerMove={move} onPointerUp={end} onPointerCancel={end} />}
    </>
  );
}

/** Smaller, bigger, take it off: beside whatever is picked up or being typed. */
function Tools({ desk, i, k }: { desk: FillDesk; i: Item; k: number }) {
  const typing = desk.typing?.id === i.id, hold = (e: Event) => e.preventDefault(), size = i.kind === "text" ? extent(i, measure) : i;
  // While a line is written on, they stand over its far end, clear of the answer above.
  const end = typing && i.kind === "text" && (i.cells || desk.pages.get(i.page)?.blanks.find((b) => b.kind === "line" && Math.abs(b.y + b.h - 2.4 - i.y - BASE * i.size) < 1 && i.x >= b.x - 1 && i.x < b.x + b.w)), far = !end ? 0 : Array.isArray(end) ? i.x + i.w : end.x + end.w;
  const step = (dir: 1 | -1) => () => { if (typing && desk.typing) { const t = desk.typing, s = Math.min(48, Math.max(5, t.size + dir)); desk.typing = { ...t, size: s, y: t.y + BASE * (t.size - s) }; desk.tell(); } else desk.resize(i.id, dir); };
  const above = i.y * k > 44;
  const what = i.kind === "text" ? "text" : i.kind === "mark" ? "mark" : i.as;
  if (typing && !desk.typing?.text) return null;
  return (
    <div class="fill-tools" role="toolbar" aria-label={`Change this ${what}`} data-below={above ? undefined : ""} data-end={end && above ? "" : undefined} style={{ left: `${(end && above ? far : i.x) * k}px`, top: `${above ? i.y * k : (i.y + size.h) * k}px` }} onPointerDown={(e) => { hold(e); e.stopPropagation(); }}>
      <Small icon="minus" label={`Smaller ${what}`} onClick={step(-1)} /><Small icon="plus" label={`Bigger ${what}`} onClick={step(1)} />
      <Small icon="trash" label={`Remove this ${what}`} onClick={() => { if (typing) { desk.type(""); desk.commit(); } else desk.remove(i.id); }} />
    </div>
  );
}
const Small = ({ icon, label, onClick }: { icon: string; label: string; onClick(): void }) => <button type="button" class="fill-small" aria-label={label} title={label} onClick={onClick}><Icon name={icon} size={14} /></button>;

/** Words the person typed into an earlier form for the same question. Nothing is filled in until one is pressed. */
function Offers({ desk, words, style, onPick }: { desk: FillDesk; words: string[]; style: Style; onPick(w: string): void }) {
  if (!words.length) return null;
  const all = desk.known().length;
  const back = (e: Event) => (e.currentTarget as HTMLElement).closest(".fill-sheet")?.querySelector<HTMLElement>(".fill-typing, .fill-field:focus");
  return (
    <div class="fill-offers" role="toolbar" aria-orientation="vertical" aria-label="From your earlier forms" style={style} onPointerDown={(e) => { e.preventDefault(); e.stopPropagation(); }}
      onKeyDown={(e) => {
        const all = [...e.currentTarget.querySelectorAll<HTMLElement>("button")], at = all.indexOf(document.activeElement as HTMLElement);
        if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); (all[at + (e.key === "ArrowDown" ? 1 : -1)] ?? back(e))?.focus(); }
      }}>
      {words.map((w) => <Offer key={w} onClick={() => onPick(w)}>{w.replace(/\n/g, ", ")}</Offer>)}
      {all > 1 && <Offer all onClick={() => { desk.drop(); desk.fillKnown(); }}>Fill in {all} from your details</Offer>}
    </div>
  );
}
const Offer = ({ children, all, onClick }: { children: ComponentChildren; all?: boolean; onClick(): void }) => <button type="button" class={`fill-offer-row${all ? " all" : ""}`} tabIndex={-1} onClick={onClick}>{children}</button>;
