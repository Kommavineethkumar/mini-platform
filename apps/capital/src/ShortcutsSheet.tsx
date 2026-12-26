import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { keyNow } from "@mini/kit";
import { isSheetKey, isTyping, sectionIndexFor, SHORTCUTS } from "./shortcuts";
import "./shortcuts.css";

/** A row's keys, or the one key the person gave it in Settings › Shortcuts. */
const keysNow = (keys: readonly string[]): readonly string[] => { const own = keys.join("+"), now = keyNow(own); return now === own ? keys : [now]; };

/** Listens for Alt+1–5 and "?" on the window; returns whether the sheet is open and a way to close it. */
export function useShortcutKeys(tabs: readonly string[], setTab: (tab: string) => void) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || isTyping(e.target)) return;
      const i = sectionIndexFor(e, tabs.length);
      if (i >= 0) { e.preventDefault(); setTab(tabs[i]); return; }
      if (isSheetKey(e)) { e.preventDefault(); setOpen(true); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [tabs, setTab]);
  return { open, close: () => setOpen(false) };
}

export function ShortcutsSheet({ onClose }: { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const done = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const back = document.activeElement as HTMLElement | null;
    const d = dialog.current;
    if (d && typeof d.showModal === "function" && !d.open) { try { d.showModal(); } catch { d.setAttribute("open", ""); } }
    else d?.setAttribute("open", "");
    done.current?.focus();
    // Nothing outside a modal dialog takes focus while it is open, so it is closed before focus goes back.
    return () => { if (typeof d?.close === "function") d.close(); if (back && typeof back.focus === "function" && back.isConnected) back.focus(); };
  }, []);
  return <dialog ref={dialog} class="shortcuts-sheet" aria-labelledby="shortcuts-heading"
    onCancel={e => { e.preventDefault(); onClose(); }}
    onKeyDown={e => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onClose(); } }}
    onClick={e => { if (e.target === dialog.current) onClose(); }}>
    <div class="shortcuts-head">
      <h2 id="shortcuts-heading">Keyboard shortcuts</h2>
      <button ref={done} type="button" class="shortcuts-close" onClick={onClose}>Done</button>
    </div>
    <dl class="shortcuts-list">
      {SHORTCUTS.map(s => <div class="shortcuts-row" key={s.label}>
        <dt>{s.label}</dt>
        <dd>{keysNow(s.keys).map(k => <kbd key={k} class="shortcuts-kbd">{k}</kbd>)}</dd>
      </div>)}
    </dl>
  </dialog>;
}
