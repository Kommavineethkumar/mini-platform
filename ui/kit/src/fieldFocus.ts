// `autoFocus` on a field that a press brings on the page. The browser reads the attribute once, for a page that is loading, and not
// at all in an app's frame (another origin than the window's), so "Add section" showed its heading box and the cursor was nowhere.
// The kit's dialogs look for the attribute themselves; this does the same for a field that opens in the page.

const TYPED = "input,textarea,select,[contenteditable]";
/** When to look after a press: once what it drew is there, and again for a view that is read first. */
const LOOKS_MS = [0, 120, 350];

/** Watches a whole page. `scripted`: presses made by a script count too (tests). Returns the function that stops. */
export function focusNewFields(doc: Document = document, { scripted = false }: { scripted?: boolean } = {}): () => void {
  let timers: ReturnType<typeof setTimeout>[] = [];
  const drop = () => { for (const t of timers) clearTimeout(t); timers = []; };
  const all = () => doc.querySelectorAll<HTMLElement>("[autofocus]");
  const onPress = (e: Event) => {
    if (!scripted && !e.isTrusted) return;
    const target = e.target as Element | null;
    if (e instanceof KeyboardEvent) {
      if (/^(Shift|Control|Alt|Meta|Tab|Escape)$/.test(e.key)) return;
      // Typing opens nothing, but Enter or a shortcut may.
      if (e.key !== "Enter" && !e.ctrlKey && !e.metaKey && target?.closest?.(TYPED)) return;
    }
    drop();
    const had = new Set(all());
    const from = doc.activeElement;
    const look = () => {
      const now = doc.activeElement;
      // Somebody, or the app, has chosen a place since. One that stays on what was pressed has not.
      if (now && now !== doc.body && now !== from) { drop(); return; }
      if (!doc.hasFocus()) return;
      for (const el of all()) {
        if (had.has(el) || !el.isConnected || !el.getClientRects().length || el.closest("[inert],[hidden]") || el.matches(":disabled")) continue;
        el.focus();
        if (doc.activeElement === el) { drop(); return; }
      }
    };
    // After the frame that draws it, so a dialog that opens has put the keyboard in itself by then.
    timers = LOOKS_MS.map((ms) => setTimeout(() => { if (typeof requestAnimationFrame === "function") requestAnimationFrame(() => timers.push(setTimeout(look, 0))); else look(); }, ms));
  };
  doc.addEventListener("click", onPress, true);
  doc.addEventListener("keydown", onPress, true);
  return () => { drop(); doc.removeEventListener("click", onPress, true); doc.removeEventListener("keydown", onPress, true); };
}

// Every app's frame has it from the kit's first import; the shell asks for it itself (Frame.tsx).
if (typeof window !== "undefined" && window.parent !== window) focusNewFields(document);
