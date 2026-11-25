// Run from the app directory with pnpm test:browser (set CHROME_PATH if needed). The Portfolio view in real Chrome against
// a mock host that answers with the portal's own response shapes (docs/PORTAL_API.md § Portfolios): a lead reads and walks
// the table with the keyboard; a limited viewer's screen holds none of the lead-only text. The leak checks against a real
// Portal are in tools/e2e/portfolio.e2e.mjs; this proves what the screen draws, not what the server decides.
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

if (!process.env.TEST_BASE_URL) throw new Error('Run via pnpm test:browser');
const day = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const projects = [{ id: 'prj_a', name: 'API', workspaceName: 'Engineering' }, { id: 'prj_b', name: 'Billing', workspaceName: 'Engineering' }];
const items = [
  { shareId: 's_api', projectId: 'prj_a', kind: 'milestone', itemId: 'm_api', title: 'Ship API', due: day(-3), done: false, late: true },
  { shareId: 's_docs', projectId: 'prj_a', kind: 'task', itemId: 't_docs', title: 'Write API docs', due: null, done: false, late: false },
  { shareId: 's_bill', projectId: 'prj_b', kind: 'milestone', itemId: 'm_bill', title: 'Launch billing', due: day(10), done: false, late: false },
];
const dependencies = [{ id: 'd1', shareId: 's_api', dependentKind: 'milestone', dependentId: 'm_bill', dependentProjectId: 'prj_b', blockerVisible: true, blockerDone: false }];
const lead = {
  portfolio: { id: 'pf1', name: 'Q3 delivery', leadUserId: 'u_lead' }, projects,
  items: items.map((i) => ({ ...i, changes: i.itemId === 'm_api' ? ['due_changed'] : [], previousDue: i.itemId === 'm_api' ? day(-10) : undefined })),
  dependencies,
  risks: [{ dependencyId: 'd1', reasons: ['late_blocker'], blockerItemId: 'm_api', blockerProjectId: 'prj_a', dependentItemId: 'm_bill', dependentProjectId: 'prj_b', decisionOwner: { userId: 'u_rahul', name: 'Rahul Mehta', source: 'project_lead' } }],
  review: { id: 'pfr_1', reviewedBy: 'u_lead', reviewedAt: Date.now() - 3_600_000 },
  removedSince: { items: [{ kind: 'task', itemId: 't_old', projectId: 'prj_b', title: 'Old cleanup' }], dependencies: [] },
  withdrawn: [], view: 'lead',
};
const limited = { portfolio: lead.portfolio, projects, items, dependencies, view: 'limited' };
const LEAD_ONLY = ['Rahul Mehta', 'Decision:', 'Old cleanup', 'Mark reviewed', 'Date moved', 'Blocker is late'];

const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' });
async function open(role, data) {
  const page = await browser.newPage({ viewport: { width: 1100, height: 800 } });
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url());
    return url.origin === process.env.TEST_BASE_URL && route.request().method() === 'GET' ? route.continue() : route.abort();
  });
  await page.routeWebSocket('**/*', (ws) => ws.close());
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route(`${process.env.TEST_BASE_URL}/api/v1/**`, (route) => {
    const path = new URL(route.request().url()).pathname;
    const body = path.endsWith('/portfolios') ? { portfolios: [{ id: 'pf1', name: 'Q3 delivery', role }] } : path.endsWith('/portfolios/pf1') ? data : {};
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  });
  await page.goto(`${process.env.TEST_BASE_URL}/`);
  await page.evaluate(() => {
    window.addEventListener('message', (e) => {
      if (e.data?.mini === 1 && e.data.type === 'hello') e.source.postMessage({ mini: 1, type: 'init', hostUrl: location.origin, token: 'tok_0123456789abcdef', app: { id: 'dev.mini.teamboard', version: '0.1.0' }, view: { id: 'portfolio', instance: 'test', slot: 'full-page' }, context: { account: 'acct', org: 'acct/org_1', workspace: 'acct/ws_1' }, theme: 'light', settings: {} }, '*');
    });
    document.body.innerHTML = '<iframe src="/" style="width:100%;height:100%;border:0"></iframe>';
  });
  return { page, errors, frame: page.frameLocator('iframe') };
}

try {
  // ---- the lead
  const L = await open('lead', lead);
  await L.frame.locator('button.pf-open').first().waitFor();
  const text = await L.frame.locator('body').innerText();
  for (const t of ['Ship API', 'Launch billing', 'Rahul Mehta', 'Decision:', 'Old cleanup', 'Mark reviewed']) assert.ok(text.includes(t), `the lead's screen shows "${t}"`);
  assert.equal(await L.frame.locator('.pf-mark').count(), 2, 'one marker per dated shared item on the timeline');
  const rows = L.frame.locator('button.pf-open');
  assert.equal(await rows.count(), 3, 'one table row per shared item');
  const focused = () => L.frame.locator('button.pf-open:focus').innerText();
  await rows.first().focus();
  const first = await focused();
  await L.page.keyboard.press('ArrowDown');
  const second = await focused();
  assert.notEqual(second, first, 'ArrowDown moves to the next row');
  await L.page.keyboard.press('ArrowUp');
  assert.equal(await focused(), first, 'ArrowUp returns to the first row');
  await L.page.keyboard.press('Enter');
  assert.equal(await L.frame.locator('.pf-mark[aria-pressed="true"]').count() + await L.frame.locator('tr[aria-selected="true"], tr.sel').count() > 0, true, 'Enter on a row selects it on the timeline and in the table');
  await L.page.setViewportSize({ width: 375, height: 700 });
  const dueAlignment = await L.frame.locator('.pf-table').evaluate((table) => {
    const header = [...table.querySelectorAll('th')].find((th) => th.textContent.trim() === 'Due').getBoundingClientRect();
    const cell = table.querySelector('tbody .tv-c-due').getBoundingClientRect();
    return { visible: cell.width > 0, aligned: Math.abs(cell.left - header.left) < 1 && Math.abs(cell.right - header.right) < 1 };
  });
  assert.deepEqual(dueAlignment, { visible: true, aligned: true }, 'portfolio due dates remain under the Due heading at narrow widths');
  assert.deepEqual(L.errors, []);

  // ---- a limited viewer
  const V = await open('viewer', limited);
  await V.frame.locator('button.pf-open').first().waitFor();
  const seen = await V.frame.locator('body').innerText();
  assert.ok(seen.includes('Ship API') && seen.includes('Launch billing'), 'the viewer sees the shared commitments');
  for (const t of LEAD_ONLY) assert.ok(!seen.includes(t), `the viewer's screen has no "${t}"`);
  assert.equal(await V.frame.getByRole('button', { name: /Mark reviewed/ }).count(), 0);
  assert.deepEqual(V.errors, []);
  console.log('Portfolio view: lead table + timeline + keyboard walk, and a limited viewer with no lead-only text, passed');
} finally { await browser.close(); }
