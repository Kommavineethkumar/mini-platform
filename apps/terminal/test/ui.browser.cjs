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
      window.setInterval = (fn, ms, ...args) => {
        const id = setIntervalOriginal(fn, ms, ...args);
        if (ms === 30000 || ms === 8000) {
          window.pollSessions = () => fn(...args);
          window.sessionPollId = id;
        }
        return id;
      };
      const clearIntervalOriginal = window.clearInterval;
      window.clearInterval = (id) => {
        if (id === window.sessionPollId) window.sessionPollId = undefined;
        clearIntervalOriginal(id);
      };
      window.WebSocket = class { constructor() { this.readyState = 1; setTimeout(() => this.onopen?.(), 0); } send(data) { if (typeof data !== 'string') window.sent.push(new TextDecoder().decode(data)); } close() { window.socketsClosed++; } };
    });
    await page.route('**/sdk/js/src/index.ts', r => r.fulfill({ contentType: 'text/javascript', body: `
      const handlers = {}, sidebarHandlers = {};
      const options = new URLSearchParams(location.search);
      let shown = !options.has('startsHidden');
      let windowHidden = options.has('windowHidden');
      const empty = !shown || windowHidden;
      Object.defineProperty(document, 'hidden', { get: () => windowHidden });
      window.mock = {
        sessions: empty ? [] : [{id:'one',cwd:'/tmp/one',shell:'/bin/zsh',status:'running'}, {id:'two',cwd:'/tmp/two',shell:'/bin/bash',status:'running'}],
        handlers, sidebarHandlers, failKill:false, listCalls:0, spawnCount:0,
        setWindowHidden(value) { windowHidden = value; document.dispatchEvent(new Event('visibilitychange')); }
      };
      function onActive(fn) {
        let previous;
        const report = () => {
          const active = shown && !document.hidden;
          if (active === previous) return;
          previous = active;
          fn(active);
        };
        handlers.visibility = (value) => { shown = value; report(); };
        document.addEventListener('visibilitychange', report);
        report();
        return () => document.removeEventListener('visibilitychange', report);
      }
      export const mini = { theme:'light', get visible() { return shown && !document.hidden; }, settings:{renderer:'dom'}, kv:{ get:async()=>undefined, set:async()=>{} }, view:{slot:'pane'}, ready:async()=>{}, onActive, on:(name,fn)=>(handlers[name]=fn,()=>{}), handle:(name,fn)=>(handlers[name]=fn,()=>{}), updateSettings:async()=>{}, wsUrl:()=> 'ws://mock',
        pty:{
          list: async () => {
            window.mock.listCalls++;
            const reply = window.mock.listReplies?.shift();
            if (reply) return reply;
            const held = window.mock.listHold;
            if (held) { window.mock.listHold = undefined; await held; }
            return [...window.mock.sessions];
          },
          kill:async(id)=>{if(window.mock.failKill)throw Error('kill failed'); window.mock.sessions=window.mock.sessions.filter(s=>s.id!==id);},
          spawn: async (input) => {
            const name = input.name || (empty ? 'first-visible-session' : '');
            if (!name) throw Error('unexpected spawn');
            window.mock.spawnCount++;
            window.mock.spawnName = name;
            await window.mock.spawnHold;
            const added = { id: name, cwd: '/tmp/fixture', shell: '/bin/zsh', status: 'running', name };
            window.mock.sessions.push(added);
            return added;
          },
        },
        sidebar:{set:async()=>{},on:(name,fn)=>(sidebarHandlers[name]=fn,()=>{})}, actions:{list:async()=>[]}, activities:{trigger:async()=>{}}, intents:{send:async()=>({ok:true})}, ui:{setTitle(){},toastError(){},toast(){}} };
    ` }));
    await page.goto(`${process.env.TEST_BASE_URL}/`);
    await page.locator('.pane-term:not(.hidden)').waitFor();
    await page.waitForTimeout(300);
    assert.equal(await page.evaluate(() => window.mock.listCalls), 1, 'opening an existing session lists once');
    const counts = await page.evaluate(() => {
      let releaseList;
      window.mock.listHold = new Promise((release) => { releaseList = release; });
      window.pollSessions();
      const visible = window.mock.listCalls;
      const closed = window.socketsClosed;
      window.mock.handlers.visibility(false);
      window.mock.sessions.push({id:'arrived-while-parked',cwd:'/tmp/third',shell:'/bin/zsh',status:'running'});
      releaseList();
      window.pollSessions(); window.pollSessions(); window.pollSessions();
      return { visible, hidden: window.mock.listCalls, closed, closedAfter: window.socketsClosed };
    });
    console.log('Terminal list calls after opening, visible tick, three hidden ticks:', 1, counts.visible, counts.hidden);
    assert.equal(counts.visible, 2, 'visible polling still refreshes sessions');
    assert.equal(counts.hidden, counts.visible, 'a stale poll callback skips session lists while parked');
    assert.equal(counts.closedAfter, counts.closed, 'hiding preserves the PTY connection');
    await page.getByRole("tab").filter({ hasText: "third" }).waitFor();
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.equal(await page.locator('.pane-term:not(.hidden)').count(), 0, 'a delayed session refresh cannot show a parked pane');
    assert.equal(await page.evaluate(() => window.sessionPollId ?? null), null, 'parking cancels the session polling timer');
    assert.equal(await page.evaluate(() => window.socketsClosed), counts.closed, 'settling a list while parked retains the PTY connection');
    await page.evaluate(() => {
      window.mock.sessions = window.mock.sessions.filter((s) => s.id !== 'arrived-while-parked');
      window.mock.handlers.visibility(true);
    });
    await page.waitForFunction(() => window.mock.listCalls === 3);
    assert.ok(await page.evaluate(() => window.sessionPollId), 'showing the view restarts its polling timer');
    await page.locator('.pane-term:not(.hidden)').waitFor();
    await page.locator('.pane-term:not(.hidden)').click();
    await page.keyboard.type('echo saved');
    await page.keyboard.press('Enter');
    await page.keyboard.type('unfinished ');
    await page.getByRole('button', { name: 'More', exact: true }).click();
    await page.getByRole('menuitem', { name: /Command history/ }).click();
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
    await page.getByRole('button', { name: 'More', exact: true }).click();
    await page.getByRole('menuitem', { name: /Command history/ }).click();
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
    await page.evaluate(() => { window.mock.sessions = window.mock.sessions.filter(s => s.id !== 'two'); window.pollSessions(); });
    await page.waitForFunction(() => document.querySelector('.srow[aria-current="true"]')?.textContent.includes('zsh'));
    assert.equal(await page.locator('.pane-term:not(.hidden)').count(), 1, 'remaining session is attached and visible');
    await page.locator('.pane-term:not(.hidden)').click({ button: 'right', position: { x: 10, y: 10 } });
    await page.getByRole('menu', { name: 'Terminal menu' }).waitFor();
    await page.keyboard.press('Escape');
    assert.equal(await page.getByRole('menu', { name: 'Terminal menu' }).count(), 0);
    await page.reload();
    await page.locator('.pane-term:not(.hidden)').waitFor();
    await page.waitForTimeout(250);
    await page.evaluate(() => { window.mock.sessions = window.mock.sessions.filter(s => s.id !== 'one'); window.pollSessions(); });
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
    await page.evaluate(() => {
      window.mock.handlers.visibility(false);
      window.mock.playFrames = window.requestAnimationFrame;
      window.requestAnimationFrame = () => 0;
      window.mock.start = window.mock.handlers['terminal.start.v1']({ name: 'spawn-while-parked' });
    });
    await page.waitForFunction(() => window.mock.spawnName === 'spawn-while-parked', undefined, { polling: 25, timeout: 2000 });
    const parkedStart = await page.evaluate(() => {
      window.requestAnimationFrame = window.mock.playFrames;
      return window.mock.start;
    });
    assert.equal(parkedStart.sessionId, 'spawn-while-parked');
    assert.equal(await page.locator('.pane-term:not(.hidden)').count(), 0, 'starting while parked needs no frame and shows no pane');

    await page.evaluate(() => {
      window.mock.handlers.visibility(true);
      window.mock.spawnHold = new Promise((release) => { window.mock.releaseSpawn = release; });
      window.mock.start = window.mock.handlers['terminal.start.v1']({ name: 'park-during-spawn' });
    });
    await page.waitForFunction(() => window.mock.spawnName === 'park-during-spawn');
    assert.equal(await page.locator('.pane-term:not(.hidden)').count(), 2, 'the creating pane is visible until parked');
    await page.evaluate(() => window.mock.handlers.visibility(false));
    assert.equal(await page.locator('.pane-term:not(.hidden)').count(), 0, 'parking hides the pane before the host answers the spawn');
    const pendingStart = await page.evaluate(() => {
      window.mock.releaseSpawn();
      return window.mock.start;
    });
    assert.equal(pendingStart.sessionId, 'park-during-spawn');
    assert.equal(await page.locator('.pane-term:not(.hidden)').count(), 0, 'a parked spawn response leaves its pane hidden');
    await page.goto(`${process.env.TEST_BASE_URL}/?windowHidden`);
    await page.getByText('No terminal sessions', { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => window.mock.spawnCount), 0, 'the hidden window does not auto-start a shell');
    assert.equal(await page.evaluate(() => window.sessionPollId ?? null), null, 'the hidden window does not poll');
    await page.evaluate(() => window.mock.setWindowHidden(false));
    await page.locator('.pane-term:not(.hidden)').waitFor({ timeout: 3000 });
    assert.equal(await page.evaluate(() => window.mock.spawnCount), 1, 'document visibility alone starts the shell');
    assert.ok(await page.evaluate(() => window.sessionPollId), 'document visibility alone starts polling');

    await page.goto(`${process.env.TEST_BASE_URL}/?startsHidden`);
    await page.getByText('No terminal sessions', { exact: true }).waitFor();
    await page.evaluate(() => {
      window.mock.spawnHold = new Promise((release) => { window.mock.releaseSpawn = release; });
      window.mock.start = window.mock.handlers['terminal.start.v1']({ name: 'first-explicit-session' });
      window.mock.listReplies = [
        new Promise((release) => { window.mock.releaseRevealList = () => release([]); }),
        new Promise((release) => { window.mock.releaseSpawnList = () => release([...window.mock.sessions]); }),
      ];
      window.mock.handlers.visibility(true);
      window.mock.releaseSpawn();
    });
    await page.waitForFunction(() => window.mock.listCalls === 3);
    await page.evaluate(() => window.mock.releaseRevealList());
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const opened = await page.evaluate(() => {
      window.mock.releaseSpawnList();
      return window.mock.start;
    });
    assert.equal(opened.sessionId, 'first-explicit-session');
    assert.equal(await page.evaluate(() => window.mock.spawnCount), 1, 'a stale reveal list cannot duplicate the explicit spawn');
    await page.locator('.pane-term:not(.hidden)').waitFor();
    assert.deepEqual(errors, []);
    console.log('Terminal mock UI: resize, switching, failed close, removed-session fallback, menu Escape passed');
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exit(1); });
