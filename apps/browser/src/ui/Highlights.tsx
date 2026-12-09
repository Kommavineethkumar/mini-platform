// Gathered highlights (Labs) in Reader: the colour bar that appears over a selection, and the rail beside the article where
// every highlight of the page gathers as a small snippet (copy, share, send to Notes, jump back to it). The rules are in
// core/highlights.ts and the store in ../highlights.ts; Reader.tsx draws the marks in the article.
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, IconButton } from "@mini/kit";
import {
  HIGHLIGHT_COLORS, gatheredMarkdown, highlightMarkdown, partsFrom, quoteOf,
  type HighlightColor, type HighlightPart,
} from "../core/highlights";
import type { Block } from "../core/reader";
import { forgetHighlight, forgetPageHighlights, highlight, setHighlightColor, type HighlightPage } from "../highlights";
import { copyText } from "../clipboard";
import { quietToast } from "../live";
import { mini } from "../mini";

const COLOR_NAMES: Record<HighlightColor, string> = { yellow: "Yellow", blue: "Blue", pink: "Pink", green: "Green" };

// ---------------------------------------------------------------- selection → parts (DOM)

const TEXT_NODE = 3;

/** How many characters of `el`'s text come before the point (`node`, `offset`) inside it. */
export function offsetWithin(el: Node, node: Node, offset: number): number {
  const r = (el.ownerDocument ?? document).createRange();
  r.setStart(el, 0);
  r.setEnd(node, offset);
  return r.toString().length;
}

const blockOf = (n: Node | null): HTMLElement | null => {
  const el = n && (n.nodeType === TEXT_NODE ? n.parentElement : (n as Element));
  return (el?.closest?.("[data-b]") as HTMLElement | null) ?? null;
};

/**
 * The person's selection inside `root` as block offsets, one entry per block it touches, in order. Null when nothing is selected
 * there, or the selection starts or ends outside the article's blocks.
 */
export function selectionParts(root: HTMLElement, sel: Selection | null = root.ownerDocument?.getSelection() ?? null): { block: number; start: number; end: number }[] | null {
  if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return null;
  const range = sel.getRangeAt(0);
  const a = blockOf(range.startContainer), b = blockOf(range.endContainer);
  if (!a || !b || !root.contains(a) || !root.contains(b)) return null;
  const from = Number(a.dataset.b), to = Number(b.dataset.b);
  if (!Number.isInteger(from) || !Number.isInteger(to) || to < from) return null;
  const out: { block: number; start: number; end: number }[] = [];
  for (let i = from; i <= to; i++) {
    const el = root.querySelector<HTMLElement>(`[data-b="${i}"]`);
    if (!el) continue;
    const len = el.textContent?.length ?? 0;
    const start = i === from ? offsetWithin(el, range.startContainer, range.startOffset) : 0;
    const end = i === to ? offsetWithin(el, range.endContainer, range.endOffset) : len;
    if (end > start) out.push({ block: i, start, end });
  }
  return out.length ? out : null;
}

// ---------------------------------------------------------------- the colour bar

/** What the bar is over: a fresh selection, or a highlight the person pressed. */
export type BarTarget =
  | { kind: "selection"; parts: HighlightPart[]; x: number; y: number }
  | { kind: "mark"; id: string; color: HighlightColor; x: number; y: number };

export function HighlightBar({ target, page, onDone }: { target: BarTarget; page: HighlightPage; onDone(): void }) {
  const pick = async (color: HighlightColor) => {
    try {
      if (target.kind === "selection") {
        const id = await highlight(page, target.parts, color);
        if (!id) quietToast("This page has as many highlights as it can keep. Remove one to add another.");
        else document.getSelection()?.removeAllRanges();
      } else await setHighlightColor(page, target.id, color);
    } catch (e) { quietToast((e as Error).message); }
    onDone();
  };
  return (
    <div class="hl-bar" role="toolbar" aria-label={target.kind === "selection" ? "Highlight the selection" : "Change this highlight"}
      style={{ left: target.x, top: target.y }} onMouseDown={(e) => e.preventDefault()}>
      {HIGHLIGHT_COLORS.map((c) => (
        <button key={c} type="button" class={`hl-dot hl-${c}`} aria-label={`${target.kind === "selection" ? "Highlight" : "Make it"} ${COLOR_NAMES[c].toLowerCase()}`}
          aria-pressed={target.kind === "mark" ? target.color === c : undefined} onClick={() => void pick(c)} />
      ))}
      {target.kind === "mark" && <IconButton icon="trash" label="Remove highlight" size={14} onClick={() => { void forgetHighlight(page, target.id).catch((e) => quietToast((e as Error).message)); onDone(); }} />}
    </div>
  );
}

// ---------------------------------------------------------------- the rail

export interface RailItem { id: string; color: HighlightColor; parts: HighlightPart[]; found: boolean }

async function send(intent: "share.text" | "create.note", data: { text: string; title?: string } & Record<string, unknown>) {
  try {
    const r = await mini.intents.send({ intent, data });
    if (!r.ok && r.status === "error") quietToast(r.error?.message ?? "No app is available for this right now.");
  } catch (e) { quietToast((e as Error).message); }
}

const flashFor = 1400;

/** Scroll the article to a highlight and let it glow for a moment. */
export function jumpTo(root: HTMLElement | null, id: string): boolean {
  const marks = [...(root?.querySelectorAll<HTMLElement>(`mark[data-hl="${CSS.escape(id)}"]`) ?? [])];
  if (!marks.length) return false;
  marks[0]?.scrollIntoView?.({ block: "center", behavior: "smooth" });
  for (const m of marks) m.classList.add("hl-flash");
  setTimeout(() => { for (const m of marks) m.classList.remove("hl-flash"); }, flashFor);
  return true;
}

export function HighlightRail({ items, page, articleRoot }: { items: RailItem[]; page: HighlightPage; articleRoot: () => HTMLElement | null }) {
  const [confirmClear, setConfirmClear] = useState(false);
  const copy = async (text: string, what: string) => { quietToast((await copyText(text)) ? `${what} copied` : "Couldn't copy. Select the text and copy it instead."); };
  const share = (text: string) => send("share.text", { title: page.title, text, url: page.url, sourceTitle: page.title, app: "Browser" });
  const toNotes = () => send("create.note", { title: `Highlights: ${page.title}`, text: gatheredMarkdown(items), url: page.url, sourceTitle: page.title, app: "Browser" });
  return (
    <aside class="hl-rail" aria-label="Highlights on this page">
      <div class="hl-head">
        <span class="cap">Highlights{items.length ? ` · ${items.length}` : ""}</span>
        {items.length > 0 && <span class="hl-head-acts">
          <IconButton icon="copy" size={14} label="Copy all highlights" onClick={() => void copy(gatheredMarkdown(items), "Highlights")} />
          <IconButton icon="note" size={14} label="Send all highlights to Notes" onClick={() => void toNotes()} />
        </span>}
      </div>
      {items.length === 0 && <p class="hl-empty">Select text in the article and pick a colour. Your highlights gather here.</p>}
      <ol class="hl-list">
        {items.map((h) => (
          <li key={h.id} class={`hl-card hl-${h.color}${h.found ? "" : " lost"}`}>
            <button type="button" class="hl-quote" disabled={!h.found} title={h.found ? "Jump to it in the article" : undefined}
              aria-label={h.found ? `Jump to “${quoteOf(h).slice(0, 80)}”` : undefined}
              onClick={() => { if (!jumpTo(articleRoot(), h.id)) quietToast("That passage isn't on the page any more."); }}>
              {quoteOf(h)}
            </button>
            {!h.found && <div class="hl-lost">No longer on this page</div>}
            <div class="hl-acts">
              <IconButton icon="copy" size={13} label="Copy" onClick={() => void copy(highlightMarkdown(h), "Highlight")} />
              <IconButton icon="send" size={13} label="Share…" onClick={() => void share(quoteOf(h))} />
              <IconButton icon="trash" size={13} label="Remove" onClick={() => void forgetHighlight(page, h.id).catch((e) => quietToast((e as Error).message))} />
            </div>
          </li>
        ))}
      </ol>
      {items.length > 1 && (confirmClear
        ? <div class="hl-clear"><span>Remove all {items.length}?</span>
            <Button size="sm" onClick={() => setConfirmClear(false)}>Keep</Button>
            <Button size="sm" kind="danger" onClick={() => { setConfirmClear(false); void forgetPageHighlights(page).catch((e) => quietToast((e as Error).message)); }}>Remove all</Button>
          </div>
        : <Button size="sm" class="hl-clear-btn" onClick={() => setConfirmClear(true)}>Remove all</Button>)}
    </aside>
  );
}

// ---------------------------------------------------------------- selection tracking

/**
 * Follow the person's selection in the article: on mouse-up or a key, a selection inside the blocks puts the bar over it; a press
 * on a mark puts the bar over that highlight. Positions are in the scrolling element's content box.
 */
export function useHighlightBar(scroller: () => HTMLElement | null, blocks: readonly Pick<Block, "text">[], marks: Map<string, HighlightColor>, enabled: boolean) {
  const [bar, setBar] = useState<BarTarget | null>(null);
  const blocksRef = useRef(blocks);
  blocksRef.current = blocks;
  const marksRef = useRef(marks);
  marksRef.current = marks;
  useEffect(() => {
    const el = scroller();
    if (!el || !enabled) { setBar(null); return; }
    const place = (r: DOMRect) => {
      const box = el.getBoundingClientRect();
      return { x: Math.max(8, r.left - box.left + r.width / 2), y: Math.max(8, r.top - box.top + el.scrollTop - 8) };
    };
    const check = (e: Event) => {
      if ((e.target as Element | null)?.closest?.(".hl-bar,.hl-rail")) return;
      const doc = el.ownerDocument;
      const sel = doc.getSelection();
      const raw = selectionParts(el, sel);
      const parts = raw && partsFrom(blocksRef.current, raw);
      if (parts && sel?.rangeCount) { setBar({ kind: "selection", parts, ...place(sel.getRangeAt(0).getBoundingClientRect()) }); return; }
      const mark = e.type === "mouseup" ? ((e.target as Element | null)?.closest?.("mark[data-hl]") as HTMLElement | null) : null;
      const id = mark?.dataset.hl ?? "";
      const color = marksRef.current.get(id);
      if (mark && id && color) { setBar({ kind: "mark", id, color, ...place(mark.getBoundingClientRect()) }); return; }
      setBar(null);
    };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setBar(null); else check(e); };
    el.addEventListener("mouseup", check);
    el.addEventListener("keyup", esc);
    return () => { el.removeEventListener("mouseup", check); el.removeEventListener("keyup", esc); };
  }, [enabled, scroller]);
  return [bar, () => setBar(null)] as const;
}
