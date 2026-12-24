// Shared by the Reader's browser tests (`*.browser.cjs`): real Chrome, real pdf.js and the real Reader UI, with only the
// Mini shell (@mini/sdk) mocked. Each test file calls `run` once, which launches its own Chrome; the runner
// (apps/editor/test/run-browser.mjs) runs the files one after another against one server.
// Run from the app directory with `pnpm test:browser` (set CHROME_PATH if needed). SHOTS=<dir> also saves screenshots.
const { chromium } = require('playwright-core');
const assert = require('node:assert/strict');
const { readFileSync, mkdirSync } = require('node:fs');
const { join } = require('node:path');

/** `docs/big.pdf`: viewer-fixture.pdf plus an incremental update holding one unreferenced 8 MiB stream, so it is over
 *  the 4 MiB whole-file limit (and is read in slices) yet under 10 MB, and still a valid PDF with an intact xref chain.
 *  Built in memory when the kit loads; never written to disk. */
const BIG_PDF = (() => {
  const base = readFileSync(join(__dirname, 'fixtures', 'viewer-fixture.pdf'));
  const tail = base.subarray(-64).toString('latin1');
  const prev = Number(/startxref\s+(\d+)\s+%%EOF\s*$/.exec(tail)?.[1]);
  const trailer = base.toString('latin1');
  const size = Number(/\/Size (\d+)/.exec(trailer)?.[1]), root = /\/Root (\d+ \d+ R)/.exec(trailer)?.[1];
  if (!(prev > 0 && size > 0 && root)) throw new Error('browser-kit: viewer-fixture.pdf has no plain trailer to update');
  const pad = Buffer.alloc(8 * 1024 * 1024);
  for (let i = 0; i < pad.length; i++) pad[i] = (i * 31 + 7) & 255;
  const head = Buffer.concat([base, Buffer.from('\n')]);
  const objAt = head.length;
  const obj = Buffer.concat([Buffer.from(`${size} 0 obj\n<< /Length ${pad.length} >>\nstream\n`, 'latin1'), pad, Buffer.from('\nendstream\nendobj\n', 'latin1')]);
  const xrefAt = objAt + obj.length;
  const update = `xref\n${size} 1\n${String(objAt).padStart(10, '0')} 00000 n \ntrailer\n<< /Size ${size + 1} /Root ${root} /Prev ${prev} >>\nstartxref\n${xrefAt}\n%%EOF\n`;
  return Buffer.concat([head, obj, Buffer.from(update, 'latin1')]);
})();

/** Launch Chrome on the Reader with the mocked shell, run `body` with the page and the shared helpers, then check that
 *  nothing logged an error and print the file's elapsed time. Any failure exits the process with status 1. */
function run(name, body) {
  const t0 = Date.now();
  (async () => {
    if (!process.env.TEST_BASE_URL) throw new Error('Run via pnpm test:browser');
    const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true });
    const page = await browser.newPage({ viewport: { width: 1000, height: 760 } });
    const shots = process.env.SHOTS; if (shots) mkdirSync(shots, { recursive: true });
    const shot = async (name) => { if (shots) await page.screenshot({ path: join(shots, `${name}.png`) }); };
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error' && !m.text().startsWith('[vite]')) errors.push(m.text()); }); // the dev server's HMR socket is blocked on purpose
    await page.route('**/*', (route) => {
      const url = new URL(route.request().url());
      if (url.origin === process.env.TEST_BASE_URL) return route.continue();
      return route.abort();
    });
    await page.routeWebSocket('**/*', (ws) => ws.close());
    const fixtures = { 'docs/structured.pdf': 'structured-fixture.pdf', 'docs/columns.pdf': 'two-column-fixture.pdf', 'docs/viewer.pdf': 'viewer-fixture.pdf', 'docs/long.pdf': 'long-fixture.pdf' };
    const fileOf = (path) => (path === 'docs/big.pdf' ? BIG_PDF : readFileSync(join(__dirname, 'fixtures', fixtures[path] ?? 'missing')));
    // A file's bytes in base64: all of them, or `[offset, offset + length)` cut at its end, sliced here rather than in the page.
    await page.exposeFunction('__fixture', (path, offset, length) => {
      const all = fileOf(path);
      return (offset === undefined && length === undefined ? all : all.subarray(offset ?? 0, (offset ?? 0) + (length ?? all.length))).toString('base64');
    });
    await page.exposeFunction('__fixtureSize', (path) => fileOf(path).length);
    await page.addInitScript(() => { window.__workers = 0; const W = window.Worker; window.Worker = function (...a) { window.__workers++; return new W(...a); }; });
    await page.route('**/sdk/js/src/index.ts', (r) => r.fulfill({ contentType: 'text/javascript', body: `
      // The shared rules for where words came from are the SDK's own: only the shell is a stand-in.
      export { parseSource } from './source.ts';
      const events = {}; window.__handlers = {}; window.__sent = []; window.__saved = []; window.__title = [];
      window.__emit = (name, v) => (events[name] || []).forEach((f) => f(v));
      let prefs = { mode: 'auto', hdr: false, view: 'auto', fontPx: 19, lineHeight: 1.7, zoom: 1 };
      const clean = (p) => { prefs = { ...prefs, ...p }; return prefs; };
      // host.fs reads: every one is listed in window.__reads as [path, offset, length] (a whole-file read lists the file's
      // size). window.__hold(path) makes later reads of that path wait until window.__let(path, n) lets the next n through
      // (or window.__unhold(path) all of them); window.__failReads(path, n) rejects the next n, the waiting ones first.
      window.__reads = []; const holds = {};
      const holdOf = (p) => (holds[p] ||= { on: false, waiting: [], fail: 0 });
      const readError = () => Object.assign(new Error('host.fs read failed'), { code: 'io' });
      window.__hold = (p) => { holdOf(p).on = true; };
      window.__let = (p, n = 1) => { for (const w of holdOf(p).waiting.splice(0, n)) w.go(); };
      window.__unhold = (p) => { const h = holdOf(p); h.on = false; for (const w of h.waiting.splice(0)) w.go(); };
      window.__waiting = (p) => holdOf(p).waiting.length;
      window.__failReads = (p, n) => { const h = holdOf(p); h.fail = n; while (h.fail > 0 && h.waiting.length) { h.fail--; h.waiting.shift().stop(readError()); } };
      const hostRead = async (hostPath, offset, length) => {
        const p = hostPath.replace('\${workspace}/', '');
        const size = await window.__fixtureSize(p);
        window.__reads.push([p, offset ?? 0, offset === undefined && length === undefined ? size : Math.max(0, Math.min(length ?? size, size - (offset ?? 0)))]);
        const h = holdOf(p);
        if (h.fail > 0) { h.fail--; throw readError(); }
        if (h.on) await new Promise((go, stop) => h.waiting.push({ go, stop }));
        return window.__fixture(p, offset, length);
      };
      export const mini = {
        cap: async (capability, op, a) => {
          if (capability === 'host.fs' && op === 'read') return { content: await hostRead(a.path, a.offset, a.length) };
          throw new Error('unexpected ' + capability + '.' + op);
        },
        theme: 'light', view: { params: {}, slot: 'full-page' }, ready: async () => {},
        on: (n, f) => { (events[n] ||= []).push(f); return () => { events[n] = events[n].filter((x) => x !== f); }; },
        handle: (id, f) => { window.__handlers[id] = f; return () => { delete window.__handlers[id]; }; },
        ui: { setTitle: (t, s) => window.__title.push([t, s]), toast: (t) => window.__sent.push(['toast', t]) },
        intents: { initial: () => null, send: async (r) => { window.__sent.push([r.intent, r.data]); return { ok: true, handler: 'x' }; } },
        fs: {
          stat: async (p) => ({ kind: 'file', size: await window.__fixtureSize(p.replace('\${workspace}/', '')), mtime: 1 }),
          read: async (p, o = {}) => {
            const content = await hostRead(p, o.offset, o.length);
            return o.offset === undefined && o.length === undefined ? content : { data: content, content };
          },
        },
        typed: () => ({ call: async (name, a) => {
          // Empty unless a test fills window.__library (from what was saved), so no other test resumes a document
          if (name === 'reader.library.list.v1') return { documents: window.__library ?? [] };
          if (name === 'reader.prefs.get.v1') return { prefs };
          if (name === 'reader.prefs.save.v1') return { prefs: clean(a) };
          if (name === 'reader.progress.save.v1') { window.__saved.push(a); return { saved: a }; }
          throw new Error('unexpected ' + name);
        } }),
      };` }));

    await page.goto(`${process.env.TEST_BASE_URL}/`);
    await page.getByRole('heading', { name: 'Reader' }).waitFor();

    // Read from the source this suite runs against (plain CommonJS cannot import the TypeScript), so the two cannot drift.
    const LIVE_PAGES = Number(/^export const LIVE_PAGES = (\d+);$/m.exec(readFileSync(join(__dirname, '../src/view/renderQueue.ts'), 'utf8'))?.[1]);
    assert.ok(LIVE_PAGES > 0, 'LIVE_PAGES is read from src/view/renderQueue.ts');
    // The pages `nearestPages` (PageScroller.tsx) keeps live around `centre`: it takes centre - d before centre + d, so with
    // an even count one more page below than above (12: centre - 6 .. centre + 5), shifted inwards at either end of the
    // document so the window keeps its size.
    const liveWindow = (centre, pages) => {
      const lo = Math.max(1, Math.min(centre - Math.ceil((LIVE_PAGES - 1) / 2), pages - LIVE_PAGES + 1));
      return [lo, Math.min(pages, lo + LIVE_PAGES - 1)];
    };
    const openDoc = (path, pg) => page.evaluate(([p, n]) => window.__handlers['reader.open.v1']({ path: p, ...(n ? { page: n } : {}) }), [path, pg]);
    const goto = (pg) => page.evaluate((n) => window.__handlers['reader.goto.v1']({ page: n }), pg);
    const readerInfo = () => page.evaluate(() => window.__handlers['reader.info.v1']({}));
    const frames = (n) => page.evaluate((k) => new Promise((done) => { let i = 0; const f = () => (++i >= k ? done() : requestAnimationFrame(f)); f(); }), n);
    const scrollTop = () => page.evaluate(() => document.querySelector('.stage').scrollTop);
    // The page under the top of the pane (below its chrome inset): the first page whose box ends below that line.
    const topPage = () => page.evaluate(() => {
      const s = document.querySelector('.stage');
      const y = s.getBoundingClientRect().top + (parseFloat(getComputedStyle(s).scrollPaddingTop) || 0) + 2;
      const hit = [...document.querySelectorAll('.page[data-page]')].find((p) => p.getBoundingClientRect().bottom > y);
      return hit ? Number(hit.dataset.page) : null;
    });
    const rectOf = (n) => page.evaluate((k) => { const r = document.querySelector(`.page[data-page="${k}"]`)?.getBoundingClientRect(); return r ? { w: r.width, h: r.height, x: r.x, y: r.y } : null; }, n);
    const inkOf = (n) => page.evaluate((k) => {
      const c = document.querySelector(`.page[data-page="${k}"] canvas`);
      if (!c || !c.width) return 0;
      const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let ink = 0;
      for (let i = 0; i < d.length; i += 4) if (d[i] < 128) ink++;
      return ink;
    }, n);
    const mounted = () => page.evaluate(() => [...document.querySelectorAll('.page[data-page]')].filter((p) => p.childElementCount > 0).length);
    const pictures = () => page.evaluate(() => ({
      canvases: [...document.querySelectorAll('.page canvas')].filter((c) => c.width > 0).length,
      drawn: document.querySelectorAll('.page.drawn').length,
      maxPage: Math.max(0, ...[...document.querySelectorAll('.page[data-page]')].map((p) => Number(p.dataset.page))),
    }));
    const topOf = async (pgNo) => {
      try {
        return await page.waitForFunction(async (n) => {
          const s = document.querySelector('.stage');
          if (!s) return false;
          const y = s.getBoundingClientRect().top + (parseFloat(getComputedStyle(s).scrollPaddingTop) || 0) + 2;
          const hit = [...document.querySelectorAll('.page[data-page]')].find((p) => p.getBoundingClientRect().bottom > y);
          return !!hit && Number(hit.dataset.page) === n;
        }, pgNo, { timeout: 20000 });
      } catch (e) { throw new Error(`timed out waiting for page ${pgNo} under the top of the pane: ${String(e.message).split('\n')[0]}`); }
    };
    /** A number the app's source declares as `const NAME = <number>;` or `<number> / <number>` (exported or not) in
     *  `src/<file>`, read like LIVE_PAGES so a test follows the app's own value. */
    const srcConst = (file, name) => {
      const m = new RegExp(`^(?:export )?const ${name} = ([\\d. /]+);$`, 'm').exec(readFileSync(join(__dirname, '../src', file), 'utf8'));
      const v = m ? m[1].split('/').map(Number).reduce((a, b) => a / b) : NaN;
      assert.ok(Number.isFinite(v) && v > 0, `${name} is read from src/${file}`);
      return v;
    };
    // Read from the source, so the sizes expected below cannot drift from the layout's.
    const layoutConst = (name) => srcConst('view/layout.ts', name);
    const K = { PAD: layoutConst('PAD'), MIN_FIT: layoutConst('MIN_FIT'), MAX_FIT: layoutConst('MAX_FIT'), CSS_PER_PT: layoutConst('CSS_PER_PT') };
    const TURN_REST_MS = srcConst('view/pan.ts', 'TURN_REST_MS');
    /** The rest between two wheel swipes: a little over `TURN_REST_MS`, so the next swipe is certainly a new one. */
    const swipeRest = () => page.waitForTimeout(TURN_REST_MS + 100);
    /** The middle of the pane's visible area, in whole viewport px. */
    const middle = () => page.evaluate(() => { const v = window.__v.view(); return { x: Math.round((v.left + v.right) / 2), y: Math.round((v.top + v.bottom) / 2) }; });
    /** The pages laid out, in page order of the DOM. */
    const row = () => page.evaluate(() => [...document.querySelectorAll('.page[data-page]')].map((p) => Number(p.dataset.page)));
    const LETTER = { w: 612, h: 792 }; // every page of long-fixture.pdf, in points
    /** Wait for an in-page condition; a timeout says what was waited for. */
    const until = async (what, fn, arg) => {
      // Shorter than the other waits: the runner kills the whole file at 90 s, which would swallow this message.
      try { return await page.waitForFunction(fn, arg, { timeout: 10000 }); } catch (e) { throw new Error(`timed out waiting for ${what}: ${String(e.message).split('\n')[0]}`); }
    };
    // window.__v: page-side probes. Installed now and on every later load, so a test that reloads the Reader keeps them.
    const installProbes = () => {
      const stage = () => document.querySelector('.stage');
      const pageEl = (n) => document.querySelector(`.page[data-page="${n}"]`);
      const px = (s) => parseFloat(s) || 0;
      /** The pane's visible area in viewport coordinates: its client box less the strips its chrome covers (scroll-padding). */
      const view = () => {
        const s = stage(), cs = getComputedStyle(s), r = s.getBoundingClientRect(), left = r.left + s.clientLeft, top = r.top + s.clientTop;
        return { left: left + px(cs.scrollPaddingLeft), right: left + s.clientWidth - px(cs.scrollPaddingRight), top: top + px(cs.scrollPaddingTop), bottom: top + s.clientHeight - px(cs.scrollPaddingBottom) };
      };
      const inView = (el) => { const b = el.getBoundingClientRect(), v = view(); return b.width > 0 && b.bottom > v.top && b.top < v.bottom && b.right > v.left && b.left < v.right; };
      const mountedPages = () => [...document.querySelectorAll('.page[data-page]')].filter((p) => p.childElementCount > 0);
      const v = window.__v = {
        pageEl, view, inView,
        frame: () => new Promise((r) => requestAnimationFrame(r)),
        /** The page at the visible area's leading edge along `axis` ('y': its top, 'x': its left): the first page, in layout
         *  order, whose box ends past that edge (with spreads, the first page of the row there). */
        lead(axis) {
          const b = view();
          const hit = [...document.querySelectorAll('.page[data-page]')].find((p) => { const r = p.getBoundingClientRect(); return axis === 'x' ? r.right > b.left + 2 : r.bottom > b.top + 2; });
          return hit ? Number(hit.dataset.page) : null;
        },
        /** A ctrl+wheel (also what browsers send for a trackpad pinch) at viewport point x, y. */
        wheel(x, y, dy) {
          document.elementFromPoint(x, y).dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, ctrlKey: true, deltaY: dy, deltaMode: 0, clientX: x, clientY: y }));
        },
        /** Elements in the pane carrying an inline transform, leaving out pdf.js's text-layer spans, which carry their own. */
        transformed: () => [...stage().querySelectorAll('*')].filter((e) => e.style?.transform && !e.closest('.textLayer')).map((e) => `${e.className}: ${e.style.transform}`),
        /** The page under viewport point x, y, and where on it as a fraction of its box as seen (a preview's scale included). */
        point(x, y) {
          const p = [...document.querySelectorAll('.page[data-page]')].find((e) => { const b = e.getBoundingClientRect(); return x >= b.left && x < b.right && y >= b.top && y < b.bottom; });
          if (!p) return null;
          const b = p.getBoundingClientRect();
          return { page: Number(p.dataset.page), fx: (x - b.left) / b.width, fy: (y - b.top) / b.height };
        },
        percent: () => document.querySelector('button[aria-label^="Zoom "] .tool-text')?.textContent ?? null,
        /** The reading view's first page block that starts in the visible area. A jump puts its page on the reading line
         *  (`READING_LINE`, `scrollWithin` in Reflow.tsx), so the tail of the page before may show above it. */
        readingTop() {
          const s = stage(), top = s.getBoundingClientRect().top + s.clientTop;
          const section = [...document.querySelectorAll('article.reflow .rpage')].find((b) => b.getBoundingClientRect().top >= top - 1);
          const at = section ? section.getBoundingClientRect().top - top : null;
          return { page: Number(section?.dataset.page), at, inView: at !== null && at < s.clientHeight, scrollTop: s.scrollTop, sectionTop: section?.offsetTop };
        },
        width: (n) => px(pageEl(n)?.style.width),
        /** Page n shows its current picture: drawn, its canvas sized for this box rather than a kept picture stretched to it. */
        sharp(n) {
          const p = pageEl(n), c = p?.querySelector('canvas');
          if (!p || !c || !p.classList.contains('drawn') || !c.style.width.endsWith('px')) return false;
          return Math.abs(px(c.style.width) - px(p.style.width)) <= 1 && Math.abs(px(c.style.height) - px(p.style.height)) <= 1;
        },
        /** Every mounted page in view shows its current picture, or its error. */
        allSharp: () => mountedPages().filter(inView).every((p) => p.querySelector('.page-error') || v.sharp(Number(p.dataset.page))),
        /** The page scale a fit mode and zoom imply for the pane as it is now, for a page of `size` points (layoutPages). */
        expect(fit, zoom, k, size) {
          const s = stage(), cs = getComputedStyle(s);
          const w = s.clientWidth - px(cs.scrollPaddingLeft) - px(cs.scrollPaddingRight), h = s.clientHeight - px(cs.scrollPaddingTop) - px(cs.scrollPaddingBottom);
          const avail = Math.min(k.MAX_FIT, Math.max(k.MIN_FIT, w - 2 * k.PAD)), heightLimit = Math.max(h - 2 * k.PAD, k.MIN_FIT);
          return (fit === 'actual' ? k.CSS_PER_PT : fit === 'page' ? Math.min(avail / size.w, heightLimit / size.h) : avail / size.w) * zoom;
        },
      };
    };
    await page.evaluate(installProbes);
    await page.addInitScript(installProbes);
    const widthOf = (n) => page.evaluate((k) => window.__v.width(k), n);
    const percent = () => page.evaluate(() => window.__v.percent());
    const readingTop = () => page.evaluate(() => window.__v.readingTop());
    /** Wait for every page in `ns` to be drawn; a timeout names those still not drawn, after `what`. */
    const allDrawn = async (what, ns) => {
      try {
        await page.waitForFunction((list) => list.every((n) => document.querySelector(`.page[data-page="${n}"].drawn`)), ns, { timeout: 10000 });
      } catch {
        const left = await page.evaluate((list) => list.filter((n) => !document.querySelector(`.page[data-page="${n}"].drawn`)), ns);
        throw new Error(`${what}: ${left.join(', ')}`);
      }
    };
    /** Open a toolbar popover (unless open) and click one of its items, as a click on them does. */
    const choose = (opener, pop, item) => page.evaluate(async ([o, p, i]) => {
      if (!document.querySelector(p)) document.querySelector(o).click();
      let it;
      for (let k = 0; k < 120 && !(it = [...document.querySelectorAll(`${p} [role^="menuitem"]`)].find((e) => e.textContent.trim() === i)); k++) {
        // The zoom menu keeps its fixed sizes behind "Other sizes…".
        [...document.querySelectorAll(`${p} [role="menuitem"]`)].find((e) => e.textContent.trim() === 'Other sizes…')?.click();
        await window.__v.frame();
      }
      if (!it) throw new Error(`no "${i}" in ${p}`);
      it.click();
    }, [opener, pop, item]);
    const zoomMenu = async (item) => {
      await choose('button[aria-label^="Zoom "]', '.pop.zoom', item);
      await until('the zoom menu to close', () => !document.querySelector('.pop.zoom'));
    };
    /** Open the Appearance popover (unless open), click one of its controls (a radio by its text, or a button or switch by
     *  its label, folded ones included), then close it with its bar button as a person would. */
    const appearance = async (item) => {
      await page.evaluate(async (i) => {
        if (!document.querySelector('.appearance')) document.querySelector('button[aria-label="Appearance"]').click();
        const find = () => [...document.querySelectorAll('.appearance [role="radio"]')].find((e) => e.textContent.trim() === i)
          ?? document.querySelector(`.appearance button[aria-label="${i}"]`);
        let it = find();
        for (let k = 0; k < 120 && !it; k++) { await window.__v.frame(); it = find(); }
        if (!it) throw new Error(`no "${i}" in the Appearance popover`);
        it.click();
      }, item);
      await page.evaluate(() => document.querySelector('button[aria-label="Appearance"]').click());
      await until(`the Appearance popover to close after "${item}"`, () => !document.querySelector('.appearance'));
    };
    /** Rotate from the Appearance popover, then close it. */
    const rotateMenu = (item) => appearance(item);
    /** Page n laid out for a fit mode and zoom (expected from the pane, `size` in points) and showing its current picture. */
    const fitted = (what, n, fit, zoom, size = LETTER) => until(what, ([k, f, z, c, s]) =>
      Math.abs(window.__v.width(k) - window.__v.expect(f, z, c, s) * s.w) < 0.05 && window.__v.sharp(k) && window.__v.allSharp(), [n, fit, zoom, K, size]);
    const DEEP = 150; // well inside long.pdf, where a stale scroll position would land somewhere else
    const readingButton = page.getByRole('button', { name: 'Reading view', exact: true });
    /** Page n's box, its text layer's insets from that box, and the middle of its "Page n" line as fractions of the box. */
    const turned = (n) => page.evaluate((k) => {
      const p = window.__v.pageEl(k), b = p.getBoundingClientRect(), t = p.querySelector('.textLayer')?.getBoundingClientRect();
      const s = [...p.querySelectorAll('.textLayer span')].find((e) => e.textContent.trim() === `Page ${k}`)?.getBoundingClientRect();
      return {
        w: b.width, h: b.height,
        layer: t ? Math.max(Math.abs(t.left - b.left), Math.abs(t.top - b.top), Math.abs(t.right - b.right), Math.abs(t.bottom - b.bottom)) : null,
        line: s ? { x: (s.left + s.width / 2 - b.left) / b.width, y: (s.top + s.height / 2 - b.top) / b.height } : null,
      };
    }, n);
    /** After a rotation (or none): page n is redrawn with its box's sides `swapped` or not against `before`, and its text layer is in. */
    const afterTurn = async (what, n, before, swapped) => {
      await until(what, ([k, w, h]) => {
        const p = window.__v.pageEl(k), b = p?.getBoundingClientRect();
        return !!b && Math.abs(b.width / b.height - w / h) < 0.005 && window.__v.sharp(k)
          && [...p.querySelectorAll('.textLayer span')].some((e) => e.textContent.trim() === `Page ${k}`);
      }, swapped ? [n, before.h, before.w] : [n, before.w, before.h]);
      return turned(n);
    };
    // The page box under the middle of the pane's visible area (inside its scroll padding, as the scroller measures it),
    // or the nearest box when the middle is in a gap: what the live window and the draw order follow.
    const centreOf = () => page.evaluate(() => {
      const s = document.querySelector('.stage'), cs = getComputedStyle(s), r = s.getBoundingClientRect();
      const pt = parseFloat(cs.scrollPaddingTop) || 0, pb = parseFloat(cs.scrollPaddingBottom) || 0;
      const y = r.top + s.clientTop + pt + Math.max(0, s.clientHeight - pt - pb) / 2;
      let best = null, bestD = Infinity;
      for (const p of document.querySelectorAll('.page[data-page]')) {
        const b = p.getBoundingClientRect(), d = Math.max(b.top - y, 0, y - b.bottom);
        if (d < bestD) { best = Number(p.dataset.page); bestD = d; }
      }
      return best;
    });
    /** The gesture has settled: no preview, and page n redrawn at a width other than `w`. */
    const settledFrom = (n, w) => until(`the gesture to settle and page ${n} to be redrawn at its new size`, ([k, old]) =>
      window.__v.transformed().length === 0 && window.__v.sharp(k) && Math.abs(window.__v.width(k) - old) > 1, [n, w]);
    /** Pick a page-view setting (Scroll, Side by side, Hand tool) in the Appearance popover, then close it. */
    const viewMenu = (item) => appearance(item);
    /** Wait for the app to report page n (the shell subtitle it sets on each change), then check reader.info agrees. */
    const reports = async (what, n) => {
      const shown = () => page.evaluate(() => Number(/Page (\d+)/.exec(window.__title?.at(-1)?.[1] ?? '')?.[1]));
      try {
        await until(`${what}, the reported page to be ${n}`, (k) => Number(/Page (\d+)/.exec(window.__title?.at(-1)?.[1] ?? '')?.[1]) === k, n);
      } catch (e) { throw new Error(`${e.message} (it reports page ${await shown()})`); }
      assert.equal((await readerInfo()).page, n, `${what}, reader.info reports page ${n}`);
    };
    /** Page n's box against the pane's visible area: its left and top edges' offsets from the area's (CSS px), its size. */
    const edgeOf = (n) => page.evaluate((k) => {
      const v = window.__v.view(), r = window.__v.pageEl(k)?.getBoundingClientRect();
      return r ? { x: r.left - v.left, y: r.top - v.top, w: r.width, h: r.height } : null;
    }, n);
    /** The page at the pane's leading edge along `axis` (`window.__v.lead`). */
    const leadPage = (axis = 'y') => page.evaluate((a) => window.__v.lead(a), axis);
    /** Pin the page view as the person's choice (`r` twice: the reading view and back), so a narrow window, where the
     *  automatic view is the reading view, keeps showing pages. */
    const pinPageView = async () => {
      await page.evaluate(() => document.activeElement?.blur());
      await page.keyboard.press('r');
      await page.waitForSelector('article.reflow', { timeout: 10000 });
      await page.keyboard.press('r');
      await page.waitForSelector('article.reflow', { state: 'detached', timeout: 10000 });
    };

    /** Open the start screen's More options (unless open), where the path field and the shortcuts button live. */
    const startOptions = async () => {
      if (!(await page.locator('.empty-state details.more-opts[open]').count())) await page.click('.empty-state details.more-opts > summary');
    };

    await body({ page, shot, startOptions, LIVE_PAGES, liveWindow, openDoc, goto, readerInfo, frames, scrollTop, topPage, rectOf, inkOf, mounted, pictures, topOf, K, LETTER, until, widthOf, zoomMenu, rotateMenu, fitted, DEEP, readingButton, turned, afterTurn, centreOf, settledFrom, percent, readingTop, allDrawn, srcConst, viewMenu, reports, edgeOf, leadPage, pinPageView, TURN_REST_MS, swipeRest, middle, row });
    assert.deepEqual(errors, [], 'no console or page errors');
    console.log(`${name}: passed in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
    await browser.close();
  })().catch((e) => { console.error(e); process.exit(1); });
}

module.exports = { run, BIG_PDF };
