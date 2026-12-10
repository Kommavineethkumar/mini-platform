// Unit tests for assets/automation/page-agent.js against a DOM shim (happy-dom).
//   node --test assets/automation/test/
// The real engines are covered by tools/automation-check.sh (WebKitGTK under Xvfb); this checks the shapes and
// the rules that do not depend on a layout engine: roles, names, refs, secrets, React-safe fill.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const SRC = fs.readFileSync(path.join(here, '..', 'page-agent.js'), 'utf8');
const root = path.join(here, '..', '..', '..');

function loadHappyDom() {
  for (const base of [root, path.join(root, 'apps', 'browser'), path.join(root, 'ui', 'shell')]) {
    try { return createRequire(path.join(base, 'package.json'))('happy-dom'); } catch { /* try the next */ }
  }
  throw new Error('happy-dom is not installed (pnpm install)');
}
const { Window } = loadHappyDom();

/** A fresh "document": a happy-dom window with the agent evaluated in it, like a host's isolated world. */
function page(html, url = 'https://shop.test/start') {
  const w = new Window({ url, width: 1024, height: 768 });
  w.document.write(html);
  w.eval(SRC);
  return { w, doc: w.document, raw: w.__miniAutomation, api: wrap(w.__miniAutomation), reload: () => { const n = new Window({ url, width: 1024, height: 768 }); n.document.write(html); n.eval(SRC); return wrap(n.__miniAutomation); } };
}
/** Hosts receive JSON text (or CDP by-value objects): go through JSON so objects are not tied to the shim's realm. */
function wrap(raw) {
  return Object.fromEntries(Object.entries(raw).map(([k, f]) => [k, typeof f === 'function' ? (...a) => JSON.parse(JSON.stringify(f(...a))) : f]));
}
const find = (snap, pred) => snap.nodes.find(pred);
const byName = (snap, role, name) => find(snap, (n) => n.role === role && n.name === name);

const FORM = `<!doctype html><html><head><title>Checkout</title></head><body>
  <header><nav aria-label="Main"><a href="/home">Home</a><a href="/cart">Cart (2)</a></nav></header>
  <main>
    <h1>Pay now</h1><h3>Details</h3>
    <p>Hello <strong>there</strong>, friend.</p>
    <form aria-label="Payment">
      <label for="em">Email address</label><input id="em" type="email" placeholder="you@example.com" required value="a@b.c">
      <label>Card <input name="card" type="text"></label>
      <input id="pw" type="password" value="hunter2" aria-label="Password">
      <textarea aria-label="Notes">line one</textarea>
      <select id="co" aria-label="Country"><option value="us">United States</option><option value="de" selected>Germany</option><option value="fr">France</option></select>
      <input type="checkbox" id="tos" checked><label for="tos">I agree</label>
      <input type="radio" name="r" id="r1" aria-label="Express"><input type="radio" name="r" id="r2" aria-label="Normal" checked>
      <button type="submit" id="go">Place <em>order</em></button>
      <button disabled>Wait</button>
      <input type="submit" value="Send">
      <div role="button" aria-label="Custom" tabindex="0" aria-expanded="false"></div>
    </form>
    <div hidden>secret hidden</div><div style="display:none"><a href="/x">gone</a></div><div aria-hidden="true"><button>aria gone</button></div>
    <img src="a.png" alt="Logo"><img src="b.png" alt="">
    <ul><li>One</li><li>Two</li></ul>
    <table><caption>Prices</caption><thead><tr><th>Item</th></tr></thead><tbody><tr><td>Tea</td></tr></tbody></table>
    <details><summary>More</summary><p>inside</p></details>
  </main></body></html>`;

test('snapshot has the contracted shape', () => {
  const { api } = page(FORM);
  const s = api.snapshot({});
  assert.equal(s.ok, true);
  assert.equal(s.url, 'https://shop.test/start');
  assert.equal(s.title, 'Checkout');
  assert.match(s.documentId, /^[a-z0-9]{5}$/);
  assert.equal(s.truncated, false);
  assert.deepEqual(s.frames[0], { frameId: 'f0', url: 'https://shop.test/start', origin: 'https://shop.test', crossOrigin: false });
  for (const n of s.nodes) {
    assert.match(n.ref, /^[a-z0-9]{5}-\d+$/);
    assert.equal(typeof n.role, 'string');
    assert.equal(typeof n.name, 'string');
    assert.ok(n.name.length <= 200);
    for (const k of Object.keys(n)) assert.ok(['ref', 'role', 'name', 'value', 'checked', 'selected', 'expanded', 'disabled', 'focused', 'required', 'level', 'href', 'placeholder', 'children', 'bounds', 'frame'].includes(k), `unexpected key ${k}`);
    if (n.children) for (const c of n.children) assert.ok(s.nodes.some((m) => m.ref === c), `child ${c} exists`);
  }
  // JSON-serialisable
  assert.deepEqual(JSON.parse(JSON.stringify(s)).nodes.length, s.nodes.length);
});

test('with bounds asked for, a run of text is placed where its element is; without, it carries none', () => {
  const { api } = page(FORM);
  const placed = api.snapshot({ bounds: true }).nodes.filter((n) => n.role === 'text');
  assert.ok(placed.length > 0);
  for (const n of placed) {
    assert.deepEqual(Object.keys(n.bounds).sort(), ['h', 'w', 'x', 'y']);
    for (const v of Object.values(n.bounds)) assert.equal(Number.isFinite(v), true);
  }
  assert.equal(api.snapshot({}).nodes.some((n) => n.role === 'text' && 'bounds' in n), false);
});

test('implicit roles, names and states', () => {
  const s = page(FORM).api.snapshot({});
  assert.equal(byName(s, 'navigation', 'Main')?.role, 'navigation');
  const home = byName(s, 'link', 'Home');
  assert.equal(home.href, 'https://shop.test/home');
  assert.equal(byName(s, 'link', 'Cart (2)').role, 'link');
  assert.deepEqual(find(s, (n) => n.role === 'heading' && n.name === 'Pay now').level, 1);
  assert.equal(find(s, (n) => n.role === 'heading' && n.name === 'Details').level, 3);
  const email = byName(s, 'textbox', 'Email address');
  assert.equal(email.value, 'a@b.c');
  assert.equal(email.required, true);
  assert.equal(email.placeholder, 'you@example.com');
  assert.ok(byName(s, 'textbox', 'Card'), 'wrapping label names the field');
  assert.equal(byName(s, 'textbox', 'Notes').value, 'line one');
  const country = byName(s, 'combobox', 'Country');
  assert.equal(country.value, 'Germany');
  assert.ok(s.nodes.filter((n) => n.role === 'option').length === 3);
  assert.equal(find(s, (n) => n.role === 'option' && n.name === 'Germany').selected, true);
  const tos = byName(s, 'checkbox', 'I agree');
  assert.equal(tos.checked, true);
  assert.equal(byName(s, 'radio', 'Normal').checked, true);
  assert.equal(byName(s, 'radio', 'Express').checked, false);
  assert.ok(byName(s, 'button', 'Place order'), 'name from content, nested em included');
  assert.equal(byName(s, 'button', 'Wait').disabled, true);
  assert.ok(byName(s, 'button', 'Send'), 'input[type=submit] value');
  const custom = byName(s, 'button', 'Custom');
  assert.equal(custom.expanded, false);
  assert.ok(byName(s, 'img', 'Logo'));
  assert.ok(!s.nodes.some((n) => n.role === 'img' && n.name === ''), 'alt="" images are decorative');
  assert.ok(find(s, (n) => n.role === 'listitem' && n.name === ''), 'list items are structure');
  assert.ok(find(s, (n) => n.role === 'text' && n.name === 'One'));
  assert.equal(byName(s, 'table', 'Prices').role, 'table');
  assert.ok(byName(s, 'columnheader', 'Item'));
  assert.ok(byName(s, 'cell', 'Tea'));
  assert.equal(byName(s, 'button', 'More').expanded, false, 'summary of a closed <details>');
  assert.ok(!s.nodes.some((n) => n.name === 'inside'), 'closed details content is not exposed');
  // paragraphs keep their text as a text node, links inside are separate
  const hello = find(s, (n) => n.role === 'text' && /^Hello/.test(n.name));
  assert.ok(hello, 'paragraph text');
});

test('hidden content is omitted unless asked for', () => {
  const { api } = page(FORM);
  const s = api.snapshot({});
  assert.ok(!s.nodes.some((n) => /gone|secret hidden/.test(n.name)));
  const all = api.snapshot({ includeHidden: true });
  assert.ok(all.nodes.some((n) => n.name === 'gone'));
  assert.ok(all.nodes.some((n) => n.name === 'aria gone'));
});

test('password values never leave the page', () => {
  const { api } = page(FORM);
  const s = api.snapshot({});
  const pw = byName(s, 'textbox', 'Password');
  assert.ok(pw, 'the field is listed');
  assert.equal('value' in pw, false);
  assert.ok(!JSON.stringify(s).includes('hunter2'));
  const filled = api.fill(pw.ref, 'p4ssw0rd', true);
  assert.equal(filled.ok, true);
  assert.equal(filled.value, undefined);
  assert.ok(!JSON.stringify(filled).includes('p4ssw0rd'));
  assert.ok(!JSON.stringify(api.snapshot({})).includes('p4ssw0rd'));
});

test('maxNodes truncates and reports it', () => {
  const items = Array.from({ length: 50 }, (_, i) => `<li>row ${i}</li>`).join('');
  const { api } = page(`<ul>${items}</ul>`);
  const s = api.snapshot({ maxNodes: 10 });
  assert.equal(s.nodes.length, 10);
  assert.equal(s.truncated, true);
  assert.equal(api.snapshot({}).truncated, false);
  assert.equal(api.snapshot({ maxNodes: 1e9 }).truncated, false);
});

test('names are trimmed to 200 characters', () => {
  const long = 'word '.repeat(100);
  const s = page(`<button>${long}</button>`).api.snapshot({});
  const b = find(s, (n) => n.role === 'button');
  assert.equal(b.name.length, 200);
});

test('refs are stable across snapshots and become stale when the document changes', () => {
  const p = page(FORM);
  const a = byName(p.api.snapshot({}), 'link', 'Home').ref;
  const b = byName(p.api.snapshot({}), 'link', 'Home').ref;
  assert.equal(a, b, 'the same element keeps its ref');
  assert.equal(p.api.resolve(a).role, 'link');
  // an element that left the DOM
  p.doc.querySelector('a[href="/home"]').remove();
  const gone = p.api.resolve(a);
  assert.deepEqual([gone.ok, gone.code], [false, 'stale_ref']);
  // a new document (navigation): every old ref is stale
  const ref = byName(p.api.snapshot({}), 'link', 'Cart (2)').ref;
  const next = p.reload();
  assert.equal(next.resolve(ref).code, 'stale_ref');
  assert.equal(next.rect(ref).code, 'stale_ref');
  assert.equal(next.fill(ref, 'x', true).code, 'stale_ref');
  assert.equal(next.scriptInput('click', { ref }).code, 'stale_ref');
  // unknown refs
  const tag = next.snapshot({}).documentId;
  assert.equal(next.resolve(`${tag}-99999`).code, 'not_found');
  assert.equal(next.resolve('nonsense').code, 'not_found');
  assert.equal(next.resolve(42).code, 'bad_args');
});

test('fill is React-safe: it uses the native setter and fires input and change', () => {
  const { api, doc, w } = page('<input id="a" aria-label="Name"><input id="b" aria-label="Other">');
  const el = doc.getElementById('a');
  // React installs an instance-level value property and compares on `input` against what it tracked.
  const desc = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value');
  let tracked = el.value;
  Object.defineProperty(el, 'value', { configurable: true, get() { return desc.get.call(this); }, set(v) { tracked = String(v); desc.set.call(this, v); } });
  const seen = [];
  el.addEventListener('input', (e) => seen.push({ type: 'input', changed: desc.get.call(el) !== tracked, trusted: !!e.isTrusted }));
  el.addEventListener('change', () => seen.push({ type: 'change' }));
  // sanity: assigning like a naive script is invisible to a React-style tracker
  el.value = 'naive';
  el.dispatchEvent(new w.Event('input', { bubbles: true }));
  assert.equal(seen[0].changed, false, 'the tracker would ignore a plain assignment');
  seen.length = 0;
  const ref = byName(api.snapshot({}), 'textbox', 'Name').ref;
  const r = api.fill(ref, 'Ada Lovelace', true);
  assert.equal(r.ok, true);
  assert.equal(el.value, 'Ada Lovelace');
  assert.deepEqual(seen.map((s) => s.type), ['input', 'change']);
  assert.equal(seen[0].changed, true, 'React would see a change');
  assert.equal(seen[0].trusted, false);
  // append mode keeps what is there
  api.fill(ref, '!', false);
  assert.equal(el.value, 'Ada Lovelace!');
  // fill on something that is not a field
  const btn = page('<button>x</button>');
  const bref = find(btn.api.snapshot({}), (n) => n.role === 'button').ref;
  assert.equal(btn.api.fill(bref, 'z', true).code, 'bad_args');
});

test('select, check and uncheck', () => {
  const { api, doc } = page(FORM);
  const s = api.snapshot({});
  const sel = byName(s, 'combobox', 'Country').ref;
  assert.equal(api.select(sel, ['France']).ok, true, 'by label');
  assert.equal(doc.getElementById('co').value, 'fr');
  assert.equal(api.select(sel, ['us']).ok, true, 'by value');
  assert.equal(doc.getElementById('co').value, 'us');
  const bad = api.select(sel, ['Narnia']);
  assert.deepEqual([bad.ok, bad.code], [false, 'bad_args']);
  assert.equal(api.select(byName(s, 'checkbox', 'I agree').ref, ['x']).code, 'unsupported');
  const changes = [];
  doc.getElementById('tos').addEventListener('change', () => changes.push('change'));
  const tos = byName(s, 'checkbox', 'I agree').ref;
  assert.equal(api.setChecked(tos, false).checked, false);
  assert.equal(doc.getElementById('tos').checked, false);
  assert.equal(api.setChecked(tos, false).checked, false, 'already unchecked: no toggle');
  assert.equal(api.setChecked(tos, true).checked, true);
  assert.deepEqual(changes, ['change', 'change']);
  assert.equal(api.setChecked(byName(s, 'radio', 'Normal').ref, false).code, 'bad_args');
  assert.equal(api.setChecked(byName(s, 'radio', 'Express').ref, true).checked, true);
});

test('script input: click, type, press Enter, hover, focus report trusted:false', () => {
  const { api, doc, w } = page(`<form id="f"><input id="q" aria-label="Search"><button id="b" type="button">Go</button></form><a id="l" href="#x">Link</a>`);
  const s = api.snapshot({});
  const q = byName(s, 'textbox', 'Search').ref;
  const log = [];
  doc.getElementById('b').addEventListener('click', (e) => log.push(["click", !!e.isTrusted, e.detail]));
  doc.getElementById('b').addEventListener('mouseover', () => log.push(['over']));
  const r = api.scriptInput('click', { ref: byName(s, 'button', 'Go').ref });
  assert.deepEqual(r, { ok: true, trusted: false });
  assert.deepEqual(log.find((l) => l[0] === 'click'), ['click', false, 1]);
  assert.ok(log.some((l) => l[0] === 'over'), 'a click is preceded by hover events');
  api.scriptInput('dblclick', { ref: byName(s, 'button', 'Go').ref });
  assert.ok(log.filter((l) => l[0] === 'click').length === 3);
  // type: key events per character and input events with the characters in the field
  const keys = [];
  const input = doc.getElementById('q');
  for (const t of ['keydown', 'keypress', 'keyup', 'input']) input.addEventListener(t, (e) => keys.push(`${t}:${e.key || e.data}`));
  assert.equal(api.scriptInput('type', { ref: q, text: 'hi' }).ok, true);
  assert.equal(input.value, 'hi');
  assert.deepEqual(keys.filter((k) => k.startsWith('keydown')), ['keydown:h', 'keydown:i']);
  assert.ok(keys.includes('input:h') && keys.includes('input:i'));
  assert.equal(api.scriptInput('type', { ref: q, text: 'yo', clear: true }).ok, true);
  assert.equal(input.value, 'yo', 'clear replaces');
  assert.equal(api.scriptInput('type', { text: '!' }).ok, true, 'without a ref it types into the focused element');
  assert.equal(input.value, 'yo!');
  // Enter submits the form through the page's own handler
  const submits = [];
  doc.getElementById('f').addEventListener('submit', (e) => { e.preventDefault(); submits.push('submit'); });
  assert.equal(api.scriptInput('press', { ref: q, key: 'Enter' }).ok, true);
  assert.deepEqual(submits, ['submit']);
  assert.equal(api.scriptInput('press', { ref: q, key: 'Control+a' }).ok, true);
  assert.equal(api.scriptInput('press', { ref: q, key: 'Backspace' }).ok, true);
  assert.equal(api.scriptInput('press', { key: 'Nope+Enter' }).code, 'bad_args');
  assert.equal(api.scriptInput('nope', {}).code, 'bad_args');
  assert.equal(api.scriptInput('click', {}).code, 'bad_args');
  assert.equal(api.scriptInput('type', { ref: q }).code, 'bad_args');
  assert.equal(api.scriptInput('hover', { ref: q }).trusted, false);
  assert.equal(api.scriptInput('focus', { ref: q }).ok, true);
  assert.equal(doc.activeElement, input);
  assert.equal(api.focus(q).focused, true);
  void w;
});

test('overlay draws in a closed shadow root and leaves no trace in the snapshot', () => {
  const { api, doc } = page(FORM);
  const s = api.snapshot({});
  const link = byName(s, 'link', 'Home').ref;
  assert.equal(api.overlay({ cursor: { x: 10, y: 20 }, highlight: link, label: 'Click Home', frame: 'agent' }).ok, true);
  const host = [...doc.documentElement.children].find((e) => e.getAttribute('aria-hidden') === 'true' && e.style.zIndex === '2147483647');
  assert.ok(host, 'overlay host exists');
  assert.equal(host.shadowRoot, null, 'closed shadow root: the page cannot reach the contents');
  assert.match(host.style.cssText, /pointer-events:\s*none/);
  assert.equal(api.snapshot({}).nodes.length, s.nodes.length, 'the overlay is not part of the snapshot');
  assert.equal(api.overlay({ highlight: 'bad' }).code, 'not_found');
  assert.equal(api.overlay({ clear: true }).ok, true);
  assert.ok(![...doc.documentElement.children].includes(host), 'clear removes it');
});

test('frames lists iframes; unreachable ones are cross-origin', () => {
  const { api } = page(`<main><iframe name="pay" title="Payment" src="https://pay.example/frame"></iframe><iframe srcdoc="<p>hi</p>" title="Same"></iframe></main>`);
  const f = api.frames();
  assert.equal(f.ok, true);
  assert.equal(f.frames[0].frameId, 'f0');
  const pay = f.frames.find((x) => x.name === 'pay');
  assert.ok(pay, 'the named frame is listed');
  assert.equal(pay.crossOrigin, true);
  assert.equal(pay.origin, 'https://pay.example');
  assert.equal(pay.url, 'https://pay.example/frame');
  assert.equal(pay.parentId, 'f0');
  const snap = api.snapshot({});
  const node = snap.nodes.find((n) => n.role === 'iframe' && n.name === 'Payment');
  assert.ok(node && node.frame === pay.frameId, 'the iframe node points at its frame');
  assert.equal(api.snapshot({ frameId: pay.frameId }).code, 'unsupported');
  assert.equal(api.snapshot({ frameId: 'f99' }).code, 'not_found');
});

test('the agent installs once and exposes only the documented API', () => {
  const p0 = page('<p>x</p>'); const { w, api } = p0;
  assert.deepEqual(Object.keys(p0.raw).sort(), ['anchor', 'focus', 'marks', 'fill', 'frames', 'metrics', 'overlay', 'resolve', 'rect', 'scriptInput', 'scrollIntoView', 'select', 'setChecked', 'snapshot', 'stored', 'version', 'watch'].sort());
  const before = api.snapshot({}).documentId;
  w.eval(SRC); // prefixing it to every call must be harmless
  assert.equal(w.__miniAutomation.snapshot({}).documentId, before);
  assert.equal(api.snapshot({}).documentId, before);
  assert.equal(Object.getOwnPropertyDescriptor(w, '__miniAutomation').enumerable, false, 'not enumerable on the global');
  assert.equal(api.metrics().ok, true);
});

test('watch: one coalesced notice per 50 ms while armed, nothing once disarmed', async () => {
  const { w, api, doc } = page('<main><p id="t">a</p></main>');
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  let n = 0;
  w.addEventListener('mini-dom-x', () => { n++; });
  assert.deepEqual(api.watch(0), { ok: true, armed: false }, 'disarming an idle page is harmless');
  assert.equal(api.watch(5000, '').code, 'bad_args');
  assert.equal(api.watch('5000', 'mini-dom-x').code, 'bad_args');
  assert.deepEqual(api.watch(5000, 'mini-dom-x'), { ok: true, armed: true });
  const p = doc.getElementById('t');
  p.textContent = 'b';
  await sleep(5);
  assert.equal(n, 1, 'the first change of a quiet stretch is announced at once');
  for (let i = 0; i < 10; i++) { p.textContent = String(i); await sleep(1); }
  assert.equal(n, 1, 'changes inside the gap are held');
  await sleep(80);
  assert.equal(n, 2, 'and coalesced into one trailing notice');
  p.setAttribute('data-x', '1');
  await sleep(80);
  assert.equal(n, 2, 'attributes outside the filter are not changes');
  api.overlay({ cursor: { x: 1, y: 1 } });
  await sleep(80);
  assert.equal(n, 2, "the agent's own overlay is not a change");
  assert.deepEqual(api.watch(0), { ok: true, armed: false });
  p.textContent = 'gone';
  await sleep(80);
  assert.equal(n, 2, 'disarmed: the observer is removed');
  api.watch(30, 'mini-dom-x');
  await sleep(60);
  p.textContent = 'late';
  await sleep(80);
  assert.equal(n, 2, 'the lease disarms by itself');
  w.happyDOM.abort();
});

// Visible hands (CONTRACT § 3.1.1 `overlay` `trail`, `grab`, `hint`): the parts the person sees and presses on native pages.
function handsPage(html = FORM) {
  const w = new Window({ url: 'https://shop.test/start', width: 1024, height: 768 });
  w.document.write(html);
  // The overlay's shadow root is closed: keep a handle on it here, as only a test may.
  const roots = [];
  const attach = w.Element.prototype.attachShadow;
  w.Element.prototype.attachShadow = function (init) { const r = attach.call(this, init); roots.push(r); return r; };
  w.eval(SRC);
  return { w, doc: w.document, api: wrap(w.__miniAutomation), shadow: () => roots.at(-1) };
}

test('overlay host covers the viewport without clipping its layer, and still takes no presses', () => {
  const { api, doc } = handsPage();
  api.overlay({ cursor: { x: 10, y: 20 }, frame: 'agent' });
  const host = [...doc.documentElement.children].find((e) => e.style.zIndex === '2147483647');
  assert.match(host.style.cssText, /pointer-events:\s*none/);
  assert.doesNotMatch(host.style.cssText, /contain:\s*strict|paint/, 'no paint containment: it would clip the fixed layer to the host');
  assert.match(host.style.cssText, /bottom:\s*0/);
});

test('overlay draws up to three fading trail marks, and clears them', () => {
  const { api, shadow } = handsPage();
  assert.equal(api.overlay({ cursor: { x: 300, y: 300 }, trail: [{ x: 10, y: 10, box: { x: 5, y: 6, w: 40, h: 20 } }, { x: 50, y: 50 }, { x: 90, y: 90 }, { x: 130, y: 130 }] }).ok, true);
  const marks = () => [...shadow().querySelectorAll('.tr')];
  assert.equal(marks().length, 3, 'the newest three');
  assert.deepEqual(marks().map((m) => m.style.opacity), ['0.55', '0.35', '0.18'], 'each fainter than the one before');
  assert.equal(marks()[0].style.left, '1px', 'a mark with a box outlines the box');
  assert.equal(marks()[1].className, 'tr dot', 'a mark without a box is a dot');
  api.overlay({ trail: [] });
  assert.equal(marks().length, 0);
  api.overlay({ trail: [{ x: 1, y: 1 }] });
  api.overlay({ trail: null });
  assert.equal(marks().length, 0, 'null clears too');
});

test('the press target sits on the cursor body, needs the host event, and steps aside while the agent acts', async () => {
  const { api, w, shadow } = handsPage();
  assert.equal(api.overlay({ cursor: { x: 100, y: 100 }, grab: true }).code, 'bad_args', 'a press target needs the event to send');
  assert.equal(api.overlay({ cursor: { x: 100, y: 100 }, grab: true, grabEvent: 'mini-grab-x' }).ok, true);
  const gb = () => shadow().querySelector('.gb');
  assert.equal(gb().style.display, 'block');
  assert.equal(gb().style.left, '104px', 'down and right of the tip, never on it');
  assert.equal(gb().style.top, '105px');
  assert.equal(gb().tabIndex, -1, 'no tab stop inside the page');
  let grabbed = 0;
  w.addEventListener('mini-grab-x', () => { grabbed++; });
  gb().dispatchEvent(new w.PointerEvent('pointerdown', { bubbles: true, composed: true }));
  assert.equal(grabbed, 0, 'a press the page made up (untrusted) sends nothing');
  const s = api.snapshot({});
  api.rect(byName(s, 'link', 'Home').ref);
  assert.equal(gb().style.display, 'none', 'the agent measured: the target steps aside');
  api.overlay({ grab: false });
  assert.equal(gb().style.display, 'none');
  api.overlay({ cursor: null, grab: true, grabEvent: 'mini-grab-x' });
  assert.equal(gb().style.display, 'none', 'no cursor, nothing to press');
  w.happyDOM.abort();
});

test('the press target comes back once the agent goes quiet', async () => {
  const { api, shadow, w } = handsPage();
  api.overlay({ cursor: { x: 100, y: 100 }, grab: true, grabEvent: 'mini-grab-x' });
  api.scriptInput('hover', { point: { x: 500, y: 500 } });
  assert.equal(shadow().querySelector('.gb').style.display, 'none');
  await new Promise((r) => setTimeout(r, 1600));
  assert.equal(shadow().querySelector('.gb').style.display, 'block');
  w.happyDOM.abort();
});

test('the hint sits by the cursor, short and on one line, and clears', () => {
  const { api, shadow } = handsPage();
  api.overlay({ cursor: { x: 100, y: 100 }, hint: 'Paused.\n   Resume or take over' });
  const hn = shadow().querySelector('.hn');
  assert.equal(hn.textContent, 'Paused. Resume or take over');
  assert.equal(hn.style.display, 'block');
  assert.equal(hn.style.left, '118px');
  api.overlay({ hint: 'x'.repeat(200) });
  assert.equal(hn.textContent.length, 80);
  api.overlay({ hint: null });
  assert.equal(hn.style.display, 'none');
});

// X-ray (CONTRACT § 3.1.1 `overlay` `xray`): outlines on the page itself for what loads from other sites.
test('xray outlines visible things that load from other origins, labelled with their host, and clears', async () => {
  const html = `<!doctype html><body>
    <img id="own" src="/logo.png"><img id="cdn" src="https://www.cdn.example/pic.png"><iframe id="ad" src="https://ads.tracker.test/slot"></iframe>
    <img id="inline" src="data:image/png;base64,AAAA"><img id="pixel" src="https://pixel.tracker.test/p.gif"><img id="below" src="https://far.example/x.png">
    <video id="vid" src="https://media.example/clip.mp4"></video></body>`;
  const { api, doc, shadow, w } = handsPage(html);
  const at = (id, x, y, wd, h) => { doc.getElementById(id).getBoundingClientRect = () => ({ left: x, top: y, right: x + wd, bottom: y + h, width: wd, height: h, x, y }); };
  at('own', 0, 0, 100, 100); at('cdn', 0, 120, 200, 80); at('ad', 300, 10, 300, 250); at('inline', 0, 300, 50, 50);
  at('pixel', 10, 400, 1, 1); at('below', 0, 2000, 200, 200); at('vid', 600, 300, 320, 180);
  assert.equal(api.overlay({ xray: true }).ok, true);
  const boxes = () => [...shadow().querySelectorAll('.xr')];
  assert.deepEqual(boxes().map((b) => b.textContent), ['cdn.example', 'ads.tracker.test', 'media.example'], 'other origins only, visible, not tiny, in document order');
  assert.equal(boxes()[0].style.top, '120px');
  assert.equal(boxes()[1].querySelector('.xl').className, 'xl low', 'a label near the top edge drops below the box');
  // Scrolling moves the outlines with the page.
  at('cdn', 0, 20, 200, 80);
  w.dispatchEvent(new w.Event('scroll'));
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(boxes()[0].style.top, '20px');
  api.overlay({ xray: false });
  assert.equal(boxes().length, 0);
  api.overlay({ xray: true });
  api.overlay({ clear: true });
  assert.equal(doc.documentElement.querySelector('[aria-hidden="true"][style*="2147483647"]'), null, 'clear takes the whole layer away');
  w.happyDOM.abort();
});

test('xray reaches into open shadow roots, in document order', () => {
  const html = `<!doctype html><body><img id="a" src="https://one.example/a.png"><div id="host"></div><img id="c" src="https://three.example/c.png"></body>`;
  const { api, doc, shadow, w } = handsPage(html);
  const sr = doc.getElementById('host').attachShadow({ mode: 'open' });
  sr.innerHTML = '<span><img id="b" src="https://two.example/b.png"></span>';
  const at = (el, x, y) => { el.getBoundingClientRect = () => ({ left: x, top: y, right: x + 100, bottom: y + 60, width: 100, height: 60, x, y }); };
  at(doc.getElementById('a'), 0, 100); at(sr.getElementById('b'), 0, 200); at(doc.getElementById('c'), 0, 300);
  api.overlay({ xray: true });
  assert.deepEqual([...shadow().querySelectorAll('.xr')].map((b) => b.textContent), ['one.example', 'two.example', 'three.example']);
  assert.equal(shadow().querySelectorAll('.xr')[1].style.top, '200px');
  w.happyDOM.abort();
});

// Gathered highlights on the live page (CONTRACT § 3.1.1 `marks`): found as text, drawn in a closed layer of their own.
test('marks finds passages with whitespace and case set aside, in shadow roots too, and draws only in its own layer', () => {
  const html = `<!doctype html><body><h1>Queues</h1><p id="p">A ring  buffer keeps the <em>newest</em> items
    and drops the oldest.</p><div id="host"></div></body>`;
  const { api, doc, w } = handsPage(html);
  const sr = doc.getElementById('host').attachShadow({ mode: 'open' });
  sr.innerHTML = '<p>Back pressure slows the writer.</p>';
  const before = doc.body.innerHTML;
  const long = `${'x'.repeat(10)} `;
  const r = api.marks({ set: [
    { key: 'a', text: 'a RING buffer keeps the newest items and drops', color: 'blue' },
    { key: 'b', text: 'back pressure slows', color: 'pink' },
    { key: 'c', text: 'not on this page at all', color: 'green' },
    { key: 'd', text: long, color: 'nope' },
  ] });
  assert.equal(r.ok, true);
  assert.deepEqual(r.found, [true, true, false, false]);
  assert.equal(doc.body.innerHTML, before, 'the page body is not touched');
  const hosts = [...doc.documentElement.children].filter((e) => e.getAttribute('aria-hidden') === 'true' && /2147483646/.test(e.getAttribute('style') || ''));
  assert.equal(hosts.length, 1, 'one host of its own');
  assert.equal(hosts[0].shadowRoot, null, 'its shadow root is closed');
  assert.deepEqual(api.marks({ focus: 'a' }), { ok: true, found: true });
  assert.deepEqual(api.marks({ focus: 'c' }), { ok: true, found: false });
  // A new set replaces the old one; clear takes the layer away.
  api.marks({ set: [{ key: 'z', text: 'Queues' }] });
  assert.equal([...doc.documentElement.children].filter((e) => /2147483646/.test(e.getAttribute('style') || '')).length, 1);
  assert.deepEqual(api.marks({ clear: true }), { ok: true });
  assert.equal([...doc.documentElement.children].filter((e) => /2147483646/.test(e.getAttribute('style') || '')).length, 0);
  assert.equal(api.marks({ set: 'x' }).ok, false);
  assert.equal(api.marks({ set: [{ key: 'q' }] }).ok, false);
  assert.deepEqual(api.marks({ set: [] }), { ok: true, found: [] });
  w.happyDOM.abort();
});

test('marks finds a long passage by its first and last words when the middle changed', () => {
  const mid = 'word '.repeat(30);
  const html = `<!doctype html><body><p>The opening words of this long passage go here ${mid} and then the closing words are these ones.</p></body>`;
  const { api, w } = handsPage(html);
  const sent = `The opening words of this long passage go here ${"other ".repeat(30)} and then the closing words are these ones.`;
  assert.deepEqual(api.marks({ set: [{ key: 'l', text: sent }] }).found, [true]);
  api.marks({ clear: true });
  w.happyDOM.abort();
});

test('xray hold: armed, holding Option (Alt) alone shows the outlines until let go; arming alone adds nothing', async () => {
  const html = `<!doctype html><body><img id="cdn" src="https://cdn.example/pic.png"><input id="f"></body>`;
  const { api, doc, shadow, w } = handsPage(html);
  doc.getElementById('cdn').getBoundingClientRect = () => ({ left: 10, top: 50, right: 210, bottom: 150, width: 200, height: 100, x: 10, y: 50 });
  const layer = () => [...doc.documentElement.children].find((e) => e.style.zIndex === '2147483647');
  // The page's own (untrusted) key events stand in for the person's here: the agent ignores untrusted keys, so let
  // these through for the test only.
  const key = (type, key, extra = {}) => { const e = new w.KeyboardEvent(type, { key, bubbles: true, ...extra }); Object.defineProperty(e, 'isTrusted', { value: true }); w.dispatchEvent(e); };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  assert.equal(api.overlay({ xrayHold: true }).ok, true);
  assert.equal(layer(), undefined, 'arming draws nothing and adds nothing to the page');
  key('keydown', 'Alt'); await wait(100); key('keyup', 'Alt'); await wait(400);
  assert.equal(layer(), undefined, 'a quick tap shows nothing');
  key('keydown', 'Alt'); await wait(420);
  const boxes = () => [...(shadow()?.querySelectorAll('.xr') ?? [])];
  assert.deepEqual(boxes().map((b) => b.textContent), ['cdn.example'], 'held: the outlines show');
  key('keyup', 'Alt');
  assert.equal(boxes().length, 0, 'let go: they go');
  key('keydown', 'Alt'); await wait(420); key('keydown', 'c', { altKey: true });
  assert.equal(boxes().length, 0, 'another key (a shortcut) ends it');
  key('keyup', 'Alt');
  api.overlay({ clear: true });
  key('keydown', 'Alt'); await wait(420);
  assert.equal(boxes().length, 1, 'clear leaves the hold armed');
  key('keyup', 'Alt');
  api.overlay({ xrayHold: false });
  key('keydown', 'Alt'); await wait(420);
  assert.equal(boxes().length, 0, 'disarmed: holding shows nothing');
  key('keyup', 'Alt');
  // A key-up that never arrives (focus lost, page hidden) must not leave the outlines on.
  api.overlay({ xrayHold: true });
  key('keydown', 'Alt'); await wait(420);
  assert.equal(boxes().length, 1);
  doc.dispatchEvent(new w.Event('blur'));
  assert.equal(boxes().length, 0, 'losing focus ends it');
  key('keydown', 'Alt'); await wait(420);
  assert.equal(boxes().length, 1);
  Object.defineProperty(doc, 'visibilityState', { value: 'hidden', configurable: true });
  doc.dispatchEvent(new w.Event('visibilitychange'));
  assert.equal(boxes().length, 0, 'hiding the page ends it');
  w.happyDOM.abort();
});

test('anchor: armed, names the control the person just pressed, or the one frame from the asking origin', async () => {
  const html = `<!doctype html><body><button id="join"><span id="inner">Join with camera</span></button><input id="pw" type="password" value="hunter2" aria-label="Password">
    <iframe id="v" src="https://video.example/embed"></iframe><iframe id="a" src="https://ads.example/1"></iframe><iframe id="b" src="https://ads.example/2"></iframe></body>`;
  const { w, doc, api } = page(html);
  const at = (id, left, top) => { doc.getElementById(id).getBoundingClientRect = () => ({ left, top, right: left + 120, bottom: top + 30, width: 120, height: 30, x: left, y: top }); };
  at('join', 10, 20); at('pw', 10, 60); at('v', 10, 100); at('a', 200, 100); at('b', 400, 100);
  // Untrusted events stand in for the person's; the agent ignores untrusted presses, so let these through for the test only.
  const press = (id) => { const e = new w.PointerEvent('pointerdown', { bubbles: true, composed: true }); Object.defineProperty(e, 'isTrusted', { value: true }); doc.getElementById(id).dispatchEvent(e); };
  const ask = (a) => api.anchor({ origin: 'https://shop.test', pressedWithin: 1500, ...a });
  press('inner');
  assert.equal(ask().kind, 'none', 'unarmed: a press before arming is not remembered');
  assert.equal(ask().armed, false);
  assert.deepEqual(api.anchor({ arm: true }), { ok: true, armed: true });
  const fake = new w.PointerEvent('pointerdown', { bubbles: true }); doc.getElementById('join').dispatchEvent(fake);
  assert.equal(ask().kind, 'none', 'the page cannot fake a press');
  press('inner');
  const r = ask({ draw: true, key: 'req-1' });
  assert.equal(r.kind, 'element');
  assert.equal(r.name, 'Join with camera', 'the control around what was pressed, by its accessible name');
  assert.deepEqual(r.box, { x: 10, y: 20, w: 120, h: 30 });
  assert.equal(ask({ pressedWithin: 0 }).kind, 'none', 'a request that is not fresh names no control');
  const rings = () => [...doc.documentElement.children].filter((e) => e.style.zIndex === '2147483647');
  assert.equal(rings().length, 1, 'outlined in its own layer');
  assert.equal(api.anchor({ clear: true, key: 'other' }).cleared, 0, 'another key leaves it');
  assert.equal(api.anchor({ clear: true, key: 'req-1' }).cleared, 1);
  assert.equal(rings().length, 0);
  press('pw');
  const p = ask();
  assert.equal(p.name, 'Password', 'a password field by its label, never its value');
  assert.ok(!JSON.stringify(p).includes('hunter2'));
  assert.equal(ask({ origin: 'https://video.example' }).kind, 'frame', 'another origin: its one visible frame');
  assert.equal(ask({ origin: 'https://video.example' }).name, '');
  assert.equal(ask({ origin: 'https://ads.example' }).kind, 'none', 'two frames from one origin: no guess');
  assert.equal(ask({ origin: 'file:///etc' }).kind, 'none');
  assert.equal(api.anchor({}).code, 'bad_args');
  api.anchor({ arm: false });
  assert.equal(ask().kind, 'none', 'disarmed forgets the press');
  w.happyDOM.abort();
});

test('anchor: the outline is renewed while its request waits, and a yes turns it into a small mark that stays until cleared', async () => {
  const html = `<!doctype html><body><button id="join">Join with camera</button><iframe id="v" src="https://video.example/embed"></iframe></body>`;
  const { w, doc, api } = page(html);
  const at = (id, left, top) => { doc.getElementById(id).getBoundingClientRect = () => ({ left, top, right: left + 120, bottom: top + 30, width: 120, height: 30, x: left, y: top }); };
  at('join', 10, 20); at('v', 10, 100);
  const press = (id) => { const e = new w.PointerEvent('pointerdown', { bubbles: true, composed: true }); Object.defineProperty(e, 'isTrusted', { value: true }); doc.getElementById(id).dispatchEvent(e); };
  const layers = () => [...doc.documentElement.children].filter((e) => e.style.zIndex === '2147483647');
  api.anchor({ arm: true });
  press('join');
  assert.equal(api.anchor({ origin: 'https://shop.test', pressedWithin: 1500, draw: true, key: 'r1' }).kind, 'element');
  // Long after the press, the same key renews the outline and answers where it is, without looking for anything new.
  const realNow = Date.now;
  Date.now = () => realNow() + 60000;
  try {
    const r = api.anchor({ origin: 'https://shop.test', pressedWithin: 0, draw: true, key: 'r1' });
    assert.equal(r.kind, 'element');
    assert.equal(r.renewed, true);
    assert.equal(r.name, 'Join with camera');
    Date.now = () => realNow() + 120000;
    assert.equal(api.anchor({ origin: 'https://shop.test', pressedWithin: 0, draw: true, key: 'r1' }).renewed, true, 'renewed again: 65 s from the last renewal');
  } finally { Date.now = realNow; }
  assert.equal(api.anchor({ origin: 'https://shop.test', pressedWithin: 0, draw: true, key: 'other' }).kind, 'none', 'another key renews nothing');
  assert.equal(layers().length, 1);
  // A yes: the outline becomes the mark, one glyph per permission.
  const m = api.anchor({ origin: 'https://shop.test', pressedWithin: 0, draw: true, key: 'mark:camera+microphone:r1' });
  assert.equal(m.marked, true);
  assert.equal(m.kind, 'element');
  assert.equal(layers().length, 1, 'the outline went; the mark is its own layer');
  assert.equal(layers()[0].getAttribute('aria-hidden'), 'true');
  assert.equal(layers()[0].style.pointerEvents, 'none');
  assert.equal(api.anchor({ origin: 'https://shop.test', draw: true, key: 'mark:camera:r1' }).kind, 'none', 'no outline left to mark');
  // A new outline for the next request leaves the mark.
  press('join');
  api.anchor({ origin: 'https://shop.test', pressedWithin: 1500, draw: true, key: 'r2' });
  assert.equal(layers().length, 2);
  assert.equal(api.anchor({ clear: true, key: 'r2' }).cleared, 1);
  assert.equal(layers().length, 1, 'clearing an outline leaves the mark');
  assert.equal(api.anchor({ clear: true, key: 'mark:r1' }).cleared, 1);
  assert.equal(layers().length, 0);
  // A frame is outlined but never marked; a clear with no key takes everything down.
  api.anchor({ origin: 'https://video.example', draw: true, key: 'r3' });
  assert.equal(api.anchor({ origin: 'https://video.example', draw: true, key: 'mark:camera:r3' }).kind, 'none');
  press('join');
  api.anchor({ origin: 'https://shop.test', pressedWithin: 1500, draw: true, key: 'r4' });
  api.anchor({ origin: 'https://shop.test', draw: true, key: 'mark:geolocation:r4' });
  assert.equal(layers().length, 1);
  assert.equal(api.anchor({ clear: true }).cleared, 1);
  assert.equal(layers().length, 0);
  w.happyDOM.abort();
});

test('anchor: an outline whose key starts with hold: holds the page around what asked while its request waits', async () => {
  const html = `<!doctype html><body><button id="join">Join with camera</button><a id="other" href="#x">Other</a></body>`;
  const { w, doc, api } = page(html);
  // The layer's shadow root is closed; keep the roots it makes so the test can look inside (the page can't).
  const roots = [];
  const own = w.HTMLElement.prototype.attachShadow;
  w.HTMLElement.prototype.attachShadow = function (init) { const r = own.call(this, init); roots.push(r); return r; };
  doc.getElementById('join').getBoundingClientRect = () => ({ left: 10, top: 20, right: 130, bottom: 50, width: 120, height: 30, x: 10, y: 20 });
  const press = (el) => { const e = new w.PointerEvent('pointerdown', { bubbles: true, composed: true, cancelable: true }); Object.defineProperty(e, 'isTrusted', { value: true }); el.dispatchEvent(e); return e; };
  const layers = () => [...doc.documentElement.children].filter((e) => e.style.zIndex === '2147483647');
  api.anchor({ arm: true });
  // No prefix: the outline and its veil only, as before.
  press(doc.getElementById('join'));
  api.anchor({ origin: 'https://shop.test', pressedWithin: 1500, draw: true, key: 'r0' });
  assert.equal(roots.at(-1).querySelectorAll('[data-hold]').length, 0);
  api.anchor({ clear: true, key: 'r0' });
  press(doc.getElementById('join'));
  assert.equal(api.anchor({ origin: 'https://shop.test', pressedWithin: 1500, draw: true, key: 'hold:r1' }).kind, 'element');
  const panes = [...roots.at(-1).querySelectorAll('[data-hold]')];
  assert.equal(panes.length, 4, 'four panes around what asked');
  for (const p of panes) assert.equal(p.style.pointerEvents, 'auto');
  assert.deepEqual(panes.map((p) => [p.style.left, p.style.top, p.style.width, p.style.height]),
    [['0px', '0px', '1024px', '16px'], ['0px', '54px', '1024px', '714px'], ['0px', '16px', '6px', '38px'], ['134px', '16px', '890px', '38px']]);
  // A press on the held page goes no further, and is not remembered as the control the person used.
  const seen = [];
  doc.addEventListener('click', () => seen.push('click'));
  doc.addEventListener('pointerdown', () => seen.push('pointerdown'));
  const down = press(panes[0]);
  const click = new w.MouseEvent('click', { bubbles: true, composed: true, cancelable: true });
  panes[0].dispatchEvent(click);
  assert.deepEqual(seen, []);
  assert.equal(down.defaultPrevented, true);
  assert.equal(click.defaultPrevented, true);
  assert.equal(api.anchor({ origin: 'https://shop.test', pressedWithin: 1500 }).name, 'Join with camera', 'the held press named nothing new');
  // The wheel goes through, so the page still scrolls.
  let wheeled = false;
  doc.addEventListener('wheel', () => { wheeled = true; });
  panes[0].dispatchEvent(new w.WheelEvent('wheel', { bubbles: true, composed: true, cancelable: true }));
  assert.equal(wheeled, true);
  // Renewed under the same key, cleared under it, and a yes turns it into a mark that holds nothing.
  assert.equal(api.anchor({ origin: 'https://shop.test', pressedWithin: 0, draw: true, key: 'hold:r1' }).renewed, true);
  const m = api.anchor({ origin: 'https://shop.test', pressedWithin: 0, draw: true, key: 'mark:camera:hold:r1' });
  assert.equal(m.marked, true);
  assert.equal(layers().length, 1, 'the outline and its panes went with it');
  assert.equal(layers()[0].style.pointerEvents, 'none');
  assert.equal(roots.at(-1).querySelectorAll('[data-hold]').length, 0);
  seen.length = 0;
  doc.getElementById('other').dispatchEvent(new w.MouseEvent('click', { bubbles: true, composed: true }));
  assert.deepEqual(seen, ['click'], 'the page takes clicks again');
  assert.equal(api.anchor({ clear: true, key: 'mark:hold:r1' }).cleared, 1);
  press(doc.getElementById('join'));
  api.anchor({ origin: 'https://shop.test', pressedWithin: 1500, draw: true, key: 'hold:r2' });
  assert.equal(api.anchor({ clear: true, key: 'hold:r2' }).cleared, 1);
  assert.equal(layers().length, 0);
  w.happyDOM.abort();
});

test('anchor: a held outline holds the person\'s keys too, except on what asked, and lets Tab and shortcuts through', async () => {
  const html = `<!doctype html><body><input id="f" type="text"><button id="join">Join with camera</button></body>`;
  const { w, doc, api } = page(html);
  doc.getElementById('join').getBoundingClientRect = () => ({ left: 10, top: 20, right: 130, bottom: 50, width: 120, height: 30, x: 10, y: 20 });
  const press = (el) => { const e = new w.PointerEvent('pointerdown', { bubbles: true, composed: true, cancelable: true }); Object.defineProperty(e, 'isTrusted', { value: true }); el.dispatchEvent(e); };
  const key = (el, k, mods = {}, trusted = true) => { const e = new w.KeyboardEvent('keydown', { key: k, bubbles: true, composed: true, cancelable: true, ...mods }); if (trusted) Object.defineProperty(e, 'isTrusted', { value: true }); el.dispatchEvent(e); return e; };
  const seen = [];
  doc.addEventListener('keydown', (e) => seen.push(e.key));
  doc.addEventListener('paste', () => seen.push('paste'));
  const f = doc.getElementById('f');
  const join = doc.getElementById('join');
  api.anchor({ arm: true });
  // Not held without the prefix.
  press(join);
  api.anchor({ origin: 'https://shop.test', pressedWithin: 1500, draw: true, key: 'r0' });
  key(f, 'a');
  assert.deepEqual(seen, ['a']);
  api.anchor({ clear: true, key: 'r0' });
  seen.length = 0;
  press(join);
  api.anchor({ origin: 'https://shop.test', pressedWithin: 1500, draw: true, key: 'hold:r1' });
  const held = key(f, 'b');
  assert.equal(held.defaultPrevented, true);
  const paste = new w.Event('paste', { bubbles: true, composed: true, cancelable: true }); Object.defineProperty(paste, 'isTrusted', { value: true }); f.dispatchEvent(paste);
  key(f, 'Enter', { ctrlKey: true });
  assert.deepEqual(seen, [], 'typing, paste and a send shortcut in the page wait');
  key(f, 'Tab'); key(f, 'w', { metaKey: true }); key(f, 'Shift', { shiftKey: true }); key(f, 'c', {}, false);
  assert.deepEqual(seen, ['Tab', 'w', 'Shift', 'c'], 'Tab, a shortcut, a modifier alone and the page\'s own events go through');
  seen.length = 0;
  key(join, 'Enter');
  assert.deepEqual(seen, ['Enter'], 'what asked still takes Enter');
  // A held Enter elsewhere is never remembered as the control the person used.
  key(f, 'Enter');
  assert.equal(api.anchor({ origin: 'https://shop.test', pressedWithin: 1500 }).name, 'Join with camera');
  // The keys go with the outline.
  seen.length = 0;
  api.anchor({ origin: 'https://shop.test', pressedWithin: 0, draw: true, key: 'mark:camera:hold:r1' });
  key(f, 'd');
  assert.deepEqual(seen, ['d'], 'after a yes the page takes keys again');
  press(join);
  api.anchor({ origin: 'https://shop.test', pressedWithin: 1500, draw: true, key: 'hold:r2' });
  api.anchor({ clear: true, key: 'hold:r2' });
  key(f, 'e');
  assert.deepEqual(seen, ['d', 'e'], 'cleared: the page takes keys again');
  w.happyDOM.abort();
});

test('stored counts local and session storage keys and their size, never what they hold', () => {
  const { w, api } = page('<p>Hi</p>');
  w.localStorage.setItem('uid', 'abc123');
  w.localStorage.setItem('seen', '1');
  w.sessionStorage.setItem('cart', 'x');
  const r = api.stored();
  assert.deepEqual(r, { ok: true, local: { keys: 2, bytes: (3 + 6 + 4 + 1) * 2 }, session: { keys: 1, bytes: (4 + 1) * 2 } });
  assert.ok(!JSON.stringify(r).includes('abc123') && !JSON.stringify(r).includes('uid'));
  const empty = page('<p>Hi</p>', 'https://empty.test/').api.stored();
  assert.deepEqual(empty.local, { keys: 0, bytes: 0 });
});
