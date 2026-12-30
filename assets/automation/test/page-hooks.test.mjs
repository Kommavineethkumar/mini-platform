// Unit tests for assets/automation/page-hooks.js against a DOM shim (happy-dom).
//   node --test assets/automation/test/
// Checks the cost rules: entries go to an in-page ring with no IPC per event, posts are batched, the attach event
// switches to the short delay, and errors are posted soon even when nothing is attached.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const SRC = fs.readFileSync(path.join(here, '..', 'page-hooks.js'), 'utf8');
const root = path.join(here, '..', '..', '..');
const ATTACH = 'mini-hooks-test';

function loadHappyDom() {
  for (const base of [root, path.join(root, 'apps', 'browser'), path.join(root, 'ui', 'shell')]) {
    try { return createRequire(path.join(base, 'package.json'))('happy-dom'); } catch { /* try the next */ }
  }
  throw new Error('happy-dom is not installed (pnpm install)');
}
const { Window } = loadHappyDom();

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** A page with the hooks installed (console only) and a stand-in for wry's `window.ipc`. */
function page() {
  const w = new Window({ url: 'https://shop.test/' });
  const posts = [];
  w.ipc = { postMessage: (s) => posts.push(JSON.parse(s)) };
  w.eval(SRC.replace(/__MINI_NONCE__/g, 'n1').replace(/__MINI_ATTACH__/g, ATTACH)
    .replace(/__MINI_CONSOLE__/g, 'true').replace(/__MINI_NETWORK__/g, 'false'));
  const entries = () => posts.flatMap((p) => p.b);
  return { w, posts, entries };
}

/** page-peek.js as the desktop installs it (crates/mini-desktop/src/native/pages.rs): `keys` are the run keys the person has moved. */
const peek = (keys = [], browserKeys = false) => fs.readFileSync(path.join(here, '..', 'page-peek.js'), 'utf8')
  .replace('__MINI_NONCE__', 'n1').replace('__MINI_PAGE_KEYS__', JSON.stringify(keys)).replace('__MINI_PAGE_KEYS_EVENT__', 'keys-1')
  .replace('__MINI_BROWSER_KEYS__', String(browserKeys));

test('log entries are buffered: no post per event, one batched post later', async () => {
  const { w, posts, entries } = page();
  for (let i = 0; i < 5; i++) w.console.log('line', i);
  assert.equal(posts.length, 0, 'nothing is posted synchronously');
  await sleep(1200);
  assert.equal(posts.length, 1, 'one message for the whole batch');
  assert.equal(posts[0].n, 'n1', 'the nonce rides on every message');
  assert.deepEqual(entries().map((e) => e.t), ['line 0', 'line 1', 'line 2', 'line 3', 'line 4']);
  w.happyDOM.abort();
});

test('attach switches to the short delay', async () => {
  const { w, posts, entries } = page();
  w.dispatchEvent(new w.Event(ATTACH));
  w.console.info('hello');
  await sleep(250);
  assert.equal(posts.length, 1);
  assert.equal(entries()[0].l, 'info');
  w.happyDOM.abort();
});

test('an error is posted soon even when nothing is attached', async () => {
  const { w, posts, entries } = page();
  w.console.error('boom');
  await sleep(250);
  assert.equal(posts.length, 1);
  assert.equal(entries()[0].l, 'error');
  w.happyDOM.abort();
});

test('an error that is passed on says where it was made, past the libraries, and keeps its own words', async () => {
  const { w, entries } = page();
  w.eval(`{
    const e = new TypeError('no beans');
    e.stack = 'TypeError: no beans\\n    at render (https://shop.test/node_modules/lib/dom.js:9:1)\\n    at Plans (https://shop.test/src/Plans.jsx?t=1:12:5)';
    console.error('Caught', e);
    const f = new Error('late');
    f.stack = 'load@https://shop.test/src/api.js:3:7\\n@https://shop.test/src/main.js:1:1';
    window.dispatchEvent(Object.assign(new Event('unhandledrejection'), { reason: f }));
  }`);
  await sleep(250);
  assert.deepEqual(entries().map(({ t, s, ln }) => ({ t, s, ln })), [
    { t: 'Caught TypeError: no beans', s: 'https://shop.test/src/Plans.jsx?t=1', ln: 12 },
    { t: 'Unhandled promise rejection: Error: late', s: 'https://shop.test/src/api.js', ln: 3 },
  ]);
  w.happyDOM.abort();
});

test('the ring keeps the newest entries', async () => {
  const { w, entries } = page();
  for (let i = 0; i < 260; i++) w.console.log(String(i));
  await sleep(1200);
  const got = entries().map((e) => e.t);
  assert.ok(got.length <= 200, `at most the ring size, got ${got.length}`);
  assert.equal(got[got.length - 1], '259', 'the newest entry survives');
  w.happyDOM.abort();
});

test("the agent's DOM-change event is forwarded with the nonce, at most every 50 ms, in the top document only", async () => {
  const { w, posts } = page();
  w.dispatchEvent(new w.Event(`${ATTACH}:dom`));
  w.dispatchEvent(new w.Event(`${ATTACH}:dom`));
  assert.equal(posts.length, 1, 'posted at once, the burst dropped');
  assert.equal(posts[0].n, 'n1');
  assert.equal(posts[0].b.length, 1);
  assert.equal(posts[0].b[0].k, 'd');
  await sleep(60);
  w.dispatchEvent(new w.Event(`${ATTACH}:dom`));
  assert.equal(posts.length, 2);
  w.dispatchEvent(new w.Event('mini-hooks-other:dom'));
  assert.equal(posts.length, 2, 'another name is ignored');
  w.happyDOM.abort();
});

test('the DOM-change forward is there when no log is wanted, and absent in sub-frames', () => {
  const w = new Window({ url: 'https://shop.test/' });
  const posts = [];
  w.ipc = { postMessage: (s) => posts.push(JSON.parse(s)) };
  w.eval(SRC.replace(/__MINI_NONCE__/g, 'n1').replace(/__MINI_ATTACH__/g, ATTACH)
    .replace(/__MINI_CONSOLE__/g, 'false').replace(/__MINI_NETWORK__/g, 'false'));
  w.dispatchEvent(new w.Event(`${ATTACH}:dom`));
  assert.equal(posts.length, 1);
  w.happyDOM.abort();

  const top = new Window({ url: 'https://shop.test/' });
  top.document.write('<iframe srcdoc="<p>x</p>"></iframe>');
  const sub = top.document.querySelector('iframe').contentWindow;
  if (!sub || sub.top === sub) { top.happyDOM.abort(); return; } // the shim gives no nested browsing context
  const subPosts = [];
  sub.ipc = { postMessage: (s) => subPosts.push(JSON.parse(s)) };
  sub.eval(SRC.replace(/__MINI_NONCE__/g, 'n1').replace(/__MINI_ATTACH__/g, ATTACH)
    .replace(/__MINI_CONSOLE__/g, 'true').replace(/__MINI_NETWORK__/g, 'false'));
  sub.dispatchEvent(new sub.Event(`${ATTACH}:dom`));
  assert.equal(subPosts.length, 0, 'sub-frames do not forward it');
  top.happyDOM.abort();
});

for (const [os, mod] of [['Windows and Linux', 'ctrlKey'], ['a Mac', 'metaKey']]) test(`a link pressed with the mod key or the middle button opens a tab, on ${os}`, () => {
  const { w, posts } = page();
  w.eval(peek([], os !== 'a Mac'));
  w.document.body.innerHTML = '<a href="/item"><span>Details</span></a>';
  const link = w.document.querySelector('a');
  // What the page would do with the press is kept from happening here after this script has had its say.
  function press(kind, mods, { trusted = true, taken = false } = {}) {
    const e = new w.MouseEvent(kind, { bubbles: true, composed: true, cancelable: true, button: 0, ...mods });
    if (trusted) Object.defineProperty(e, 'isTrusted', { value: true });
    let stopped = null;
    w.addEventListener(kind, () => { w.addEventListener(kind, (x) => { stopped = x.defaultPrevented; x.preventDefault(); }, { once: true }); }, { once: true, capture: true });
    if (taken) link.addEventListener(kind, (x) => x.preventDefault(), { once: true });
    link.firstElementChild.dispatchEvent(e);
    return stopped;
  }
  const last = () => posts.at(-1)?.b[0];
  assert.equal(press('click', { [mod]: true }), true);
  assert.deepEqual(last(), { k: 'openTab', url: 'https://shop.test/item', front: false });
  assert.equal(press('auxclick', { button: 1 }), true);
  assert.deepEqual(last(), { k: 'openTab', url: 'https://shop.test/item', front: false });
  assert.equal(press('click', { [mod]: true, shiftKey: true }), true);
  assert.deepEqual(last(), { k: 'openTab', url: 'https://shop.test/item', front: true });
  assert.equal(posts.length, 3);
  // A plain press, the other system's key, a right press, a script's own event, and a page that uses the press itself.
  press('click', {}); press('click', { [mod === 'ctrlKey' ? 'metaKey' : 'ctrlKey']: true }); press('auxclick', { button: 2 });
  press('click', { [mod]: true }, { trusted: false }); press('click', { [mod]: true }, { taken: true }); press('auxclick', { button: 1 }, { taken: true });
  link.setAttribute('href', 'mailto:shop@example.org'); press('click', { [mod]: true });
  link.setAttribute('href', '/item'); link.setAttribute('download', ''); press('click', { [mod]: true });
  assert.equal(posts.length, 3);
  w.happyDOM.abort();
});

test('Peek takes trusted Shift-clicks on web links only and leaves Escape available to the page', () => {
  const { w, posts } = page();
  w.eval(peek());
  w.document.body.innerHTML = '<a href="/item"><span>Details</span></a>';
  const link = w.document.querySelector('a');
  const target = link.firstElementChild;
  // Dispatch from a nested element. Prevent any navigation after the hook has had its chance.
  let handled = false;
  target.addEventListener('click', (e) => { handled = true; e.preventDefault(); });
  function click(mods = {}, trusted = true) {
    handled = false;
    const e = new w.MouseEvent('click', { bubbles: true, composed: true, cancelable: true, button: 0, shiftKey: true, ...mods });
    if (trusted) Object.defineProperty(e, 'isTrusted', { value: true });
    target.dispatchEvent(e);
    return handled;
  }
  assert.equal(click({}, false), true);
  for (const mods of [{ button: 1 }, { shiftKey: false }, { ctrlKey: true }, { metaKey: true }, { altKey: true }]) assert.equal(click(mods), true);
  link.setAttribute('download', '');
  assert.equal(click(), true);
  link.removeAttribute('download');
  link.setAttribute('contenteditable', 'true');
  assert.equal(click(), true);
  link.removeAttribute('contenteditable');
  link.setAttribute('href', 'mailto:shop@example.org');
  assert.equal(click(), true);
  assert.equal(posts.length, 0);
  link.setAttribute('href', '/item');
  assert.equal(click(), false);
  assert.deepEqual(posts, [{ n: 'n1', b: [{ k: 'peekLink', url: 'https://shop.test/item' }] }]);

  w.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape' }));
  const consumed = new w.KeyboardEvent('keydown', { key: 'Escape', cancelable: true, bubbles: true });
  Object.defineProperty(consumed, 'isTrusted', { value: true });
  target.addEventListener('keydown', (e) => e.preventDefault(), { once: true });
  target.dispatchEvent(consumed);
  assert.equal(posts.length, 1);
  const esc = new w.KeyboardEvent('keydown', { key: 'Escape', cancelable: true });
  Object.defineProperty(esc, 'isTrusted', { value: true });
  assert.equal(w.dispatchEvent(esc), true);
  assert.deepEqual(posts.slice(1), [{ n: 'n1', b: [{ k: 'peekDismiss' }] }]);
  w.happyDOM.abort();
});

test('a page names the shell\'s lab keys by the physical key with Ctrl and Shift, and keeps a key it took', () => {
  const { w, posts } = page();
  w.eval(peek());
  const press = (code, mods = {}) => {
    const e = new w.KeyboardEvent('keydown', { key: code.slice(3), code, ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true, ...mods });
    Object.defineProperty(e, 'isTrusted', { value: true });
    w.document.body.dispatchEvent(e);
  };
  for (const code of ['KeyG', 'KeyH', 'KeyD']) press(code);
  const named = ['Mod+Shift+G', 'Mod+Shift+H', 'Mod+Shift+D'];
  assert.deepEqual(posts, named.map((combo) => ({ n: 'n1', b: [{ k: 'shellKey', combo }] })));
  // Ctrl+D, AltGr, the Windows key, a held key and a key the page took are the page's own.
  for (const mods of [{ shiftKey: false }, { altKey: true }, { metaKey: true }, { repeat: true }]) press('KeyD', mods);
  w.document.body.addEventListener('keydown', (e) => e.preventDefault());
  press('KeyD');
  assert.equal(posts.length, named.length);
  w.happyDOM.abort();
});

test('a page names a run key the person moved, the one it was made with or told of since, and no other press', () => {
  const { w, posts } = page();
  const chord = (key, code) => ({ key, code, ctrl: true, alt: true, shift: false, meta: false });
  w.eval(peek([chord('Mod+Alt+Y', 'KeyY')]));
  const press = (code, mods = {}) => {
    const e = new w.KeyboardEvent('keydown', { code, ctrlKey: true, altKey: true, bubbles: true, cancelable: true, ...mods });
    Object.defineProperty(e, 'isTrusted', { value: true });
    w.document.body.dispatchEvent(e);
  };
  const named = () => posts.splice(0).map((p) => p.b[0]);
  press('KeyY');
  assert.deepEqual(named(), [{ k: 'shellChord', key: 'Mod+Alt+Y' }]);
  press('KeyY', { shiftKey: true }); press('KeyY', { altKey: false }); press('KeyU');
  assert.deepEqual(named(), []);
  // The default key still goes by its own name; a key moved while the page is open replaces the one before.
  press('Backquote', { altKey: false, shiftKey: true });
  assert.deepEqual(named(), [{ k: 'shellRun', key: 'Ctrl+Shift+`' }]);
  w.dispatchEvent(new w.CustomEvent('keys-1', { detail: [chord('Mod+Alt+U', 'KeyU')] }));
  press('KeyY'); press('KeyU');
  assert.deepEqual(named(), [{ k: 'shellChord', key: 'Mod+Alt+U' }]);
  w.document.body.addEventListener('keydown', (e) => e.preventDefault());
  press('KeyU');
  assert.deepEqual(named(), []);
  w.happyDOM.abort();
});

/** A page with the Browser's keys on, and `press(key, code, mods)`: the event, after it went through the page. */
function keyed(on = true, moved = []) {
  const { w, posts } = page();
  w.eval(peek(moved, on));
  const press = (key, code, mods = {}, at = w.document.body) => {
    const e = new w.KeyboardEvent('keydown', { key, code, ctrlKey: true, bubbles: true, cancelable: true, composed: true, ...mods });
    Object.defineProperty(e, 'isTrusted', { value: true });
    // happy-dom calls every Alt an AltGr.
    e.getModifierState = (m) => m === 'AltGraph' && !!mods.altGr;
    at.dispatchEvent(e);
    return e;
  };
  const named = () => posts.splice(0).map((p) => p.b[0]).filter((b) => b.k === 'browserKey').map((b) => b.key);
  return { w, press, named };
}

test('a page names the Browser\'s keys by what they do, and takes them from the page', () => {
  const { w, press, named } = keyed();
  const shift = { shiftKey: true }, alt = { altKey: true }, bare = { ctrlKey: false };
  const keys = [
    ['f', 'KeyF', {}, 'find'], ['l', 'KeyL', {}, 'focusAddress'], ['t', 'KeyT', {}, 'newTab'], ['w', 'KeyW', {}, 'closeTab'], ['r', 'KeyR', {}, 'reload'],
    ['=', 'Equal', {}, 'zoomIn'], ['+', 'Equal', shift, 'zoomIn'], ['-', 'Minus', {}, 'zoomOut'], ['0', 'Digit0', {}, 'zoomReset'],
    ['T', 'KeyT', shift, 'reopenClosedTab'], ['N', 'KeyN', shift, 'newPrivateTab'], ['R', 'KeyR', shift, 'reader'], ['PageDown', 'PageDown', {}, 'nextTab'],
    ['3', 'Digit3', {}, 'tab3'], ['9', 'Digit9', {}, 'tab9'], ['f', 'KeyF', alt, 'findInTabs'], ['T', 'KeyT', { ...alt, ...shift }, 'reopenWindow'],
    ['ArrowLeft', 'ArrowLeft', { ...bare, ...alt }, 'back'], ['F12', 'F12', bare, 'inspect'],
    ['\u0430', 'KeyF', {}, 'find'], // Russian types no Latin letter on that key
    ['f', 'KeyY', {}, 'find'], // Dvorak's F
  ];
  for (const [key, code, mods, name] of keys) {
    const e = press(key, code, mods);
    assert.deepEqual(named(), [name], `${code} ${JSON.stringify(mods)}`);
    assert.equal(e.defaultPrevented, true);
  }
  // Typing, copy and paste, select all, undo, the Windows key and AltGr are the page's.
  for (const [key, code, mods] of [['f', 'KeyF', bare], ['c', 'KeyC'], ['v', 'KeyV'], ['a', 'KeyA'], ['z', 'KeyZ'], ['s', 'KeyS'], ['f', 'KeyF', { metaKey: true }], ['ArrowLeft', 'ArrowLeft'], ['constructor', 'F13'], ['\u0192', 'KeyF', { ...alt, altGr: true }]]) {
    assert.equal(press(key, code, mods).defaultPrevented, false, code);
  }
  assert.deepEqual(named(), []);
  w.happyDOM.abort();
});

test('a page that uses a key keeps it, save the ones no browser gives away', () => {
  const { w, press, named } = keyed();
  const heard = [];
  w.addEventListener('keydown', (e) => { heard.push(e.key); e.preventDefault(); e.stopImmediatePropagation(); }, true);
  for (const [key, code] of [['f', 'KeyF'], ['l', 'KeyL'], ['r', 'KeyR'], ['p', 'KeyP'], ['=', 'Equal'], ['1', 'Digit1']]) press(key, code);
  assert.deepEqual(named(), []);
  assert.deepEqual(heard.splice(0), ['f', 'l', 'r', 'p', '=', '1']);
  press('t', 'KeyT'); press('w', 'KeyW'); press('T', 'KeyT', { shiftKey: true }); press('PageUp', 'PageUp');
  assert.deepEqual(named(), ['newTab', 'closeTab', 'reopenClosedTab', 'prevTab']);
  assert.deepEqual(heard, [], 'the page never hears of these');
  w.happyDOM.abort();
});

test('a page that listens on the window keeps its keys too, whenever it started to, and gives them back when it stops', () => {
  const { w, posts } = page();
  w.eval(peek([], true));
  const kinds = () => posts.splice(0).map((p) => p.b[0].k);
  const press = (key, code) => {
    const e = new w.KeyboardEvent('keydown', { key, code, ctrlKey: key !== 'Escape', bubbles: true, cancelable: true });
    Object.defineProperty(e, 'isTrusted', { value: true });
    e.getModifierState = () => false;
    w.document.body.dispatchEvent(e);
  };
  const keys = [['f', 'KeyF'], ['k', 'KeyK'], ['`', 'Backquote'], ['Escape', 'Escape']], all = () => { for (const [k, c] of keys) press(k, c); return kinds(); };
  assert.deepEqual(all(), ['browserKey', 'shellKey', 'shellRun', 'peekDismiss']);
  const takes = (e) => e.preventDefault(), stops = (e) => e.stopPropagation();
  w.addEventListener('keydown', takes);
  assert.deepEqual(all(), []);
  w.removeEventListener('keydown', takes);
  // One that stops the press on its way, and another that starts to listen after that.
  w.document.body.addEventListener('keydown', stops);
  assert.deepEqual(all(), []);
  w.document.body.removeEventListener('keydown', stops);
  w.addEventListener('keydown', takes);
  assert.deepEqual(all(), []);
  w.removeEventListener('keydown', takes);
  assert.deepEqual(all(), ['browserKey', 'shellKey', 'shellRun', 'peekDismiss'], 'each press once');
  w.happyDOM.abort();
});

test('a held key acts once, save zoom and stepping through tabs, and Alt+Left moves the caret in a field', () => {
  const { w, press, named } = keyed();
  const held = { repeat: true };
  assert.equal(press('w', 'KeyW', held).defaultPrevented, true);
  press('f', 'KeyF', held); press('=', 'Equal', held); press('PageDown', 'PageDown', held);
  assert.deepEqual(named(), ['zoomIn', 'nextTab']);
  const input = w.document.createElement('input');
  w.document.body.append(input);
  assert.equal(press('ArrowLeft', 'ArrowLeft', { ctrlKey: false, altKey: true }, input).defaultPrevented, false);
  press('f', 'KeyF', {}, input);
  assert.deepEqual(named(), ['find']);
  w.happyDOM.abort();
});

test('with a native menu the page keeps all of these, and a run key moved onto one of them wins', () => {
  const mac = keyed(false);
  assert.equal(mac.press('f', 'KeyF').defaultPrevented, false);
  assert.deepEqual(mac.named(), []);
  mac.w.happyDOM.abort();
  const { w, press, named } = keyed(true, [{ key: 'Mod+T', code: 'KeyT', ctrl: true, alt: false, shift: false, meta: false }]);
  press('t', 'KeyT');
  assert.deepEqual(named(), []);
  w.happyDOM.abort();
});
