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
const peek = (keys = []) => fs.readFileSync(path.join(here, '..', 'page-peek.js'), 'utf8')
  .replace('__MINI_NONCE__', 'n1').replace('__MINI_PAGE_KEYS__', JSON.stringify(keys)).replace('__MINI_PAGE_KEYS_EVENT__', 'keys-1');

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

test("a page names the Browser's own keys, holds none of them back, and leaves typing with AltGr alone", () => {
  const { w, posts } = page();
  w.eval(peek());
  const press = (key, code, mods = {}, altGraph = false) => {
    const e = new w.KeyboardEvent('keydown', { key, code, bubbles: true, cancelable: true, ...mods });
    Object.defineProperty(e, 'isTrusted', { value: true });
    e.getModifierState = (k) => k === 'AltGraph' && altGraph;
    w.document.body.dispatchEvent(e);
    return e;
  };
  const alt = { ctrlKey: true, altKey: true }, shift = { ctrlKey: true, shiftKey: true };
  assert.equal(press('f', 'KeyF', alt).defaultPrevented, false);
  assert.equal(press('B', 'KeyB', shift).defaultPrevented, false);
  press('\u0430', 'KeyF', alt); // a Cyrillic layout: the physical key
  press('\u0418', 'KeyB', shift);
  press('f', 'KeyF', { ctrlKey: true });
  press('l', 'KeyL', { ctrlKey: true });
  const named = ['browser.findInTabs', 'browser.readLater', 'browser.findInTabs', 'browser.readLater', 'browser.find', 'browser.focusAddress'];
  assert.deepEqual(posts, named.map((command) => ({ n: 'n1', b: [{ k: 'browserKey', command }] })));
  // AltGr+F as Windows and Linux report it, and Ctrl+Alt+F where it types another character (Hungarian [, Croatian [).
  press('[', 'KeyF', alt, true);
  press('[', 'KeyF', alt);
  press('\u0111', 'KeyF', alt);
  press('\u00f0', 'KeyF', {}, true);
  // Other chords, a held key, a letter that only sits where B does, and a key the page took.
  press('w', 'KeyW', { ctrlKey: true });
  press('L', 'KeyL', shift);
  press('F', 'KeyF', { ...alt, shiftKey: true });
  press('f', 'KeyF', { ...alt, metaKey: true });
  press('f', 'KeyF', { ...alt, repeat: true });
  press('b', 'KeyB', { ctrlKey: true });
  press('X', 'KeyB', shift);
  w.document.body.addEventListener('keydown', (e) => e.preventDefault());
  press('f', 'KeyF', alt);
  assert.equal(posts.length, named.length);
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
  // Moved onto one of the Browser's own chords, one press does one thing.
  w.dispatchEvent(new w.CustomEvent('keys-1', { detail: [chord('Mod+Alt+F', 'KeyF')] }));
  press('KeyF', { key: 'f' });
  assert.deepEqual(named(), [{ k: 'shellChord', key: 'Mod+Alt+F' }]);
  w.dispatchEvent(new w.CustomEvent('keys-1', { detail: [chord('Mod+Alt+U', 'KeyU')] }));
  w.document.body.addEventListener('keydown', (e) => e.preventDefault());
  press('KeyU');
  assert.deepEqual(named(), []);
  w.happyDOM.abort();
});
