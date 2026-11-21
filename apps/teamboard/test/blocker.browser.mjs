// Blocker UI in a real browser: the card pill, its hover text, and opening a blocker from the task sheet.
// Seeds blockers the way the portal sends them: `blockedBy: [{ id, title, done }]` and `blocked` on each task.
import assert from 'node:assert/strict';

const base = process.env.TEST_BASE_URL;
const mk = (id, title, extra = {}) => ({ id, boardId: 'board', workspaceId: 'ws', projectId: null, title, notes: '', column: 'todo', order: Number(id.replace(/\D/g, '')) || 0, assignee: null, assigneeLabel: null, due: null, labels: [], fields: {}, createdBy: { id: 'me', name: 'Me' }, via: null, createdAt: 1, updatedAt: 1, commentCount: 0, ...extra });

export async function blockerScenario(browser) {
  const page = await browser.newPage({ viewport: { width: 1100, height: 700 } });
  try {
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin === base && route.request().method() === 'GET') return route.continue();
      return route.abort();
    });
    await page.routeWebSocket('**/*', ws => ws.close());
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    const specId = 't1', apiId = 't2';
    const tasks = [
      mk('t1', 'Write spec'),
      mk('t2', 'Design API'),
      mk('t3', 'Ship single', { blocked: true, blockedBy: [{ id: apiId, title: 'Design API', done: false }] }),
      mk('t4', 'Ship double', { blocked: true, blockedBy: [{ id: specId, title: 'Write spec', done: false }, { id: apiId, title: 'Design API', done: false }] }),
    ];
    const board = { board: { id: 'board', workspace: { id: 'ws', name: 'Engineering' }, project: null, columns: [{ id: 'todo', name: 'Todo' }, { id: 'done', name: 'Done' }], fields: [], cardFields: [], onboarded: true }, tasks, people: [{ id: 'me', name: 'Me', email: 'me@example.test', role: 'member' }], can: { write: true, delete: true, columns: false } };
    await page.route(`${base}/api/v1/**`, async route => {
      const path = new URL(route.request().url()).pathname;
      let data = {};
      if (path.endsWith('/board')) data = board;
      else if (path.endsWith('/me')) data = { user: { id: 'me', name: 'Me' } };
      else if (path.endsWith('/comments')) data = { comments: [] };
      else if (path.endsWith('/tasks')) data = { tasks };
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(data) });
    });
    await page.goto(`${base}/`);
    await page.evaluate(() => {
      window.addEventListener('message', e => {
        if (e.data?.mini === 1 && e.data.type === 'hello') e.source.postMessage({ mini: 1, type: 'init', hostUrl: location.origin, token: 'tok_0123456789abcdef', app: { id: 'dev.mini.teamboard', version: '0.1.0' }, view: { id: 'main', instance: 'test', slot: 'pane' }, context: { account: 'acct', org: 'org', workspace: 'acct/ws' }, theme: 'light', settings: {} }, '*');
      });
      document.body.innerHTML = '<iframe src="/" style="width:100%;height:100%;border:0"></iframe>';
    });
    const frame = page.frameLocator('iframe');
    const card = title => frame.getByRole('button', { name: new RegExp(title) });

    // 1. Label on the card: one blocker is named, several are counted.
    await card('Ship single').waitFor();
    const single = card('Ship single').locator('.blocked-pill');
    assert.match(await single.innerText(), /Blocked by Design API/);
    const double = card('Ship double').locator('.blocked-pill');
    assert.match(await double.innerText(), /Blocked by 2/);
    assert.equal(await card('Write spec').locator('.blocked-pill').count(), 0, 'an unblocked task shows no pill');

    // 2. Hover text lists the blockers (the app uses the native tooltip, i.e. the `title` attribute).
    await double.hover();
    const tip = await double.getAttribute('title');
    assert.equal(tip, 'Waiting on: Write spec, Design API');
    await single.hover();
    assert.equal(await single.getAttribute('title'), 'Waiting on: Design API');

    // 3. Open the card, then click a blocker in the sheet's "Blocked by" list: the sheet switches to that task.
    await card('Ship double').click();
    const title = frame.getByRole('textbox', { name: 'Task title' });
    await title.waitFor();
    assert.equal(await title.inputValue(), 'Ship double');
    const group = frame.getByRole('group', { name: 'Blocked by' });
    const items = await group.locator('.dep-t').allInnerTexts();
    assert.deepEqual(items, ['Write spec', 'Design API']);
    await group.getByRole('button', { name: 'Design API', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('iframe').contentDocument.querySelector('input[aria-label="Task title"]')?.value === 'Design API');
    assert.equal(await title.inputValue(), 'Design API');
    assert.deepEqual(errors, []);
    console.log('Teamboard blockers: card label, hover list, and open-blocker passed');
  } finally { await page.close(); }
}
