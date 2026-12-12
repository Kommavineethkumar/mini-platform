import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true });
try {
  for (const width of [390, 1200]) {
    const page = await browser.newPage({ viewport: { width, height: 600 } });
    await page.routeWebSocket('**/*', (ws) => ws.close());
    await page.route('**/*', (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== process.env.TEST_BASE_URL) return route.abort();
      if (url.pathname.startsWith('/api/')) return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(url.pathname === '/api/v1/relay' ? { status: { state: 'stopped', sessions: 0 } } : url.pathname === '/api/v1/settings' ? { 'appearance.look': 'liquid' } : []) });
      return route.continue();
    });
    await page.goto(`${process.env.TEST_BASE_URL}/lab/band/index.html`);
    await page.waitForFunction(() => window.__lab);
    await page.evaluate(async () => {
      await (await import('/src/api/client.ts')).bootstrap();
      const glass = await import('/src/state/glass.ts'); glass.setGlassSupported(true); glass.lookPref.value = 'liquid';
      window.__lab.store.navigate('settings');
    });
    if (width === 390) {
      // SET-37: a phone-width Settings opened with no section named shows the section list alone, full height.
      await page.getByRole('button', { name: 'Appearance', exact: true }).waitFor();
      const list = await page.locator('.set-layout').evaluate((el) => ({ body: getComputedStyle(el.querySelector('nav + div')).display, back: getComputedStyle(el.querySelector('.set-back-bar')).display, nav: el.querySelector('nav').getBoundingClientRect().height, pane: el.getBoundingClientRect().height }));
      assert.equal(list.body, 'none', 'the section list stands alone at phone width');
      assert.ok(list.nav >= list.pane - 2, `the section list fills the pane: ${JSON.stringify(list)}`);
    } else {
      await page.getByRole('heading', { name: 'General', exact: true }).waitFor();
    }
    await page.getByRole('button', { name: 'Appearance', exact: true }).click();
    await page.getByRole('heading', { name: 'Appearance', exact: true }).waitFor();
    const layout = await page.locator('.set-layout').evaluate((el) => {
      const nav = el.querySelector('nav').getBoundingClientRect();
      const body = el.querySelector('nav').nextElementSibling.getBoundingClientRect();
      return { direction: getComputedStyle(el).flexDirection, nav: { top: nav.top, bottom: nav.bottom, width: nav.width }, body: { top: body.top, width: body.width } };
    });
    if (width === 390) {
      assert.equal(layout.direction, 'column', 'narrow settings stacks navigation above content');
      // SET-37: a section drilled into stands alone under "‹ Settings", which has the keyboard.
      const drilled = await page.locator('.set-layout').evaluate((el) => ({ nav: getComputedStyle(el.querySelector('nav')).display, back: !!document.activeElement?.classList.contains('set-back'), width: el.querySelector('nav + div').getBoundingClientRect().width }));
      assert.deepEqual({ nav: drilled.nav, back: drilled.back }, { nav: 'none', back: true }, 'a drilled-into section hides the list and focuses the back button');
      assert.ok(drilled.width > 300, JSON.stringify(drilled));
      const overlaps = await page.locator('.set-row').evaluateAll((rows) => rows.some((row) => {
        const [text, control] = [...row.children]; if (!text || !control) return false;
        const a = text.getBoundingClientRect(), b = control.getBoundingClientRect();
        return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
      }));
      assert.equal(overlaps, false, 'setting labels must not overlap controls');
      // D-06: nothing in a narrow Settings is wider than its pane (the Sidebar layout control used to push it 40-60px wider).
      const fit = await page.locator('.set-responsive').evaluate((box) => {
        const r = box.getBoundingClientRect();
        // The section list is a strip that scrolls sideways (every section stays reachable by scrolling): what lies beyond it is clipped, not wider than the pane.
        const scrolls = (e) => { for (let p = e.parentElement; p && p !== box; p = p.parentElement) { const o = getComputedStyle(p).overflowX; if (o === 'auto' || o === 'scroll') return true; } return false; };
        const past = [...box.querySelectorAll('button, select, input, .set-row')].filter((e) => { const b = e.getBoundingClientRect(); return b.width > 0 && b.right > r.right + 1 && !scrolls(e); }).map((e) => (e.textContent || e.tagName).trim().slice(0, 20));
        return { past, layoutWider: box.querySelector('.set-layout').getBoundingClientRect().right > r.right + 1 };
      });
      assert.deepEqual(fit, { past: [], layoutWider: false }, 'narrow Settings fits its pane');
      await page.setViewportSize({ width: 390, height: 300 });
      const sectionHeight = await page.locator('.set-layout > nav + div').evaluate((body) => body.getBoundingClientRect().height);
      assert.ok(sectionHeight >= 80, `short panes retain usable settings content, got ${sectionHeight}px`);
      await page.setViewportSize({ width: 390, height: 600 });
      // Back to the list: the section's own row has the keyboard, and the list has its search.
      await page.getByRole('button', { name: 'Back to Settings' }).click();
      const back = await page.locator('.set-layout').evaluate((el) => ({ body: getComputedStyle(el.querySelector('nav + div')).display, focused: document.activeElement?.textContent?.trim() }));
      assert.deepEqual(back, { body: 'none', focused: 'Appearance' }, '‹ Settings goes back to the list, on the section it left');
      const search = page.getByRole('combobox', { name: 'Search settings' });
      await search.fill('a');
      for (let i = 0; i < 6; i++) await search.press('ArrowDown');
      const visibility = await page.locator('.set-search').evaluate((search) => {
        const nav = search.closest('nav').getBoundingClientRect();
        const list = search.querySelector('[role=listbox]').getBoundingClientRect();
        const selected = search.querySelector('[role=option][aria-selected=true]').getBoundingClientRect();
        const input = search.querySelector('input').getBoundingClientRect();
        return { selected: selected.top >= Math.max(nav.top, list.top) && selected.bottom <= Math.min(nav.bottom, list.bottom), input: input.top >= nav.top && input.bottom <= nav.bottom };
      });
      assert.deepEqual(visibility, { selected: true, input: true }, 'keyboard result and search field remain visible');
      await page.setViewportSize({ width: 390, height: 250 });
      await page.waitForFunction(() => {
        const list = document.querySelector('.set-hits').getBoundingClientRect();
        const selected = document.querySelector('.set-hits [aria-selected=true]').getBoundingClientRect();
        return selected.top >= list.top && selected.bottom <= list.bottom;
      }, null, { timeout: 2000 });
      await search.fill('');
      await page.setViewportSize({ width: 390, height: 300 });
      await search.fill('a');
      for (let i = 0; i < 6; i++) await search.press('ArrowDown');
      for (const height of [300, 250]) {
        await page.setViewportSize({ width: 390, height });
        await page.waitForFunction(() => {
          const search = document.querySelector('.set-search');
          const list = search.querySelector('[role=listbox]').getBoundingClientRect();
          const selected = search.querySelector('[role=option][aria-selected=true]').getBoundingClientRect();
          return selected.top >= list.top && selected.bottom <= list.bottom;
        }, null, { timeout: 2000 });
        const shortVisibility = await page.locator('.set-search').evaluate((search) => {
          const nav = search.closest('nav').getBoundingClientRect();
          const list = search.querySelector('[role=listbox]').getBoundingClientRect();
          const selected = search.querySelector('[role=option][aria-selected=true]').getBoundingClientRect();
          const input = search.querySelector('input').getBoundingClientRect();
          return { selected: selected.top >= Math.max(nav.top, list.top) && selected.bottom <= Math.min(nav.bottom, list.bottom), input: input.top >= nav.top && input.bottom <= nav.bottom };
        });
        assert.deepEqual(shortVisibility, { selected: true, input: true }, `${height}px panes show keyboard result and search field`);
      }
      await search.press('Escape');
      const inputVisible = await search.evaluate((input) => {
        const i = input.getBoundingClientRect(), n = input.closest('nav').getBoundingClientRect();
        return i.top >= n.top && i.bottom <= n.bottom;
      });
      assert.ok(inputVisible, 'clearing search in a short pane keeps the search input visible');
    } else {
      assert.equal(layout.direction, 'row', 'desktop keeps sidebar navigation');
      // PEARL-6: the search field's left edge lines up with the "Settings" heading and the section icons, whatever the frame.
      for (const frame of [null, 'island', 'dial', 'lamp']) {
        const edges = await page.evaluate((f) => {
          if (f) document.documentElement.setAttribute('data-frame', f); else document.documentElement.removeAttribute('data-frame');
          const nav = document.querySelector('.set-layout > nav');
          const input = nav.querySelector('.set-search-f .inp').getBoundingClientRect();
          const head = nav.querySelector('.set-title');
          const r = document.createRange(); r.selectNodeContents(head);
          const icon = nav.querySelector('.row svg').getBoundingClientRect();
          const n = nav.getBoundingClientRect();
          return { input: input.left, head: r.getBoundingClientRect().left, icon: icon.left, rightInset: n.right - input.right, leftInset: input.left - n.left };
        }, frame);
        assert.ok(Math.abs(edges.input - edges.head) <= 1 && Math.abs(edges.input - edges.icon) <= 1, `search field lines up with heading and icons (${frame ?? 'classic'}): ${JSON.stringify(edges)}`);
        assert.ok(Math.abs(edges.rightInset - edges.leftInset) <= 1, `search field keeps the same inset on both sides (${frame ?? 'classic'}): ${JSON.stringify(edges)}`);
      }
      await page.evaluate(() => document.documentElement.removeAttribute('data-frame'));
      // B01: row dividers are straight (no radius on the rows themselves).
      const curled = await page.locator('.set-row').evaluateAll((rows) => rows.filter((r) => !r.classList.contains('set-flash') && parseFloat(getComputedStyle(r).borderTopLeftRadius) > 0).length);
      assert.equal(curled, 0, 'Settings rows draw straight dividers');
      // B02: a dropdown in a row has no second visible label and sits on the row's centre line, like the toggles and buttons.
      await page.waitForFunction(() => document.querySelectorAll('.set-row > :last-child select').length >= 2, null, { timeout: 5000 });
      const selects = await page.locator('.set-row').evaluateAll((rows) => rows.filter((r) => r.querySelector(':scope > :last-child select')).map((r) => {
        const t = r.querySelector(':scope > .tx').getBoundingClientRect(), c = r.querySelector(':scope > :last-child').getBoundingClientRect();
        return { id: r.dataset.settingId || r.id || r.querySelector(':scope > .tx')?.textContent?.slice(0, 30), w: innerWidth, wrapped: c.top >= t.bottom - 1, label: !!r.querySelector(':scope > :last-child label.lbl'), off: Math.abs((t.top + t.height / 2) - (c.top + c.height / 2)) };
      }));
      assert.ok(selects.length >= 2, `Appearance has dropdown rows, got ${selects.length}`);
      for (const s of selects) assert.ok(!s.label && (s.wrapped || s.off <= 1.5), `dropdown row centred with one title: ${JSON.stringify(s)}`);
      // B09: a section list taller than its pane says so (the cut edge fades).
      const more = await page.locator('.set-layout > nav').evaluate((nav) => ({ scrolls: nav.scrollHeight > nav.clientHeight + 2, cue: nav.dataset.more ?? '' }));
      if (more.scrolls) assert.ok(more.cue === 'below' || more.cue === 'both', `scrolling section list shows a cue: ${JSON.stringify(more)}`);
      const search = page.getByRole('combobox', { name: 'Search settings' });
      await search.fill('a');
      for (let i = 0; i < 16; i++) await search.press('ArrowDown');
      const visible = await page.locator('.set-search').evaluate((search) => {
        const nav = search.closest('nav').getBoundingClientRect();
        const list = search.querySelector('[role=listbox]').getBoundingClientRect();
        const selected = search.querySelector('[role=option][aria-selected=true]').getBoundingClientRect();
        return selected.top >= Math.max(nav.top, list.top) && selected.bottom <= Math.min(nav.bottom, list.bottom);
      });
      assert.ok(visible, 'desktop keyboard result remains visible');
      await search.fill('');
      await page.locator('.set-responsive').evaluate((el) => { el.style.flex = '0 0 180px'; });
      await search.fill('a');
      for (let i = 0; i < 12; i++) await search.press('ArrowDown');
      const shortDesktop = await page.locator('.set-search').evaluate((search) => {
        const nav = search.closest('nav').getBoundingClientRect();
        const selected = search.querySelector('[role=option][aria-selected=true]').getBoundingClientRect();
        return selected.top >= nav.top && selected.bottom <= nav.bottom;
      });
      assert.ok(shortDesktop, 'wide short panes keep the selected search result visible');
      await search.fill('');
      await page.locator('.set-responsive').evaluate((el) => { el.style.flex = ''; el.style.width = '390px'; });
      assert.equal(await page.locator('.set-layout').evaluate((el) => getComputedStyle(el).flexDirection), 'column', 'a narrow pane responds independently of window width');
    }
    await page.close();
  }
  console.log('Settings responsive layout checks passed');
} finally { await browser.close(); }
