// Run from the app directory with pnpm test:browser (set CHROME_PATH if needed).
const { chromium } = require('playwright-core');
const assert = require('node:assert/strict');
(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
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
      window.socketsClosed = 0;
      const setIntervalOriginal = window.setInterval;
      window.setInterval = (fn, ms, ...args) => { if (ms === 8000) window.pollSessions = () => fn(...args); return setIntervalOriginal(fn, ms, ...args); };
      window.WebSocket = class { constructor() { this.readyState = 1; setTimeout(() => this.onopen?.(), 0); } send(data) { if (typeof data !== 'string') window.sent.push(new TextDecoder().decode(data)); } close() { window.socketsClosed++; } };
    });
    await page.route('**/sdk/js/src/index.ts', r => r.fulfill({ contentType: 'text/javascript', body: `
      const handlers = {}, sidebarHandlers = {};
      window.mock = { sessions: [{id:'one',cwd:'/tmp/one',shell:'/bin/zsh',status:'running'}, {id:'two',cwd:'/tmp/two',shell:'/bin/bash',status:'running'}], handlers, sidebarHandlers, failKill:false, listCalls:0 };
      export const mini = { theme:'light', settings:{renderer:'dom'}, view:{slot:'pane'}, ready:async()=>{}, on:(name,fn)=>(handlers[name]=fn,()=>{}), handle:()=>()=>{}, updateSettings:async()=>{}, wsUrl:()=> 'ws://mock',
        pty:{list:async()=>{window.mock.listCalls++; return [...window.mock.sessions];}, kill:async(id)=>{if(window.mock.failKill)throw Error('kill failed'); window.mock.sessions=window.mock.sessions.filter(s=>s.id!==id);}, spawn:async()=>{throw Error('unexpected spawn')}},
        sidebar:{set:async()=>{},on:(name,fn)=>(sidebarHandlers[name]=fn,()=>{})}, actions:{list:async()=>[]}, activities:{trigger:async()=>{}}, intents:{send:async()=>({ok:true})}, ui:{setTitle(){},toast(){}} };
    ` }));
    await page.goto(`${process.env.TEST_BASE_URL}/`);
    await page.locator('.pane-term:not(.hidden)').waitFor();
    await page.waitForTimeout(300);
    assert.equal(await page.evaluate(() => window.mock.listCalls), 1, 'opening an existing session lists once');
    const counts = await page.evaluate(() => {
      window.pollSessions();
      const visible = window.mock.listCalls;
      const closed = window.socketsClosed;
      window.mock.handlers.visibility(false);
      window.pollSessions(); window.pollSessions(); window.pollSessions();
      return { visible, hidden: window.mock.listCalls, closed, closedAfter: window.socketsClosed };
    });
    console.log('Terminal list calls after opening, visible tick, three hidden ticks:', 1, counts.visible, counts.hidden);
    assert.equal(counts.visible, 2, 'visible polling still refreshes sessions');
    assert.equal(counts.hidden, counts.visible, 'hidden polling skips session lists');
    assert.equal(counts.closedAfter, counts.closed, 'hiding preserves the PTY connection');
    await page.evaluate(() => window.mock.handlers.visibility(true));
    await page.waitForFunction(() => window.mock.listCalls === 3);
    await page.locator('.pane-term:not(.hidden)').waitFor();
    await page.locator('.pane-term:not(.hidden)').click();
    await page.keyboard.type('echo saved');
    await page.keyboard.press('Enter');
    await page.keyboard.type('unfinished ');
    await page.getByRole('button', { name: /Command history/ }).click();
    const history = page.getByRole('dialog', { name: 'Command history' });
    await history.getByRole('option', { name: 'echo saved' }).waitFor();
    assert.equal(await history.getByRole('button', { name: /Run/ }).count(), 0);
    await page.evaluate(() => { window.sent = []; });
    await page.keyboard.press('Control+Enter');
    await page.keyboard.press('Meta+Enter');
    assert.deepEqual(await page.evaluate(() => window.sent), [], 'former run shortcuts send no input');
    assert.equal(await history.isVisible(), true);
    await page.keyboard.press('Enter');
    assert.deepEqual(await page.evaluate(() => window.sent), ['echo saved'], 'insertion does not submit existing input');
    await page.getByRole('button', { name: /Command history/ }).click();
    await page.evaluate(() => { window.sent = []; });
    await history.getByRole('option', { name: 'echo saved' }).click();
    assert.deepEqual(await page.evaluate(() => window.sent), ['echo saved'], 'click inserts without submitting');
    assert.equal(await page.locator('.side').isVisible(), true, '900px root should show sessions sidebar');
    const light = await page.locator('.side').evaluate(e => getComputedStyle(e).backgroundColor);
    await page.evaluate(() => { document.documentElement.classList.add('dark'); window.mock.handlers.theme('dark'); });
    const dark = await page.locator('.side').evaluate(e => getComputedStyle(e).backgroundColor);
    assert.notEqual(light, dark, 'sidebar follows theme');
    await page.setViewportSize({ width: 600, height: 700 });
    await page.getByRole('tablist', { name: 'Terminal tabs' }).waitFor();
    await page.getByRole('tab', { name: /bash/ }).click();
    assert.equal(await page.locator('.pane-term:not(.hidden)').count(), 1);
    await page.setViewportSize({ width: 900, height: 700 });
    await page.locator('.side').waitFor();
    await page.evaluate(() => { window.mock.failKill = true; });
    const result = await page.evaluate(() => window.mock.sidebarHandlers.close({ id:'two' }));
    assert.equal(result.closed, false, 'sidebar must report failed kill');
    await page.evaluate(() => { window.mock.sessions = window.mock.sessions.filter(s => s.id !== 'two'); window.mock.handlers.visibility(true); });
    await page.waitForFunction(() => document.querySelector('.srow[aria-current="true"]')?.textContent.includes('zsh'));
    assert.equal(await page.locator('.pane-term:not(.hidden)').count(), 1, 'remaining session is attached and visible');
    await page.locator('.pane-term:not(.hidden)').click({ button: 'right', position: { x: 10, y: 10 } });
    await page.getByRole('menu', { name: 'Terminal menu' }).waitFor();
    await page.keyboard.press('Escape');
    assert.equal(await page.getByRole('menu', { name: 'Terminal menu' }).count(), 0);
    await page.reload();
    await page.locator('.pane-term:not(.hidden)').waitFor();
    await page.waitForTimeout(250);
    await page.evaluate(() => { window.mock.sessions = window.mock.sessions.filter(s => s.id !== 'one'); window.mock.handlers.visibility(true); });
    await page.waitForFunction(() => document.querySelector('.srow[aria-current="true"]')?.textContent.includes('bash'));
    assert.equal(await page.locator('.pane-term:not(.hidden)').count(), 1, 'unvisited replacement session is attached');
    await page.setViewportSize({ width: 240, height: 500 });
    await page.locator('.pane-term:not(.hidden)').click({ button: 'right', position: { x: 10, y: 10 } });
    const menu = page.getByRole('menu', { name: 'Terminal menu' });
    await menu.waitFor();
    const box = await menu.boundingBox();
    assert.ok(box.x >= 0 && box.x + box.width <= 240, 'menu fits narrow viewport');
    await page.getByRole('menuitem', { name: /Find/ }).click();
    const find = await page.getByRole('search', { name: 'Find in terminal output' }).boundingBox();
    assert.ok(find.x >= 0 && find.x + find.width <= 240, 'find bar fits narrow viewport');
    assert.deepEqual(errors, []);
    console.log('Terminal mock UI: resize, switching, failed close, removed-session fallback, menu Escape passed');
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exit(1); });
