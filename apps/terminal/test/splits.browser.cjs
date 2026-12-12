// Run from the app directory with pnpm test:browser (set CHROME_PATH if needed).
// Split panes, broadcast input, tab rename, and the arrangement kept in storage.kv across a reload.
const { chromium } = require('playwright-core');
const assert = require('node:assert/strict');

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1000, height: 700 } });
    if (!process.env.TEST_BASE_URL) throw new Error('Run via pnpm test:browser');
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin === process.env.TEST_BASE_URL && route.request().method() === 'GET') return route.continue();
      return route.abort();
    });
    await page.routeWebSocket('**/*', ws => ws.close());
    const errors = [];
    page.on('pageerror', e => errors.push(e.stack));
    await page.addInitScript(() => {
      window.sent = [];
      const store = JSON.parse(sessionStorage.getItem('kv') || '{}');
      window.kvStore = store;
      window.WebSocket = class { constructor(u) { this.u = u; this.readyState = 1; setTimeout(() => this.onopen?.(), 0); } send(data) { if (typeof data !== 'string') window.sent.push([this.u, new TextDecoder().decode(data)]); } close() {} };
    });
    await page.route('**/sdk/js/src/index.ts', r => r.fulfill({ contentType: 'text/javascript', body: `
      const handlers = {};
      const saved = JSON.parse(sessionStorage.getItem('sessions') || 'null');
      window.mock = { sessions: saved || [{id:'one',cwd:'/tmp/one',shell:'/bin/zsh',status:'running'}], n: 0, renamed: [] };
      const persist = () => { sessionStorage.setItem('sessions', JSON.stringify(window.mock.sessions)); sessionStorage.setItem('kv', JSON.stringify(window.kvStore)); };
      export const mini = { theme:'light', settings:{renderer:'dom'}, view:{slot:'pane'}, ready:async()=>{}, onActive:(fn)=>(fn(true),()=>{}), on:(name,fn)=>(handlers[name]=fn,()=>{}), handle:()=>()=>{}, updateSettings:async()=>{},
        wsUrl:(p)=> 'ws://mock' + p,
        kv:{ get:async(k)=>window.kvStore[k], set:async(k,v)=>{ window.kvStore[k]=JSON.parse(JSON.stringify(v)); persist(); }, delete:async(k)=>{ delete window.kvStore[k]; persist(); } },
        pty:{ list:async()=>[...window.mock.sessions], kill:async(id)=>{ window.mock.sessions=window.mock.sessions.filter(s=>s.id!==id); persist(); },
          spawn:async(o)=>{ const s={id:'s'+(++window.mock.n),cwd:'/tmp',shell:'/bin/bash',status:'running'}; window.mock.sessions.push(s); persist(); return s; },
          rename:async(id,name)=>{ window.mock.renamed.push([id,name]); const s=window.mock.sessions.find(x=>x.id===id); s.customName=name; persist(); return s; },
          snapshot:async(id)=>({id,text:'',bytes:0,truncated:false}) },
        sidebar:{set:async()=>{},on:()=>()=>{}}, actions:{list:async()=>[]}, activities:{trigger:async()=>{}}, intents:{send:async()=>({ok:true})}, ui:{setTitle(){},toastError(){},toast(){}} };
    ` }));
    await page.goto(`${process.env.TEST_BASE_URL}/`);
    await page.locator('.pane-term:not(.hidden)').waitFor();
    await page.waitForTimeout(300);

    // Split right from the toolbar: two panes side by side with a divider between them.
    await page.getByRole('button', { name: /Split right/ }).click();
    await page.locator('.divider.row').waitFor();
    await page.waitForFunction(() => document.querySelectorAll('.pane-term:not(.hidden)').length === 2);
    assert.equal(await page.locator('.divider.row').count(), 1, 'one vertical divider');
    const boxes = await page.locator('.pane-term:not(.hidden)').evaluateAll(els => els.map(e => e.getBoundingClientRect().toJSON()));
    assert.ok(Math.abs(boxes[0].width - boxes[1].width) < 8, 'even split');
    assert.ok(boxes[1].x > boxes[0].x + boxes[0].width - 8, 'second pane is to the right');
    assert.equal(await page.getByRole('tab').count(), 1, 'split stays in the same tab');

    // Broadcast: what is typed in the focused pane goes to the other pane too.
    await page.getByRole('tab').click({ button: 'right' });
    await page.getByRole('menuitem', { name: /Broadcast input/ }).click();
    await page.locator('.pane-term.focused').click();
    await page.evaluate(() => { window.sent = []; });
    await page.keyboard.type('ls');
    const sent = await page.evaluate(() => window.sent);
    const targets = new Set(sent.map(([u]) => u));
    assert.equal(targets.size, 2, `typing reached both panes: ${JSON.stringify(sent)}`);

    // Rename the tab (two panes: the name belongs to the tab).
    await page.getByRole('tab').dblclick();
    await page.getByRole('textbox', { name: 'Tab name' }).fill('build + logs');
    await page.keyboard.press('Enter');
    await page.getByRole('tab', { name: /build \+ logs/ }).waitFor();

    // A new tab, then reload: tabs, split and name come back from storage around the same sessions.
    await page.getByRole('button', { name: /New tab \(/ }).click();
    await page.waitForFunction(() => document.querySelectorAll('[role="tab"]').length === 2);
    await page.waitForTimeout(500);
    await page.reload();
    await page.waitForFunction(() => document.querySelectorAll('[role="tab"]').length === 2);
    await page.getByRole('tab', { name: /build \+ logs/ }).click();
    await page.waitForFunction(() => document.querySelectorAll('.pane-term:not(.hidden)').length === 2);
    assert.equal(await page.locator('.tab.bc').count(), 1, 'broadcast is remembered');

    // Close a pane with the context menu: the tab goes back to one full pane.
    await page.locator('.pane-term.focused').click({ button: 'right', position: { x: 20, y: 20 } });
    await page.getByRole('menuitem', { name: /Close this pane/ }).click();
    await page.waitForFunction(() => document.querySelectorAll('.pane-term:not(.hidden)').length === 1);
    assert.equal(await page.locator('.divider').count(), 0);
    // Split again, then unsplit from the toolbar: the focused pane stays, the other gets a tab of its own, nothing ends.
    await page.getByRole('button', { name: /Split right/ }).click();
    await page.waitForFunction(() => document.querySelectorAll('.pane-term:not(.hidden)').length === 2);
    const tabsBefore = await page.getByRole('tab').count();
    const killsBefore = await page.evaluate(() => window.mock.sessions.length);
    await page.getByRole('button', { name: /^Unsplit/ }).click();
    await page.waitForFunction((n) => document.querySelectorAll('[role="tab"]').length === n + 1, tabsBefore);
    await page.waitForFunction(() => document.querySelectorAll('.pane-term:not(.hidden)').length === 1);
    assert.equal(await page.locator('.divider').count(), 0, 'no divider once unsplit');
    assert.equal(await page.getByRole('button', { name: /^Unsplit/ }).count(), 0, 'nothing to unsplit in a tab with one pane');
    assert.equal(await page.evaluate(() => window.mock.sessions.length), killsBefore, 'unsplitting ends no session');
    assert.deepEqual(errors, []);
    console.log('Terminal splits: split, broadcast, rename, restore after reload, unsplit, close pane passed');
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exit(1); });
