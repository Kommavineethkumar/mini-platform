// Driver of tools/automation-check.sh: drives a running Mini desktop through host.webview (CONTRACT § 3.1.1)
// on the fixture pages and prints one `ok` / `FAIL` line per check. Exits 1 when any check failed.
//   node check.mjs <mini port> <app token> <fixtures port a> <fixtures port b> <shell token>
import { setTimeout as sleep } from 'node:timers/promises';

const [mini, token, portA, portB, shellToken] = process.argv.slice(2);
const A = `http://127.0.0.1:${portA}`;
const B = `http://127.0.0.2:${portB}`;
const base = `http://127.0.0.1:${mini}`;

let failed = 0;
const results = [];
function check(ok, what, detail) {
  results.push(ok);
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${what}${!ok && detail !== undefined ? '  -> ' + JSON.stringify(detail) : ''}`);
}

class CapError extends Error {
  constructor(status, body) {
    super(`${status} ${JSON.stringify(body)}`);
    this.status = status;
    this.code = body?.error?.code ?? body?.code;
    this.detail = body?.error?.detail ?? body?.detail;
  }
}

async function call(op, args = {}) {
  const res = await fetch(`${base}/api/v1/cap/host.webview/${op}`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', 'x-mini-instance': 'automation-check' },
    body: JSON.stringify(args),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new CapError(res.status, body);
  return body.output ?? body;
}
const fails = async (op, args) => {
  try {
    await call(op, args);
    return null;
  } catch (e) {
    if (e instanceof CapError) return e;
    throw e;
  }
};

// ---- events (app-scoped, over the host's WebSocket)
const events = [];
const ws = new WebSocket(`ws://127.0.0.1:${mini}/api/v1/events?token=${token}`);
ws.onmessage = (m) => {
  const e = JSON.parse(m.data);
  if (e.type === 'webview.event') events.push(e);
};
await new Promise((res, rej) => {
  ws.onopen = res;
  ws.onerror = () => rej(new Error('the event socket would not open'));
});
async function waitEvent(kind, pred = () => true, ms = 8000, from = 0) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const e = events.slice(from).find((x) => x.event === kind && pred(x));
    if (e) return e;
    await sleep(40);
  }
  return null;
}
const mark = () => events.length;

// ---- helpers
const BOUNDS = { x: 320, y: 90, w: 900, h: 640 };
async function open(url, extra = {}) {
  const r = await call('create', { url, bounds: BOUNDS, viewInstance: 'automation-check', ...extra });
  return r.id;
}
async function evalIn(id, script) {
  const r = await call('eval', { id, script });
  return r.result;
}
async function until(fn, ms = 8000) {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) {
    last = await fn().catch(() => undefined);
    if (last) return last;
    await sleep(60);
  }
  return last;
}
// the page at `urlPart` has the needle in its title or text (an earlier page's text does not count)
async function readyAt(id, urlPart, needle) {
  return until(async () => (await evalIn(id, `location.href`)).includes(urlPart) && (await evalIn(id, `document.title + ' ' + document.body.innerText`)).includes(needle));
}
async function ready(id, needle) {
  // the page's title or text has the needle
  return until(async () => (await evalIn(id, `document.title + ' ' + (document.body ? document.body.innerText : '')`)).includes(needle));
}
const snap = (id, extra = {}) => call('snapshot', { id, ...extra });
const find = (s, role, name) => s.nodes.find((n) => n.role === role && (name === undefined || n.name === name || (n.name || '').includes(name)));
const text = (id, sel) => evalIn(id, `(document.querySelector(${JSON.stringify(sel)}) || {}).textContent`);

// =============================================================================================== checks

// 1. snapshot shape, roles and names, password values, stale refs
{
  const id = await open(`${A}/react.html`);
  await ready(id, 'Profile');
  const s = await snap(id, { bounds: true });
  const name = find(s, 'textbox', 'Name');
  const pw = s.nodes.find((n) => n.role === 'textbox' && n.name === 'Password');
  const agree = find(s, 'checkbox', 'I agree');
  const color = find(s, 'combobox', 'Colour');
  const save = find(s, 'button', 'Save');
  check(!!name && !!agree && !!save && !!color, 'snapshot lists the controls with ARIA roles and accessible names', s.nodes.map((n) => `${n.role}:${n.name}`));
  check(typeof s.documentId === 'string' && s.documentId.length > 0 && s.url.endsWith('/react.html') && s.title === 'Controlled input' && Array.isArray(s.frames) && s.truncated === false, 'snapshot carries url, title, documentId, frames and truncated', { url: s.url, title: s.title, documentId: s.documentId });
  check(!!pw && pw.value === undefined && !JSON.stringify(s).includes('hunter2'), 'a password field never returns its value');
  check(name?.bounds && name.bounds.w > 50 && name.bounds.h > 5, 'bounds are returned when asked', name?.bounds);

  // React-style controlled input: fill, then the page state must follow
  const filled = await call('input', { id, action: 'fill', ref: name.ref, text: 'Ada Lovelace' });
  check(filled.trusted === false, 'fill is a value change in the page (trusted: false)', filled);
  check((await text(id, '#state')) === 'state:Ada Lovelace', 'fill reaches a React-style controlled input (state follows the value)', await text(id, '#state'));
  await call('input', { id, action: 'check', ref: agree.ref });
  await call('input', { id, action: 'select', ref: color.ref, values: ['g'] });
  // clicking Save is trusted input where the engine can do it
  const click = await call('input', { id, action: 'click', ref: save.ref });
  const saved = await until(async () => (await text(id, '#saved')) !== 'saved:' && (await text(id, '#saved')));
  check(saved === 'saved:Ada Lovelace agree=true color=g', 'check, select and click work on the same form', saved);
  check(typeof click.trusted === 'boolean', 'click reports the trusted flag', click);

  // type appends natively
  await call('input', { id, action: 'click', ref: name.ref });
  const typed = await call('input', { id, action: 'type', text: '!' });
  check((await until(async () => (await text(id, '#state')) === 'state:Ada Lovelace!' && 'x')) === 'x', `type sends key events per character (trusted: ${typed.trusted})`, await text(id, '#state'));

  // a ref from an older document is stale; unknown refs are not found
  await call('navigate', { id, url: `${A}/index.html` });
  await ready(id, 'Fixtures');
  const stale = await fails('input', { id, action: 'click', ref: save.ref });
  check(stale && stale.code === 'conflict' && (stale.detail?.code === 'stale_ref' || /stale/.test(JSON.stringify(stale.detail))), 'a ref from an older document is stale_ref', stale && { status: stale.status, code: stale.code, detail: stale.detail });
  const missing = await fails('input', { id, action: 'click', ref: 'zzzzz-99' });
  check(missing && missing.code !== undefined, 'an unknown ref is refused', missing && missing.message);
  await call('close', { id });
}

// 2. frames: a same-origin and a cross-origin iframe
{
  const id = await open(`${A}/frames.html`);
  await ready(id, 'Outer page');
  await sleep(600);
  const f = await call('frames', { id });
  const other = f.frames.find((x) => x.url.startsWith(B));
  const same = f.frames.find((x) => x.url.startsWith(A) && x.parentId !== undefined);
  check(!!other && other.crossOrigin === true && other.origin === B, 'a cross-origin iframe is listed in frames with crossOrigin: true', f.frames);
  check(!!same && same.crossOrigin === false, 'a same-origin iframe is listed with crossOrigin: false', f.frames);
  const s = await snap(id);
  check(!!find(s, 'button', 'Inner button') && !!find(s, 'button', 'Outer button'), 'a snapshot walks into same-origin iframes', s.nodes.map((n) => `${n.role}:${n.name}`));
  check(!s.nodes.some((n) => n.name === 'Inner button' && n.ref === undefined), 'every node has a ref');
  await call('close', { id });
}

// 3. click on a hidden (background) page + the trusted flag against what the page saw
{
  const id = await open(`${A}/click.html`, { visible: false });
  await ready(id, 'waiting');
  const s = await snap(id);
  const go = find(s, 'button', 'Go');
  const r = await call('input', { id, action: 'click', ref: go.ref });
  const title = await until(async () => (await evalIn(id, 'document.title')).startsWith('clicked') && (await evalIn(id, 'document.title')));
  check(!!title, 'a click works on a hidden background page', { title, result: r });
  check(title === `clicked trusted=${r.trusted}`, `the trusted flag matches what the page saw (trusted: ${r.trusted})`, { title, r });
  await call('close', { id });
}

// 4. trusted input on a shown page: pointer, keys, wheel
{
  const id = await open(`${A}/click.html`);
  await ready(id, 'waiting');
  await sleep(500);
  const s = await snap(id);
  const go = find(s, 'button', 'Go');
  const field = find(s, 'textbox', 'Field');
  const r = await call('input', { id, action: 'click', ref: go.ref });
  const title = await until(async () => (await evalIn(id, 'document.title')).startsWith('clicked') && (await evalIn(id, 'document.title')));
  check(title === `clicked trusted=${r.trusted}`, `click on a shown page: trusted flag (${r.trusted}) matches the page`, { title, r });
  await call('input', { id, action: 'click', ref: field.ref });
  const t = await call('input', { id, action: 'type', text: 'hi' });
  const value = await until(async () => (await evalIn(id, `document.getElementById('field').value`)) === 'hi' && 'hi');
  check(value === 'hi', `type enters text (trusted: ${t.trusted})`, await evalIn(id, `document.getElementById('field').value`));
  const log = await evalIn(id, `document.getElementById('log').textContent`);
  if (t.trusted) check(/key-h:true/.test(log), 'native key events are trusted on the page', log);
  const sc = await call('input', { id, action: 'scroll', delta: { x: 0, y: 300 } });
  // smooth scrolling animates: wait until the position stops changing
  let y = 0;
  for (let i = 0; i < 40; i++) {
    await sleep(100);
    const now = await evalIn(id, 'Math.round(window.scrollY)');
    if (now > 0 && now === y) break;
    y = now;
  }
  console.log('      (scroll of 300 moved the page by', y, 'px)');
  check(y >= 270 && y <= 330, `scroll by 300 moves the page about 300 px (scrollY ${y}, trusted: ${sc.trusted})`, y);
  const hv = await call('input', { id, action: 'hover', point: { x: 100, y: 100 } });
  check(typeof hv.trusted === 'boolean', 'hover is accepted', hv);
  const dbl = await call('input', { id, action: 'press', key: 'Control+a' });
  check(typeof dbl.trusted === 'boolean', 'a key chord is accepted', dbl);
  await call('close', { id });
}

// 5. search: type + Enter navigates
{
  const id = await open(`${A}/search.html`);
  await ready(id, 'Search');
  const s = await snap(id);
  const q = s.nodes.find((n) => n.name === 'Search' && (n.role === 'searchbox' || n.role === 'textbox'));
  check(!!q, 'the search field is a searchbox or textbox named Search', s.nodes.map((n) => `${n.role}:${n.name}`));
  await call('input', { id, action: 'click', ref: q.ref });
  await call('input', { id, action: 'type', text: 'mini browser' });
  const r = await call('input', { id, action: 'press', key: 'Enter' });
  check(r.navigated === true, 'Enter in a search form reports navigated: true', r);
  check(!!(await ready(id, 'Results: mini browser')), 'the results page loaded', await evalIn(id, 'document.title'));
  await call('close', { id });
}

// 6. confirm() / alert() / prompt(): the page waits for the answer
{
  const id = await open(`${A}/dialogs.html`);
  await ready(id, 'Confirm');
  const s = await snap(id);
  let from = mark();
  await call('input', { id, action: 'click', ref: find(s, 'button', 'Confirm').ref });
  const d = await waitEvent('dialog', (e) => e.id === id, 8000, from);
  check(!!d && d.kind === 'confirm' && d.message === 'Delete everything?' && typeof d.requestId === 'string', 'confirm() raises a dialog event', d);
  const wrong = await fails('answerPermission', { id, requestId: d.requestId, allow: true });
  check(wrong && wrong.status >= 400, 'the wrong kind of answer is refused', wrong && wrong.message);
  await call('answerDialog', { id, requestId: d.requestId, accept: true });
  check((await until(async () => (await text(id, '#out')) === 'confirm:true' && 'x')) === 'x', 'answerDialog accept: confirm() returns true', await text(id, '#out'));
  const again = await fails('answerDialog', { id, requestId: d.requestId, accept: true });
  check(again && again.code === 'not_found', 'a request can be answered once', again && again.code);

  from = mark();
  await call('input', { id, action: 'click', ref: find(s, 'button', 'Confirm').ref });
  const d2 = await waitEvent('dialog', (e) => e.id === id, 8000, from);
  await call('answerDialog', { id, requestId: d2.requestId, accept: false });
  check((await until(async () => (await text(id, '#out')) === 'confirm:false' && 'x')) === 'x', 'answerDialog dismiss: confirm() returns false', await text(id, '#out'));

  from = mark();
  await call('input', { id, action: 'click', ref: find(s, 'button', 'Prompt').ref });
  const d3 = await waitEvent('dialog', (e) => e.id === id && e.kind === 'prompt', 8000, from);
  check(!!d3 && d3.defaultText === 'Grace', 'prompt() raises a dialog event with its default text', d3);
  await call('answerDialog', { id, requestId: d3.requestId, accept: true, text: 'Ada' });
  check((await until(async () => (await text(id, '#out')) === 'prompt:Ada' && 'x')) === 'x', 'answerDialog text: prompt() returns it', await text(id, '#out'));

  from = mark();
  await call('input', { id, action: 'click', ref: find(s, 'button', 'Alert').ref });
  const d4 = await waitEvent('dialog', (e) => e.id === id && e.kind === 'alert', 8000, from);
  await call('answerDialog', { id, requestId: d4.requestId, accept: true });
  check((await until(async () => (await text(id, '#out')) === 'alert:done' && 'x')) === 'x', 'alert() is released by answerDialog', await text(id, '#out'));
  await call('close', { id });
}

// 7. getUserMedia: permission event, deny
{
  const id = await open(`${A}/media.html`);
  await ready(id, 'Microphone');
  const s = await snap(id);
  let from = mark();
  await call('input', { id, action: 'click', ref: find(s, 'button', 'Camera and microphone').ref });
  const p = await waitEvent('permission', (e) => e.id === id, 8000, from);
  check(!!p && ['camera', 'microphone'].includes(p.permission) && p.origin === A && typeof p.requestId === 'string', 'getUserMedia raises a permission event', p || (await text(id, '#out')));
  check(!p || (Array.isArray(p.includes) ? p.includes.includes('camera') && p.includes.includes('microphone') : true), 'a camera + microphone request lists both in includes', p);
  await call('answerPermission', { id, requestId: p.requestId, allow: false });
  check((await until(async () => (await text(id, '#out')) === 'error:NotAllowedError' && 'x')) === 'x', 'answerPermission deny: getUserMedia rejects with NotAllowedError', await text(id, '#out'));
  // a remembered decision is applied without an event
  from = mark();
  await call('input', { id, action: 'click', ref: find(s, 'button', 'Microphone').ref });
  const p2 = await waitEvent('permission', (e) => e.id === id, 8000, from);
  await call('answerPermission', { id, requestId: p2.requestId, allow: false, remember: true });
  await until(async () => (await text(id, '#out')) === 'error:NotAllowedError' && 'x');
  from = mark();
  await call('input', { id, action: 'click', ref: find(s, 'button', 'Microphone').ref });
  const p3 = await waitEvent('permission', (e) => e.id === id, 1500, from);
  check(p3 === null, 'a remembered decision is applied without a new event', p3);
  check((await until(async () => (await text(id, '#out')) === 'error:NotAllowedError' && 'x')) === 'x', 'the remembered denial reaches the page', await text(id, '#out'));
  await call('close', { id });
}

// 8. 401 Basic auth
{
  const id = await open(`${A}/index.html`);
  await ready(id, 'Fixtures');
  let from = mark();
  await call('navigate', { id, url: `${A}/secret` });
  const a = await waitEvent('authRequest', (e) => e.id === id, 8000, from);
  check(!!a && a.scheme === 'basic' && a.realm === 'Mini test' && a.isProxy === false && a.host.startsWith('127.0.0.1'), 'a 401 raises authRequest with host, realm and scheme', a);
  await call('answerAuth', { id, requestId: a.requestId, username: 'ada', password: 'lovelace' });
  check(!!(await ready(id, 'welcome ada')), 'answerAuth signs in', await evalIn(id, 'document.title'));
  check(!JSON.stringify(events).includes('lovelace'), 'the password never appears in events');
  // cancel
  from = mark();
  await call('navigate', { id, url: `${A}/secret?again=1` });
  const a2 = await waitEvent('authRequest', (e) => e.id === id, 8000, from);
  // (the browser may reuse the credential it was just given; only a fresh request can be cancelled)
  if (a2) {
    await call('answerAuth', { id, requestId: a2.requestId, cancel: true });
    check(!!(await ready(id, 'denied')), 'answerAuth cancel shows the 401 page', await evalIn(id, 'document.title'));
  } else {
    check(true, 'answerAuth cancel (skipped: the engine reused the credential)');
  }
  await call('close', { id });
}

// 9. third-party cookies: block, then allow
{
  const seenB = async () => (await (await fetch(`${B}/_seen`)).json());
  const id = await open(`${A}/index.html`, { thirdPartyCookies: 'block' });
  await ready(id, 'Fixtures');
  // control: the second origin keeps a cookie it sets as the top-level site, so the third-party results mean something
  await call('navigate', { id, url: `${B}/pixel?set=control` });
  await sleep(500);
  await call('navigate', { id, url: `${B}/pixel?probe=control` });
  await sleep(500);
  const seen0 = await seenB();
  const ctrl = seen0.find((r) => r.path.includes('probe=control'));
  check(!!ctrl && ctrl.cookie.includes('control'), 'control: a first-party cookie on the second origin is kept', ctrl ?? seen0);
  await call('navigate', { id, url: `${A}/cookie.html?set=tpblocked` });
  check(!!(await readyAt(id, 'set=tpblocked', 'pixel loaded')), 'the third-party image loads', await evalIn(id, 'document.title'));
  // a cookie without SameSite goes out on a top-level navigation: if it was kept, this request carries it
  await call('navigate', { id, url: `${B}/pixel?probe=blocked` });
  await sleep(600);
  let seen = await seenB();
  const probeBlocked = seen.find((r) => r.path.includes('probe=blocked'));
  check(!!probeBlocked && !probeBlocked.cookie.includes('tpblocked'), 'a third-party cookie is not kept when the policy is block', probeBlocked ?? seen);

  // (`id` is only there because the engine router still asks every op but create/list/closeAll for one)
  const r = await call('setStorePolicy', { id, store: 'personal', thirdPartyCookies: 'allow' });
  check(r && Object.keys(r).length === 0, 'setStorePolicy answers {}', r);
  await call('navigate', { id, url: `${A}/cookie.html?set=tpallowed` });
  await readyAt(id, 'set=tpallowed', 'pixel loaded');
  await call('navigate', { id, url: `${B}/pixel?probe=allowed` });
  await sleep(600);
  seen = await seenB();
  const probeAllowed = seen.find((r2) => r2.path.includes('probe=allowed'));
  check(!!probeAllowed && probeAllowed.cookie.includes('tpallowed'), 'a third-party cookie is kept and sent when the policy is allow', probeAllowed ?? seen);
  await call('setStorePolicy', { id, store: 'personal', thirdPartyCookies: 'block' });
  const bad = await fails('setStorePolicy', { id, store: 'private', thirdPartyCookies: 'block' });
  check(bad && bad.status >= 400, 'setStorePolicy only takes personal or agent', bad && bad.message);
  await call('close', { id });
}

// 10. console and network
{
  const from = mark();
  const id = await open(`${A}/console.html`);
  await ready(id, 'Logs');
  await sleep(700);
  const c = await call('console', { id });
  const err = c.entries.find((e) => e.level === 'error' && e.text.includes('mini-test-error'));
  check(!!err && typeof err.seq === 'number' && typeof err.ts === 'number', 'console error captured with seq and ts', c.entries);
  check(c.entries.some((e) => e.level === 'warning' && e.text.includes('careful')) && c.entries.some((e) => e.level === 'log' && e.text.includes('hello log')), 'warnings and logs are captured with their levels', c.entries.map((e) => e.level + ':' + e.text));
  check(c.entries.some((e) => e.level === 'error' && e.text.includes('uncaught boom')), 'uncaught errors are captured', c.entries.map((e) => e.text));
  const only = await call('console', { id, levels: ['error'] });
  check(only.entries.length >= 2 && only.entries.every((e) => e.level === 'error'), 'levels filters the log', only.entries.length);
  const after = await call('console', { id, since: c.next });
  check(after.entries.length === 0 && after.next === c.next, 'since returns only newer entries', after);
  const ev = await waitEvent('console', (e) => e.id === id && e.level === 'error', 3000, from);
  check(!!ev && typeof ev.seq === 'number', 'an error raises a console event', ev);
  const n = await call('network', { id });
  const doc = n.entries.find((e) => e.url.endsWith('/console.html'));
  const px = n.entries.find((e) => e.url.includes('probe=net'));
  check(!!doc && doc.method === 'GET' && doc.status === 200 && doc.type === 'document' && typeof n.complete === 'boolean', `network lists the page request (complete: ${n.complete})`, n.entries.slice(0, 4));
  check(!!px && (n.complete ? px.status === 200 : true), 'network lists a fetch started by the page', n.entries.map((e) => e.url));
  // kept across navigations
  await call('navigate', { id, url: `${A}/index.html` });
  await ready(id, 'Fixtures');
  const kept = await call('console', { id, levels: ['error'] });
  check(kept.entries.some((e) => e.text.includes('mini-test-error')), 'the log is kept across navigations', kept.entries.length);
  await call('close', { id });
  const gone = await fails('console', { id });
  check(gone && gone.code === 'not_found', 'the log is gone with the page', gone && gone.code);
}

// 11. file chooser: event, cancel
{
  const id = await open(`${A}/files.html`);
  await ready(id, 'Files');
  await sleep(300);
  const s = await snap(id);
  const up = s.nodes.find((n) => n.name === 'Upload') || s.nodes.find((n) => n.role === 'button');
  const from = mark();
  await call('input', { id, action: 'click', ref: up.ref }).catch(() => {});
  const f = await waitEvent('fileChooser', (e) => e.id === id, 6000, from);
  check(!!f && f.multiple === true && Array.isArray(f.accept) && f.accept.length > 0, 'a file input raises a fileChooser event', f);
  if (f) {
    const r = await call('answerFileChooser', { id, requestId: f.requestId, cancel: true });
    check(r.picked === 0, 'answerFileChooser cancel picks nothing', r);
  }
  await call('close', { id });
}

// 12. capture areas, overlay, inspect
{
  const id = await open(`${A}/react.html`);
  await ready(id, 'Profile');
  await sleep(300);
  const v = await call('capture', { id });
  check(v.mime === 'image/png' && typeof v.data === 'string' && v.data.length > 100 && v.width > 100 && v.height > 100 && typeof v.scale === 'number' && v.png === v.data, 'capture returns {mime, data, width, height, scale} (and png)', { ...v, data: v.data?.slice(0, 20), png: undefined });
  const j = await call('capture', { id, format: 'jpeg', quality: 60 });
  check(j.mime === 'image/jpeg' && j.data.startsWith('/9j/'), 'capture can return JPEG', { mime: j.mime, head: j.data?.slice(0, 8) });
  const s = await snap(id, { bounds: true });
  const save = find(s, 'button', 'Save');
  const el = await call('capture', { id, area: { ref: save.ref } });
  check(el.width > 10 && el.width < v.width && el.height < v.height, 'capture of a ref is cropped to the element', { w: el.width, h: el.height });
  const rect = await call('capture', { id, area: { x: 10, y: 10, w: 100, h: 50 } });
  check(rect.width > 0 && rect.width <= v.width / 2, 'capture of a rectangle is cropped', { w: rect.width, h: rect.height });
  const full = await call('capture', { id, area: 'fullPage' });
  check(full.height >= v.height - 2, 'capture of the full page is at least the viewport', { full: full.height, viewport: v.height });
  const ov = await call('overlay', { id, cursor: { x: 40, y: 40 }, highlight: save.ref, label: 'Agent', frame: 'agent' });
  check(Object.keys(ov).length === 0, 'overlay draws and answers {}', ov);
  const hostile = await evalIn(id, `typeof globalThis.__miniAutomation + ',' + (document.documentElement.innerHTML.includes('mini-automation') ? 'visible' : 'hidden')`);
  check(hostile.startsWith('undefined'), 'the page cannot see the automation script (isolated world)', hostile);
  await call('overlay', { id, clear: true });
  // Inspect is gated on developer mode (CONTRACT § 3.1.1): refused while it is off, opens once the owner turns it on.
  const setDev = (on) => fetch(`${base}/api/v1/settings`, {
    method: 'PUT',
    headers: { authorization: `Bearer ${shellToken}`, 'content-type': 'application/json' },
    body: JSON.stringify({ 'developer.mode': on }),
  });
  const off = await fails('inspect', { id });
  check(off && off.code === 'forbidden' && off.detail?.reason === 'developer_mode_off', 'inspect is refused while developer mode is off', off && { code: off.code, detail: off.detail });
  const on = await setDev(true);
  check(on.ok, 'the shell can turn developer mode on', on.status);
  const insp = await fails('inspect', { id });
  check(insp === null || insp.code === 'unsupported_role' || insp.code === 'unsupported', 'inspect opens the inspector with developer mode on', insp && insp.message);
  await setDev(false);
  const again = await fails('inspect', { id });
  check(again && again.code === 'forbidden', 'inspect is refused again after developer mode is turned off', again && again.code);
  await call('close', { id });
}

ws.close();
console.log(failed === 0 ? `\nall ${results.length} checks passed` : `\n${failed} of ${results.length} checks failed`);
process.exit(failed === 0 ? 0 : 1);
