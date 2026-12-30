// Installed at document start only on native Browser pages, including their subframes.
(() => {
  const ipc = window.ipc || window.webkit?.messageHandlers?.ipc;
  if (typeof ipc?.postMessage !== 'function') return;
  const post = ipc.postMessage.bind(ipc);
  const stringify = JSON.stringify;
  const send = (event) => post(stringify({ n: '__MINI_NONCE__', b: [event] }));

  // A page that takes a key keeps it, wherever it listens. This script is the first on the window, so a plain listener here would ask
  // before a page that listens on the window too has answered: the one that reads the keys is put last again as each press starts.
  const on = window.addEventListener.bind(window), off = window.removeEventListener.bind(window);
  const keyReaders = [];
  const readKeys = (e) => { for (let i = 0; i < keyReaders.length; i++) keyReaders[i](e); };
  on('keydown', () => { off('keydown', readKeys); on('keydown', readKeys); }, true);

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

  // Ctrl (Cmd on a Mac) or the middle button opens a link in a tab behind this page, with Shift in front of it, as in any browser. The
  // engine alone would leave the page for it. A page that has a use of its own for such a press keeps it, so this one asks last.
  const notMac = __MINI_BROWSER_KEYS__;
  const linkOf = (e) => {
    const link = e.composedPath().find((el) => el.matches?.('a[href],area[href]'));
    const url = link && !link.hasAttribute('download') && !link.isContentEditable ? link.href : null;
    return typeof url === 'string' && url.length <= 8192 && /^https?:\/\//i.test(url) ? url : null;
  };
  const openTab = (e) => {
    if (!e.isTrusted || !e.cancelable || e.defaultPrevented || e.altKey) return;
    if (e.button !== 1 && !(e.button === 0 && (notMac ? e.ctrlKey : e.metaKey))) return;
    const url = linkOf(e);
    if (!url) return;
    try { send({ k: 'openTab', url, front: e.shiftKey }); } catch { return; }
    e.preventDefault();
  };
  for (const kind of ['click', 'auxclick']) on(kind, () => { off(kind, openTab); on(kind, openTab); }, true);

  keyReaders.push((e) => {
    if (e.key !== 'Escape' || !e.isTrusted || e.defaultPrevented || e.repeat || e.isComposing || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey || document.fullscreenElement) return;
    try { send({ k: 'peekDismiss' }); } catch { /* The page is closing. */ }
  });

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
    if (e.code === 'KeyD') return 'Mod+Shift+D';
    return null;
  };
  keyReaders.push((e) => {
    if (!e.isTrusted || e.defaultPrevented || e.repeat || e.isComposing) return;
    const combo = shellKeyOf(e);
    if (!combo) return;
    try { send({ k: 'shellKey', combo }); } catch { /* The page is closing. */ }
  });

  // Ctrl+Tab is the Browser's recent-tabs list on every platform, and the macOS menu has no key for it, so a press here says
  // what it did by name: a Tab (`next`, or `back` with Shift), Control coming up (`release`), Escape or leaving the window
  // (`cancel`). The same names as `RECENT_ACTS` in sdk/types/shellKeys.ts. Only the steps of a list this page started are sent.
  let recentsOpen = false;
  const recents = (act) => { try { send({ k: 'recentTabs', act }); } catch { /* The page is closing. */ } };
  keyReaders.push((e) => {
    if (!e.isTrusted || e.isComposing) return;
    if (e.key === 'Tab' && e.ctrlKey && !e.metaKey && !e.altKey) {
      if (e.defaultPrevented || e.repeat) return;
      recentsOpen = true;
      recents(e.shiftKey ? 'back' : 'next');
    } else if (recentsOpen && e.key === 'Escape') {
      recentsOpen = false;
      recents('cancel');
    }
  });
  window.addEventListener('keyup', (e) => {
    if (!recentsOpen || !e.isTrusted || e.key !== 'Control') return;
    recentsOpen = false;
    recents('release');
  }, { passive: true });
  window.addEventListener('blur', () => {
    if (!recentsOpen) return;
    recentsOpen = false;
    recents('cancel');
  });

  // The shell's run keys (a workspace jump, the last app, the sidebar, Make a stack, full screen) mean nothing to a page, and the macOS menu has no key for
  // them, so a press names itself by its modifiers and its physical key: the names are `RUN_KEYS` in sdk/types/shellKeys.ts. The
  // desktop accepts only this platform's own and drops the rest. A page that takes the key keeps it; AltGr (Ctrl and Alt together) never matches.
  const runKeyOf = (e) => {
    const digit = /^Digit([1-9])$/.exec(e.code)?.[1];
    if (e.altKey && e.getModifierState?.('AltGraph')) return null;
    if (digit && !e.shiftKey && !e.metaKey && e.ctrlKey !== e.altKey) return e.ctrlKey ? `Ctrl+${digit}` : `Alt+${digit}`;
    if (e.code === 'KeyN' && e.ctrlKey && e.metaKey && !e.altKey && !e.shiftKey) return 'Ctrl+Mod+N';
    if (e.code === 'KeyS' && e.ctrlKey && e.shiftKey && !e.altKey && !e.metaKey) return 'Mod+Shift+S';
    if (e.code === 'Backquote' && e.ctrlKey && !e.altKey && !e.metaKey) return e.shiftKey ? 'Ctrl+Shift+`' : 'Ctrl+`';
    if (e.code === 'F11' && !e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey) return 'F11';
    return null;
  };
  // A run key the person moved in Settings > Shortcuts is told to the page as what a press of it looks like (`RunChord` in the same
  // file), when the page is made and again when it changes; it answers with that chord's name, and the desktop takes only a name it told.
  let chords = __MINI_PAGE_KEYS__;
  window.addEventListener('__MINI_PAGE_KEYS_EVENT__', (e) => { chords = e.detail || []; });
  const chordOf = (e) => {
    for (let i = 0; i < chords.length; i++) {
      const c = chords[i];
      if (e.code === c.code && e.ctrlKey === c.ctrl && e.altKey === c.alt && e.shiftKey === c.shift && e.metaKey === c.meta) return c.key;
    }
    return null;
  };
  keyReaders.push((e) => {
    if (!e.isTrusted || e.defaultPrevented || e.repeat || e.isComposing) return;
    const moved = chordOf(e);
    const key = moved || runKeyOf(e);
    if (!key) return;
    try { send({ k: moved ? 'shellChord' : 'shellRun', key }); } catch { /* The page is closing. */ }
  });

  // The Browser's own keys (Find in page, the address field, tabs, reload, zoom). Windows and Linux only, as with the shell's
  // shortcuts above: the macOS menu has them. A press goes to the Browser by name, `BROWSER_KEYS` in sdk/types/shellKeys.ts, and by
  // the chords the shell reads itself (ui/shell/src/frame/browserKeys.ts). A letter counts as the key that types it; on a layout
  // that types no Latin letter there, as the physical key.
  if (!notMac) return;
  const PLAIN = { t: 'newTab', w: 'closeTab', l: 'focusAddress', f: 'find', r: 'reload', d: 'bookmark', h: 'history', j: 'downloads', p: 'savePdf', '[': 'back', ']': 'forward', '=': 'zoomIn', '+': 'zoomIn', '-': 'zoomOut', 0: 'zoomReset', PageUp: 'prevTab', PageDown: 'nextTab' };
  const SHIFT = { t: 'reopenClosedTab', n: 'newPrivateTab', r: 'reader', p: 'pinTab', b: 'readLater', i: 'inspect', c: 'inspectPick', '+': 'zoomIn' };
  const ALT = { f: 'findInTabs', k: 'agentStorage' };
  const ALT_SHIFT = { t: 'reopenWindow', c: 'copyMarkdownLink', s: 'sendPage' };
  // As in other browsers, no page can keep these: a page must not be able to stop the person leaving or closing it.
  const ALWAYS = new Set(['newTab', 'closeTab', 'reopenClosedTab', 'newPrivateTab', 'prevTab', 'nextTab']);
  const HELD = new Set(['zoomIn', 'zoomOut', 'prevTab', 'nextTab']);
  const own = (table, key) => (Object.prototype.hasOwnProperty.call(table, key) ? table[key] : null);
  const inField = (e) => { const el = e.composedPath()[0]; return !!el && (el.isContentEditable || !!el.matches?.('input,textarea,select')); };
  const browserKeyOf = (e) => {
    if (e.metaKey || e.getModifierState?.('AltGraph') || chordOf(e)) return null;
    if (e.key === 'F12') return e.ctrlKey || e.altKey || e.shiftKey ? null : 'inspect';
    if (e.altKey && !e.ctrlKey && !e.shiftKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) return inField(e) ? null : e.key === 'ArrowLeft' ? 'back' : 'forward';
    if (!e.ctrlKey) return null;
    let k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    if (/^Key[A-Z]$/.test(e.code) && !/^[a-z]$/.test(k) && k.length === 1) k = e.code.slice(3).toLowerCase();
    // With Alt by the physical key: Windows reports AltGr, which types a character, as Ctrl and Alt.
    if (e.altKey) return own(e.shiftKey ? ALT_SHIFT : ALT, /^Key[A-Z]$/.test(e.code) ? e.code.slice(3).toLowerCase() : k);
    if (!e.shiftKey && /^[1-9]$/.test(k)) return `tab${k}`;
    return own(e.shiftKey ? SHIFT : PLAIN, k);
  };
  const take = (e, key) => {
    e.preventDefault();
    if (e.repeat && !HELD.has(key)) return;
    try { send({ k: 'browserKey', key }); } catch { /* The page is closing. */ }
  };
  const press = (e) => (e.isTrusted && !e.isComposing && !e.defaultPrevented ? browserKeyOf(e) : null);
  window.addEventListener('keydown', (e) => {
    const key = press(e);
    if (!key || !ALWAYS.has(key)) return;
    e.stopImmediatePropagation();
    take(e, key);
  }, true);
  keyReaders.push((e) => {
    const key = press(e);
    if (key) take(e, key);
  });
})();
