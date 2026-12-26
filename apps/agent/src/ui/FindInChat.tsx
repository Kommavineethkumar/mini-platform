import { Icon, IconButton, rovingNext, useExit } from "@mini/kit";
import { glide } from "./motion";
import type { RefObject } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import type { ConvItem, Run } from "../core/types";
import { takeThread } from "./chatPlace";
import { messageBox } from "./keyFocus";
import { REVEAL_ITEM } from "./scrollItem";

/** The window event that opens Find in this chat (the palette's command sends it). */
export const FIND_OPEN_EVENT = "ag-find-in-chat";
/** Ask the open chat to show its find bar. */
export const openFindInChat = (at?: FindAt) => window.dispatchEvent(new CustomEvent(FIND_OPEN_EVENT, { detail: at }));
/** How long the words of a result are looked for in a chat that is still being drawn. */
const LANDING_TRIES = 20, LANDING_WAIT_MS = 120;
/** Words to look for from the start, and the message to stand at: a result of the search over all chats. */
export interface FindAt { query: string; item: string }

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

/** One place that holds the query: in an item on screen (`el`, with the words themselves in `range`), or the `n`th in an earlier one that is not mounted. */
export interface Hit { id: string; n: number; el?: HTMLElement; range?: Range }

/** Every match on screen, in order. An item whose words are found only across its marks ("**de**ploy") counts once. */
export function hitsIn(items: readonly HTMLElement[], query: string): Hit[] {
  return items.flatMap((el): Hit[] => {
    const id = el.dataset.item ?? "", ranges = matchRanges([el], query);
    return ranges.length ? ranges.map((range, n) => ({ id, n, el, range })) : [{ id, n: 0, el }];
  });
}

/** How many matches an earlier item holds. The thread draws it without its marks, so this can be off by a few until it is mounted. */
const EARLIER_MOST = 200;
function countIn(text: string, query: string): number {
  const q = query.trim().toLowerCase(), t = text.toLowerCase();
  let n = 0;
  for (let i = t.indexOf(q); q && i >= 0 && n < EARLIER_MOST; i = t.indexOf(q, i + q.length)) n++;
  return n;
}

/** Brings the words themselves to the middle of the thread, and into the part of a wide code block or table that shows. */
function showWords(thread: HTMLElement | null, hit: Hit, /** The chat was just opened for this: there at once, and it stays there. */ landing = false): void {
  const at = hit.range?.getBoundingClientRect?.();
  if (!thread || !at?.height) { hit.el?.scrollIntoView?.({ block: "center", behavior: glide() }); return; }
  const view = thread.getBoundingClientRect();
  const top = thread.scrollTop + at.top - view.top - (view.height - at.height) / 2;
  if (landing) takeThread(thread, top); else thread.scrollTo?.({ top, behavior: glide() });
  const wide = hit.range?.startContainer.parentElement?.closest<HTMLElement>(".md-pre, .md-table-wrap");
  if (!wide) return;
  const box = wide.getBoundingClientRect();
  if (at.left < box.left || at.right > box.right) wide.scrollLeft += at.left - box.left - box.width / 3;
}

/** Where the matches on screen stand along the thread, as marks beside its scrollbar: 0 is the top, 1 the end. One for matches that would draw over each other. */
export function marksOf(thread: HTMLElement | null, hits: readonly Hit[], at: number): { top: number; now: boolean }[] {
  if (!thread?.scrollHeight || thread.scrollHeight <= thread.clientHeight + 1) return [];
  const from = thread.getBoundingClientRect().top - thread.scrollTop, out = new Map<number, boolean>();
  hits.forEach((h, i) => {
    const box = h.range?.getBoundingClientRect?.() ?? h.el?.getBoundingClientRect();
    if (!box) return;
    const top = Math.round(((box.top - from) / thread.scrollHeight) * 250) / 250;
    if (top >= 0 && top <= 1) out.set(top, (out.get(top) ?? false) || i === at);
  });
  return [...out].map(([top, now]) => ({ top, now }));
}

/** "2 of 5", "No matches", or nothing before a query is typed. */
export function hitLine(query: string, at: number, total: number): string {
  if (!query.trim()) return "";
  return total ? `${at + 1} of ${total}` : "No matches";
}

/** Drawn in the bar, so the picture that fades is left when the bar goes, not when the chat does. */
function Leaves({ bar }: { bar: RefObject<HTMLElement> }) { useExit(bar); return null; }

/** Find in this chat: a pill search over the thread, opened with Mod+F, or with "/" outside the message box. Enter and Shift+Enter step through matches; Escape closes. */
export function FindInChat({ target, chatId, rest, onAll }: { target: () => HTMLElement | null; chatId: string;
  /** Look for the same in every chat. */
  onAll?: ((query: string) => void) | undefined;
  /** A long chat's items in order, and the words of those not mounted (`key` changes with them). A match there is mounted when the person goes to it. */
  rest?: { key: string; ids: () => string[]; texts: () => EarlierText[] } | undefined }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [at, setAt] = useState(0);
  // Each place that holds the query, oldest first.
  const [hits, setHits] = useState<readonly Hit[]>([]);
  const unmounted = useRef(rest);
  unmounted.current = rest;
  const [who, setWho] = useState<FindWho>("all");
  const [total, setTotal] = useState(0);
  /** The earlier match the thread was asked to mount. */
  const asked = useRef<Hit | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const bar = useRef<HTMLDivElement>(null);

  /** Counts how often it was asked for: again while it is open, the field takes the keyboard with its words selected. */
  const [shown, setShown] = useState(0);
  /** Counts the results of another search that were opened here, so that one with the same words is gone to as well. */
  const [landed, setLanded] = useState(0);
  const landing = useRef(false), tries = useRef(0);
  useEffect(() => { if (shown) { input.current?.focus(); input.current?.select(); } }, [shown]);

  useEffect(() => { setOpen(false); setQuery(""); }, [chatId]);
  useEffect(() => {
    const show = (e?: Event) => {
      const at = (e as CustomEvent<FindAt | undefined> | undefined)?.detail;
      if (at?.query) { asked.current = { id: at.item, n: 0 }; setQuery(at.query); setWho("all"); landing.current = true; tries.current = 0; setLanded((n) => n + 1); }
      setOpen(true);
      setShown((n) => n + 1);
    };
    const key = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || e.altKey) return;
      // Find's own keys on every computer work from the message box too; "/" is typed there, so it is a shortcut only outside it.
      const mod = (e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === "f";
      if (!mod && (e.key !== "/" || e.metaKey || e.ctrlKey || typingIn(document.activeElement))) return;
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
    const here = hitsIn(near, query);
    let found = here;
    if (far.size) {
      const on = new Map<string, Hit[]>();
      for (const h of here) on.set(h.id, [...(on.get(h.id) ?? []), h]);
      for (const t of texts) if (far.has(t.id)) on.set(t.id, Array.from({ length: countIn(t.text, query) }, (_, n) => ({ id: t.id, n })));
      found = (unmounted.current?.ids() ?? []).flatMap((id) => on.get(id) ?? []);
    }
    // More of the chat was mounted for a match: the same match stays the one shown.
    const was = asked.current;
    asked.current = null;
    // A chat that was just opened may still be drawing its answers: the words are looked for again for a moment before it says none.
    if (landing.current && was && !found.some((h) => h.id === was.id) && tries.current++ < LANDING_TRIES) {
      asked.current = was;
      const wait = setTimeout(() => setLanded((n) => n + 1), LANDING_WAIT_MS);
      return () => clearTimeout(wait);
    }
    tries.current = 0;
    if (was && !found.some((h) => h.id === was.id)) landing.current = false;
    const same = was ? Math.max(found.findIndex((h) => h.id === was.id && h.n === was.n), found.findIndex((h) => h.id === was.id)) : -1;
    setHits(found);
    // The first match on screen; with none there, the nearest earlier one.
    const first = found.findIndex((h) => h.el);
    setAt(same >= 0 ? same : first >= 0 ? first : Math.max(0, found.length - 1));
    setTotal(open && root ? texts.length + root.querySelectorAll("[data-item]").length : 0);
  }, [open, query, who, target, rest?.key, landed]);

  useEffect(() => {
    const cur = hits[at];
    const shown = new Set(hits.flatMap((h) => h.el ?? []));
    for (const el of shown) el.setAttribute("data-find-hit", el === cur?.el ? "current" : "");
    // What was opened for these words is mounted now. Its rows settle in a moment, so the words are gone to once more.
    let again: ReturnType<typeof setTimeout> | undefined;
    if (cur?.el && landing.current) {
      landing.current = false;
      showWords(target(), cur, true);
      again = setTimeout(() => showWords(target(), cur, true), 160);
    } else if (cur?.el) showWords(target(), cur);
    else if (cur) {
      asked.current = cur;
      document.dispatchEvent(new CustomEvent(REVEAL_ITEM, { detail: cur.id, cancelable: true }));
    }
    return () => { clearTimeout(again); for (const el of shown) el.removeAttribute("data-find-hit"); };
  }, [hits, at]);

  // Paint the matched words where the browser can (CSS Custom Highlight API); elsewhere the outline on the current item is enough.
  useEffect(() => {
    const api = (globalThis as { CSS?: HighlightApi }).CSS?.highlights;
    const Make = (globalThis as { Highlight?: new (...r: Range[]) => unknown }).Highlight;
    if (!api || !Make) return;
    const ranges = hits.flatMap((h) => h.range ?? []), now = hits[at]?.range;
    if (ranges.length) api.set("ag-find", new Make(...ranges)); else api.delete("ag-find");
    if (now) api.set("ag-find-now", new Make(now)); else api.delete("ag-find-now");
    return () => { api.delete("ag-find"); api.delete("ag-find-now"); };
  }, [hits, at]);

  // The marks are placed after the thread is laid out, and again when its size changes.
  const [marks, setMarks] = useState<{ list: ReturnType<typeof marksOf>; top: number; height: number }>();
  useEffect(() => {
    const thread = target();
    if (!open || !thread || !hits.length) { setMarks(undefined); return; }
    const place = () => setMarks({ list: marksOf(thread, hits, at), top: thread.offsetTop, height: thread.clientHeight });
    const frame = requestAnimationFrame(place);
    window.addEventListener("resize", place);
    return () => { cancelAnimationFrame(frame); window.removeEventListener("resize", place); };
  }, [open, hits, at, target]);

  if (!open) return null;
  const step = (by: number) => { if (hits.length) setAt((i) => (i + by + hits.length) % hits.length); };
  // The bar goes with the keyboard in it: typing goes on in the message box.
  const close = () => { if (bar.current?.contains(document.activeElement)) messageBox()?.focus({ preventScroll: true }); setOpen(false); setQuery(""); setWho("all"); };
  const line = landing.current && !hits.length ? "" : hitLine(query, at, hits.length);
  return (
    <>
    {marks && marks.list.length > 0 && <div class="ag-find-marks" aria-hidden="true" style={{ top: marks.top, height: marks.height }}>{marks.list.map((m) => <i key={m.top} data-now={m.now ? "" : undefined} style={{ top: `${m.top * 100}%` }} />)}</div>}
    <div ref={bar} class="ag-find" role="search" aria-label="Find in this chat" onKeyDown={(e) => { if (e.key === "Escape" && !e.defaultPrevented && !e.isComposing) { e.preventDefault(); e.stopPropagation(); close(); } }}>
      <Leaves bar={bar} />
      <Icon name="search" size={14} />
      <input ref={input} class="ag-find-input" type="search" aria-label="Find in this chat" placeholder={findPlaceholder(total)} value={query}
        onInput={(e) => { landing.current = false; setQuery(e.currentTarget.value); }}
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
      {onAll && <IconButton icon="layers" size={14} label="Search all chats" onClick={() => onAll(query.trim())} />}
      <IconButton icon="x" size={14} label="Close find" onClick={close} />
    </div>
    </>
  );
}
