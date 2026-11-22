// Run from the app directory with pnpm test:browser (set CHROME_PATH if needed).
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { blockerScenario } from './blocker.browser.mjs';

const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' });
try {
  const page = await browser.newPage({ viewport: { width: 900, height: 650 } });
  if (!process.env.TEST_BASE_URL) throw new Error('Run via pnpm test:browser');
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin === process.env.TEST_BASE_URL && route.request().method() === 'GET') return route.continue();
    return route.abort();
  });
  await page.routeWebSocket('**/*', ws => ws.close());
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  const tasks = [];
  const board = { board: { id: 'board', workspace: { id: 'ws', name: 'Engineering' }, project: null, columns: [{ id: 'todo', name: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' }, { id: 'done', name: 'Done' }], fields: [], cardFields: [], onboarded: true }, tasks, people: [{ id: 'me', name: 'Me', email: 'me@example.test', role: 'member' }], can: { write: true, delete: true, columns: false } };
  await page.route(`${process.env.TEST_BASE_URL}/api/v1/**`, async route => {
    const req = route.request(); const url = new URL(req.url()); const path = url.pathname;
    let data = {};
    if (path.endsWith('/board')) data = board;
    else if (path.endsWith('/me')) data = { user: { id: 'me', name: 'Me' } };
    else if (path.endsWith('/comments')) data = { comments: [] };
    else if (path.endsWith('/tasks') && req.method() === 'POST') {
      const input = req.postDataJSON();
      const task = { id: 'one', boardId: 'board', workspaceId: 'ws', projectId: null, title: input.title, notes: '', column: input.column || 'todo', order: 0, assignee: null, assigneeLabel: null, due: null, labels: [], fields: {}, createdBy: { id: 'me', name: 'Me' }, via: null, createdAt: 1, updatedAt: 1, commentCount: 0 };
      tasks.push(task); data = { task };
    } else if (path.endsWith('/tasks')) data = { tasks: [] };
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(data) });
  });
  await page.goto(`${process.env.TEST_BASE_URL}/`);
  await page.evaluate(() => {
    window.addEventListener('message', e => {
      if (e.data?.mini === 1 && e.data.type === 'hello') e.source.postMessage({ mini: 1, type: 'init', hostUrl: location.origin, token: 'tok_0123456789abcdef', app: { id: 'dev.mini.teamboard', version: '0.1.0' }, view: { id: 'main', instance: 'test', slot: 'pane' }, context: { account: 'acct', org: 'org', workspace: 'acct/ws' }, theme: 'light', settings: {} }, '*');
    });
    document.body.innerHTML = '<iframe src="/" style="width:100%;height:100%;border:0"></iframe>';
  });
  const frame = page.frameLocator('iframe');
  await frame.getByText('No tasks yet').waitFor();
  await frame.getByRole('button', { name: 'New task' }).first().click();
  await frame.getByRole('textbox', { name: /New task in/ }).fill('Test task');
  const geometry = await frame.locator('.col').first().evaluate(el => ({ col: el.getBoundingClientRect().right, button: el.querySelector('.col-head button').getBoundingClientRect().right }));
  assert.ok(geometry.button <= geometry.col, 'column action must fit inside its column');
  const background = await frame.locator('.tb').evaluate(el => getComputedStyle(el).backgroundColor);
  await page.evaluate(() => document.querySelector('iframe').contentWindow.postMessage({ mini: 1, type: 'theme', theme: 'dark' }, '*'));
  await page.waitForFunction(() => document.querySelector('iframe').contentDocument.documentElement.classList.contains('dark'));
  assert.notEqual(await frame.locator('.tb').evaluate(el => getComputedStyle(el).backgroundColor), background);
  await frame.getByRole('button', { name: 'Add task', exact: true }).click();
  await frame.getByRole('button', { name: /Test task/ }).waitFor();
  await frame.getByRole('button', { name: /Test task/ }).click();
  await frame.getByRole('textbox', { name: 'Task title' }).waitFor();
  await page.setViewportSize({ width: 320, height: 650 });
  await page.waitForTimeout(400);
  const bounds = await frame.locator('.mini-sheet').evaluate(el => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, width: innerWidth }; });
  assert.ok(bounds.left >= 0 && bounds.right <= bounds.width, 'sheet must fit the viewport');
  assert.deepEqual(errors, []);
  console.log('Teamboard fixture: empty board, quick add, and task sheet passed');
  await blockerScenario(browser);
} finally { await browser.close(); }
