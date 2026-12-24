// The approval card for "start a tool" in a real Chromium: the exact command, where it runs, how to stop it, and only
// Don't allow and Allow once, at phone width with nothing spilling sideways. Allow once sends one decision. The host is stubbed.
// The Chat end to end (a model asks to connect, the person allows, the run carries on) is not run here: it needs a model
// and a host with the tool set up; that part is covered by the loop tests with a fake platform and the host's own tests.
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const json = (route, body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
const request = {
  id: 'req_c1', kind: 'capability', capability: 'mcp', action: 'cap:mcp.start', actor: { kind: 'agent', runId: 'run_1', appId: 'dev.mini.agent' },
  summary: 'Agent wants to start the linear tool', risk: 'high', status: 'pending', limits: {}, createdAt: Date.now(), expiresAt: Date.now() + 600_000, routedTo: 'user',
  detail: { server: 'linear', hash: 'h', transport: 'stdio', op: 'start', envNames: ['LINEAR_API_KEY'], headerNames: [], command: 'npx', args: ['-y', 'linear-mcp@1.0.0'], cwd: null },
};

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 400, height: 800 } });
  await page.routeWebSocket('**/*', (ws) => ws.close());
  const decisions = [];
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== process.env.TEST_BASE_URL) return route.abort();
    const { pathname } = url;
    if (pathname === '/api/v1/requests/req_c1/decide' && route.request().method() === 'POST') {
      decisions.push(JSON.parse(route.request().postData() ?? '{}'));
      return json(route, { ...request, status: 'allowed' });
    }
    if (pathname === '/api/v1/requests') return json(route, [request]);
    if (pathname.startsWith('/api/')) return json(route, pathname === '/api/v1/relay' ? { status: { state: 'stopped', sessions: 0 } } : pathname === '/api/v1/settings' ? {} : []);
    return route.continue();
  });
  await page.goto(`${process.env.TEST_BASE_URL}/lab/band/index.html`);
  await page.waitForFunction(() => window.__lab);
  await page.evaluate(async (r) => {
    await (await import('/src/api/client.ts')).bootstrap();
    window.__lab.store.pendingRequests.value = [r];
    window.__lab.store.reviewRequestId.value = r.id;
  }, request);

  const card = page.locator('.approval-card');
  await card.waitFor();
  const text = await card.textContent();
  assert.match(text, /Start the linear tool/);
  assert.match(text, /On this computer/);
  assert.match(text, /Stop it in Settings/);
  assert.doesNotMatch(text, /MCP/, 'no codename words');
  assert.equal((await page.locator('.ac-preview').textContent()).trim(), 'npx -y linear-mcp@1.0.0', 'the exact command is shown');
  const labels = (await page.locator('.trust-offer').allTextContents()).map((t) => t.trim());
  assert.deepEqual(labels, ["Don't allow", 'Allow once']);

  const spill = await card.evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth, page: document.documentElement.scrollWidth, view: window.innerWidth }));
  assert.ok(spill.scroll <= spill.client + 1 && spill.page <= spill.view, `nothing spills sideways at 400 px: ${JSON.stringify(spill)}`);

  // A grant button is held for a moment before it works.
  await page.waitForTimeout(800);
  await page.getByRole('button', { name: 'Allow once', exact: true }).click();
  await page.waitForFunction(() => true);
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.equal(decisions.length, 1, 'one decision is sent');
  assert.equal(decisions[0].decision, 'allow_once');
} finally {
  await browser.close();
}
