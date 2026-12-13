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
})();
