import { Icon, IconButton } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";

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

/** The thread's messages and answers whose text holds the query, in order. */
export function findHits(root: ParentNode, query: string): HTMLElement[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  return Array.from(root.querySelectorAll<HTMLElement>("[data-item]")).filter((el) => (el.textContent ?? "").toLowerCase().includes(q));
}

/** "2 of 5", "No matches", or nothing before a query is typed. */
export function hitLine(query: string, at: number, total: number): string {
  if (!query.trim()) return "";
  return total ? `${at + 1} of ${total}` : "No matches";
}

/** Find in this chat: a pill search over the thread, opened with "/" (outside the message box). Enter and Shift+Enter step through matches; Escape closes. */
export function FindInChat({ target, chatId }: { target: () => HTMLElement | null; chatId: string }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [at, setAt] = useState(0);
  const [hits, setHits] = useState<HTMLElement[]>([]);
  const input = useRef<HTMLInputElement>(null);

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
    const found = open && root ? findHits(root, query) : [];
    setHits(found);
    setAt(0);
  }, [open, query, target]);

  useEffect(() => {
    hits.forEach((el, i) => { if (i === at) el.setAttribute("data-find-hit", "current"); else el.setAttribute("data-find-hit", ""); });
    const cur = hits[at];
    if (cur && typeof cur.scrollIntoView === "function") cur.scrollIntoView({ block: "center", behavior: "smooth" });
    return () => hits.forEach((el) => el.removeAttribute("data-find-hit"));
  }, [hits, at]);

  if (!open) return null;
  const step = (by: number) => { if (hits.length) setAt((i) => (i + by + hits.length) % hits.length); };
  const close = () => { setOpen(false); setQuery(""); };
  const line = hitLine(query, at, hits.length);
  return (
    <div class="ag-find" role="search" aria-label="Find in this chat">
      <Icon name="search" size={13} />
      <input ref={input} class="ag-find-input" type="search" aria-label="Find in this chat" placeholder="Find in this chat" value={query}
        onInput={(e) => setQuery(e.currentTarget.value)}
        onKeyDown={(e) => {
          if (e.isComposing) return;
          if (e.key === "Escape") { e.preventDefault(); close(); }
          else if (e.key === "Enter") { e.preventDefault(); step(e.shiftKey ? -1 : 1); }
        }} />
      {line && <span class={`ag-find-count${hits.length ? "" : " none"}`} role="status">{line}</span>}
      <IconButton icon="up" size={13} label="Previous match" disabled={hits.length < 2} onClick={() => step(-1)} />
      <IconButton icon="down" size={13} label="Next match" disabled={hits.length < 2} onClick={() => step(1)} />
      <IconButton icon="x" size={13} label="Close find" onClick={close} />
    </div>
  );
}
