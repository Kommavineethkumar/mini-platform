// The pen: draws what a surface shows, in reading order, at the pace the words arrive. A caret goes along each line and
// each box; what is behind it is there, what is ahead of it is not there yet, and a box stays open at its far edge
// until its part is whole. It changes no content and takes no input: it only holds back elements that <Surface> has
// already put in place, so a drawn field is the real field from its first pixel.
//
// Everything is read from the page: the parts (`data-part`, `data-open`, `data-rev`) and inside them the strokes below.
import { motionLevel, onMotion } from "@mini/kit";

/** The elements that are drawn one after the other, and the property whose words each one shows. */
const STROKES: readonly [selector: string, prop: string, box?: boolean][] = [
  ["[data-stroke]", ""], [".lbl", "label"], [".inp", "*", true], [".btn", "label", true], [".mini-badge", "text", true], [".mini-check", "label", true],
  [".mini-switch", "label", true], [".num", "value"], [".num + div", "label"], [".mini-pline", "value", true], ["hr", "*", true], ["th", "columns"], ["td", "rows"], [".mini-lr", "items", true],
];
const ALL = STROKES.map(([s]) => s).join(",");

/** How far behind the words the pen stays, in seconds: enough to turn bursts into a steady hand, too little to feel late. */
const LAG = 0.38;
/** Never slower than this once there is something to draw, in px a second. */
const SLOWEST = 260;
/** What is left when the last word is there is drawn in this long, whatever its size. */
const ENDING = { least: 0.25, most: 0.9, pace: 2600 };
/** How much of a box is drawn while its part is unfinished. */
const HELD = 0.82;
/** How long the caret shows whose turn it is, in ms. */
const TURN_MS = 1500;
/** With no more than this ahead, a line waits until the caret has come over to it. */
const UNHURRIED = 420;

interface Line { x0: number; x1: number; y: number; h: number }
interface Stroke { el: HTMLElement; key: string; box: boolean; growing: boolean; guess: number }
interface Current { key: string; el: HTMLElement; done: number; length: number; lines: Line[]; seen: string }

export interface Pen {
  /** The surface was redrawn: take in what is new. Call it before the browser paints. */
  look(): void;
  /** Every word is there: draw the rest and leave. `turn`: the person goes on from here, so point at the first empty field. */
  end(turn: boolean): void;
  /** Whether anything is still held back or moving. */
  readonly busy: boolean;
  dispose(): void;
}

const ease = (dt: number, seconds: number) => 1 - Math.exp(-dt / seconds);

/** Draws inside `sheet`; `caret` is an empty element that lies over it, from the same corner. `onRest` is called once, when all is drawn after `end`. */
export function createPen(sheet: HTMLElement, caret: HTMLElement, onRest?: () => void): Pen {
  const drawn = new Set<string>();
  let strokes: Stroke[] = [];
  let now: Current | undefined;
  let raf = 0;
  let last = 0;
  let speed = SLOWEST;
  let ended: { by: number; turn: boolean } | undefined;
  let resting = 0;
  let over = false;
  /** Where the pen draws, in the sheet; the caret is on its way there. */
  let where: ReturnType<typeof place> | undefined;
  /** Where the caret is. */
  const at = { x: 0, y: 0, h: 16, set: false };
  let height = 0;
  /** How far down the drawing reaches. */
  let bottom = 0;
  let still = motionLevel() !== "full";
  let focus: { el: HTMLElement; part: string; from: number | null; to: number | null } | undefined;

  const strokeOf = (el: HTMLElement): readonly [string, boolean] => {
    if (el.dataset.stroke) return [el.dataset.stroke, false];
    const found = STROKES.find(([s], i) => i > 0 && el.matches(s));
    return [found?.[1] ?? "*", !!found?.[2]];
  };

  /** The lines of a text, or the one line that is a box, from the element's own corner. */
  function measure(el: HTMLElement, box: boolean): Line[] {
    const r = el.getBoundingClientRect();
    const whole = [{ x0: 0, x1: r.width, y: 0, h: r.height }];
    const check = box && el.matches(".mini-check");
    if (box && !check) return whole;
    const range = document.createRange();
    range.selectNodeContents(el);
    const rects = typeof range.getClientRects === "function" ? [...range.getClientRects()].filter((c) => c.width > 0) : [];
    if (!rects.length) return whole;
    if (check) return [{ ...whole[0], x1: Math.max(...rects.map((c) => c.right)) - r.left }];
    const lines: Line[] = [];
    for (const c of rects) {
      const y = c.top - r.top, line = lines[lines.length - 1];
      if (line && y < line.y + line.h / 2) {
        line.x1 = Math.max(line.x1, c.right - r.left);
        line.h = Math.max(line.h, y + c.height - line.y);
      } else lines.push({ x0: c.left - r.left, x1: c.right - r.left, y, h: c.height });
    }
    return lines;
  }
  /** A wide box is crossed faster than it is wide, so an empty field takes no longer than its words. */
  const lengthOf = (lines: Line[], box: boolean) => lines.reduce((sum, l) => sum + (box ? Math.min(l.x1 - l.x0, 70 + (l.x1 - l.x0) * 0.3) : l.x1 - l.x0), 0);

  function begin(s: Stroke): Current {
    const lines = measure(s.el, s.box);
    s.el.setAttribute("data-pen", s.box ? "box" : "on");
    return { key: s.key, el: s.el, done: 0, length: lengthOf(lines, s.box), lines, seen: sizeOf(s.el) };
  }
  const sizeOf = (el: HTMLElement) => `${el.textContent?.length ?? 0}:${el.offsetWidth}:${el.offsetHeight}`;
  const clean = (el: HTMLElement) => {
    el.removeAttribute("data-pen");
    for (const v of ["--pen-x", "--pen-y", "--pen-h"]) el.style.removeProperty(v);
  };
  const finishStroke = (s: { el: HTMLElement; key: string }) => {
    drawn.add(s.key);
    clean(s.el);
  };

  /** Where the pen stands in the stroke it draws. */
  function point(c: Current, box: boolean): Line & { x: number } {
    let left = c.done;
    for (const [i, l] of c.lines.entries()) {
      const wide = l.x1 - l.x0;
      const long = box ? Math.min(wide, 70 + wide * 0.3) : wide;
      if (left <= long || i === c.lines.length - 1) return { ...l, x: l.x0 + (long > 0 ? Math.min(1, left / long) * wide : wide) };
      left -= long;
    }
    return { x0: 0, x1: 0, y: 0, h: 0, x: 0 };
  }

  function look() {
    if (over) return;
    still = motionLevel() !== "full";
    const found: Stroke[] = [];
    const counts = new Map<string, number>();
    const lastOf = new Map<string, Stroke>();
    for (const el of sheet.querySelectorAll<HTMLElement>(ALL)) {
      const part = el.closest<HTMLElement>("[data-part]");
      if (!part || !sheet.contains(part)) continue;
      const id = `${part.dataset.part}\n${part.dataset.rev ?? 0}`;
      const n = counts.get(id) ?? 0;
      counts.set(id, n + 1);
      const [prop, box] = strokeOf(el);
      const s: Stroke = { el, key: `${id}\n${n}`, box, growing: false, guess: box ? 120 : Math.min(600, (el.textContent?.length ?? 0) * 6.5) };
      const open = part.dataset.open;
      if (open !== undefined) {
        // A box is held open until its part is whole; words grow while their own property is being written.
        // Without movement nothing grows: the part comes when all of it is there.
        if (prop === "*" || still) s.growing = true;
        else if (prop === open) lastOf.set(`${id}\n${prop}`, s);
      }
      found.push(s);
    }
    for (const s of lastOf.values()) s.growing = true;
    strokes = found;
    if (still) return whole();
    // An element that was put somewhere else in the page is a new one: it goes on where the old one stood.
    const here = now && strokes.find((s) => s.key === now?.key);
    if (now && !here) now = undefined;
    else if (now && here && here.el !== now.el) {
      now.el = here.el;
      now.seen = "";
      here.el.setAttribute("data-pen", here.box ? "box" : "on");
    }
    // What the person is in the middle of is never taken away from them, not even to draw it again.
    const active = document.activeElement;
    for (const s of strokes) {
      if (s.key === now?.key) continue;
      if (s.el === active) drawn.add(s.key);
      if (drawn.has(s.key)) {
        if (s.el.hasAttribute("data-pen")) clean(s.el);
      } else if (s.el.getAttribute("data-pen") !== "wait") s.el.setAttribute("data-pen", "wait");
    }
    refocus();
    wake();
  }

  /** Without movement: a part comes in once it is whole, by itself, and nothing travels. */
  function whole() {
    stopLoop();
    now = undefined;
    sheet.style.removeProperty("height");
    caret.removeAttribute("data-on");
    for (const s of strokes) {
      const waits = s.growing && !ended;
      if (waits) s.el.setAttribute("data-pen", "out");
      else if (!drawn.has(s.key)) {
        clean(s.el);
        s.el.setAttribute("data-pen", "in");
        drawn.add(s.key);
      }
    }
    refocus();
    if (ended) rest();
  }

  /** A field that was moved to another place in the page while somebody was typing in it gets the keyboard back. */
  function refocus() {
    if (!focus || focus.el.isConnected) return;
    const a = document.activeElement;
    const was = focus;
    focus = undefined;
    if (a && a !== document.body) return;
    const el = [...sheet.querySelectorAll<HTMLElement>("[data-part]")].find((p) => p.dataset.part === was.part)?.querySelector<HTMLInputElement>("input,select");
    if (!el) return;
    el.focus({ preventScroll: true });
    try { if (was.from !== null) el.setSelectionRange(was.from, was.to); } catch { /* a checkbox or a list has no caret */ }
  }

  function tick(t: number) {
    raf = 0;
    if (over) return;
    const dt = Math.min(0.05, last ? (t - last) / 1000 : 1 / 60);
    last = t;
    let ahead = now ? Math.max(0, now.length - now.done) : 0;
    for (const s of strokes) if (s.key !== now?.key && !drawn.has(s.key)) ahead += s.guess;
    const target = Math.max(SLOWEST, ended ? ahead / Math.max(0.05, (ended.by - t) / 1000) : ahead / LAG);
    speed += (target - speed) * ease(dt, target > speed ? 0.06 : 0.16);
    let go = speed * dt;
    let moved = false;
    while (go > 0) {
      if (!now) {
        const next = strokes.find((s) => !drawn.has(s.key));
        if (!next) break;
        now = begin(next);
      }
      const stroke = strokes.find((s) => s.key === now?.key);
      if (!stroke) {
        now = undefined;
        continue;
      }
      const size = sizeOf(now.el);
      if (size !== now.seen) {
        now.lines = measure(now.el, stroke.box);
        now.length = lengthOf(now.lines, stroke.box);
        now.seen = size;
      }
      // The caret comes first and the line after it, as with a hand. In a hurry there is no time for that.
      if (now.done === 0 && at.set && !ended && ahead < UNHURRIED) {
        const p = place(now, point(now, stroke.box));
        if (Math.hypot(p.x - at.x, p.y + (p.h - at.h) / 2 - at.y) > 30) {
          moved = true;
          break;
        }
      }
      const end = stroke.growing && !ended ? (stroke.box ? now.length * HELD : now.length) : now.length;
      const step = Math.min(go, Math.max(0, end - now.done));
      now.done += step;
      go -= step;
      if (step > 0) moved = true;
      if (now.done < end - 0.01) break;
      if (stroke.growing && !ended) break;
      where = place(now, point(now, stroke.box));
      finishStroke(stroke);
      now = undefined;
      moved = true;
    }
    if (now) {
      const box = strokes.find((s) => s.key === now?.key)?.box ?? false;
      const p = point(now, box);
      now.el.style.setProperty("--pen-x", `${p.x.toFixed(1)}px`);
      now.el.style.setProperty("--pen-y", `${p.y.toFixed(1)}px`);
      now.el.style.setProperty("--pen-h", `${(p.h + (p.y + p.h >= now.el.offsetHeight - 6 ? 6 : 0)).toFixed(1)}px`);
      where = place(now, p);
    }
    if (where && stand(where, dt)) moved = true;
    const opening = grow(dt, where);
    if (opening) moved = true;
    if (moved) resting = 0;
    else resting += dt;
    caret.toggleAttribute("data-idle", resting > 0.22);
    if (ended && !opening && !now && strokes.every((s) => drawn.has(s.key))) return rest();
    // Nothing to do until the next words: the caret breathes by itself (pen.css), and `look` wakes the pen.
    if (resting > 0.4) last = 0;
    else wake();
  }

  /** A place in a stroke, as a place in the sheet. */
  function place(c: Current, p: Line & { x: number }) {
    const s = sheet.getBoundingClientRect(), r = c.el.getBoundingClientRect();
    // What stands in a card has the card's own edge under it.
    const card = c.el.closest<HTMLElement>(".card");
    const under = card ? Number.parseFloat(getComputedStyle(card).paddingBottom) || 0 : 0;
    return { ...p, x: r.left - s.left + p.x, y: r.top - s.top + p.y, under };
  }

  /** Bring the caret nearer to where the pen draws. True while it is still on its way. */
  function stand(p: Line & { x: number }, dt: number): boolean {
    // As tall as the line; beside a tall box it stays a caret, in its middle.
    const h = Math.min(Math.max(p.h, 12), 30), y = p.y + (p.h - h) / 2;
    if (!at.set) Object.assign(at, { x: p.x, y, h, set: true });
    const far = Math.abs(at.y - y) > 6;
    at.x += (p.x - at.x) * (far ? ease(dt, 0.035) : ease(dt, 0.018));
    at.y += (y - at.y) * ease(dt, 0.03);
    at.h += (h - at.h) * ease(dt, 0.04);
    caret.style.transform = `translate(${at.x.toFixed(1)}px, ${at.y.toFixed(1)}px)`;
    caret.style.height = `${at.h.toFixed(1)}px`;
    caret.setAttribute("data-on", "");
    return Math.abs(p.x - at.x) + Math.abs(y - at.y) > 0.6;
  }

  /** The sheet opens with the pen: what is not drawn yet takes no room below it. True while it is still opening. */
  function grow(dt: number, p?: Line & { under: number }): boolean {
    const inner = sheet.firstElementChild as HTMLElement | null;
    const full = inner?.offsetHeight ?? 0;
    if (!full) return false;
    const all = ended && !now && strokes.every((s) => drawn.has(s.key));
    if (p) bottom = Math.max(bottom, p.y + p.h + p.under);
    const to = all ? full : Math.min(full, bottom);
    height = Math.abs(to - height) < 0.5 ? to : height + (to - height) * ease(dt, 0.035);
    sheet.style.height = `${height.toFixed(1)}px`;
    return height !== to;
  }

  /** All is drawn. The caret goes to where the person starts, shows it for a moment and is gone. */
  function rest() {
    stopLoop();
    over = true;
    for (const s of strokes) if (s.el.getAttribute("data-pen") !== "in") clean(s.el);
    sheet.style.removeProperty("height");
    caret.removeAttribute("data-idle");
    const field = ended?.turn && !still && !sheet.contains(document.activeElement)
      ? [...sheet.querySelectorAll<HTMLInputElement>("input.inp")].find((i) => !i.value && !i.disabled) : undefined;
    if (field) {
      const s = sheet.getBoundingClientRect(), r = field.getBoundingClientRect(), h = Math.min(18, r.height);
      caret.style.height = `${h}px`;
      caret.style.transform = `translate(${(r.left - s.left + (Number.parseFloat(getComputedStyle(field).paddingLeft) || 0)).toFixed(1)}px, ${(r.top - s.top + (r.height - h) / 2).toFixed(1)}px)`;
      caret.setAttribute("data-turn", "");
      field.setAttribute("data-pen-turn", "");
      const leave = () => {
        clearTimeout(timer);
        field.removeEventListener("focus", leave);
        field.removeAttribute("data-pen-turn");
        caret.removeAttribute("data-on");
        caret.removeAttribute("data-turn");
        onLeave = undefined;
      };
      const timer = setTimeout(leave, TURN_MS);
      field.addEventListener("focus", leave);
      onLeave = leave;
    } else caret.removeAttribute("data-on");
    onRest?.();
  }
  let onLeave: (() => void) | undefined;

  function wake() {
    if (!raf && !over && !still) raf = requestAnimationFrame(tick);
  }
  function stopLoop() {
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    last = 0;
  }

  const noteFocus = (e: Event) => {
    const el = e.target as HTMLInputElement, part = el.closest<HTMLElement>("[data-part]")?.dataset.part;
    let from: number | null = null, to: number | null = null;
    try { from = el.selectionStart; to = el.selectionEnd; } catch { /* not a text field */ }
    if (part !== undefined) focus = { el, part, from, to };
  };
  const dropFocus = (e: Event) => {
    const el = e.target as HTMLElement;
    queueMicrotask(() => { if (focus?.el === el && el.isConnected) focus = undefined; });
  };
  const FOCUS = ["focusin", "input", "keyup"] as const;
  for (const e of FOCUS) sheet.addEventListener(e, noteFocus);
  sheet.addEventListener("focusout", dropFocus);
  const offMotion = onMotion(() => look());

  return {
    look,
    end(turn) {
      if (ended || over) return;
      const ahead = strokes.reduce((sum, s) => (drawn.has(s.key) ? sum : sum + s.guess), 0);
      ended = { by: performance.now() + 1000 * Math.min(ENDING.most, Math.max(ENDING.least, ahead / ENDING.pace)), turn };
      look();
    },
    get busy() { return !over; },
    dispose() {
      stopLoop();
      over = true;
      onLeave?.();
      offMotion();
      for (const e of FOCUS) sheet.removeEventListener(e, noteFocus);
      sheet.removeEventListener("focusout", dropFocus);
      for (const el of sheet.querySelectorAll<HTMLElement>("[data-pen]")) clean(el);
      sheet.style.removeProperty("height");
      caret.removeAttribute("data-on");
    },
  };
}
