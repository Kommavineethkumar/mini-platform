import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { join } from "node:path";
const shell = join(process.cwd(), "ui/shell");
const require = createRequire(join(shell, "package.json"));
const { chromium } = require("playwright-core");
const { createServer } = await import(require.resolve("vite"));
const server = await createServer({ root: shell, logLevel: "error", server: { port: 0, host: "127.0.0.1" } });
await server.listen();
let browser;
try {
  browser = await chromium.launch({ executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: true, args: ["--disable-gpu", "--disable-background-networking", "--no-first-run"] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 800 } });
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/lab/band/index.html`);
  await page.waitForFunction(() => !!window.__lab);
  await page.evaluate(() => {
    const { store, toolbar, parseToolbarState, fake } = window.__lab;
    store.layout.value = { mode: 1, items: [{ id: "b1", appId: "dev.mini.browser", viewId: "main", slot: "pane" }] };
    toolbar.toolbarStates.value = { b1: parseToolbarState({ v: 1, url: "https://fixture.invalid/page", text: "fixture.invalid", security: "secure", web: true, items: [], menu: [] }) };
    window.fixtureCommands = [];
    fake("b1", (name, args) => {
      window.fixtureCommands.push({name,args});
      return { rows: [{ kind: "history", title: "Fixture result", url: "https://fixture.invalid/path", label: "History" }] };
    });
    const iframe = document.createElement("iframe");
    iframe.id = "fixture-frame";
    iframe.style.cssText = "position:fixed;left:300px;top:360px;width:330px;height:100px;z-index:5000";
    iframe.srcdoc = '<button id="target">Synthetic page content</button>';
    document.body.append(iframe);
  });
  await page.locator(".bb-text").click({ timeout: 5000 });
  const field = page.getByRole("combobox", { name: "Address and search" });
  await field.fill("fixture");
  await page.getByRole("option", { name: /Fixture result/ }).waitFor({timeout:5000});
  const target = page.frameLocator("#fixture-frame").locator("#target");
  await target.click({ timeout: 5000 });
  await field.waitFor({state:"detached",timeout:3000});
  assert.equal(await target.evaluate(el => el.ownerDocument.activeElement === el), true);
  assert.equal(await page.evaluate(() => window.fixtureCommands.filter(x => x.name === "toolbar.commit").length), 0);
  await page.locator(".bb-text").click({ timeout: 5000 });
  await field.fill("fixture");
  await page.getByRole("option", { name: /Fixture result/ }).click({timeout:5000});
  await field.waitFor({state:"detached",timeout:3000});
  await page.waitForFunction(() => window.fixtureCommands.filter(x => x.name === "toolbar.commit").length === 1);
  console.log("Trusted iframe click left focus on page target; genuine suggestion click committed once.");
} finally {
  if (browser) await browser.close();
  await server.close();
}
