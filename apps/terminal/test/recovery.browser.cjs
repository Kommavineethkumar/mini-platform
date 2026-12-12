// Run from the app directory with pnpm test:browser (set CHROME_PATH if needed).
const { chromium } = require('playwright-core');
const assert = require('node:assert/strict');

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
  try {
    for (const empty of [false, true]) {
      const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
      await page.clock.install();
      if (!process.env.TEST_BASE_URL) throw new Error('Run via pnpm test:browser');
      await page.route('**/*', route => {
        const url = new URL(route.request().url());
        if (url.origin === process.env.TEST_BASE_URL && route.request().method() === 'GET') return route.continue();
        return route.abort();
      });
      await page.routeWebSocket('**/*', ws => ws.close());
      await page.addInitScript(() => {
        window.WebSocket = class { constructor() { this.readyState = 1; setTimeout(() => this.onopen?.(), 0); } send() {} close() {} };
      });
      await page.route('**/sdk/js/src/index.ts', r => r.fulfill({ contentType: 'text/javascript', body: `
        const handlers = {};
        window.mock = { calls: 0, spawns: 0, sessions: ${empty ? '[]' : "[{id:'one',cwd:'/tmp/one',shell:'/bin/zsh',status:'running'}, {id:'two',cwd:'/tmp/two',shell:'/bin/bash',status:'running'}]"} };
        export const mini = { theme:'light', settings:{renderer:'dom'}, kv:{ get:async()=>undefined, set:async()=>{} }, view:{slot:'pane',params:{sessionId:'two'}}, ready:async()=>{}, onActive:(fn)=>(fn(true),()=>{}), on:(name,fn)=>(handlers[name]=fn,()=>{}), handle:()=>()=>{}, updateSettings:async()=>{}, wsUrl:()=> 'ws://mock',
          pty:{list:async()=>{ if (++window.mock.calls === 1) throw Error('list failed'); return [...window.mock.sessions]; }, kill:async()=>{}, spawn:async()=>{ window.mock.spawns++; const s={id:'new',cwd:'/tmp',shell:'/bin/zsh',status:'running'}; window.mock.sessions.push(s); return s; }},
          sidebar:{set:async()=>{},on:()=>()=>{}}, actions:{list:async()=>[]}, activities:{trigger:async()=>{}}, intents:{send:async()=>({ok:true})}, ui:{setTitle(){},toastError(){},toast(){}} };
      ` }));
      await page.goto(`${process.env.TEST_BASE_URL}/`);
      await page.getByText('list failed').waitFor();
      assert.equal(await page.evaluate(() => window.mock.spawns), 0, 'failed list must not spawn');
      await page.clock.fastForward(30_000); // Run the visible session poll without a 30-second wall-clock wait.
      await page.waitForFunction(() => window.mock.calls >= 2);
      await page.locator('.pane-term:not(.hidden)').waitFor({ timeout: 3000 });
      const selected = page.locator('.tab-strip [role="tab"][aria-selected="true"]');
      await selected.waitFor();
      assert.match(await selected.textContent(), empty ? /zsh/ : /bash/, 'recovery selects requested or spawned session');
      assert.equal(await page.evaluate(() => window.mock.spawns), empty ? 1 : 0);
      assert.equal(await page.getByText('list failed').count(), 0);
      await page.close();
    }
    console.log('Terminal delayed recovery: existing and empty lists passed');

    // Session lists the test answers by hand: each `list` snapshots the host's sessions when asked and waits in
    // `pending` until released, so answers can be delayed and reordered. `kill` follows the host: a running session is
    // hung up and stays listed (ended) until it is closed again, an ended one is removed.
    const open = async (layout, hold = false) => {
      const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
      await page.route('**/*', route => {
        const url = new URL(route.request().url());
        if (url.origin === process.env.TEST_BASE_URL && route.request().method() === 'GET') return route.continue();
        return route.abort();
      });
      await page.routeWebSocket('**/*', ws => ws.close());
      await page.addInitScript(() => {
        window.sockets = [];
        const setIntervalOriginal = window.setInterval;
        window.setInterval = (fn, ms, ...args) => { if (ms === 30000 || ms === 8000) window.pollSessions = () => fn(...args); return setIntervalOriginal(fn, ms, ...args); };
        window.WebSocket = class { constructor(url) { if (String(url).startsWith('ws://mock')) window.sockets.push(String(url)); /* not Vite's client */ this.readyState = 1; setTimeout(() => this.onopen?.(), 0); } send() {} close() {} };
      });
      await page.route('**/sdk/js/src/index.ts', r => r.fulfill({ contentType: 'text/javascript', body: `
        window.mock = { hold: ${hold}, pending: [], kills: [], layout: ${JSON.stringify(layout ?? null)},
          sessions: [{id:'one',cwd:'/tmp/one',shell:'/bin/zsh',status:'running'}, {id:'two',cwd:'/tmp/two',shell:'/bin/bash',status:'running'}] };
        const snapshot = () => window.mock.sessions.map((s) => ({ ...s }));
        export const mini = { theme:'light', settings:{renderer:'dom'}, view:{slot:'pane'}, ready:async()=>{}, onActive:(fn)=>(fn(true),()=>{}), on:()=>()=>{}, handle:()=>()=>{}, updateSettings:async()=>{}, wsUrl:(p)=>'ws://mock'+p,
          kv:{ get:async(k)=> k === 'layout/v1' ? window.mock.layout ?? undefined : undefined, set:async()=>{} },
          pty:{ list:()=>{ const snap = snapshot(); return window.mock.hold ? new Promise((r) => window.mock.pending.push(() => r(snap))) : Promise.resolve(snap); },
            kill:async(id)=>{ window.mock.kills.push(id); const s = window.mock.sessions.find((x) => x.id === id);
              if (s && s.status === 'running') s.status = 'exited'; else window.mock.sessions = window.mock.sessions.filter((x) => x.id !== id); },
            spawn:async()=>{ throw Error('no spawn expected'); } },
          sidebar:{set:async()=>{},on:()=>()=>{}}, actions:{list:async()=>[]}, activities:{trigger:async()=>{}}, intents:{send:async()=>({ok:true})}, ui:{setTitle(){},toastError(){},toast(){}} };
      ` }));
      return page;
    };
    const settle = (page) => page.evaluate(() => new Promise((r) => setTimeout(r, 300)));
    const rows = (page) => page.locator('.tab-strip [role="tab"]').evaluateAll((els) => els.map((e) => e.textContent));

    { // 1. Nothing connects before the first session list: restored tabs can name a session that is gone.
      const page = await open({ tabs: [{ key: 't1', name: '', layout: { kind: 'pane', id: 'gone' }, focus: 'gone' }], active: 't1' }, true);
      await page.goto(`${process.env.TEST_BASE_URL}/`);
      await page.waitForFunction(() => window.mock.pending.length === 1); // the first list is asked and held
      await page.locator('[role="tab"]').first().waitFor(); // the restored tab is rendered and arranged
      await settle(page);
      assert.deepEqual(await page.evaluate(() => window.sockets), [], 'no terminal connects before the first session list');
      await page.evaluate(() => { window.mock.hold = false; window.mock.pending.shift()(); });
      // The gone session's pane stays in its (active) tab and says so, with a new session on offer; nothing connects to it.
      const ended = page.locator('section[aria-label="Session ended"]');
      await ended.waitFor();
      assert.ok(await ended.getByRole('button', { name: 'New session' }).isEnabled(), 'the ended pane offers a new session');
      await settle(page);
      assert.deepEqual(await page.evaluate(() => window.sockets), [], 'nothing connects for the ended pane');
      await page.locator('[role="tab"]').nth(1).click(); // a listed session's tab (added after the restored one)
      await page.waitForFunction(() => window.sockets.length > 0);
      await settle(page);
      const urls = await page.evaluate(() => window.sockets);
      assert.ok(urls.every((u) => !u.includes('/gone')), `no socket for the gone session: ${urls}`);
      assert.ok(urls.some((u) => u.includes('/one')) || urls.some((u) => u.includes('/two')), `a listed session connects: ${urls}`);
      await page.close();
    }

    { // 2. An older list answered after a newer one is not applied.
      const page = await open();
      await page.goto(`${process.env.TEST_BASE_URL}/`);
      await page.locator('.tab-strip [role="tab"]').nth(1).waitFor();
      await page.evaluate(() => {
        window.mock.hold = true;
        window.pollSessions(); // asked while both sessions exist
        window.mock.sessions = window.mock.sessions.filter((s) => s.id !== 'two'); // ended and closed elsewhere
        window.pollSessions(); // asked since
      });
      await page.waitForFunction(() => window.mock.pending.length === 2);
      await page.evaluate(() => window.mock.pending[1]());
      await page.waitForFunction(() => document.querySelectorAll('.tab-strip [role="tab"]').length === 1);
      await page.evaluate(() => window.mock.pending[0]());
      await settle(page);
      assert.equal((await rows(page)).length, 1, `the older answer does not bring the gone session back: ${await rows(page)}`);
      await page.close();
    }

    { // 3. A session this view closed is not added back by a list fetched before the close, and once the host lists
      //    it as ended the view closes it again so the host forgets it.
      const page = await open();
      await page.goto(`${process.env.TEST_BASE_URL}/`);
      await page.locator('.tab-strip [role="tab"]').nth(1).waitFor();
      await page.evaluate(() => { window.mock.hold = true; window.pollSessions(); }); // asked before the close
      await page.waitForFunction(() => window.mock.pending.length === 1);
      await page.locator('[role="tab"][aria-selected="true"] .tclose').click();
      await page.waitForFunction(() => window.mock.kills.length === 1 && window.mock.pending.length === 2); // close's own refresh
      const closed = await page.evaluate(() => window.mock.kills[0]);
      await page.evaluate(() => window.mock.pending[0]()); // the list from before the close arrives first
      await settle(page);
      const shown = await rows(page);
      assert.equal(shown.length, 1, `the closed session is not listed again: ${shown}`);
      await page.evaluate(() => { window.mock.hold = false; window.mock.pending[1](); window.pollSessions(); });
      // closed again once listed as ended (a list asked before that second close may repeat it; the host ignores it)
      await page.waitForFunction((id) => window.mock.kills.filter((k) => k === id).length >= 2, closed, { timeout: 5000 });
      await page.waitForFunction((id) => !window.mock.sessions.some((s) => s.id === id), closed);
      assert.equal((await rows(page)).length, 1);
      await page.close();
    }
    console.log('Terminal session sync: first list before connecting, out-of-order lists, closed sessions passed');
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exit(1); });
