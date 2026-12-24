/*
 * Mini text context menu (macOS and Windows shells).
 * =====================================================================================================
 * Injected into the shell's top document by crates/mini-desktop/src/scripts.rs in release builds. The shell
 * suppresses the engine's context menu so the browser's "Reload / Inspect Element" never shows over chrome;
 * this keeps that for everything except places where the system menu is the right one:
 *   - editable text (text-like inputs, textareas, contenteditable): spelling suggestions, Look Up, Cut/Copy/Paste,
 *     Substitutions, Speech and Services come from WKWebView; on Windows spelling, Undo, Cut/Copy/Paste and Select all
 *     come from WebView2 (crates/mini-desktop/src/win.rs takes the browser's own entries out of that menu);
 *   - a right-click on selected text: Copy, Look Up, Search, Services.
 * Anything else (buttons, rows, panes, the background) keeps the menu suppressed. The shell's own context menus
 * are drawn by the app and are unaffected: this only decides about the engine's default action.
 *
 * Tests: node --test assets/shell/test/
 */
((root) => {
  // `<input type>` values that take free text. Everything else (checkbox, button, range, file ...) has no text menu.
  const TEXT_INPUT_TYPES = new Set(['', 'text', 'search', 'email', 'url', 'tel', 'password', 'number']);

  const elementOf = (node) => {
    let n = node;
    while (n && n.nodeType !== 1) n = n.parentNode;
    return n || null;
  };

  /** An element that takes typed text. */
  const isEditable = (el) => {
    if (!el) return false;
    const tag = String(el.tagName || '').toUpperCase();
    if (tag === 'TEXTAREA') return true;
    if (tag === 'INPUT') return TEXT_INPUT_TYPES.has(String(el.type || '').toLowerCase());
    return el.isContentEditable === true;
  };

  /** The selection holds text and the click landed on it (not merely somewhere else while text is selected). */
  const clickedOnSelection = (sel, x, y) => {
    if (!sel || sel.isCollapsed || sel.rangeCount < 1 || String(sel).length === 0) return false;
    if (typeof x !== 'number' || typeof y !== 'number') return false;
    return Array.from(sel.getRangeAt(0).getClientRects()).some((r) => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom);
  };

  /** Should this right-click get the engine's own menu? `ev` is a contextmenu event, `sel` the window's selection. */
  const wantsSystemMenu = (ev, sel) => {
    const el = elementOf(ev?.target);
    if (!el) return false;
    return isEditable(el) || clickedOnSelection(sel, ev.clientX, ev.clientY);
  };

  if (root && typeof root.addEventListener === 'function') {
    root.addEventListener('contextmenu', (e) => {
      let sel = null;
      try { sel = root.getSelection ? root.getSelection() : null; } catch { sel = null; }
      if (!wantsSystemMenu(e, sel)) e.preventDefault();
    }, true);
  }
  if (typeof module !== 'undefined' && module.exports) module.exports = { wantsSystemMenu, isEditable, clickedOnSelection };
})(typeof window !== 'undefined' ? window : null);
