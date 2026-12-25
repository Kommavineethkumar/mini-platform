// End-to-end check of the Browser's "Mark up a page" (setting `labsMarkup`, on by default) against the real Mini host. The fake shell has no native page, so
// `host.webview` is answered here by a second page of the same Chrome: its scripts and pictures are real, the site is made up.
// `--binary <mini>` or MINI_E2E_BINARY; pictures go to MINI_SHOTS.
import assert from "node:assert/strict";
import { browserMenuRow, check, done, setup, snap } from "./lib.mjs";

const t = await setup();
const APP = "dev.mini.browser", URL_ = "https://harbour-roastery.example/wholesale?account=marta%40sousafilhos.example";
const SITE = `<!doctype html><title>Wholesale prices</title><style>body{margin:0;font:16px sans-serif}header{position:sticky;top:0;background:#2f4a43;color:#fff;padding:16px}main{padding:24px;height:2600px}td{padding:10px 40px 10px 0}</style>
<header>Harbour Roastery</header><main><h1>Wholesale prices</h1><table><tr><td>Night boat espresso<td id="price">€24.90</table><p id="mail">marta@sousafilhos.example</p><p>Free delivery over €150</p></main>`;
try {
  assert.ok(t.host.install, "labs-markup.e2e.mjs needs the real host: pass --binary <path> or MINI_E2E_BINARY");
  const site = await t.browser.newPage({ viewport: { width: 1180, height: 720 } });
  await site.setContent(SITE);
  const engine = async (op, a) => {
    if (op === "create") return { id: "wv_1", engine: "system", kind: "native", loading: false };
    if (op === "eval") return { result: await site.evaluate(a.script) };
    if (op === "capture") return { mime: "image/png", data: (await site.screenshot({ fullPage: a.area === "fullPage" })).toString("base64") };
    return op === "list" ? { webviews: [{ id: "wv_1", loading: false }] } : {};
  };
  const open = async (o = {}) => {
    const v = await t.open(APP, { w: 1180, h: 760, params: { url: URL_ }, ...o, onPage: (page) => {
      const json = (route, body, status = 200) => route.fulfill({ status, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(body) });
      void page.route("**/api/v1/cap/host.webview/*", async (route) => { const op = new URL(route.request().url()).pathname.split("/").pop(); await json(route, await engine(op, route.request().postDataJSON() ?? {})); });
      void page.route("**/api/v1/status", async (route) => { const r = await route.fetch(); await json(route, { ...(await r.json()), role: "desktop" }); });
    } });
    await v.frame.getByRole("button", { name: "More", exact: true }).waitFor();
    return v;
  };
  const menu = (f) => f.getByRole("button", { name: "More", exact: true }).first().click();

  await check("switch off: no row in the menu", async () => {
    const { page, frame } = await open({ settings: { labsMarkup: false } });
    await menu(frame);
    assert.ok(await browserMenuRow(frame, "Select part of the page…"));
    assert.equal(await browserMenuRow(frame, "Take a picture of this page…"), undefined);
    await page.close();
  });

  await check("a numbered box, a cover, the whole page, and what the Agent is handed", async () => {
    const { page, frame } = await open();
    await menu(frame);
    await (await browserMenuRow(frame, "Take a picture of this page…")).click();
    const editor = frame.getByRole("dialog", { name: "Mark up this page" });
    await editor.waitFor();
    const at = await editor.locator(".mkp-svg").boundingBox(), k = at.width / 1180, price = await site.locator("#price").boundingBox();
    await editor.getByRole("button", { name: "Box" }).click();
    await page.mouse.move(at.x + (price.x - 8) * k, at.y + (price.y - 4) * k); await page.mouse.down();
    await page.mouse.move(at.x + (price.x + price.width) * k, at.y + (price.y + price.height) * k, { steps: 4 }); await page.mouse.up();
    // The remark's field takes the keyboard once the box is drawn; a person types after that, a script would start before it.
    await frame.waitForFunction(() => document.activeElement?.closest(".mkp-remark, [role=dialog]") && document.activeElement.matches("input, textarea"));
    await page.keyboard.type("Ours is 23.50");
    await editor.getByRole("button", { name: "Cover personal details (1)" }).click();
    await snap(page, "markup-light-wide");
    await editor.getByRole("radio", { name: "Whole page" }).click();
    await frame.waitForFunction(() => document.querySelector(".mkp-paper img")?.naturalHeight > 2000);
    assert.equal(await editor.getByRole("textbox").inputValue(), "Ours is 23.50");
    await snap(page, "markup-whole-light-wide");
    await editor.getByRole("button", { name: "Ask the Agent" }).click();
    await page.waitForFunction(() => window.__shell.messages.some((m) => m.type === "intent.send"));
    const data = await page.evaluate(() => window.__shell.messages.find((m) => m.type === "intent.send").data);
    assert.equal(data.prompt, "1. Ours is 23.50");
    assert.ok(data.attachments.some((a) => a.kind === "image"));
    const words = JSON.stringify(data.attachments.filter((a) => a.kind === "text"));
    assert.match(words, /€24\.90/); assert.doesNotMatch(words, /marta|sousafilhos/i);
    await page.close();
  });

  for (const [theme, w] of [["dark", 1180], ["light", 380], ["dark", 380]]) {
    await check(`looks right: ${theme}, ${w} px`, async () => {
      const { page, frame } = await open({ theme, w });
      await menu(frame);
      await (await browserMenuRow(frame, "Take a picture of this page…")).click();
      await frame.locator(".mkp").waitFor();
      await page.keyboard.press("b"); await page.keyboard.press("Enter");
      await snap(page, `markup-${theme}-${w}`);
      assert.ok(await frame.evaluate(() => { const e = document.querySelector(".mkp"); return e.scrollWidth <= e.clientWidth; }), "nothing runs off the side");
      await page.close();
    });
  }
} finally { await t.close(); }
done(t.errors);
