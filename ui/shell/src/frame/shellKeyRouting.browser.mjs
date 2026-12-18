// From ui/shell: node ../../apps/editor/test/run-browser.mjs src/frame/shellKeyRouting.browser.mjs
// Real key presses in a real browser: the SDK's key code in an app frame, the shell's run-key bridge and recents on the other
// side. A workspace jump, a chord the person moved, the focus check, and Ctrl+Tab recents from the shell's own window.
import assert from "node:assert/strict";
import { chromium } from "playwright-core";

const base = new URL(process.env.TEST_BASE_URL ?? "");
assert.equal(base.protocol, "http:");
assert.equal(base.hostname, "127.0.0.1");
assert.ok(base.port);
assert.ok(process.env.CHROME_PATH, "An existing Chrome executable is required");
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH, headless: true,
  args: ["--disable-background-networking", "--disable-component-update", "--disable-sync", "--no-proxy-server"],
});
try {
  const context = await browser.newContext({ serviceWorkers: "block" });
  const attemptedOutside = [];
  await context.routeWebSocket("**/*", ws => ws.close());
  await context.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.origin !== base.origin) { attemptedOutside.push(url.origin); return route.abort(); }
    if (url.pathname === "/__shell_key_routing") {
      return route.fulfill({ contentType: "text/html", body:
        '<!doctype html><title>Shell key routing fixture</title><input id="shell-field" aria-label="Shell field"><script type="module" src="/src/frame/shellKeyRouting.fixture.tsx"></script>' });
    }
    if (url.pathname.startsWith("/api/")) return route.abort();
    return route.continue();
  });
  const page = await context.newPage();
  const problems = [];
  page.on("pageerror", e => problems.push(String(e)));
  page.on("console", m => { if (m.type() === "error") problems.push(m.text()); });
  await page.goto(new URL("/__shell_key_routing", base).href);
  await page.waitForFunction(() => window.routeFixture?.ready() && window.routeFixture.told().length > 0, null, { timeout: 15000 })
    .catch(e => { throw new Error(`${e.message}\n${problems.join("\n")}`); });
  const mac = await page.evaluate(() => window.routeFixture.mac());
  const told = () => page.evaluate(() => window.routeFixture.told());
  const toasts = () => page.evaluate(() => window.routeFixture.toasts());
  const inFrame = () => page.frameLocator("iframe").locator("#field").click();
  /** The default name the shell told the frame for workspace `n` ("Ctrl+2" on a Mac, "Alt+2" elsewhere), as a Playwright key. */
  const jumpKey = async n => {
    const names = (await told()).at(-1).keys;
    const name = names.find(k => k.endsWith(`+${n}`) && !k.includes("Mod"));
    assert.ok(name, `no default key told for workspace ${n}: ${names}`);
    return name.replace("Ctrl", "Control");
  };
  const quiet = () => page.waitForTimeout(500);
  const jumped = (n) => toasts().then(list => list.some(t => t.includes(`workspace ${n} yet`)));

  // A workspace jump: a real press inside the app frame runs the shell's command.
  await inFrame();
  await page.keyboard.press(await jumpKey(2));
  await page.waitForFunction(() => window.routeFixture.toasts().some(t => t.includes("workspace 2 yet")), null, { timeout: 5000 });

  // A chord the person moved: forwarded, and the key it left no longer jumps.
  const oldThree = await jumpKey(3);
  await page.evaluate(() => window.routeFixture.move(3, "Mod+Shift+Y"));
  await page.waitForFunction(() => window.routeFixture.told().at(-1).chords.length === 1, null, { timeout: 5000 });
  assert.deepEqual((await told()).at(-1).chords.map(c => c.key), ["Mod+Shift+Y"]);
  await inFrame();
  await page.keyboard.press(oldThree);
  await quiet();
  assert.equal(await jumped(3), false, "the key the jump left still ran it");
  await page.keyboard.press(mac ? "Meta+Shift+Y" : "Control+Shift+Y");
  await page.waitForFunction(() => window.routeFixture.toasts().some(t => t.includes("workspace 3 yet")), null, { timeout: 5000 });

  // The focus check: a frame that is not on screen is not heard, even for a key it was told.
  await page.evaluate(() => window.routeFixture.show(false));
  await inFrame();
  await page.keyboard.press(await jumpKey(1));
  await quiet();
  assert.equal(await jumped(1), false, "a hidden frame ran a shell command");
  await page.evaluate(() => window.routeFixture.show(true));
  await inFrame();
  await page.keyboard.press(await jumpKey(1));
  await page.waitForFunction(() => window.routeFixture.toasts().some(t => t.includes("workspace 1 yet")), null, { timeout: 5000 });

  // Ctrl+Tab recents: pressed in the shell's own window, replayed to the Browser frame as the keys its list reads.
  await page.locator("#shell-field").click();
  await page.keyboard.press("Control+Tab");
  await page.waitForFunction(() => window.routeFixture.keysSeen().includes("down:Tab+ctrl"), null, { timeout: 5000 });
  await page.waitForFunction(() => window.routeFixture.keysSeen().includes("up:Control"), null, { timeout: 5000 });

  assert.deepEqual(attemptedOutside, []);
  console.log("Shell key routing: a workspace jump, a moved chord, the focus check and Ctrl+Tab recents all went through real key presses.");
} finally { await browser.close(); }
