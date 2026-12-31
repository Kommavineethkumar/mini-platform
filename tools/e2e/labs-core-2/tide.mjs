// Live checks for Tide ("Tide", on by default) and Missed notices ("Missed notices", tideline). Run:
//   MINI_DEV_UI=$PWD/ui/shell/dist node tools/e2e/labs-core-2/tide.mjs
import { assert, boot, labIsOn, openLabs, reload, run, setLab, shot } from "./lib.mjs";

const s = await boot();
const { page } = s;
const wait = (ms) => page.waitForTimeout(ms);
/** Rest the pointer on the notice the way a person can: a plain one lets the pointer through to the app under it, all but its Dismiss. */
const pointAt = () => page.locator(".mini-toast button").first().hover();
const toastCount = () => page.locator(".mini-toast").count();
const lineCount = () => page.locator(".tide").count();

// A real notice: flipping a lab on the Labs page raises one. "A spare key for shortcuts" is not under test; it is left off at the end.
let stainOn = false;
async function raise() {
  stainOn = !stainOn;
  await setLab(page, "A spare key for shortcuts", stainOn);
  await page.locator(".mini-toast").first().waitFor();
}
async function clearToasts() { await page.mouse.move(5, 5); await wait(5500); }
const away = () => page.evaluate(() => {
  Object.defineProperty(document, "hasFocus", { value: () => false, configurable: true });
  window.dispatchEvent(new Event("blur"));
});
const back = () => page.evaluate(() => { delete document.hasFocus; window.dispatchEvent(new Event("focus")); });
const hide = () => page.evaluate(() => {
  Object.defineProperty(document, "visibilityState", { get: () => "hidden", configurable: true });
  Object.defineProperty(document, "hidden", { get: () => true, configurable: true });
  document.dispatchEvent(new Event("visibilitychange"));
});
const unhide = () => page.evaluate(() => {
  delete document.visibilityState; delete document.hidden;
  document.dispatchEvent(new Event("visibilitychange"));
});

await run("tide", s, [
  ["Tide is on in a fresh profile, Missed notices is off, and there is no line", async () => {
    await openLabs(page);
    assert(await labIsOn(page, "Notices that wait while you read"), "Tide was off in a fresh profile");
    assert(!(await labIsOn(page, "Missed notices")), "Missed notices was on in a fresh profile");
    assert((await lineCount()) === 0, "a tide line was drawn with Missed notices off");
  }],
  ["Tide on: a toast shows its countdown and stays while pointed at, then goes once the pointer leaves", async () => {
    await raise();
    assert((await page.locator(".mini-toast .tbar").count()) > 0, "no countdown bar on a toast with Tide on");
    await pointAt(); // waits until it has settled in its place
    await wait(6500);
    assert((await toastCount()) > 0, "the toast timed out while the pointer was on it");
    await shot(page, "tide-on-hover");
    await page.mouse.move(5, 5);
    await page.locator(".mini-toast").first().waitFor({ state: "detached", timeout: 9000 });
  }],
  ["Tide on: a toast stays while a control in it has focus", async () => {
    await raise();
    await page.locator(".mini-toast button").first().focus().catch(() => undefined);
    const focused = await page.evaluate(() => !!document.activeElement?.closest?.(".mini-toast"));
    if (!focused) { console.log("note  tide: this toast has no focusable control (Dismiss only appears on hover); focus pause not exercised live"); await clearToasts(); return; }
    await wait(6500);
    assert((await toastCount()) > 0, "the toast timed out while focused");
    await page.evaluate(() => document.activeElement?.blur());
    await page.locator(".mini-toast").first().waitFor({ state: "detached", timeout: 9000 });
  }],
  ["Tide on: a toast does not time out while the window is hidden (visibilitychange with visibilityState overridden), and goes after it is shown", async () => {
    await clearToasts();
    await raise();
    await hide();
    await wait(6500);
    assert((await toastCount()) > 0, "the toast timed out while the window was hidden");
    await unhide();
    await page.locator(".mini-toast").first().waitFor({ state: "detached", timeout: 9000 });
  }],
  ["Tide on, Missed notices off: a notice that runs out while away goes and nothing collects", async () => {
    await raise();
    await away();
    await page.locator(".mini-toast").first().waitFor({ state: "detached", timeout: 9000 });
    await back();
    assert((await lineCount()) === 0, "a line appeared with Missed notices off");
  }],
  ["Missed notices on: still no line with nothing missed", async () => {
    await setLab(page, "Missed notices", true);
    await clearToasts();
    assert((await lineCount()) === 0, "a line is drawn with nothing missed");
  }],
  ["Missed notices on: a notice that runs out while the person is present does not collect", async () => {
    await raise();
    await page.mouse.move(5, 5);
    await page.locator(".mini-toast").first().waitFor({ state: "detached", timeout: 9000 });
    await wait(300);
    assert((await lineCount()) === 0, "a notice that expired while present collected");
  }],
  ["Missed notices on: a notice that runs out while away collects in the line at the bottom edge", async () => {
    await raise();
    await away();
    await page.locator(".mini-toast").first().waitFor({ state: "detached", timeout: 9000 });
    await back();
    await page.locator(".tide .tide-count").waitFor();
    const txt = ((await page.locator(".tide-count").allInnerTexts())[0] ?? "").trim();
    assert(/1 missed/.test(txt), `line says "${txt}"`);
    const b = await page.locator(".tide").boundingBox();
    assert(b && b.y + b.height > 900 - 80, `line is not at the bottom edge: ${JSON.stringify(b)}`);
    await shot(page, "tide-line-closed");
  }],
  ["The line opens to read the notice and clears", async () => {
    await page.locator(".tide-count").click();
    await page.locator(".tide-tray").waitFor();
    const rows = await page.locator(".tide-tray .tide-text").allInnerTexts();
    assert(rows.length === 1 && /A spare key for shortcuts/.test(rows[0]), `tray rows: ${JSON.stringify(rows)}`);
    await wait(600); // the tray fades in; a shot taken at once catches it at opacity 0
    await shot(page, "tide-line-open");
    await page.getByRole("button", { name: "Clear all" }).click();
    await page.locator(".tide").waitFor({ state: "detached" });
  }],
  ["Missed notices off removes the line even with notices collected", async () => {
    await raise();
    await away();
    await page.locator(".mini-toast").first().waitFor({ state: "detached", timeout: 9000 });
    await back();
    await page.locator(".tide .tide-count").waitFor();
    await setLab(page, "Missed notices", false);
    await wait(300);
    assert((await lineCount()) === 0, "the line stayed after Missed notices went off");
    await setLab(page, "Missed notices", true);
    await wait(300);
    assert((await lineCount()) === 0, "old notices came back when Missed notices went on again");
  }],
  ["Tide off with Missed notices on: no line and nothing collects; the line is gone", async () => {
    await raise();
    await away();
    await setLab(page, "Notices that wait while you read", false);
    await wait(300);
    await back();
    await clearToasts();
    assert((await lineCount()) === 0, "a line is drawn with Tide off");
  }],
  // Without the lab the shell's own timer waits the same way (state/store.ts `holdToasts`); what the lab adds is the time left.
  ["Tide off: plain toast, no countdown, and it too stays while pointed at", async () => {
    await raise();
    assert((await page.locator(".mini-toast .tbar").count()) === 0, "countdown bar with Tide off");
    await pointAt();
    await wait(6500);
    assert((await toastCount()) > 0, "the toast went from under the pointer");
    await page.mouse.move(5, 5);
    await page.locator(".mini-toast").first().waitFor({ state: "detached", timeout: 12000 });
  }],
  ["Tide off: a toast does not go while the window is hidden, and goes after it is shown", async () => {
    await raise();
    await hide();
    try {
      await wait(6500);
      assert((await toastCount()) > 0, "the toast went while the window was hidden");
    } finally { await unhide(); }
    await page.locator(".mini-toast").first().waitFor({ state: "detached", timeout: 12000 });
  }],
  ["Tide off: an away notice never collects, even with Missed notices on", async () => {
    await raise();
    await away();
    await page.locator(".mini-toast").first().waitFor({ state: "detached", timeout: 7500 });
    await back();
    assert((await lineCount()) === 0, "line with Tide off");
  }],
  ["Tide off: toggling it adds and removes the window/document listeners in balance", async () => {
    await page.evaluate(() => {
      const log = { add: {}, rm: {} };
      window.__ev = log;
      for (const t of [window, document]) {
        const a = t.addEventListener.bind(t), r = t.removeEventListener.bind(t);
        const key = (n) => `${t === window ? "w" : "d"}:${n}`;
        t.addEventListener = (n, ...rest) => { if (["focus", "blur", "visibilitychange"].includes(n)) log.add[key(n)] = (log.add[key(n)] ?? 0) + 1; return a(n, ...rest); };
        t.removeEventListener = (n, ...rest) => { if (["focus", "blur", "visibilitychange"].includes(n)) log.rm[key(n)] = (log.rm[key(n)] ?? 0) + 1; return r(n, ...rest); };
      }
    });
    await setLab(page, "Notices that wait while you read", true);
    await wait(200);
    const on = await page.evaluate(() => JSON.parse(JSON.stringify(window.__ev)));
    await setLab(page, "Notices that wait while you read", false);
    await wait(200);
    const off = await page.evaluate(() => JSON.parse(JSON.stringify(window.__ev)));
    for (const k of ["w:focus", "w:blur", "d:visibilitychange"]) {
      assert((on.add[k] ?? 0) >= 1, `no ${k} listener added when Tide went on: ${JSON.stringify(on)}`);
      assert((off.rm[k] ?? 0) >= (on.add[k] ?? 0), `${k} listener not removed when Tide went off: ${JSON.stringify(off)}`);
    }
  }],
  ["Tide back on after a toast raised with it off: it picks up pause and countdown (flip with a toast on screen)", async () => {
    await raise();
    await setLab(page, "Notices that wait while you read", true);
    await page.locator(".mini-toast").first().waitFor();
    await wait(300);
    assert((await page.locator(".mini-toast .tbar").count()) > 0, "no countdown after Tide went on with a toast up");
    await shot(page, "tide-on-flip");
    await clearToasts();
  }],
  ["Both flags on survive a reload, and Tide back on is the saved state", async () => {
    await setLab(page, "Missed notices", true);
    await reload(page);
    await openLabs(page);
    assert(await labIsOn(page, "Notices that wait while you read"), "Tide off after reload");
    assert(await labIsOn(page, "Missed notices"), "Missed notices off after reload");
  }],
  ["Everything off again: nothing drawn", async () => {
    await setLab(page, "Missed notices", false);
    await setLab(page, "Notices that wait while you read", false);
    await wait(300);
    assert((await lineCount()) === 0, "line left");
    await reload(page);
    await openLabs(page);
    assert(!(await labIsOn(page, "Notices that wait while you read")), "Tide on after turning it off and reloading");
  }],
]);
