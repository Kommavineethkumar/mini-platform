// What a terminal printed, taken apart: text, control codes and escape sequences, however the output was cut into chunks. Only what
// draws on the screen is let through. Titles, links, the clipboard, questions to the terminal, notifications, mouse modes and pictures
// are not on any list here, so none of them gets into a recording, or out of one that is played. Pure: no DOM, no xterm.

/** One thing that happened: seconds since the start, output, a new size ("80x24") or a command that started (its words). */
export type Event = readonly [at: number, kind: "o" | "r" | "m", data: string];

export interface Heard {
  text(s: string, at: number): void;
  code(c: number, at: number): void;
  csi(prefix: string, params: string, between: string, final: string): void;
  esc(seq: string): void;
  osc?(data: string): void;
}

// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what it looks for
const TEXT = /[^\x00-\x1f\x7f-\x9f]+/y;
// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what it looks for
const TILL_END = /[^\x07\x18\x1a\x1b\x9c]+/y;
const CSI_MAX = 256;
const OSC_MAX = 16 * 1024;
type State = "text" | "esc" | "csi" | "osc" | "other";

/** Reads chunk after chunk; a sequence that one chunk begins and the next one ends is one sequence. */
export class Reader {
  private state: State = "text";
  private seq = "";
  private ending = false;
  private over = false;

  constructor(private readonly heard: Heard) {}

  private to(state: State): void { this.state = state; this.seq = ""; this.ending = false; this.over = false; }
  private add(s: string, max: number): void { if (this.over || this.seq.length + s.length > max) { this.over = true; return; } this.seq += s; }
  private opens(c: number): boolean {
    if (c === 0x1b) this.to("esc");
    else if (c === 0x9b) this.to("csi");
    else if (c === 0x9d) this.to("osc");
    else if (c === 0x90 || c === 0x98 || c === 0x9e || c === 0x9f) this.to("other");
    else return false;
    return true;
  }

  feed(s: string): void {
    for (let i = 0; i < s.length;) {
      if (this.state === "text") {
        TEXT.lastIndex = i;
        const run = TEXT.exec(s)?.[0];
        if (run) { this.heard.text(run, i); i += run.length; continue; }
        const c = s.charCodeAt(i);
        if (!this.opens(c) && c < 0x20) this.heard.code(c, i);
        i++;
        continue;
      }
      const c = s.charCodeAt(i);
      if (this.state === "osc" || this.state === "other") {
        if (this.ending) {
          // ESC \ ends it; ESC and anything else ends it too, and begins something new.
          this.close();
          if (c === 0x5c) { this.to("text"); i++; } else this.to("esc");
          continue;
        }
        TILL_END.lastIndex = i;
        const run = TILL_END.exec(s)?.[0];
        if (run) { if (this.state === "osc") this.add(run, OSC_MAX); i += run.length; continue; }
        i++;
        if (c === 0x1b) this.ending = true;
        else if (c === 0x9c || (c === 0x07 && this.state === "osc")) { this.close(); this.to("text"); }
        else if (c !== 0x07) this.to("text");
        continue;
      }
      i++;
      if (c === 0x18 || c === 0x1a) { this.to("text"); continue; }
      if (this.opens(c)) continue;
      if (c < 0x20) { this.heard.code(c, i - 1); continue; }
      if (this.state === "esc") {
        const ch = s[i - 1] ?? "";
        if (!this.seq && ch === "[") this.to("csi");
        else if (!this.seq && ch === "]") this.to("osc");
        else if (!this.seq && "PX^_".includes(ch)) this.to("other");
        else if (c < 0x30) this.add(ch, 8);
        else { if (c < 0x7f && !this.over) this.heard.esc(this.seq + ch); this.to("text"); }
        continue;
      }
      if (c >= 0x40 && c < 0x7f) {
        const m = this.over ? null : /^([<=>?]?)([0-9;:]*)([ -/]*)$/.exec(this.seq);
        if (m) this.heard.csi(m[1] ?? "", m[2] ?? "", m[3] ?? "", s[i - 1] ?? "");
        this.to("text");
      } else if (c < 0x40) this.add(s[i - 1] ?? "", CSI_MAX);
    }
  }
  private close(): void { if (this.state === "osc" && !this.over) this.heard.osc?.(this.seq); }
}

/** Moving, erasing, scrolling, colours. Not here: `n` and `c` (questions), `t` (the window), `q` with a sign before it (the version). */
const DRAWS = new Set("@ABCDEFGHIJKLMPSTXZ`abdefgmrsu");
const MODES = new Set(["1", "6", "7", "12", "25", "45", "47", "1047", "1048", "1049"]);
const CODES = new Set([8, 9, 10, 11, 12, 13, 14, 15]);
const MOST = 9999;
const small = (params: string) => params.replace(/\d{5,}/g, String(MOST));

/** The sequence as it may be played, or "" for one that does more than draw. */
export function drawn(prefix: string, params: string, between: string, final: string): string {
  const raw = `\x1b[${prefix}${small(params)}${between}${final}`;
  if (between) return (between === " " && final === "q" && !prefix) || (between === "!" && final === "p" && !prefix) ? raw : "";
  if (final === "h" || final === "l") {
    const keep = params.split(";").filter((p) => (prefix === "?" ? MODES.has(p) : !prefix && (p === "4" || p === "20")));
    return keep.length ? `\x1b[${prefix}${keep.join(";")}${final}` : "";
  }
  if (prefix) return prefix === "?" && (final === "J" || final === "K") ? raw : "";
  return DRAWS.has(final) ? raw : "";
}
const drawnEsc = (seq: string): string => (/^(?:[78=>DEHMc]|[()*+][0AB]|#8)$/.test(seq) ? `\x1b${seq}` : "");

function decode(b64: string): string | null {
  try { return new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))); } catch { return null; }
}

/** What a mark in the player's list may be: one line, not too long, nothing that draws. */
// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what it looks for
export const oneLine = (s: string, max = 200): string => { const t = s.replace(/[\x00-\x1f\x7f-\x9f\u200b-\u200f\u2028-\u202e\u2066-\u2069]+/g, " ").trim(); return t.length > max ? `${t.slice(0, max - 1)}…` : t; };

/** Output as it came, in; output that only draws, out. A command that starts (OSC 133 C) becomes a mark, with its words where the shell told them (OSC 7771). */
export class Cleaner {
  private out: Event[] = [];
  private now = 0;
  private text = "";
  private name: string | null = null;
  private readonly reader = new Reader({
    text: (s) => { this.text += s; },
    code: (c) => { if (CODES.has(c)) this.text += String.fromCharCode(c); },
    csi: (...s) => { this.text += drawn(...s); },
    esc: (s) => { this.text += drawnEsc(s); },
    osc: (data) => this.told(data),
  });

  /** `marks` off: the recording brings its own. */
  constructor(private readonly marks = true) {}

  private told(data: string): void {
    if (data.startsWith("7771;cmd;")) { this.name = decode(data.slice(9)); return; }
    if (data.startsWith("7771;nokeep")) { this.name = null; return; }
    if (!/^133;C(?:;|$)/.test(data)) return;
    if (this.marks) { this.flush(); this.out.push([this.now, "m", oneLine(this.name ?? "")]); }
    this.name = null;
  }
  private flush(): void { if (this.text) this.out.push([this.now, "o", this.text]); this.text = ""; }

  take([at, kind, data]: Event): Event[] {
    this.now = at;
    if (kind === "o") this.reader.feed(data); else this.out.push([at, kind, data]);
    this.flush();
    const out = this.out;
    this.out = [];
    return out;
  }
}
export function cleaned(events: readonly Event[], marks = true): Event[] {
  const c = new Cleaner(marks);
  return events.flatMap((e) => c.take(e));
}

/** "120x40" within what a terminal can be, or null. */
export const COLS_MAX = 500, ROWS_MAX = 300;
export function sizeOf(data: string): { cols: number; rows: number } | null {
  const m = /^(\d{1,4})x(\d{1,4})$/.exec(data), cols = Number(m?.[1]), rows = Number(m?.[2]);
  return m && cols >= 2 && rows >= 1 && cols <= COLS_MAX && rows <= ROWS_MAX ? { cols, rows } : null;
}
