// Covers what looks like a secret in a whole recording, before any of it is kept, shown or saved. Output comes in pieces: a value can be
// cut in two by a chunk, coloured in the middle, echoed one key at a time and drawn again by the shell with every key. So it is looked
// for three times:
//   1. in the lines as they were printed, with the pieces put together and the colours left out;
//   2. on the screen as it stood after every piece (Screen below, which knows for each character where in the recording it was printed,
//      and the ones it was drawn over), which finds what the cursor put together;
//   3. every value found that way, wherever else it was printed bare, whole or in part.
// A key that was broken over several lines is put together first (broken.ts).
// It is a help, never a guarantee: a value that nothing marks as one stays. The view says so.
import { coverLines, goingOn, insideKey, keyRow, secretRanges, startsInKey, masked, maskedText, type Range } from "../secretCover";
import { isSecretLine } from "../history";
import { goesOn, partsOf } from "./broken";
import { type Event, Reader, sizeOf } from "./stream";

const BLOCK = "█";
/** A shorter value is a word too: covering it everywhere would cover plain text. */
const AGAIN_MIN = 8;
const AGAIN_MAX = 100;

const NONE = /^(?:\p{M}|\p{Cf})$/u;
const WIDE = /^(?:[\u1100-\u115f\u2e80-\u303e\u3041-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6]|\p{Emoji_Presentation})$/u;
const widthOf = (ch: string): 0 | 1 | 2 => { const c = ch.charCodeAt(0); return c < 0x300 ? 1 : NONE.test(ch) ? 0 : WIDE.test(ch) ? 2 : 1; };

interface Row { ch: string[]; src: number[]; wraps: boolean; dirty: boolean }
const row = (): Row => ({ ch: [], src: [], wraps: false, dirty: false });

/** Lets the page breathe: a long recording is read in short turns. */
function turns() {
  let last = Date.now();
  return async () => { if (Date.now() - last < 14) return; await new Promise((r) => setTimeout(r, 0)); last = Date.now(); };
}

/** As much of a terminal as it takes to know what stands where. Colours are nothing to it. */
class Screen {
  private normal: Row[]; private alt: Row[] | null = null;
  private x = 0; private y = 0; private saved = { x: 0, y: 0 };
  private top = 0; private bottom: number;
  private wrapNext = false; private wrapOn = true; private insert = false; private last = "";
  constructor(private cols: number, private rows: number, private readonly prev: Int32Array, private readonly leaves: (rows: Row[], from: number) => void) {
    this.normal = Array.from({ length: rows }, row);
    this.bottom = rows - 1;
  }
  get now(): Row[] { return this.alt ?? this.normal; }
  private at(y: number): Row { return this.now[y] ?? row(); }

  text(s: string, base: number): void {
    let i = 0;
    for (const ch of s) { this.put(ch, base + i); i += ch.length; }
  }
  private put(ch: string, src: number): void {
    const w = widthOf(ch);
    if (!w) return;
    if (this.wrapNext && this.wrapOn) { this.x = 0; this.down(); this.at(this.y).wraps = true; this.wrapNext = false; }
    if (this.x + w > this.cols) { if (this.wrapOn) { this.x = 0; this.down(); this.at(this.y).wraps = true; } else this.x = Math.max(0, this.cols - w); }
    const r = this.at(this.y);
    while (r.ch.length < this.x) { r.ch.push(" "); r.src.push(-1); }
    if (this.insert) { r.ch.splice(this.x, 0, ...Array<string>(w).fill(" ")); r.src.splice(this.x, 0, ...Array<number>(w).fill(-1)); }
    const was = r.src[this.x] ?? -1;
    // The same letter drawn again in the same place: both are that letter of the value, if it is one.
    if (src >= 0 && was >= 0 && was < src && r.ch[this.x] === ch) this.prev[src] = was;
    r.ch[this.x] = ch; r.src[this.x] = src;
    if (w === 2) { r.ch[this.x + 1] = ""; r.src[this.x + 1] = -1; }
    if (r.ch.length > this.cols) { r.ch.length = this.cols; r.src.length = this.cols; }
    r.dirty = true;
    this.last = ch;
    this.x += w;
    if (this.x >= this.cols) { this.x = this.cols - 1; this.wrapNext = true; }
  }
  private down(): void { if (this.y === this.bottom) this.scroll(1); else if (this.y < this.rows - 1) this.y++; }
  private scroll(n: number, from = this.top): void {
    for (let i = 0; i < Math.min(n, this.rows); i++) {
      if (this.at(from).dirty) this.leaves(this.now, from);
      this.now.splice(from, 1); this.now.splice(this.bottom, 0, row());
    }
  }
  private back(n: number, from = this.top): void { for (let i = 0; i < Math.min(n, this.rows); i++) { this.now.splice(this.bottom, 1); this.now.splice(from, 0, row()); } }
  code(c: number): void {
    if (c === 13) this.x = 0;
    else if (c === 8) this.x = Math.max(0, this.x - 1);
    else if (c === 9) this.x = Math.min(this.cols - 1, (Math.floor(this.x / 8) + 1) * 8);
    else if (c === 10 || c === 11 || c === 12) { this.down(); if (this.now[this.y]) this.at(this.y).wraps = false; }
    else return;
    this.wrapNext = false;
  }
  esc(s: string): void {
    if (s === "7") this.saved = { x: this.x, y: this.y };
    else if (s === "8") { this.x = Math.min(this.saved.x, this.cols - 1); this.y = Math.min(this.saved.y, this.rows - 1); }
    else if (s === "D") this.down();
    else if (s === "E") { this.x = 0; this.down(); }
    else if (s === "M") { if (this.y === this.top) this.back(1); else if (this.y > 0) this.y--; }
    else if (s === "c") { this.alt = null; this.normal = Array.from({ length: this.rows }, row); this.x = this.y = 0; this.top = 0; this.bottom = this.rows - 1; this.insert = false; this.wrapOn = true; }
    else return;
    this.wrapNext = false;
  }
  private erase(y: number, from: number, to: number): void {
    const r = this.at(y);
    for (let x = from; x < Math.min(to, r.ch.length); x++) { r.ch[x] = " "; r.src[x] = -1; }
    if (to >= this.cols && r.ch.length > from) { r.ch.length = from; r.src.length = from; }
    if (from === 0) r.wraps = false;
    r.dirty = true;
  }
  csi(prefix: string, params: string, final: string): void {
    const p = params.split(/[;:]/).map(Number), n = Math.min(p[0] || 1, 9999), { rows, cols } = this;
    const go = (x: number, y: number) => { this.x = Math.max(0, Math.min(cols - 1, x)); this.y = Math.max(0, Math.min(rows - 1, y)); this.wrapNext = false; };
    const r = this.at(this.y);
    switch (final) {
      case "A": go(this.x, this.y - n); break;
      case "B": case "e": go(this.x, this.y + n); break;
      case "C": case "a": go(this.x + n, this.y); break;
      case "D": go(this.x - n, this.y); break;
      case "E": go(0, this.y + n); break;
      case "F": go(0, this.y - n); break;
      case "G": case "`": go(n - 1, this.y); break;
      case "d": go(this.x, n - 1); break;
      case "H": case "f": go((p[1] || 1) - 1, n - 1); break;
      case "I": go((Math.floor(this.x / 8) + n) * 8, this.y); break;
      case "Z": go((Math.ceil(this.x / 8) - n) * 8, this.y); break;
      case "s": this.saved = { x: this.x, y: this.y }; break;
      case "u": go(this.saved.x, this.saved.y); break;
      case "K": this.erase(this.y, p[0] ? 0 : this.x, p[0] === 1 ? this.x + 1 : cols); break;
      case "J":
        if (p[0] !== 1) { if (p[0] !== 3) for (let y = p[0] === 2 ? 0 : this.y; y < rows; y++) this.erase(y, p[0] === 2 || y > this.y ? 0 : this.x, cols); }
        else for (let y = 0; y <= this.y; y++) this.erase(y, 0, y < this.y ? cols : this.x + 1);
        break;
      case "X": this.erase(this.y, this.x, this.x + n); break;
      case "P": r.ch.splice(this.x, n); r.src.splice(this.x, n); r.dirty = true; break;
      case "@": if (r.ch.length > this.x) { const k = Math.min(n, cols); r.ch.splice(this.x, 0, ...Array<string>(k).fill(" ")); r.src.splice(this.x, 0, ...Array<number>(k).fill(-1)); r.ch.length = Math.min(r.ch.length, cols); r.src.length = r.ch.length; r.dirty = true; } break;
      case "L": if (this.y >= this.top && this.y <= this.bottom) this.back(n, this.y); break;
      case "M": if (this.y >= this.top && this.y <= this.bottom) this.scroll(n, this.y); break;
      case "S": this.scroll(n); break;
      case "T": this.back(n); break;
      case "b": if (this.last) for (let i = 0; i < Math.min(n, cols * rows); i++) this.put(this.last, -1); break;
      case "r": { const a = (p[0] || 1) - 1, b = Math.min(p[1] || rows, rows) - 1; if (a < b) { this.top = a; this.bottom = b; go(0, 0); } break; }
      case "h": case "l": {
        const on = final === "h";
        for (const m of p) {
          if (!prefix) { if (m === 4) this.insert = on; continue; }
          if (m === 7) this.wrapOn = on;
          if (m !== 47 && m !== 1047 && m !== 1049) continue;
          if (on && !this.alt) { if (m === 1049) this.saved = { x: this.x, y: this.y }; this.alt = Array.from({ length: rows }, row); }
          else if (!on && this.alt) { this.alt = null; if (m === 1049) go(this.saved.x, this.saved.y); }
        }
        break;
      }
      default: break;
    }
  }
  size(cols: number, rows: number): void {
    for (const b of [this.normal, this.alt]) {
      if (!b) continue;
      while (b.length > rows) { if (this.y >= rows && b === this.now) { b.shift(); this.y--; } else b.pop(); }
      while (b.length < rows) b.push(row());
    }
    this.cols = cols; this.rows = rows; this.top = 0; this.bottom = rows - 1; this.wrapNext = false;
    this.x = Math.min(this.x, cols - 1); this.y = Math.max(0, Math.min(this.y, rows - 1));
  }
  full(r: Row): boolean { return r.ch.length >= this.cols && (r.ch[this.cols - 1] ?? "").trim() !== ""; }
}

interface Line { text: string; parts: { from: number; src: number }[] }

/** The recording with those values drawn as blocks, and how many different ones there were. What comes in is already `cleaned`. */
export async function covered(events: readonly Event[], cols: number, rows: number): Promise<{ events: Event[]; count: number }> {
  const breathe = turns();
  const starts: number[] = [];
  let total = 0;
  for (const [, kind, data] of events) { starts.push(total); if (kind === "o") total += data.length; }
  const hide = new Uint8Array(total), prev = new Int32Array(total).fill(-1);
  const values = new Set<string>();
  let keys = 0;
  const known = new Map<string, Range[]>();
  const find = (text: string): Range[] => { let r = known.get(text); if (!r) { if (known.size > 4000) known.clear(); r = secretRanges(text); known.set(text, r); } return r; };
  /** With everything it was drawn over. 2: that has been followed already. */
  const cover = (src: number): void => { for (let i = src; i >= 0 && hide[i] !== 2; i = prev[i] ?? -1) hide[i] = 2; };

  // 1. The lines as they were printed.
  const lines: Line[] = [];
  let line: Line = { text: "", parts: [] };
  const ends = () => { if (line.text) lines.push(line); line = { text: "", parts: [] }; };
  let base = 0;
  const flat = new Reader({
    text: (s, at) => { line.parts.push({ from: line.text.length, src: base + at }); line.text += s; },
    code: (c) => { if (c === 9) line.text += "\t"; else if (c !== 14 && c !== 15) ends(); },
    csi: (_p, _n, _b, final) => { if (final === "C") line.text += " "; else if (final !== "m" && final !== "K" && final !== "h" && final !== "l") ends(); },
    esc: (s) => { if (!/^[()*+=>]/.test(s)) ends(); },
  });
  for (const [i, [, kind, data]] of events.entries()) { if (kind === "o") { base = starts[i] ?? 0; flat.feed(data); await breathe(); } }
  ends();
  const hidePart = (l: Line, [from, to]: Range) => {
    for (const [k, p] of l.parts.entries()) {
      const end = l.parts[k + 1]?.from ?? l.text.length;
      for (let x = Math.max(from, p.from); x < Math.min(to, end); x++) hide[p.src + x - p.from] ||= 1;
    }
  };
  const printed = lines.map((l) => l.text);
  let inside = startsInKey(printed.slice(0, rows));
  if (inside) keys++;
  for (let i = 0; i < lines.length; i += 200) {
    const some = lines.slice(i, i + 200), texts = some.map((l) => l.text);
    let key = inside;
    coverLines(texts, inside, find).forEach((ranges, k) => {
      const l = some[k];
      if (!l) return;
      const was = key;
      key = insideKey(l.text, was);
      if (was && key && !keyRow(l.text)) key = false;
      if (key && !was) keys++;
      const own = was || key ? [] : ranges;
      for (const r of ranges) hidePart(l, r);
      for (const [a, b] of own) values.add(l.text.slice(a, b));
      if (was || key) return;
      const on = goesOn(printed, i + k, own);
      if (!on) return;
      for (const p of on.pieces) { const at = lines[p.line]; if (at) hidePart(at, p.range); }
      values.add(on.value);
    });
    inside = key;
    await breathe();
  }

  // 2. The screen after every piece.
  const look = (all: Row[], from: number): void => {
    let first = from;
    while (first > 0 && all[first]?.wraps) first--;
    let text = "", last = first;
    const src: number[] = [];
    for (let y = first; y < all.length && (y === first || all[y]?.wraps); y++) {
      const r = all[y];
      if (!r) break;
      last = y; r.dirty = false;
      for (let x = 0; x < r.ch.length; x++) { const c = r.ch[x] ?? ""; text += c; for (let k = 0; k < c.length; k++) src.push((r.src[x] ?? -1) < 0 ? -1 : (r.src[x] ?? 0) + k); }
    }
    const ranges = find(text);
    for (const [a, b] of ranges) { for (let x = a; x < b; x++) cover(src[x] ?? -1); values.add(text.slice(a, b)); }
    // The program broke the value itself, at the edge: it goes on in the next row.
    const end = all[last], next = all[last + 1], tail = ranges[ranges.length - 1];
    if (tail && end && next && tail[1] === text.length && screen.full(end)) {
      const [r] = goingOn(next.ch.join(""), []);
      if (r) for (let x = 0; x < r[1]; x++) cover(next.src[x] ?? -1);
    }
  };
  const screen = new Screen(cols, rows, prev, look);
  const drawnOn = new Reader({ text: (s, at) => screen.text(s, base + at), code: (c) => screen.code(c), csi: (p, n, b, f) => { if (!b) screen.csi(p, n, f); }, esc: (s) => screen.esc(s) });
  for (const [i, [, kind, data]] of events.entries()) {
    if (kind === "r") { const s = sizeOf(data); if (s) screen.size(s.cols, s.rows); continue; }
    if (kind !== "o") continue;
    base = starts[i] ?? 0;
    drawnOn.feed(data);
    const all = screen.now;
    let key = false;
    for (let y = 0; y < all.length; y++) if (all[y]?.dirty) { const t = all[y]?.ch.join("") ?? ""; key ||= t.includes("PRIVATE KEY") || /[A-Za-z0-9+/]{48}/.test(t); look(all, y); }
    // A private key in a full-screen program is known by the rows around it.
    if (key) {
      const texts = all.map((r) => r.ch.join(""));
      coverLines(texts, startsInKey(texts), find).forEach((ranges, y) => {
        const r = all[y];
        let at = 0;
        r?.ch.forEach((c, x) => { if (ranges.some(([a, b]) => at >= a && at < b)) cover(r.src[x] ?? -1); at += c.length; });
      });
    }
    await breathe();
  }

  // 3. The same values, printed bare.
  // Typed key by key, one value is found once for every key: only the longest counts.
  const different: string[] = [];
  for (const v of [...values].sort((a, b) => b.length - a.length).slice(0, 2000)) if (!different.some((d) => d.includes(v))) different.push(v);
  const again = different.filter((v) => v.length >= AGAIN_MIN && !/\s/.test(v)).slice(0, AGAIN_MAX);
  if (again.length) {
    const long = again.filter((v) => v.length >= 16);
    const re = new RegExp(again.map((v) => v.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&")).join("|"), "g");
    for (const [i, l] of lines.entries()) { for (const m of l.text.matchAll(re)) hidePart(l, [m.index, m.index + m[0].length]); if (long.length) for (const r of partsOf(l.text, long)) hidePart(l, r); if (i % 200 === 0) await breathe(); }
  }

  const label = (s: string): string => {
    let out = maskedText(s);
    for (const v of again) out = out.split(v).join(BLOCK.repeat(v.length));
    out = masked(out, partsOf(out, again.filter((v) => v.length >= 16)));
    return out === s && isSecretLine(s) ? "" : out;
  };
  const out = events.map((e, i): Event => {
    const [at, kind, data] = e;
    if (kind === "m") return [at, "m", label(data)];
    const from = starts[i] ?? 0;
    if (kind !== "o" || hide.subarray(from, from + data.length).every((h) => !h)) return e;
    let s = "";
    for (let x = 0; x < data.length; x++) s += hide[from + x] ? BLOCK.repeat(widthOf(data[x] ?? "") === 2 ? 2 : 1) : data[x];
    return [at, "o", s];
  });
  return { events: out, count: different.length + keys };
}
