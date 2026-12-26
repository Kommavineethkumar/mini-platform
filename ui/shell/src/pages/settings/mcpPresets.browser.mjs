// "Add tools › Start from" in a real Chromium: pick Slack, pick a Vault item by its title, save, and see exactly what the
// host is sent (a Vault reference, never the token). A locked Vault shows the unlock line instead of the picker. Both at
// phone width, where nothing may spill sideways. The host is stubbed.
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const json = (route, body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 400, height: 800 } });
  await page.routeWebSocket('**/*', (ws) => ws.close());
  const puts = [];
  let locked = false;
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== process.env.TEST_BASE_URL) return route.abort();
    const { pathname } = url;
    if (pathname === '/api/v1/mcp/servers' && route.request().method() === 'GET') return json(route, { path: '/profile/mcp.json', servers: [] });
    if (pathname.startsWith('/api/v1/mcp/servers/') && route.request().method() === 'PUT') {
      puts.push({ name: decodeURIComponent(pathname.split('/').pop()), body: JSON.parse(route.request().postData() ?? '{}') });
      return json(route, { name: 'slack', transport: 'stdio', command: 'npx', args: ['-y', 'slack-mcp-server@1.3.0'], env: {}, headers: {}, enabled: true, consented: false, status: 'needs_consent', sideEffect: 'external', tools: [] });
    }
    if (pathname === '/api/v1/vault/status') return json(route, { initialized: true, locked, itemCount: 2 });
    if (pathname === '/api/v1/vault/items') {
      return locked ? json(route, { error: { code: 'locked', message: 'The Vault is locked.' } }, 423)
        : json(route, [{ id: 'vi_9', kind: 'login', title: 'Zed login', createdAt: 1, updatedAt: 1 }, { id: 'vi_1', kind: 'api_key', title: 'Work Slack', createdAt: 1, updatedAt: 1 }]);
    }
    if (pathname.startsWith('/api/')) return json(route, pathname === '/api/v1/relay' ? { status: { state: 'stopped', sessions: 0 } } : pathname === '/api/v1/settings' ? {} : []);
    return route.continue();
  });
  await page.goto(`${process.env.TEST_BASE_URL}/lab/band/index.html`);
  await page.waitForFunction(() => window.__lab);
  await page.evaluate(async () => {
    await (await import('/src/api/client.ts')).bootstrap();
    window.__lab.store.vaultLocked.value = false;
    window.__lab.store.openCore('settings', 'mcp-servers', { section: 'mcp-servers' });
  });

  await page.getByRole('button', { name: 'Add tools', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.waitFor();
  await dialog.getByLabel('Start from').selectOption({ label: 'Slack' });
  assert.equal(await dialog.getByLabel('Name').inputValue(), 'slack');
  assert.equal(await dialog.getByLabel('Arguments').inputValue(), '-y slack-mcp-server@1.3.0 --transport stdio');
  const token = dialog.getByLabel('Slack token');
  await token.waitFor();
  await token.locator('option', { hasText: 'Work Slack' }).waitFor({ state: 'attached' });
  assert.deepEqual(await token.locator('option').allTextContents(), ['Choose an item', 'Work Slack', 'Zed login'], 'items are listed by title, sorted');
  assert.doesNotMatch(await dialog.textContent(), /vi_\d/, 'no item id is shown');

  await dialog.getByRole('button', { name: 'Continue' }).click();
  await dialog.getByText('Pick the Slack token from your Vault.').waitFor();
  assert.deepEqual(puts, [], 'nothing is saved without a token');

  await token.selectOption({ label: 'Work Slack' });
  const spill = await dialog.evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth, page: document.documentElement.scrollWidth, view: window.innerWidth }));
  assert.ok(spill.scroll <= spill.client + 1 && spill.page <= spill.view, `nothing spills sideways at 400 px: ${JSON.stringify(spill)}`);
  await dialog.getByRole('button', { name: 'Continue' }).click();
  // The question comes next, with exactly what would run.
  await dialog.getByText('npx -y slack-mcp-server@1.3.0', { exact: true }).waitFor();
  await dialog.getByRole('button', { name: 'Not now' }).click();
  await dialog.waitFor({ state: 'detached' });
  assert.equal(puts.length, 1);
  assert.equal(puts[0].name, 'slack');
  assert.deepEqual(puts[0].body.env, { SLACK_MCP_XOXP_TOKEN: 'vault:vi_1' });
  assert.deepEqual(puts[0].body.args, ['-y', 'slack-mcp-server@1.3.0', '--transport', 'stdio']);

  // A locked Vault: the unlock line, no picker.
  locked = true;
  await page.evaluate(() => { window.__lab.store.vaultLocked.value = true; });
  await page.getByRole('button', { name: 'Add tools', exact: true }).click();
  await dialog.waitFor();
  await dialog.getByLabel('Start from').selectOption({ label: 'Figma' });
  await dialog.getByText('Unlock your Vault to pick your Figma token.').waitFor();
  assert.equal(await dialog.getByLabel('Figma token').count(), 0, 'no picker while the Vault is locked');
  assert.equal(await dialog.getByRole('button', { name: 'Open Vault' }).count(), 1);
} finally {
  await browser.close();
}
