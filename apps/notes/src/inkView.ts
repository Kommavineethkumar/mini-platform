// Circle it in Notes, the view's half (ink.ts holds the blocks and the rules): which block is under a point of this frame,
// and the commands the shell sends (`ink.at`, `ink.pick`, `ink.cut`, `ink.uncut`, and for an arrow's cable `ink.follow`
// and `ink.follow.read`). Nothing here runs by itself: `ink.at` and the follows only read, and the shell sends `ink.pick`,
// `ink.cut` or `ink.follow` only after the person pressed Do it on what Mini read.
import { BLOCK_NOUN, blockAtLine, blockAtOffset, blockForRange, blockId, blockLabel, cutBlock, fencedCodeBody, findBlock, followRange, noteBlocks, uncutBlock, type CutPiece, type NoteBlock } from "./ink";

/** Blocks followed at once (one per cable an arrow plugged); past this the oldest stops being followed. */
export const FOLLOW_MAX = 16;

export interface Band { top: number; bottom: number }

/**
 * Where each block of the text box sits on screen, top to bottom, in the window's coordinates. Measured on a hidden copy
 * styled like the box (a text box cannot say where its lines are). Replaceable for tests, which have no layout.
 */
export const inkGeometry = {
  textBands(ta: HTMLTextAreaElement, blocks: readonly NoteBlock[]): Band[] {
    const doc = ta.ownerDocument;
    const view = doc.defaultView;
    if (!view) return [];
    const cs = view.getComputedStyle(ta);
    const m = doc.createElement("div");
    for (const p of ["boxSizing", "width", "paddingTop", "paddingRight", "paddingBottom", "paddingLeft", "borderTopWidth", "borderRightWidth", "borderBottomWidth", "borderLeftWidth", "fontFamily", "fontSize", "fontWeight", "fontStyle", "letterSpacing", "lineHeight", "tabSize", "wordSpacing", "textIndent", "textAlign", "unicodeBidi"] as const) {
      (m.style as unknown as Record<string, string>)[p] = (cs as unknown as Record<string, string>)[p] ?? "";
    }
    Object.assign(m.style, { position: "absolute", visibility: "hidden", top: "0", left: "-9999px", whiteSpace: "pre-wrap", overflowWrap: "break-word", height: "auto" });
    const text = ta.value;
    const spans: HTMLSpanElement[] = [];
    let at = 0;
    for (const b of blocks) {
      m.appendChild(doc.createTextNode(text.slice(at, b.start)));
      const s = doc.createElement("span");
      s.textContent = text.slice(b.start, b.end) || "​";
      m.appendChild(s);
      spans.push(s);
      at = b.end;
    }
    m.appendChild(doc.createTextNode(text.slice(at)));
    doc.body.appendChild(m);
    const box = ta.getBoundingClientRect(), origin = m.getBoundingClientRect();
    const bands = spans.map((s) => {
      const r = s.getBoundingClientRect();
      const dy = box.top - origin.top - ta.scrollTop;
      return { top: r.top + dy, bottom: r.bottom + dy };
    });
    m.remove();
    return bands;
  },
};

const inside = (r: DOMRect, x: number, y: number) => r.width > 0 && r.height > 0 && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;

/** The block under (x, y) in this frame's viewport: in the preview where it is drawn, else in the text box. Null for none. */
export function blockAtPoint(text: string, ta: HTMLTextAreaElement | null, preview: HTMLElement | null, x: number, y: number): NoteBlock | null {
  const blocks = noteBlocks(text);
  if (!blocks.length) return null;
  if (preview?.isConnected && inside(preview.getBoundingClientRect(), x, y)) {
    const el = preview.ownerDocument.elementFromPoint?.(x, y)?.closest<HTMLElement>("[data-block-line]");
    const line = el && preview.contains(el) ? Number(el.dataset.blockLine) : Number.NaN;
    return Number.isInteger(line) ? blockAtLine(blocks, line) : null;
  }
  if (ta?.isConnected && inside(ta.getBoundingClientRect(), x, y)) {
    const bands = inkGeometry.textBands(ta, blocks);
    // A little give between blocks: a loop drawn around a paragraph has its middle on the paragraph, a strike on its line.
    let best: NoteBlock | null = null, gap = 6;
    for (let i = 0; i < bands.length; i++) {
      const band = bands[i];
      if (!band) continue;
      const d = y < band.top ? band.top - y : y > band.bottom ? y - band.bottom : 0;
      if (d <= gap) { gap = d; best = blocks[i] ?? null; }
    }
    return best;
  }
  return null;
}

/** A block's text as it should travel: list, heading and quote marks dropped, lines kept. */
export function plainBlock(b: NoteBlock): string {
  if (b.kind === "code") return fencedCodeBody(b.text);
  return b.text.split("\n").map((l) => l.replace(/^\s*(#{1,6}|>|[-*+]|\d{1,9}[.)])\s+(\[[ xX]\]\s+)?/, "")).join("\n").trim();
}

export interface InkDeps {
  /** The open note's text now, and its id (null with no note open). */
  text(): string;
  noteId(): string | null;
  ta(): HTMLTextAreaElement | null;
  preview(): HTMLElement | null;
  /** Why the open note cannot be changed now (view only, Trash, a conflict…), or null. */
  refusal(): string | null;
  /** Change the open note's text through the same path as typing. */
  edit(next: string): void;
  announce(text: string): void;
}

export type InkAnswer = { ok: true; text?: string; token?: string } | { ok: false; reason: string };
export interface InkBlockInfo { id: string; label: string; noun: string }

const rec = (v: unknown): Record<string, unknown> => (typeof v === "object" && v !== null ? (v as Record<string, unknown>) : {});

/** The commands, over `d`. Cuts and followed blocks are remembered here, by token, for as long as Notes is open. */
export function makeInkActs(d: InkDeps) {
  const cuts = new Map<string, { noteId: string; piece: CutPiece }>();
  /** Followed blocks: the note, its text when last looked at, and where the block was in it (null once it was deleted). */
  type Follow = { noteId: string; seen: string; start: number; end: number; gone?: boolean };
  const follows = new Map<string, Follow>();
  /** Carry a followed block from the text it was last seen in to `text`. Each edit is one stretch, so look at each. */
  const advance = (f: Follow, text: string): NoteBlock | null => {
    if (f.gone) return null;
    const r = followRange(f.seen, text, f.start, f.end);
    const b = r ? blockForRange(text, r) : null;
    if (!b) { f.gone = true; return null; }
    f.seen = text; f.start = b.start; f.end = b.end;
    return b;
  };
  let seq = 0;
  const gone: InkAnswer = { ok: false, reason: "That part of the note changed or is gone, so Notes left it alone." };
  const info = (b: NoteBlock): InkBlockInfo => ({ id: blockId(b), label: blockLabel(b), noun: BLOCK_NOUN[b.kind] });
  return {
    /** Which block is at {x, y} (this frame's viewport) or at the caret ({caret: true}). Reads only. */
    at(input: unknown): { block: InkBlockInfo | null } {
      if (!d.noteId()) return { block: null };
      const i = rec(input), text = d.text(), ta = d.ta();
      if (i.caret === true) {
        const b = ta?.isConnected ? blockAtOffset(noteBlocks(text), ta.selectionStart ?? 0) : null;
        return { block: b ? info(b) : null };
      }
      if (typeof i.x !== "number" || typeof i.y !== "number" || !Number.isFinite(i.x) || !Number.isFinite(i.y)) return { block: null };
      const b = blockAtPoint(text, ta, d.preview(), i.x, i.y);
      return { block: b ? info(b) : null };
    },
    /** The block's text; with `select` (the default) also selected in the text box, so the person sees what was picked. */
    pick(input: unknown): InkAnswer {
      const i = rec(input);
      const b = d.noteId() && typeof i.id === "string" ? findBlock(d.text(), i.id) : null;
      if (!b) return gone;
      if (i.select !== false) {
        const ta = d.ta();
        if (ta?.isConnected) {
          try { ta.focus({ preventScroll: true }); } catch { ta.focus(); }
          ta.setSelectionRange(b.start, b.end);
        } else d.preview()?.querySelector<HTMLElement>(`[data-block-line="${b.line}"]`)?.scrollIntoView?.({ block: "nearest" });
        d.announce(`Picked the ${BLOCK_NOUN[b.kind]} “${blockLabel(b, 40)}”.`);
      }
      return { ok: true, text: plainBlock(b) };
    },
    /** Take the block out of the note, as typing would. Answers a token for `uncut`. */
    cut(input: unknown): InkAnswer {
      const id = d.noteId(), i = rec(input);
      if (!id) return { ok: false, reason: "No note is open in Notes." };
      const no = d.refusal();
      if (no) return { ok: false, reason: no };
      const b = typeof i.id === "string" ? findBlock(d.text(), i.id) : null;
      if (!b) return gone;
      const { text, piece } = cutBlock(d.text(), b);
      d.edit(text);
      const token = `cut${++seq}`;
      cuts.set(token, { noteId: id, piece });
      d.announce(`Cut the ${BLOCK_NOUN[b.kind]} “${blockLabel(b, 40)}”.`);
      return { ok: true, token };
    },
    /**
     * Start following a block for a cable an arrow plugged: answers a token and the block's text now. Reads only. The
     * block is then followed through the note's edits (`read`), wherever text before it moves and however it changes.
     */
    follow(input: unknown): InkAnswer {
      const id = d.noteId(), i = rec(input);
      const b = id && typeof i.id === "string" ? findBlock(d.text(), i.id) : null;
      if (!id || !b) return gone;
      const token = `follow${++seq}`;
      follows.set(token, { noteId: id, seen: d.text(), start: b.start, end: b.end });
      while (follows.size > FOLLOW_MAX) follows.delete(follows.keys().next().value as string);
      return { ok: true, token, text: plainBlock(b) };
    },
    /**
     * The followed block's text now. `{ok: false, gone: true}` when it was deleted (or Notes no longer follows it); plain
     * `{ok: false}` while another note is open, so the shell waits. Reads only.
     */
    read(input: unknown): InkAnswer | { ok: false; reason: string; gone: true } {
      const i = rec(input);
      const f = typeof i.token === "string" ? follows.get(i.token) : undefined;
      if (!f) return { ok: false, gone: true, reason: "Notes no longer follows that paragraph." };
      if (d.noteId() !== f.noteId) return { ok: false, reason: "The note it follows is not open in this pane." };
      const b = advance(f, d.text());
      if (!b) { follows.delete(i.token as string); return { ok: false, gone: true, reason: "The paragraph it followed was deleted." }; }
      return { ok: true, text: plainBlock(b) };
    },
    /** The open note's text changed (Notes calls this after each edit): followed blocks in it move with the edit. */
    track(): void {
      const id = d.noteId();
      if (!id || !follows.size) return;
      const text = d.text();
      for (const f of follows.values()) if (f.noteId === id && f.seen !== text) advance(f, text);
    },
    /** Put a cut block back where it was, while the same note is open. */
    uncut(input: unknown): InkAnswer {
      const i = rec(input);
      const cut = typeof i.token === "string" ? cuts.get(i.token) : undefined;
      if (!cut) return { ok: false, reason: "Notes no longer has that cut to put back." };
      if (d.noteId() !== cut.noteId) return { ok: false, reason: "Open the note it was cut from to put it back." };
      const no = d.refusal();
      if (no) return { ok: false, reason: no };
      const next = uncutBlock(d.text(), cut.piece);
      if (next === null) return { ok: false, reason: "The note changed too much to put it back where it was." };
      d.edit(next);
      cuts.delete(i.token as string);
      d.announce("Put it back.");
      return { ok: true };
    },
  };
}
