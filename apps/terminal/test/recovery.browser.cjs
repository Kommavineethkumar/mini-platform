// Run from the app directory with pnpm test:browser (set CHROME_PATH if needed).
const { chromium } = require('playwright-core');
const assert = require('node:assert/strict');

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
  try {
    for (const empty of [false, true]) {
      const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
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
        export const mini = { theme:'light', settings:{renderer:'dom'}, view:{slot:'pane',params:{sessionId:'two'}}, ready:async()=>{}, on:(name,fn)=>(handlers[name]=fn,()=>{}), handle:()=>()=>{}, updateSettings:async()=>{}, wsUrl:()=> 'ws://mock',
          pty:{list:async()=>{ if (++window.mock.calls === 1) throw Error('list failed'); return [...window.mock.sessions]; }, kill:async()=>{}, spawn:async()=>{ window.mock.spawns++; const s={id:'new',cwd:'/tmp',shell:'/bin/zsh',status:'running'}; window.mock.sessions.push(s); return s; }},
          sidebar:{set:async()=>{},on:()=>()=>{}}, actions:{list:async()=>[]}, activities:{trigger:async()=>{}}, intents:{send:async()=>({ok:true})}, ui:{setTitle(){},toast(){}} };
      ` }));
      await page.goto(`${process.env.TEST_BASE_URL}/`);
      await page.getByText('list failed').waitFor();
      assert.equal(await page.evaluate(() => window.mock.spawns), 0, 'failed list must not spawn');
      await page.waitForFunction(() => window.mock.calls >= 2, null, { timeout: 12000 });
      await page.locator('.pane-term:not(.hidden)').waitFor({ timeout: 3000 });
      const selected = page.locator('.srow[aria-current="true"]');
      await selected.waitFor();
      assert.match(await selected.textContent(), empty ? /zsh/ : /bash/, 'recovery selects requested or spawned session');
      assert.equal(await page.evaluate(() => window.mock.spawns), empty ? 1 : 0);
      assert.equal(await page.getByText('list failed').count(), 0);
      await page.close();
    }
    console.log('Terminal delayed recovery: existing and empty lists passed');
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exit(1); });
