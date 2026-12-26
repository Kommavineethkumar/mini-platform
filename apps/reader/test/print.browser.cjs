// The Print dialog in the real browser (Task 19b): the More menu item and Ctrl/Cmd+P open it, the engine's job fills
// .print-root, and under print media every page of the job gets a sheet of its own. Headless Chrome fires `beforeprint`
// inside window.print() and never fires `afterprint` by itself, so window.print is replaced here by a function that
// dispatches `beforeprint` and counts; a case that needs `afterprint` dispatches it.
const assert = require('node:assert/strict');
const { run } = require('./browser-kit.cjs');

run('print', async ({ page, openDoc, until, goto, reports, readerInfo, percent }) => {
  const MORE = 'button[aria-label="More"]';
  const MENU = '[role="menu"][aria-label="More"]';
  const DIALOG = '[role="dialog"][aria-label="Print"]';
  const ROOT = '.print-root';

  /** window.print becomes a function that counts and dispatches beforeprint, or (quiet) one that does nothing. */
  const stubPrint = (quiet) => page.evaluate((q) => {
    window.__prints = 0;
    window.print = () => { window.__prints++; if (!q) window.dispatchEvent(new Event('beforeprint')); };
  }, !!quiet);
  const prints = () => page.evaluate(() => window.__prints ?? 0);
  const dialogs = () => page.evaluate(() => [...document.querySelectorAll('[role="dialog"]')].map((d) => d.getAttribute('aria-label')));
  const isOpen = () => page.evaluate((s) => !!document.querySelector(s), DIALOG);
  const onlyPrint = (what) => until(`${what}: exactly one dialog, titled Print, with focus inside it`,
    (s) => { const d = document.querySelectorAll('[role="dialog"]'); return d.length === 1 && d[0].matches(s) && d[0].contains(document.activeElement); }, DIALOG)
    .catch(async (e) => { throw new Error(`${e.message} (open: ${JSON.stringify(await dialogs())})`); });
  const closed = (what) => until(`${what}: the Print dialog to be gone`, (s) => !document.querySelector(s), DIALOG);
  const blur = () => page.evaluate(() => document.activeElement?.blur());
  const moreItem = async (label) => {
    await page.click(MORE);
    await until('the More menu to open', (m) => !!document.querySelector(m), MENU);
    await page.click(`${MENU} [role="menuitem"]:text-is("More…")`);
    await page.click(`${MENU} [role="menuitem"]:text-is("${label}")`);
  };
  const chooseRadio = (name) => page.click(`${DIALOG} label:has(input[type="radio"]):has-text("${name}")`);
  const printButton = () => page.locator(`${DIALOG} button:text-is("Print")`);
  const root = () => page.evaluate((s) => {
    const r = document.querySelector(s);
    return r ? { images: r.querySelectorAll('img').length, sheets: r.querySelectorAll('.print-page').length, display: getComputedStyle(r).display } : null;
  }, ROOT);
  const afterPrint = () => page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
  const rootGone = (what) => until(`${what}: the print container to be gone`, (s) => !document.querySelector(s) && !document.body.hasAttribute('data-printing'), ROOT);
  /** Pick a page range in the dialog and print it; resolves once window.print was called. */
  const printRange = async (text) => {
    await chooseRadio('Pages');
    await page.fill(`${DIALOG} input[aria-label="Page range"]`, text);
    await printButton().click();
    await until(`the engine to call window.print for ${text}`, () => window.__prints > 0);
  };

  await until('the start screen', () => !!document.querySelector('.empty-state'));

  // ---- P0. no document: Ctrl+P does nothing -------------------------------------------------------------------------
  await stubPrint();
  await blur();
  await page.keyboard.press('Control+p');
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  assert.equal(await isOpen(), false, 'P0: no Print dialog without a document');

  await openDoc('docs/long.pdf', 1);
  await reports('P0: the document is open', 1);
  await stubPrint();

  // ---- P1. More → Print opens the dialog with focus inside it; Escape closes it and focus returns to More ------------
  {
    await page.click(MORE);
    await until('P1: the More menu to open', (m) => !!document.querySelector(m), MENU);
    await page.click(`${MENU} [role="menuitem"]:text-is("More…")`);
    await until('P1: More… to move focus to Print', () => document.activeElement?.textContent.trim() === 'Print');
    const items = await page.evaluate((m) => [...document.querySelectorAll(`${m} [role^="menuitem"]`)].map((e) => e.textContent.trim()), MENU);
    const at = items.indexOf('Print');
    assert.ok(at > 0 && items[at - 1] === 'Save a copy' && items[at + 1] === 'Present', `P1: Print opens the rows behind More…, between Save a copy and Present (${JSON.stringify(items)})`);
    const keys = await page.evaluate((m) => [...document.querySelectorAll(`${m} [role="menuitem"]`)].find((e) => e.textContent.trim() === 'Print').getAttribute('aria-keyshortcuts'), MENU);
    assert.match(String(keys), /P/i, `P1: the item announces its key (${keys})`);
    await page.click(`${MENU} [role="menuitem"]:text-is("Print")`);
    await onlyPrint('P1, from the More menu');
    assert.equal(await page.evaluate((m) => !!document.querySelector(m), MENU), false, 'P1: opening Print closes the More menu');
    assert.equal(await prints(), 0, 'P1: opening the dialog prints nothing');
    await page.keyboard.press('Escape');
    await closed('P1, on Escape');
    await until('P1: focus to be back on More', (s) => document.activeElement === document.querySelector(s), MORE);
  }

  // ---- P2. Ctrl+P (and Meta+P) open it, from the find field too; a second one leaves one dialog; reader keys are silent ----
  {
    for (const chord of ['Control+p', 'Meta+p']) {
      await blur();
      await page.keyboard.press(chord);
      await onlyPrint(`P2, ${chord}`);
      await page.keyboard.press('Escape');
      await closed(`P2, ${chord}`);
    }
    await blur();
    await page.keyboard.press('Control+f');
    await until('P2: the find field to take focus', () => document.activeElement?.matches('input'));
    await page.keyboard.press('Control+p');
    await onlyPrint('P2, from the find field');
    await page.keyboard.press('Control+p');
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    await onlyPrint('P2, after a second Ctrl+P');
    // The page takes the chord itself: the browser's own print dialog must not open under ours.
    const prevented = await page.evaluate(() => {
      const e = new KeyboardEvent('keydown', { key: 'p', ctrlKey: true, bubbles: true, cancelable: true });
      document.activeElement.dispatchEvent(e);
      return e.defaultPrevented;
    });
    assert.equal(prevented, true, 'P2: a second Ctrl+P while the dialog is open is preventDefault-ed');
    await onlyPrint('P2, after the dispatched Ctrl+P');
    const snap = () => page.evaluate(() => ({ url: location.href, count: document.querySelectorAll('[role="dialog"]').length, side: !!document.querySelector('aside.side[aria-label="Document navigation"]') }));
    const before = await snap();
    for (const k of ['s', 'r', 'ArrowRight', 'ArrowDown']) { await page.keyboard.press(k); }
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    const after = await snap();
    assert.deepEqual(after, before, 'P2: S, R and the arrow keys do nothing under the dialog (dialogs, address, sidebar unchanged)');
    // Typing in the range field: the digits, "-", "+" and a space are text there, not reader keys.
    await chooseRadio('Pages');
    await page.click(`${DIALOG} input[aria-label="Page range"]`);
    const zoom0 = await percent();
    const page0 = (await readerInfo()).page;
    await page.keyboard.type('3-7 +-');
    assert.equal(await page.inputValue(`${DIALOG} input[aria-label="Page range"]`), '3-7 +-', 'P2: the keys went into the range field');
    assert.equal(await percent(), zoom0, 'P2: typing in the range field leaves the zoom alone');
    assert.equal((await readerInfo()).page, page0, 'P2: typing in the range field leaves the page alone');
    await page.keyboard.press('Escape');
    await closed('P2, end');
    await page.keyboard.press('Escape');
    await blur();
  }

  // ---- P3. one overlay at a time -------------------------------------------------------------------------------------
  {
    const only = (what, title) => until(`${what}: exactly one dialog, titled ${title}`,
      (t) => { const d = document.querySelectorAll('[role="dialog"]'); return d.length === 1 && d[0].getAttribute('aria-label') === t; }, title)
      .catch(async (e) => { throw new Error(`${e.message} (open: ${JSON.stringify(await dialogs())})`); });
    const size = page.viewportSize();
    await page.setViewportSize({ width: 1920, height: 1080 });
    try {
      await until('P3: the 1920 px window', () => window.innerWidth === 1920);
      await blur();
      await page.keyboard.press('Control+i');
      await only('P3, Properties', 'Properties');
      await moreItem('Print');
      await onlyPrint('P3, Print over Properties');
      // The Print dialog is modal: its scrim covers the bar, so no other sheet can be reached by mouse while it is open.
      await page.keyboard.press('Control+i');
      await onlyPrint('P3, Ctrl+I leaves the Print dialog alone');
      await page.keyboard.press('Escape');
      await closed('P3');
      await blur();
      await page.keyboard.press('?');
      await only('P3, Keyboard shortcuts', 'Keyboard shortcuts');
      const row = await page.evaluate(() => /Print/.test(document.querySelector('[role="dialog"][aria-label="Keyboard shortcuts"]').textContent));
      assert.ok(row, 'P3: the shortcuts sheet lists Print, from the key table');
      await moreItem('Print');
      await onlyPrint('P3, Print over the shortcuts sheet');
      await page.keyboard.press('Escape');
      await closed('P3, end');
      await blur();
    } catch (e) { console.error('P3 failed:', e.message); throw e;
    } finally {
      await page.setViewportSize(size);
      await until('P3: the window back at its size', (w) => window.innerWidth === w, size.width);
    }
  }

  // ---- P4. the current page: one call, the dialog closes, one image, hidden on screen, gone after afterprint ----------
  {
    await goto(4);
    await reports('P4: page 4', 4);
    await stubPrint();
    await blur();
    await page.keyboard.press('Control+p');
    await onlyPrint('P4');
    await chooseRadio('Current page');
    await printButton().click();
    await until('P4: window.print to be called', () => window.__prints > 0);
    await closed('P4, once printed');
    assert.equal(await prints(), 1, 'P4: window.print is called once');
    await until('P4: the one image to be loaded', (s) => document.querySelectorAll(`${s} img`).length === 1, ROOT);
    const r = await root();
    assert.deepEqual([r.images, r.display], [1, 'none'], 'P4: one image, the container not displayed on screen');
    await afterPrint();
    await rootGone('P4, after afterprint');
  }

  // ---- P5. a range of two pages: two images, in page order -----------------------------------------------------------
  {
    await stubPrint();
    await blur();
    await page.keyboard.press('Control+p');
    await onlyPrint('P5');
    await printRange('2-3');
    await closed('P5, once printed');
    const r = await root();
    assert.deepEqual([r.images, r.sheets], [2, 2], 'P5: two pages, two sheets');
    await afterPrint();
    await rootGone('P5');
  }

  // ---- P6. print media, a job of four pages: one sheet each, none empty, none clipped; measured with page.pdf() --------
  {
    const PAGES = 4;
    await stubPrint();
    await blur();
    await page.keyboard.press('Control+p');
    await onlyPrint('P6');
    await printRange(`1-${PAGES}`);
    await closed('P6, once printed');
    await until('P6: every image to be loaded', ([s, n]) => [...document.querySelectorAll(`${s} img`)].filter((i) => i.complete && i.naturalWidth > 0).length === n, [ROOT, PAGES]);
    await page.emulateMedia({ media: 'print' });
    try {
      const view = await page.evaluate(() => {
        const vh = window.innerHeight;
        const sheets = [...document.querySelectorAll('.print-root .print-page')].map((s) => { const r = s.getBoundingClientRect(); return { h: Math.round(r.height), vh }; });
        const hidden = [...document.body.children].filter((c) => !c.matches('.print-root') && getComputedStyle(c).display !== 'none').map((c) => `${c.tagName}.${c.className}`);
        const rootDisplay = getComputedStyle(document.querySelector('.print-root')).display;
        const clip = { html: getComputedStyle(document.documentElement).height, bodyOverflow: getComputedStyle(document.body).overflow, scrollH: document.documentElement.scrollHeight };
        return { sheets, hidden, rootDisplay, clip };
      });
      assert.deepEqual(view.hidden, [], `P6: nothing but the print container shows under print media (${JSON.stringify(view.hidden)})`);
      assert.notEqual(view.rootDisplay, 'none', 'P6: the print container shows under print media');
      assert.equal(view.sheets.length, PAGES, 'P6: one sheet per page');
      const pdf = await page.pdf({ format: 'Letter', printBackground: true });
      const counted = (pdf.toString('latin1').match(/\/Type\s*\/Page[^s]/g) || []).length;
      console.log(`print: P6 measured: ${PAGES} pages in the job, ${counted} pages in page.pdf(); html height ${view.clip.html}, body overflow ${view.clip.bodyOverflow}, scrollHeight ${view.clip.scrollH}`);
      assert.equal(counted, PAGES, `P6: page.pdf() has exactly the job's ${PAGES} pages, each on its own sheet and no empty one at the end`);
    } finally {
      await page.emulateMedia({ media: 'screen' });
    }
    await afterPrint();
    await rootGone('P6');
  }

  // ---- P7. window.print does nothing: after PRINT_CHECK_MS the dialog says printing isn't available ------------------
  {
    await stubPrint(true);
    await blur();
    await page.keyboard.press('Control+p');
    await onlyPrint('P7');
    await chooseRadio('Current page');
    await printButton().click();
    await until('P7: the unavailable message', (s) => /isn't available/.test(document.querySelector(`${s} [role="alert"]`)?.textContent ?? ''), DIALOG);
    // The dialog moves focus in an effect after the phase changes: wait on the state, not a sleep.
    await until('P7: focus inside the dialog, not on the page body', (s) => document.activeElement !== document.body && document.querySelector(s).contains(document.activeElement), DIALOG);
    assert.ok(await prints() >= 1, 'P7: the engine did ask the browser to print');
    const [download] = await Promise.all([page.waitForEvent('download'), page.click(`${DIALOG} button:text-is("Save a copy")`)]);
    assert.equal(download.suggestedFilename(), 'long.pdf', 'P7: Save a copy offers the document');
    await download.delete();
    await closed('P7, after Save a copy');
    await rootGone('P7');
  }

  // ---- P8. Cancel while preparing stops the job; a document change or Close PDF drops the dialog -------------------------
  {
    // The job is held from the test: the engine turns each page into an image with canvas.toBlob, and while the test
    // holds that call the job is certainly still preparing (no page done, window.print not called). Range 1-3 is
    // enough because even one page cannot finish while the hold is on. The hold is always released in a finally.
    const hold = () => page.evaluate(() => {
      const orig = HTMLCanvasElement.prototype.toBlob;
      let open;
      const gate = new Promise((r) => { open = r; });
      window.__release = () => { HTMLCanvasElement.prototype.toBlob = orig; open(); };
      HTMLCanvasElement.prototype.toBlob = function (...a) { gate.then(() => orig.apply(this, a)); };
    });
    const release = () => page.evaluate(() => window.__release && window.__release());
    const cancelWhilePreparing = async (how, act) => {
      const what = `P8, ${how} while preparing`;
      await stubPrint();
      await blur();
      await page.click(MORE);
      await until(`${what}: the More menu to open`, (m) => !!document.querySelector(m), MENU);
      await page.click(`${MENU} [role="menuitem"]:text-is("More…")`);
      await page.click(`${MENU} [role="menuitem"]:text-is("Print")`);
      await onlyPrint(what);
      await hold();
      try {
        await chooseRadio('Pages');
        await page.fill(`${DIALOG} input[aria-label="Page range"]`, '1-3');
        await printButton().click();
        await until(`${what}: the preparing line`, (s) => !!document.querySelector(`${s} [role="status"]`), DIALOG);
        // The dialog moves focus in an effect after the phase changes, so this is a wait on the state, not a sleep.
        await until(`${what}: focus inside the dialog`, (s) => document.querySelector(s).contains(document.activeElement), DIALOG);
        await act();
        await closed(what);
        assert.equal(await prints(), 0, `${what}: nothing was printed`);
        assert.equal(await page.evaluate((s) => document.activeElement === document.querySelector(s), MORE), true, `${what}: focus is back on the More button`);
      } finally {
        await release();
      }
      // The held job now wakes up, sees it was stopped and removes its container; the page is never printed.
      await rootGone(what);
      assert.equal(await prints(), 0, `${what}: the stopped job never printed`);
    };
    await cancelWhilePreparing('Cancel', () => page.click(`${DIALOG} button:text-is("Cancel")`));
    await cancelWhilePreparing('Escape', () => page.keyboard.press('Escape'));
    await cancelWhilePreparing('a click on the scrim', () => page.mouse.click(4, 4));
    await cancelWhilePreparing('the close button', () => page.click(`${DIALOG} button[aria-label="Close"]`));

    // a job that finished preparing: window.print was called, the dialog stays until afterprint
    await stubPrint();
    await blur();
    await page.keyboard.press('Control+p');
    await onlyPrint('P8, once printed');
    await printRange('1-3');
    await afterPrint();
    await closed('P8, once printed');
    await rootGone('P8, once printed');

    // another document replaces the one the dialog was opened for
    await stubPrint();
    await blur();
    await page.keyboard.press('Control+p');
    await onlyPrint('P8, before another document');
    await openDoc('docs/viewer.pdf', 1);
    await closed('P8, on another document');
    await rootGone('P8, on another document');
    assert.equal(await prints(), 0, 'P8: nothing was printed for the replaced document');

    // Close PDF
    await blur();
    await page.keyboard.press('Control+p');
    await onlyPrint('P8, before Close PDF');
    await page.evaluate(() => document.querySelector('button[aria-label="More"]').click());
    await until('P8: the More menu to open', (m) => !!document.querySelector(m), MENU);
    await page.evaluate((m) => [...document.querySelectorAll(`${m} [role="menuitem"]`)].find((e) => e.textContent.trim() === 'Close PDF').click(), MENU);
    await closed('P8, on Close PDF');
    await rootGone('P8, on Close PDF');
    await until('P8: the start screen', () => !!document.querySelector('.empty-state'));
    await openDoc('docs/long.pdf', 1);
    await reports('P8: reopened', 1);
  }

  // ---- P9. a narrow window: the dialog and its buttons stay inside it, with no sideways scroll ---------------------------
  {
    const size = page.viewportSize();
    await page.setViewportSize({ width: 360, height: 640 });
    try {
      await until('P9: the 360 px window', () => window.innerWidth === 360);
      await stubPrint();
      await blur();
      await page.keyboard.press('Control+p');
      await onlyPrint('P9');
      const fit = await page.evaluate((s) => {
        const d = document.querySelector(s).getBoundingClientRect();
        const bs = [...document.querySelectorAll(`${s} button`)].map((b) => b.getBoundingClientRect());
        const inside = (r) => r.left >= 0 && r.right <= window.innerWidth && r.top >= 0 && r.bottom <= window.innerHeight;
        return { dialog: inside(d), buttons: bs.every(inside), scroll: document.documentElement.scrollWidth <= window.innerWidth };
      }, DIALOG);
      assert.deepEqual(fit, { dialog: true, buttons: true, scroll: true }, 'P9: the dialog fits a 360 px window');
      await page.keyboard.press('Escape');
      await closed('P9');
    } finally {
      await page.setViewportSize(size);
      await until('P9: the window back at its size', (w) => window.innerWidth === w, size.width);
    }
  }
});
