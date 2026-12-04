// A workspace PDF over 4 MiB in the browser (Task 17b, ruling 17b-i): `docs/big.pdf` (built by the kit) is opened the
// way the desktop app opens anything that big - read in 2 MiB slices through host.fs - and saved as a copy while its
// reads are held, let through one at a time, failed or abandoned. Run with `pnpm test:browser`.
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { run, BIG_PDF } = require('./browser-kit.cjs');

const BIG = 'docs/big.pdf';
const MIB = 1024 * 1024;

run('ranged', async ({ page, openDoc, readerInfo, until, allDrawn, reports }) => {
  const MORE = 'button[aria-label="More"]';
  const ITEM = '[role="menu"][aria-label="More"] [role="menuitem"]';
  const STRIP = '.notice[role="status"]';
  const ALERT = '[role="alert"].notice';
  const reads = () => page.evaluate((p) => window.__reads.filter(([q]) => q === p), BIG);
  const percent = () => page.evaluate((s) => { const e = document.querySelector(`${s} .pct`); return e ? Number.parseInt(e.textContent, 10) : null; }, STRIP);
  const box = (sel) => page.evaluate((s) => { const e = document.querySelector(s); if (!e) return null; const r = e.getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, w: innerWidth, h: innerHeight }; }, sel);
  const inside = (b) => !!b && b.left >= 0 && b.top >= 0 && b.right <= b.w && b.bottom <= b.h && b.right > b.left && b.bottom > b.top;
  /** The More menu's copy item: its text and whether it is disabled; the menu is closed again afterwards. */
  const copyItem = async () => {
    await page.click(MORE);
    const item = await page.evaluate((s) => { const e = [...document.querySelectorAll(s)].find((x) => /^(Save a copy|Preparing copy…)$/.test(x.textContent.trim())); return e && { text: e.textContent.trim(), disabled: e.disabled }; }, ITEM);
    await page.keyboard.press('Escape');
    await until('the More menu to close', () => !document.querySelector('[role="menu"][aria-label="More"]'));
    return item;
  };
  const saveACopy = async () => { await page.click(MORE); await page.click(`${ITEM}:text-is("Save a copy")`); };
  /** No download arrives within a bounded wait. */
  const noDownload = async (what) => {
    const got = await page.waitForEvent('download', { timeout: 1500 }).then((d) => d, () => null);
    assert.equal(got && got.suggestedFilename(), null, `${what}: no download`);
  };
  const waiting = () => page.evaluate((p) => window.__waiting(p), BIG);
  const untilWaiting = (what) => until(`${what}: a read of big.pdf to be held`, (p) => window.__waiting(p) > 0, BIG);
  /** Open `path` and wait until it is the open document (reader.open.v1 answers once it is). */
  const open = async (what, path) => assert.equal((await openDoc(path)).path, path, `${what}: ${path} is open`);

  // ---- R1. It opens in slices: page 1 drawn, the fixture's page count, and no read longer than 2 MiB -------------------
  {
    const viewerPages = (await openDoc('docs/viewer.pdf')).pageCount;
    await open('R1', BIG);
    await allDrawn('R1: page 1 of big.pdf', [1]);
    assert.equal((await readerInfo()).pageCount, viewerPages, `R1: big.pdf has viewer-fixture.pdf's ${viewerPages} pages`);
    const r = await reads();
    assert.ok(r.length > 0, 'R1: big.pdf was read through host.fs');
    assert.ok(r.every(([, , length]) => length <= 2 * MIB), `R1: every read is 2 MiB or less, no whole-file read ${JSON.stringify(r)}`);
  }

  // ---- R2. Save a copy at 360 × 740 with reads held: the strip, its Cancel, no sideways scroll, the item disabled -------
  await page.setViewportSize({ width: 360, height: 740 });
  {
    await page.evaluate((p) => window.__hold(p), BIG);
    await saveACopy();
    await until('R2: the "Preparing copy…" strip', (s) => /^Preparing copy…\d+%/.test(document.querySelector(s)?.textContent ?? ''), STRIP);
    await untilWaiting('R2');
    { const p = await percent(); assert.ok(p >= 0 && p < 100, `R2: with a read held the strip shows a percent under 100 (${p}%)`); }
    assert.ok(inside(await box(STRIP)), `R2: the strip is inside the window ${JSON.stringify(await box(STRIP))}`);
    assert.ok(inside(await box(`${STRIP} button`)), `R2: Cancel is inside the window ${JSON.stringify(await box(`${STRIP} button`))}`);
    assert.equal(await page.evaluate(() => { const r = document.querySelector('.reader'); return r.scrollWidth <= r.clientWidth; }), true, 'R2: .reader has no sideways scroll');
    assert.deepEqual(await copyItem(), { text: 'Preparing copy…', disabled: true }, 'R2: the More item is disabled and reads "Preparing copy…"');
  }

  // ---- R3. The percent grows as a read is let through, and never goes down ----------------------------------------------
  // Only one read is let through, so a slice of the file is still unread by anyone when R5 cancels (see there).
  {
    const seen = [await percent()];
    const before = (await reads()).length;
    await page.evaluate((p) => window.__let(p, 1), BIG);
    await until('R3: the next read after letting one through', ([p, n]) => window.__reads.filter(([q]) => q === p).length > n && window.__waiting(p) > 0, [BIG, before]);
    await until(`R3: the percent to move past ${seen[0]}%`, ([s, last]) => Number.parseInt(document.querySelector(`${s} .pct`)?.textContent ?? '', 10) > last, [STRIP, seen[0]]);
    seen.push(await percent());
    assert.ok(seen.every((v, i) => i === 0 || v > seen[i - 1]), `R3: the percent only grows ${JSON.stringify(seen)}`);
    assert.ok(seen.at(-1) < 100, `R3: a held read keeps it under 100% ${JSON.stringify(seen)}`);
  }

  // ---- R4. While preparing the reader still works; Escape leaves the strip -----------------------------------------------
  {
    await page.fill('input[aria-label^="Page, of"]', '3');
    await page.press('input[aria-label^="Page, of"]', 'Enter');
    await reports('R4: a page-field jump while preparing', 3);
    await page.evaluate(() => document.activeElement?.blur());
    await page.keyboard.press('Escape');
    assert.ok(await page.$(STRIP), 'R4: Escape leaves the strip in place');
  }

  // ---- R5. Cancel: the strip goes, nothing downloads, no alert, no further read, the item is enabled again ---------------
  // Precondition, so the "no further read" check below can fail: the copy waits on one held read, and at least one 2 MiB
  // slice of big.pdf has not been read by anyone yet, so a copy that went on after Cancel would have to ask for it.
  {
    const r = await reads();
    const before = r.length;
    assert.equal(await waiting(), 1, `R5: the copy waits on exactly one held read ${JSON.stringify(r)}`);
    const unread = [];
    for (let at = 0; at < BIG_PDF.length; at += 2 * MIB) {
      if (!r.some(([, offset, length]) => offset <= at && at < offset + length)) unread.push(at);
    }
    assert.ok(unread.length > 0, `R5: a slice of big.pdf is still unread before Cancel ${JSON.stringify(r)}`);
    await page.click(`${STRIP} button:text-is("Cancel")`);
    await until('R5: the strip to go', (s) => !document.querySelector(s), STRIP);
    await page.evaluate((p) => window.__unhold(p), BIG); // the read the copy was waiting on answers late
    await noDownload('R5');
    assert.equal(await page.$(ALERT), null, 'R5: no alert');
    assert.equal((await reads()).length, before, 'R5: the cancelled copy asks for no further read');
    assert.deepEqual(await copyItem(), { text: 'Save a copy', disabled: false }, 'R5: the More item is enabled again');
  }

  // ---- R6. Save a copy with reads released: big.pdf's bytes downloaded, strip gone, toast sent ---------------------------
  {
    const [download] = await Promise.all([page.waitForEvent('download'), saveACopy()]);
    assert.equal(download.suggestedFilename(), 'big.pdf', 'R6: the copy is offered as big.pdf');
    const saved = readFileSync(await download.path());
    assert.ok(saved.equals(BIG_PDF), `R6: the copy's ${saved.length} bytes equal the built file's ${BIG_PDF.length}`);
    await until('R6: "Download started: big.pdf" to be toasted', () => window.__sent.some(([k, t]) => k === 'toast' && t === 'Download started: big.pdf'));
    assert.equal(await page.$(STRIP), null, 'R6: the strip is gone');
    await download.delete();
  }

  /** Open big.pdf afresh (by way of viewer.pdf, as reopening the open path is a no-op). At 360 px it opens in the reading view, so there are no page pictures to wait for. */
  const reopenBig = async (what) => {
    await open(what, 'docs/viewer.pdf');
    await open(what, BIG);
  };

  // ---- R7. Opening another document while a copy is held: the strip goes, no download, no alert -------------------------
  {
    await reopenBig('R7');
    await page.evaluate((p) => window.__hold(p), BIG);
    await saveACopy();
    await untilWaiting('R7');
    await until('R7: the strip', (s) => !!document.querySelector(s), STRIP);
    await open('R7', 'docs/viewer.pdf');
    await until('R7: the strip to go', (s) => !document.querySelector(s), STRIP);
    await page.evaluate((p) => window.__unhold(p), BIG);
    await noDownload('R7');
    assert.equal(await page.$(ALERT), null, 'R7: no alert');
  }

  // ---- R8 (ruling 17b-k). An alert while a copy is held: both show, stacked, and Cancel still works ---------------------
  {
    await open('R8', BIG);
    await page.evaluate((p) => window.__hold(p), BIG);
    await saveACopy();
    await untilWaiting('R8');
    await page.setInputFiles('input[type="file"]', { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('not a pdf') });
    await until('R8: the alert', (s) => document.querySelector(s)?.textContent === 'notes.txt is not a PDF.', ALERT);
    const strip = await box(STRIP), alert = await box(ALERT), cancel = await box(`${STRIP} button`);
    assert.ok(inside(strip) && inside(alert) && inside(cancel), `R8: strip, Cancel and alert inside the 360 px window ${JSON.stringify({ strip, alert, cancel })}`);
    assert.ok(strip.bottom <= alert.top, `R8: the strip sits above the alert, not over it ${JSON.stringify({ strip, alert })}`);
    assert.ok(Math.abs(alert.top - strip.bottom - 8) <= 1, `R8: 8 px between them ${alert.top - strip.bottom}`);
    await page.click(`${STRIP} button:text-is("Cancel")`);
    await until('R8: the strip to go on Cancel', (s) => !document.querySelector(s), STRIP);
    assert.ok(await page.$(ALERT), 'R8: the alert stays');
    await page.click(`${ALERT} button[aria-label="Dismiss"]`);
    await until('R8: the alert to be dismissed', (s) => !document.querySelector(s), ALERT);
  }

  // ---- R9. A read that fails while preparing: the strip goes, "Could not save a copy."; trying again works -------------
  {
    await saveACopy(); // still held: the slice the cancelled copy asked for is still in flight
    await until('R9: the strip', (s) => !!document.querySelector(s), STRIP);
    assert.ok(await waiting() > 0, 'R9: a read is held');
    await page.evaluate((p) => window.__failReads(p, 3), BIG); // the held read and both retries fail
    await until('R9: the alert', (s) => document.querySelector(s)?.textContent === 'Could not save a copy.', ALERT);
    assert.equal(await page.$(STRIP), null, 'R9: the strip is gone');
    await page.click(`${ALERT} button[aria-label="Dismiss"]`);
    await page.evaluate((p) => window.__unhold(p), BIG);
    const [download] = await Promise.all([page.waitForEvent('download'), saveACopy()]);
    assert.ok(readFileSync(await download.path()).equals(BIG_PDF), 'R9: trying again downloads the whole file');
    await download.delete();
    assert.equal(await page.$(ALERT), null, 'R9: no alert after the retry');
  }
});
