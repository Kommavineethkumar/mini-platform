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
    if (e.code === 'KeyD') return 'Mod+Shift+D';
    return null;
  };
  window.addEventListener('keydown', (e) => {
    if (!e.isTrusted || e.defaultPrevented || e.repeat || e.isComposing) return;
    const combo = shellKeyOf(e);
    if (!combo) return;
    try { send({ k: 'shellKey', combo }); } catch { /* The page is closing. */ }
  }, { passive: true });

  // Ctrl+Tab is the Browser's recent-tabs list on every platform, and the macOS menu has no key for it, so a press here says
  // what it did by name: a Tab (`next`, or `back` with Shift), Control coming up (`release`), Escape or leaving the window
  // (`cancel`). The same names as `RECENT_ACTS` in sdk/types/shellKeys.ts. Only the steps of a list this page started are sent.
  let recentsOpen = false;
  const recents = (act) => { try { send({ k: 'recentTabs', act }); } catch { /* The page is closing. */ } };
  window.addEventListener('keydown', (e) => {
    if (!e.isTrusted || e.isComposing) return;
    if (e.key === 'Tab' && e.ctrlKey && !e.metaKey && !e.altKey) {
      if (e.defaultPrevented || e.repeat) return;
      recentsOpen = true;
      recents(e.shiftKey ? 'back' : 'next');
    } else if (recentsOpen && e.key === 'Escape') {
      recentsOpen = false;
      recents('cancel');
    }
  }, { passive: true });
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
  window.addEventListener('keydown', (e) => {
    if (!e.isTrusted || e.defaultPrevented || e.repeat || e.isComposing) return;
    const moved = chordOf(e);
    const key = moved || runKeyOf(e);
    if (!key) return;
    try { send({ k: moved ? 'shellChord' : 'shellRun', key }); } catch { /* The page is closing. */ }
  }, { passive: true });

  // The Browser's own keys, for Windows and Linux: on a Mac its menu has them, and the desktop drops what comes from here. A press
  // names the command (`browserShortcutCommand` in ui/shell/src/frame/browserKeys.ts has the same chords). A page that takes the
  // key keeps it, and nothing is held back from one that does not. A run key moved onto one of these chords goes by its own name alone.
  // Ctrl+Alt is AltGr on Windows: with it a key types another character on many keyboards (AltGr+F is [ on a Hungarian one), and
  // that is typing, never a chord. So besides AltGraph itself, a key that did not come out as an F is left alone, unless the
  // layout writes no Latin letters at all.
  const letter = (e, latin, code) => e.key.toLowerCase() === latin || (e.code === code && e.key.length === 1 && e.key > '\u024f' && /\p{L}/u.test(e.key));
  const browserKeyOf = (e) => {
    if (!e.ctrlKey || e.metaKey || e.getModifierState?.('AltGraph')) return null;
    if (e.altKey && !e.shiftKey && e.code === 'KeyF' && letter(e, 'f', 'KeyF')) return 'browser.findInTabs';
    if (e.altKey) return null;
    if (e.shiftKey) return letter(e, 'b', 'KeyB') ? 'browser.readLater' : null;
    if (letter(e, 'f', 'KeyF')) return 'browser.find';
    if (letter(e, 'l', 'KeyL')) return 'browser.focusAddress';
    return null;
  };
  window.addEventListener('keydown', (e) => {
    if (!e.isTrusted || e.defaultPrevented || e.repeat || e.isComposing || chordOf(e)) return;
    const command = browserKeyOf(e);
    if (!command) return;
    try { send({ k: 'browserKey', command }); } catch { /* The page is closing. */ }
  }, { passive: true });
})();
