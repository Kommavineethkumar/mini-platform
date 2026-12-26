// A document as a picture, drawn by hand on a canvas in the same look as its web page. (Drawing the page itself into a picture is
// refused by WebKit, which Mini runs on for macOS and Linux.) The words are read from the HTML the page uses, so both show the same.
//
// Everything is measured first, as rows of known height, and drawn afterwards: a long chat is cut between two rows into several
// pictures instead of through a line, and none is larger than every system can make.
import type { ChatDoc, DocTurn } from "../../core/takeout/document";
import { messagesWord, timeWords } from "../../core/takeout/document";
import { type Look, MONO, SANS, SERIF } from "../../core/takeout/styles";
import { chartPaints } from "../../core/takeout/page";
import { type DrawMath, escapeHtml, typedHtml, wordsHtml } from "../../core/takeout/words";
import { readChart } from "../../core/pieces/chart";
import { drawChart, paintOf, shownSeries } from "../../core/pieces/draw";

export type Pen = CanvasRenderingContext2D;
/** As wide as a post on most sites shows whole, in CSS pixels, and drawn at twice that. */
export const WIDE = 720, SCALE = 2;
/** The tallest one picture is, in CSS pixels, and the most of them one save makes. */
export const TALL = 3600, MOST = 30;

interface Row { y: number; h: number; /** A ground behind other rows: a cut may go through it. */ behind?: boolean; draw(g: Pen, dx: number): void }
interface Flow { rows: Row[]; h: number; /** The widest line. */ w: number }
interface Ink { size: number; color: string; family: string; weight: number; italic?: boolean; line: number; center?: boolean; /** Light on the colour of a bubble: links, lines and code follow the words. */ turned?: boolean }
interface Bit { text: string; font: string; color: string; w: number; size: number; code?: boolean; pill?: boolean; under?: boolean; struck?: boolean; lift?: number; space?: boolean; cut?: boolean }

const none = (): Flow => ({ rows: [], h: 0, w: 0 });
const add = (to: Flow, f: Flow, dx: number, gap = 0): void => {
  const y = to.h + gap;
  for (const r of f.rows) to.rows.push({ ...r, y: r.y + y, draw: (g, x) => r.draw(g, x + dx) });
  to.h = y + f.h;
  to.w = Math.max(to.w, dx + f.w);
};
const RTL = /^[^\p{L}]*[\p{Script=Hebrew}\p{Script=Arabic}\p{Script=Syriac}\p{Script=Thaana}]/u;
const PIECES = /\n|[^\S\n]+|[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}]|[^\s\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}]+/gu;

function round(g: Pen, x: number, y: number, w: number, h: number, r: number | [number, number, number, number]): void {
  const [a, b, c, d] = (typeof r === "number" ? [r, r, r, r] : r).map((v) => Math.min(v, w / 2, h / 2)) as [number, number, number, number];
  g.beginPath();
  g.moveTo(x + a, y); g.arcTo(x + w, y, x + w, y + h, b); g.arcTo(x + w, y + h, x, y + h, c); g.arcTo(x, y + h, x, y, d); g.arcTo(x, y, x + w, y, a);
  g.closePath();
}

class Painter {
  constructor(private readonly g: Pen, private readonly look: Look) {}
  private readonly widths = new Map<string, number>();

  private wide(text: string, font: string): number {
    const key = `${font}|${text}`, had = this.widths.get(key);
    if (had !== undefined) return had;
    this.g.font = font;
    const w = this.g.measureText(text).width;
    this.widths.set(key, w);
    return w;
  }
  private font(i: Ink, o: { mono?: boolean; bold?: boolean; size?: number } = {}): string {
    return `${i.italic ? "italic " : ""}${o.bold ? Math.max(650, i.weight) : i.weight} ${o.size ?? i.size}px ${o.mono ? MONO : i.family}`;
  }

  /** Words with their bold, links and code, as pieces that a line can end between. */
  private bits(node: Node, ink: Ink, o: { bold?: boolean; code?: boolean; link?: boolean; struck?: boolean; lift?: number } = {}, out: Bit[] = []): Bit[] {
    for (const n of node.childNodes) {
      if (n.nodeType === 3) {
        const size = ink.size * (o.lift ? 0.72 : o.code ? 0.88 : 1), font = this.font(ink, { bold: !!o.bold, mono: !!o.code, size });
        const color = o.link && !ink.turned ? this.look.accent : ink.color;
        for (const [text] of (n.textContent ?? "").matchAll(PIECES)) {
          if (text === "\n") { out.push({ text: " ", font, color, w: this.wide(" ", font), size, space: true }); continue; }
          const shown = /^\s+$/.test(text) ? " " : text;
          out.push({ text: shown, font, color, w: this.wide(shown, font), size, ...(o.code ? { code: true } : {}), ...(o.link ? { under: true } : {}), ...(o.struck ? { struck: true } : {}), ...(o.lift ? { lift: o.lift } : {}), ...(shown === " " ? { space: true } : {}) });
        }
        continue;
      }
      if (n.nodeType !== 1) continue;
      const el = n as Element, tag = el.tagName;
      if (tag === "BR") { out.push({ text: "", font: this.font(ink), color: ink.color, w: 0, size: ink.size, cut: true }); continue; }
      if (el.classList.contains("sr-only") || el.classList.contains("md-math-said") || tag === "UL" || tag === "OL") continue;
      if (el.classList.contains("hid")) {
        const size = ink.size * 0.78, font = `600 ${size}px ${SANS}`, w = this.wide("hidden", font) + size;
        out.push({ text: "hidden", font, color: this.look.page[1], w, size, pill: true });
        continue;
      }
      const italic = tag === "EM" || tag === "I" ? { ...ink, italic: true } : ink;
      this.bits(el, italic, { ...o, ...(tag === "STRONG" || tag === "B" ? { bold: true } : {}), ...(tag === "CODE" || tag === "KBD" ? { code: true } : {}), ...(tag === "A" ? { link: true } : {}), ...(tag === "DEL" ? { struck: true } : {}), ...(tag === "SUP" ? { lift: 0.36 } : tag === "SUB" ? { lift: -0.18 } : {}) }, out);
    }
    return out;
  }

  /** Pieces as lines no wider than `width`. One longer than a line on its own is cut where it must be. */
  private lines(bits: readonly Bit[], width: number): Bit[][] {
    const out: Bit[][] = [[]];
    let at = 0;
    const fresh = () => { out.push([]); at = 0; };
    for (const b of bits) {
      if (b.cut) { fresh(); continue; }
      if (b.space && !at) continue;
      if (at + b.w > width && at > 0 && !b.space) fresh();
      if (b.w <= width || b.pill) { out.at(-1)?.push(b); at += b.w; continue; }
      let rest = b.text;
      while (rest) {
        const chars = [...rest];
        let n = chars.length;
        while (n > 1 && this.wide(chars.slice(0, n).join(""), b.font) > width) n = Math.max(1, Math.min(n - 1, Math.floor(n * 0.9)));
        const part = chars.slice(0, n).join(""), w = this.wide(part, b.font);
        out.at(-1)?.push({ ...b, text: part, w });
        at += w;
        rest = chars.slice(n).join("");
        if (rest) fresh();
      }
    }
    for (const l of out) while (l.at(-1)?.space) l.pop();
    while (out.length > 1 && !out.at(-1)?.length) out.pop();
    return out;
  }

  private textRows(bits: readonly Bit[], ink: Ink, width: number): Flow {
    const high = Math.round(ink.size * ink.line), flow = none(), { look } = this;
    const rtl = RTL.test(bits.map((b) => b.text).join(""));
    for (const line of this.lines(bits, width)) {
      const w = line.reduce((n, b) => n + b.w, 0), from = ink.center ? (width - w) / 2 : rtl ? width - w : 0;
      flow.rows.push({ y: flow.h, h: high, draw(g, dx) {
        let x = dx + from;
        const base = Math.round(high / 2 + ink.size * 0.35);
        g.textBaseline = "alphabetic";
        g.direction = rtl ? "rtl" : "ltr";
        g.textAlign = "left";
        for (const b of rtl ? [...line].reverse() : line) {
          if (b.code) { g.fillStyle = ink.turned ? "rgb(255 255 255 / .18)" : look.code; g.fillRect(x - 0.5, base - b.size * 1.02, b.w + 1, b.size * 1.42); } // style-ok: the picture's own colours
          if (b.pill) { g.fillStyle = ink.color; round(g, x, base - b.size * 1.05, b.w, b.size * 1.5, b.size); g.fill(); }
          g.font = b.font;
          g.fillStyle = b.pill && ink.turned ? look.you : b.color;
          g.fillText(b.text, x + (b.pill ? b.size / 2 : 0), base - b.size * (b.lift ?? 0));
          if (b.under) g.fillRect(x, base + 2.5, b.w, 1);
          if (b.struck) g.fillRect(x, base - b.size * 0.3, b.w, 1.2);
          x += b.w;
        }
      } });
      flow.h += high;
      flow.w = Math.max(flow.w, w);
    }
    return flow;
  }
  words(text: string, ink: Ink, width: number): Flow {
    const p = document.createElement("p");
    p.textContent = text;
    return this.textRows(this.bits(p, ink), ink, width);
  }

  /** A ground behind a flow, drawn before it. */
  private on(flow: Flow, o: { x: number; y: number; w: number; h: number; draw(g: Pen, x: number): void }): Flow {
    return { ...flow, rows: [{ y: o.y, h: o.h, behind: true, draw: (g, dx) => o.draw(g, dx + o.x) }, ...flow.rows] };
  }

  private code(text: string, ink: Ink, width: number): Flow {
    const { look } = this, own: Ink = { ...ink, size: ink.size * 0.84, weight: 400, italic: false, center: false, line: 1.55, family: MONO, color: ink.turned ? look.youInk : look.codeInk };
    const inner = none(), font = this.font(own), pad = 16;
    for (const line of text.replace(/\t/g, "  ").split("\n")) {
      const lead = /^ */.exec(line)?.[0].length ?? 0, bits: Bit[] = [];
      if (lead) bits.push({ text: "\u00a0".repeat(lead), font, color: own.color, w: this.wide("\u00a0".repeat(lead), font), size: own.size });
      for (const [t] of line.slice(lead).matchAll(/ +|[^ ]+/g)) bits.push({ text: t.replace(/ /g, "\u00a0"), font, color: own.color, w: this.wide(t.replace(/ /g, "\u00a0"), font), size: own.size });
      add(inner, this.textRows(bits, own, width - pad * 2), 0);
    }
    const out: Flow = none();
    add(out, inner, pad, pad - 3);
    out.h += pad - 3;
    out.w = width;
    return this.on(out, { x: 0, y: 0, w: width, h: out.h, draw: (g, x) => { g.fillStyle = ink.turned ? "rgb(255 255 255 / .12)" : look.code; round(g, x, 0, width, out.h, 11); g.fill(); g.strokeStyle = look.hair; g.lineWidth = 1; g.stroke(); } }); // style-ok: the picture's own colours
  }

  /** A chart, from the same shapes as in the chat. */
  private chart(code: string, ink: Ink, width: number): Flow {
    const out = none(), { chart } = readChart(code, true);
    if (!chart) return out;
    const p = chartPaints(this.look), d = drawChart(chart, chart.type, { width, height: 260 }), names = chart.type === "shares" || chart.series.length < 2 ? [] : shownSeries(chart, new Set());
    if (chart.title) add(out, this.textRows([...chart.title.matchAll(PIECES)].map(([t]): Bit => { const font = this.font(ink, { bold: true }); return { text: t, font, color: ink.color, w: this.wide(t, font), size: ink.size, ...(/^\s+$/.test(t) ? { space: true } : {}) }; }), ink, width), 0, 0);
    if (names.length) out.rows.push({ y: out.h + 4, h: 24, draw: (g, x) => {
      let at = x + 5;
      g.font = `400 12px ${SANS}`; g.textAlign = "left"; g.textBaseline = "alphabetic";
      for (const k of names) { const said = chart.series[k]?.name ?? ""; g.fillStyle = paintOf(`s${k}`, p); g.beginPath(); g.arc(at, 10, 4.5, 0, Math.PI * 2); g.fill(); g.fillStyle = p.soft; g.fillText(said, at + 10, 14); at += g.measureText(said).width + 32; }
    } });
    if (names.length) out.h += 28;
    out.rows.push({ y: out.h + 6, h: d.height, draw(g, x) {
      g.save();
      g.translate(x, 0);
      for (const s of d.shapes) {
        const n = (k: string) => Number(s.at[k] ?? 0), color = paintOf(s.role, p);
        g.globalAlpha = s.wash ? 0.18 : s.role === "base" ? 0.6 : 1;
        g.fillStyle = g.strokeStyle = color;
        g.lineWidth = s.role === "grid" || s.role === "base" ? 1 : 2;
        g.lineJoin = g.lineCap = "round";
        if (s.tag === "text") { g.font = `${s.at["font-weight"] ?? 400} ${n("font-size")}px ${SANS}`; g.textBaseline = "alphabetic"; g.textAlign = s.at["text-anchor"] === "end" ? "right" : s.at["text-anchor"] === "middle" ? "center" : "left"; g.fillText(s.text ?? "", n("x"), n("y")); }
        else if (s.tag === "line") { g.beginPath(); g.moveTo(n("x1"), n("y1")); g.lineTo(n("x2"), n("y2")); g.stroke(); }
        else if (s.tag === "circle") { g.beginPath(); g.arc(n("cx"), n("cy"), n("r"), 0, Math.PI * 2); g.fill(); g.strokeStyle = p.paper; g.stroke(); }
        else { const path = new Path2D(String(s.at.d)); if (s.line) g.stroke(path); else g.fill(path); }
      }
      g.restore();
    } });
    out.h += d.height + 6;
    out.w = width;
    if (chart.note) add(out, this.textRows([...chart.note.matchAll(PIECES)].map(([t]): Bit => { const font = this.font(ink, { size: 12 }); return { text: t, font, color: p.soft, w: this.wide(t, font), size: 12, ...(/^\s+$/.test(t) ? { space: true } : {}) }; }), { ...ink, size: 12 }, width), 0, 4);
    return out;
  }

  private table(el: Element, ink: Ink, width: number): Flow {
    const { look } = this, own: Ink = { ...ink, size: ink.size * 0.92, line: 1.4 }, padX = 11, padY = 8;
    const rows = [...el.querySelectorAll("tr")].map((tr) => ({ head: tr.parentElement?.tagName === "THEAD", cells: [...tr.children].map((c) => ({ bits: this.bits(c, tr.parentElement?.tagName === "THEAD" ? { ...own, weight: 650 } : own), side: (c as HTMLElement).style.textAlign })) }));
    const n = Math.max(0, ...rows.map((r) => r.cells.length));
    if (!n) return none();
    // Each column asks for its longest cell and never less than its longest word; what is too much is taken from the widest.
    const ask = Array.from({ length: n }, (_, k) => Math.max(24, ...rows.map((r) => (r.cells[k]?.bits ?? []).reduce((w, b) => w + b.w, 0))) + padX * 2);
    const least = Array.from({ length: n }, (_, k) => Math.min(width / n, Math.max(24, ...rows.flatMap((r) => (r.cells[k]?.bits ?? []).map((b) => b.w))) + padX * 2));
    const total = ask.reduce((a, b) => a + b, 0);
    if (total > width) {
      const spare = Math.max(0, width - least.reduce((a, b) => a + b, 0)), want = ask.map((a, k) => Math.max(0, a - (least[k] ?? 0))), all = want.reduce((a, b) => a + b, 0) || 1;
      for (let k = 0; k < n; k++) ask[k] = (least[k] ?? 0) + spare * ((want[k] ?? 0) / all);
    }
    const wide = ask.reduce((a, b) => a + b, 0), out = none();
    for (const r of rows) {
      const cells = r.cells.map((c, k) => ({ side: c.side, flow: this.textRows(c.bits, own, (ask[k] ?? 0) - padX * 2) }));
      const h = Math.max(0, ...cells.map((c) => c.flow.h)) + padY * 2;
      out.rows.push({ y: out.h, h, draw(g, dx) {
        let x = dx;
        cells.forEach((c, k) => {
          const w = ask[k] ?? 0, room = w - padX * 2;
          g.save();
          g.translate(0, padY);
          for (const row of c.flow.rows) { g.save(); g.translate(0, row.y); row.draw(g, x + padX + (c.side === "right" ? room - c.flow.w : c.side === "center" ? (room - c.flow.w) / 2 : 0)); g.restore(); }
          g.restore();
          x += w;
        });
        g.fillStyle = ink.turned ? ink.color : look.hair;
        g.fillRect(dx, h - (r.head ? 2 : 1), wide, r.head ? 2 : 1);
      } });
      out.h += h;
    }
    out.w = wide;
    return out;
  }

  private list(el: Element, ink: Ink, width: number): Flow {
    const out = none(), numbered = el.tagName === "OL", { look } = this;
    let n = Number(el.getAttribute("start") ?? 1);
    for (const li of el.children) {
      const task = li.classList.contains("task"), body = task ? (li.querySelector(":scope > div") ?? li) : li;
      const mark = task ? (li.classList.contains("on") ? "☑" : "☐") : numbered ? `${n++}.` : "•";
      const font = this.font({ ...ink, italic: false }), left = Math.max(ink.size * 1.35, numbered ? this.wide(mark, font) + 9 : 0);
      const item = this.blocks(body, ink, width - left), high = Math.round(ink.size * ink.line);
      item.rows.unshift({ y: 0, h: Math.min(high, item.h), behind: true, draw(g, dx) { g.font = font; g.textAlign = "left"; g.direction = "ltr"; g.textBaseline = "alphabetic"; g.fillStyle = ink.turned ? ink.color : task && mark === "☑" ? look.accent : look.soft; g.fillText(mark, dx - left + (numbered || task ? 0 : ink.size * 0.4), Math.round(high / 2 + ink.size * 0.35)); } });
      add(out, item, left, out.rows.length ? (el.classList.contains("loose") ? 11 : 5) : 0);
    }
    return out;
  }

  /** The blocks in an element, one under the other. Loose words among them make a paragraph of their own. */
  blocks(el: Element, ink: Ink, width: number): Flow {
    const out = none(), { look } = this, gap = Math.round(ink.size * 0.8);
    let loose: Node[] = [];
    const flush = () => {
      if (!loose.length) return;
      const p = document.createElement("p");
      for (const n of loose) p.append(n.cloneNode(true));
      loose = [];
      if (p.textContent?.trim()) add(out, this.textRows(this.bits(p, ink), ink, width), 0, out.rows.length ? Math.round(gap * 0.5) : 0);
    };
    for (const n of el.childNodes) {
      const tag = n.nodeType === 1 ? (n as Element).tagName : "";
      if (!/^(P|H[1-6]|UL|OL|PRE|BLOCKQUOTE|HR|DIV|TABLE)$/.test(tag)) { if (n.nodeType === 1 || n.textContent?.trim() || loose.length) loose.push(n); continue; }
      flush();
      const block = n as Element, first = !out.rows.length;
      if (tag === "P") add(out, this.textRows(this.bits(block, ink), ink, width), 0, first ? 0 : gap);
      else if (/^H/.test(tag)) {
        const level = Number(tag[1]), size = ink.size * (level <= 3 ? 1.28 : level === 4 ? 1.13 : 1.02);
        add(out, this.textRows(this.bits(block, { ...ink, size, weight: 650, line: 1.3 }), { ...ink, size, weight: 650, line: 1.3 }, width), 0, first ? 0 : Math.round(gap * 1.6));
      } else if (tag === "UL" || tag === "OL") add(out, this.list(block, block.classList.contains("notes") ? { ...ink, size: ink.size * 0.86, color: look.soft } : ink, width), 0, first ? 0 : Math.round(gap * 0.75));
      else if (tag === "PRE") add(out, this.code(block.textContent ?? "", ink, width), 0, first ? 0 : gap);
      else if (tag === "HR") { out.rows.push({ y: out.h + gap * 1.4, h: 1, draw(g, x) { g.fillStyle = look.hair; g.fillRect(x, 0, width, 1); } }); out.h += gap * 1.4 + 1 + gap * 0.6; }
      else if (tag === "BLOCKQUOTE") {
        const inner = this.blocks(block, { ...ink, color: ink.turned ? ink.color : look.soft }, width - 18), held = none();
        add(held, inner, 18);
        add(out, this.on(held, { x: 0, y: 0, w: 3, h: inner.h, draw(g, x) { g.fillStyle = look.hair; round(g, x, 2, 3, Math.max(4, inner.h - 4), 1.5); g.fill(); } }), 0, first ? 0 : gap);
      } else if (block.hasAttribute("data-chart")) add(out, this.chart(block.getAttribute("data-chart") ?? "", ink, width), 0, first ? 0 : gap);
      else if (block.querySelector("table")) add(out, this.table(block, ink, width), 0, first ? 0 : gap);
      else if (block.classList.contains("md-math-block")) add(out, this.textRows(this.bits(block, { ...ink, size: ink.size * 1.12 }), { ...ink, size: ink.size * 1.12, center: true }, width), 0, first ? 0 : gap);
      else add(out, this.blocks(block, ink, width), 0, first ? 0 : gap);
    }
    flush();
    return out;
  }

  private under(t: DocTurn, width: number): Flow {
    const out = none(), small: Ink = { size: 13.5, color: this.look.soft, family: SANS, weight: 400, line: 1.5 };
    if (t.attached.length) add(out, this.words(`Attached: ${t.attached.join(", ")}`, small, width), 0, 10);
    if (t.sources.length) {
      add(out, this.words("Sources", { ...small, weight: 650, color: this.look.ink }, width), 0, 16);
      const list = document.createElement("div");
      list.innerHTML = wordsHtml(t.sources.map((s, i) => `${i + 1}. ${s}`).join("\n"));
      add(out, this.blocks(list, small, width), 0, 3);
    }
    return out;
  }

  turn(t: DocTurn, width: number, o: { times?: boolean; math?: DrawMath }): Flow {
    const { look } = this, you = t.who === "you", letter = look.id === "letter", bubbles = look.id === "bubbles";
    const ink: Ink = { size: letter ? (you ? 23 : 18.5) : 17, color: you ? look.youInk : look.ink, family: look.serif ? SERIF : SANS, weight: you && look.id === "clean" ? 500 : 400, line: letter ? (you ? 1.4 : 1.66) : 1.58, ...(letter && you ? { italic: true } : {}), ...(bubbles && you ? { turned: true } : {}) };
    const inset = bubbles ? 0 : letter ? 0 : 22, room = width - inset * 2, most = bubbles ? Math.round(width * 0.86) - 40 : room;
    const holder = document.createElement("div");
    holder.innerHTML = you ? typedHtml(t.text) : wordsHtml(t.text, o.math, (code) => (readChart(code, true).chart ? `<div class="chart" data-chart="${escapeHtml(code)}"></div>` : undefined));
    const name: Ink = { size: 13.5, color: letter ? (you ? look.accent : look.soft) : bubbles ? look.soft : look.id === "night" && !you ? look.accent : look.ink, family: SANS, weight: 650, line: 1.4 };
    const head = this.words(t.name, name, room), said = this.blocks(holder, ink, most), out = none();
    if (o.times && t.at) { const at = this.words(timeWords(t.at), { ...name, weight: 400, color: look.soft }, room), w = head.w; for (const r of at.rows) head.rows.push({ ...r, draw: (g, x) => r.draw(g, x + w + 10) }); head.w = w + 10 + at.w; }
    if (bubbles) {
      const w = Math.min(most, said.w) + 40, h = said.h + 28, x = you ? width - w : 0;
      add(out, head, you ? width - head.w - 6 : 6);
      this.steps(out, t, Math.round(width * 0.86));
      if (said.rows.length) {
        const held = none();
        add(held, said, 20, 14);
        held.h = h;
        add(out, this.on(held, { x: 0, y: 0, w, h, draw(g, dx) {
          g.save();
          g.shadowColor = "rgb(40 42 80 / .16)"; g.shadowBlur = 24 * SCALE; g.shadowOffsetY = 8 * SCALE; // style-ok: the picture's own colours
          g.fillStyle = you ? look.you : look.card;
          round(g, dx, 0, w, h, you ? [22, 22, 7, 22] : [22, 22, 22, 7]);
          g.fill();
          g.restore();
        } }), x, t.steps.length ? 10 : 6);
      }
      add(out, this.under(t, width - 12), 6);
      return out;
    }
    const body = none(), panel = you && !!look.you;
    if (look.id === "clean" && !you) { const dot = head; head.w += 15; for (const r of dot.rows) { const was = r.draw, first = r === dot.rows[0]; r.draw = (g, x) => { if (first) { g.fillStyle = look.accent; g.beginPath(); g.arc(x + 4, r.h / 2, 4, 0, 7); g.fill(); } was(g, x + 15); }; } }
    add(body, head, inset, panel ? 16 : 0);
    this.steps(body, t, room, inset);
    if (said.rows.length) add(body, said, inset, t.steps.length ? 13 : 7);
    add(body, this.under(t, room), inset);
    if (panel) body.h += 18;
    body.w = width;
    add(out, panel ? this.on(body, { x: 0, y: 0, w: width, h: body.h, draw(g, x) { g.fillStyle = look.you; round(g, x, 0, width, body.h, 15); g.fill(); if (look.id === "night") { g.strokeStyle = look.hair; g.lineWidth = 1; g.stroke(); } } }) : body, 0);
    return out;
  }
  private steps(into: Flow, t: DocTurn, width: number, inset = 0): void {
    if (!t.steps.length) return;
    const small: Ink = { size: 13.5, color: this.look.soft, family: SANS, weight: 400, line: 1.5 }, inner = none(), { look } = this;
    for (const s of t.steps) add(inner, this.words(`${s.ok ? "✓" : "–"}  ${s.text}`, small, width - 28), 14, inner.rows.length ? 2 : 11);
    inner.h += 11;
    add(into, this.on(inner, { x: 0, y: 0, w: width, h: inner.h, draw(g, x) { g.strokeStyle = look.hair; g.lineWidth = 1; round(g, x + 0.5, 0.5, width - 1, inner.h - 1, 11); g.stroke(); } }), inset, 9);
  }

  all(doc: ChatDoc, width: number, o: { times?: boolean; math?: DrawMath }): Flow {
    const { look } = this, out = none(), letter = look.id === "letter", center = letter || look.id === "bubbles", hair = look.hair;
    const title: Ink = { size: letter ? 40 : 33, color: look.ink, family: look.serif ? SERIF : SANS, weight: letter ? 500 : 680, line: 1.16, center };
    add(out, this.words(doc.title, title, width), 0);
    add(out, this.words([doc.day, messagesWord(doc.turns.length)].filter(Boolean).join(" · "), { size: 14.5, color: look.soft, family: look.serif ? SERIF : SANS, weight: 400, line: 1.4, center, ...(letter ? { italic: true } : {}) }, width), 0, 9);
    if (letter) { out.rows.push({ y: out.h + 24, h: 2, draw(g, x) { g.fillStyle = look.accent; g.fillRect(x + width / 2 - 28, 0, 56, 2); } }); out.h += 26; }
    else if (look.id !== "bubbles") { out.rows.push({ y: out.h + 24, h: 1, draw(g, x) { g.fillStyle = hair; g.fillRect(x, 0, width, 1); } }); out.h += 25; }
    for (const [i, t] of doc.turns.entries()) add(out, this.turn(t, width, o), 0, !i ? 34 : t.who === "you" ? (letter ? 48 : look.id === "bubbles" ? 22 : 40) : letter ? 18 : 24);
    return out;
  }
}

/** Where each picture starts and ends: between two rows, never through one that fits. */
export function cuts(rows: readonly Pick<Row, "y" | "h" | "behind">[], h: number, tall: number): [number, number][] {
  const out: [number, number][] = [], solid = rows.filter((r) => !r.behind).sort((a, b) => a.y - b.y);
  let from = 0;
  while (h - from > tall) {
    const limit = from + tall;
    // The lowest place no row crosses.
    let to = limit;
    for (const r of [...solid].reverse()) if (r.y < to && r.y + r.h > to) to = r.y;
    if (to <= from + tall * 0.3) to = limit;
    out.push([from, to]);
    from = to;
  }
  out.push([from, h]);
  return out;
}

function ground(g: Pen, look: Look, w: number, h: number): void {
  const down = g.createLinearGradient(0, 0, look.id === "bubbles" ? w : 0, h);
  down.addColorStop(0, look.page[0]);
  down.addColorStop(1, look.page[1]);
  g.fillStyle = down;
  g.fillRect(0, 0, w, h);
  if (look.id !== "night") return;
  const glow = g.createRadialGradient(w / 2, -180, 0, w / 2, -180, 560);
  glow.addColorStop(0, "rgb(240 168 104 / .24)"); // style-ok: the picture's own colours
  glow.addColorStop(1, "rgb(240 168 104 / 0)"); // style-ok: the picture's own colours
  g.fillStyle = glow;
  g.fillRect(0, 0, w, Math.min(h, 400));
}

export interface PictureHow { look: Look; times?: boolean; math?: DrawMath; /** A canvas to draw on. */ canvas?: () => HTMLCanvasElement; /** Only the first of them, for a preview. */ first?: boolean; scale?: number }
export interface Pictures { sheets: HTMLCanvasElement[]; /** How many the whole document makes. */ of: number; /** Past the most one save makes. */ cut: boolean }

/** The document drawn, as one picture or, when it is long, several. Undefined where this window cannot draw. */
export function drawPictures(doc: ChatDoc, how: PictureHow): Pictures | undefined {
  const make = how.canvas ?? (() => document.createElement("canvas")), pen = make().getContext("2d"), scale = how.scale ?? SCALE;
  if (!pen) return undefined;
  const pad = how.look.id === "letter" ? 72 : 48, foot = 56, flow = new Painter(pen, how.look).all(doc, WIDE - pad * 2, how);
  const parts = cuts(flow.rows, flow.h, TALL), sheets: HTMLCanvasElement[] = [];
  for (const [i, [from, to]] of parts.slice(0, how.first ? 1 : MOST).entries()) {
    const canvas = make(), h = Math.ceil(to - from + pad + foot);
    canvas.width = WIDE * scale;
    canvas.height = h * scale;
    const g = canvas.getContext("2d");
    if (!g) return undefined;
    g.scale(scale, scale);
    ground(g, how.look, WIDE, h);
    g.save();
    if (parts.length > 1) { g.beginPath(); g.rect(0, i ? pad - 8 : 0, WIDE, to - from + (i ? 8 : pad)); g.clip(); }
    g.translate(0, pad - from);
    for (const r of flow.rows) if (r.y + r.h > from && r.y < to) { g.save(); g.translate(0, r.y); r.draw(g, pad); g.restore(); }
    g.restore();
    g.font = `500 12px ${SANS}`;
    g.fillStyle = how.look.soft;
    g.textBaseline = "alphabetic";
    g.direction = "ltr";
    g.textAlign = "center";
    g.fillText(parts.length > 1 ? `Saved from Mini · ${i + 1} of ${parts.length}` : "Saved from Mini", WIDE / 2, h - 22);
    sheets.push(canvas);
  }
  return { sheets, of: parts.length, cut: parts.length > MOST };
}

export const pngOf = (c: HTMLCanvasElement): Promise<Blob | null> => new Promise((ok) => { try { c.toBlob(ok, "image/png"); } catch { ok(null); } });
