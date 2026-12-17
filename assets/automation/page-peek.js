// Installed at document start only on native Browser pages, including their subframes.
(() => {
  const ipc = window.ipc || window.webkit?.messageHandlers?.ipc;
  if (typeof ipc?.postMessage !== 'function') return;
  const post = ipc.postMessage.bind(ipc);
  const stringify = JSON.stringify;
  const send = (event) => post(stringify({ n: '__MINI_NONCE__', b: [event] }));

  window.addEventListener('click', (e) => {
    if (!e.shiftKey || !e.isTrusted || e.button !== 0 || e.ctrlKey || e.altKey || e.metaKey || !e.cancelable || e.defaultPrevented) return;
    const path = e.composedPath();
    if (path.some((el) => el.isContentEditable || el.matches?.('input,textarea,select,button,[contenteditable]:not([contenteditable="false"])'))) return;
    const link = path.find((el) => el.matches?.('a[href],area[href]'));
    if (!link || link.hasAttribute('download') || !link.getAttribute('href').trim()) return;
    const url = link.href;
    if (typeof url !== 'string' || url.length > 8192 || !/^https?:\/\//i.test(url)) return;
    try { send({ k: 'peekLink', url }); } catch { return; }
    e.preventDefault();
    e.stopImmediatePropagation();
  }, true);

  window.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !e.isTrusted || e.defaultPrevented || e.repeat || e.isComposing || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey || document.fullscreenElement) return;
    try { send({ k: 'peekDismiss' }); } catch { /* The page is closing. */ }
  }, { passive: true });

  // Windows and Linux have no native menu to catch the shell's shortcuts while a page has the keyboard, so a press of
  // one goes to the shell by name. The same table as `shellKeyOf` and `labKeyOf` in sdk/types/shellKeys.ts with Ctrl
  // as the modifier; the desktop accepts only these names and ignores them in the macOS window, where the menu has
  // them. Bubble phase and `defaultPrevented`: a page that takes the key keeps it. Alt (AltGr) never matches.
  const shellKeyOf = (e) => {
    if (!e.ctrlKey || e.altKey) return null;
    const k = e.key;
    if (k === 'k' || k === 'K') return e.shiftKey ? 'Mod+Shift+K' : 'Mod+K';
    if ((k === 'a' || k === 'A') && e.shiftKey) return 'Mod+Shift+A';
    if (k === ',') return 'Mod+,';
    if (k === '/') return 'Mod+/';
    if (k === '\\') return 'Mod+\\';
    if (k === ';' || k === ':') return e.shiftKey ? 'Mod+Shift+;' : 'Mod+;';
    if (e.metaKey || !e.shiftKey) return null;
    if (e.code === 'KeyG') return 'Mod+Shift+G';
    if (e.code === 'KeyH') return 'Mod+Shift+H';
    return null;
  };
  window.addEventListener('keydown', (e) => {
    if (!e.isTrusted || e.defaultPrevented || e.repeat || e.isComposing) return;
    const combo = shellKeyOf(e);
    if (!combo) return;
    try { send({ k: 'shellKey', combo }); } catch { /* The page is closing. */ }
  }, { passive: true });
})();
