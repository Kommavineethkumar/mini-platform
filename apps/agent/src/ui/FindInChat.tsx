import { Icon, IconButton, rovingNext, useExit } from "@mini/kit";
import { glide } from "./motion";
import type { RefObject } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import type { ConvItem, Run } from "../core/types";
import { messageBox } from "./keyFocus";
import { REVEAL_ITEM } from "./scrollItem";

/** The window event that opens Find in this chat (the palette's command sends it). */
export const FIND_OPEN_EVENT = "ag-find-in-chat";
/** Ask the open chat to show its find bar. */
export const openFindInChat = () => window.dispatchEvent(new Event(FIND_OPEN_EVENT));

/** Whether a key press lands in something that takes text, where "/" is typed rather than a shortcut. */
export function typingIn(el: Element | null): boolean {
  if (!el) return false;
  const tag = el.tagName;
  if (tag === "TEXTAREA" || tag === "SELECT") return true;
  if (tag === "INPUT") return !["button", "checkbox", "radio", "range", "submit", "reset"].includes((el as HTMLInputElement).type);
  return (el as HTMLElement).isContentEditable === true || el.closest?.("[contenteditable=''],[contenteditable='true']") != null;
}

/** Whose words to look in: everything, only your messages, or only the agent's answers. */
export type FindWho = "all" | "you" | "agent";
const WHO_ITEMS = [{ value: "all", label: "All" }, { value: "you", label: "You" }, { value: "agent", label: "Agent" }] as const;

/** The thread's messages and answers whose text holds the query, in order; `who` keeps your messages or the agent's answers only. */
export function findHits(root: ParentNode, query: string, who: FindWho = "all"): HTMLElement[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  return Array.from(root.querySelectorAll<HTMLElement>("[data-item]")).filter((el) => {
    if (who !== "all" && (el.querySelector(".msg-user") !== null) !== (who === "you")) return false;
    return (el.textContent ?? "").toLowerCase().includes(q);
  });
}

/** The find box's hint: how many messages it looks through, e.g. "Find in 12 messages"; plain "Find in this chat" when empty. */
export function findPlaceholder(count: number): string {
  if (count <= 0) return "Find in this chat";
  return `Find in ${count} ${count === 1 ? "message" : "messages"}`;
}

/** Where the query sits in each hit's text, as ranges (for the browser's text highlight). */
export function matchRanges(hits: readonly HTMLElement[], query: string): Range[] {
  const q = query.trim().toLowerCase();
  if (!q || typeof document.createTreeWalker !== "function") return [];
  const out: Range[] = [];
  for (const el of hits) {
    const walk = document.createTreeWalker(el, 4 /* NodeFilter.SHOW_TEXT */);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      const text = (n.nodeValue ?? "").toLowerCase();
      for (let i = text.indexOf(q); i >= 0 && out.length < 500; i = text.indexOf(q, i + q.length)) {
        const r = document.createRange();
        r.setStart(n, i);
        r.setEnd(n, i + q.length);
        out.push(r);
      }
    }
  }
  return out;
}

/** A message or answer the thread has not mounted, with its words (`threadTexts`). */
export interface EarlierText { id: string; who: "you" | "agent" | "note"; text: string }

/** The words of a long chat's earlier items, which find looks through without mounting them. */
export function threadTexts(items: readonly ConvItem[], runs: Readonly<Record<string, Run | undefined>>): EarlierText[] {
  return items.map((it) => it.kind === "run"
    ? { id: it.id, who: "agent", text: (runs[it.runId]?.segments ?? []).map((g) => (g.type === "text" || g.type === "steer" ? g.text : "")).join("\n").replace(/[*`]+/g, "") }
    : { id: it.id, who: it.kind === "user" ? "you" : "note", text: it.text });
}

/** The ids of the earlier items that hold the query, in order. */
export function earlierHits(texts: readonly EarlierText[], query: string, who: FindWho = "all"): string[] {
  const q = query.trim().toLowerCase();
  return q ? texts.filter((t) => (who === "all" || (who === "you") === (t.who === "you")) && t.text.toLowerCase().includes(q)).map((t) => t.id) : [];
}

type HighlightApi = { highlights?: { set: (name: string, h: unknown) => void; delete: (name: string) => void } };

const idOf = (h: HTMLElement | string) => (typeof h === "string" ? h : h.dataset.item);

/** "2 of 5", "No matches", or nothing before a query is typed. */
export function hitLine(query: string, at: number, total: number): string {
  if (!query.trim()) return "";
  return total ? `${at + 1} of ${total}` : "No matches";
}

/** Drawn in the bar, so the picture that fades is left when the bar goes, not when the chat does. */
function Leaves({ bar }: { bar: RefObject<HTMLElement> }) { useExit(bar); return null; }

/** Find in this chat: a pill search over the thread, opened with "/" (outside the message box). Enter and Shift+Enter step through matches; Escape closes. */
export function FindInChat({ target, chatId, rest }: { target: () => HTMLElement | null; chatId: string;
  /** A long chat's items in order, and the words of those not mounted (`key` changes with them). A match there is mounted when the person goes to it. */
  rest?: { key: string; ids: () => string[]; texts: () => EarlierText[] } | undefined }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [at, setAt] = useState(0);
  // What holds the query, oldest first: the item on screen, or the id of an earlier one that is not mounted.
  const [hits, setHits] = useState<readonly (HTMLElement | string)[]>([]);
  const unmounted = useRef(rest);
  unmounted.current = rest;
  const [who, setWho] = useState<FindWho>("all");
  const [total, setTotal] = useState(0);
  /** The earlier match the thread was asked to mount. */
  const asked = useRef<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const bar = useRef<HTMLDivElement>(null);

  useEffect(() => { setOpen(false); setQuery(""); }, [chatId]);
  useEffect(() => {
    const show = () => { setOpen(true); requestAnimationFrame?.(() => { input.current?.focus(); input.current?.select(); }); };
    const key = (e: KeyboardEvent) => {
      if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented || e.isComposing) return;
      if (typingIn(document.activeElement)) return;
      if (document.querySelector("[aria-modal='true']")) return;
      e.preventDefault();
      show();
    };
    window.addEventListener(FIND_OPEN_EVENT, show);
    window.addEventListener("keydown", key);
    return () => { window.removeEventListener(FIND_OPEN_EVENT, show); window.removeEventListener("keydown", key); };
  }, []);

  useEffect(() => {
    const root = target();
    const near = open && root ? findHits(root, query, who) : [];
    const texts = open && root ? unmounted.current?.texts() ?? [] : [];
    const far = new Set(earlierHits(texts, query, who));
    const at = new Map(near.map((el) => [idOf(el), el]));
    const found = far.size ? (unmounted.current?.ids() ?? []).flatMap((id) => at.get(id) ?? (far.has(id) ? id : [])) : near;
    // More of the chat was mounted for a match: the same match stays the one shown.
    const was = asked.current;
    asked.current = null;
    const same = was ? found.findIndex((h) => idOf(h) === was) : -1;
    setHits(found);
    // The first match on screen; with none there, the nearest earlier one.
    const first = found.findIndex((h) => typeof h !== "string");
    setAt(same >= 0 ? same : first >= 0 ? first : Math.max(0, found.length - 1));
    setTotal(open && root ? texts.length + root.querySelectorAll("[data-item]").length : 0);
  }, [open, query, who, target, rest?.key]);

  useEffect(() => {
    const shown = hits.filter((h) => typeof h !== "string");
    const cur = hits[at];
    for (const el of shown) el.setAttribute("data-find-hit", el === cur ? "current" : "");
    if (typeof cur === "string") {
      asked.current = cur;
      document.dispatchEvent(new CustomEvent(REVEAL_ITEM, { detail: cur, cancelable: true }));
    } else if (cur && typeof cur.scrollIntoView === "function") cur.scrollIntoView({ block: "center", behavior: glide() });
    return () => { for (const el of shown) el.removeAttribute("data-find-hit"); };
  }, [hits, at]);

  // Paint the matched words where the browser can (CSS Custom Highlight API); elsewhere the outline on the current item is enough.
  useEffect(() => {
    const api = (globalThis as { CSS?: HighlightApi }).CSS?.highlights;
    const Make = (globalThis as { Highlight?: new (...r: Range[]) => unknown }).Highlight;
    if (!api || !Make) return;
    const ranges = matchRanges(hits.filter((h) => typeof h !== "string"), query);
    if (ranges.length) api.set("ag-find", new Make(...ranges)); else api.delete("ag-find");
    return () => api.delete("ag-find");
  }, [hits, query]);

  if (!open) return null;
  const step = (by: number) => { if (hits.length) setAt((i) => (i + by + hits.length) % hits.length); };
  // The bar goes with the keyboard in it: typing goes on in the message box.
  const close = () => { if (bar.current?.contains(document.activeElement)) messageBox()?.focus({ preventScroll: true }); setOpen(false); setQuery(""); setWho("all"); };
  const line = hitLine(query, at, hits.length);
  return (
    <div ref={bar} class="ag-find" role="search" aria-label="Find in this chat" onKeyDown={(e) => { if (e.key === "Escape" && !e.defaultPrevented && !e.isComposing) { e.preventDefault(); e.stopPropagation(); close(); } }}>
      <Leaves bar={bar} />
      <Icon name="search" size={14} />
      <input ref={input} class="ag-find-input" type="search" aria-label="Find in this chat" placeholder={findPlaceholder(total)} value={query}
        onInput={(e) => setQuery(e.currentTarget.value)}
        onKeyDown={(e) => {
          if (e.isComposing) return;
          if (e.key === "Escape") { e.preventDefault(); close(); }
          else if (e.key === "Enter") { e.preventDefault(); step(e.shiftKey ? -1 : 1); }
        }} />
      <span class="ag-find-who" role="radiogroup" aria-label="Look in">
        {WHO_ITEMS.map(({ value: w, label }) => (
          <button key={w} type="button" role="radio" aria-checked={who === w} tabIndex={who === w ? 0 : -1} data-scope={w}
            class={`ag-find-chip${who === w ? " on" : ""}`}
            onKeyDown={event => {
              if (event.defaultPrevented || event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return;
              const key = event.key === "ArrowUp" ? "ArrowLeft" : event.key === "ArrowDown" ? "ArrowRight" : event.key;
              const next = rovingNext(WHO_ITEMS, w, key);
              if (!next) return;
              event.preventDefault();
              setWho(next.value);
              event.currentTarget.parentElement?.querySelector<HTMLButtonElement>(`button[data-scope="${next.value}"]`)?.focus({ preventScroll: true });
            }}
            onClick={event => { setWho(w); if (event.detail !== 0) input.current?.focus(); }}>{label}</button>
        ))}
      </span>
      {line && <span class={`ag-find-count${hits.length ? "" : " none"}`} role="status">{line}</span>}
      <IconButton icon="up" size={14} label="Previous match" disabled={hits.length < 2} onClick={() => step(-1)} />
      <IconButton icon="down" size={14} label="Next match" disabled={hits.length < 2} onClick={() => step(1)} />
      <IconButton icon="x" size={14} label="Close find" onClick={close} />
    </div>
  );
}
