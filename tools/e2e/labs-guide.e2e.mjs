// End-to-end check of the Browser's lab "Make a how-to guide" (`labsGuide`) against the real Mini host. The fake shell has no native page,
// so `host.webview` is answered here by a second page of the same Chrome: its scripts, presses and pictures are real, the site is made up.
// `--binary <mini>` or MINI_E2E_BINARY; pictures go to MINI_SHOTS.
import assert from "node:assert/strict";
import { browserMenuRow, check, done, setup, snap } from "./lib.mjs";

const t = await setup();
const APP = "dev.mini.browser", URL_ = "https://hall.example/?session=abc";
const HEAD = `<!doctype html><title>Elmfield Hall</title><style>body{font:16px sans-serif;padding:24px}label{display:block;margin:16px 0}</style><p>rosa@marsh.example</p>`;
const SITE = { "/": `${HEAD}<h1>Book a room</h1><section><h2>Garden room</h2><a href="/book">Book</a></section><section><h2>Main hall</h2><a href="/other">Book</a></section>`,
  "/book": `${HEAD}<h1>Garden room</h1><label>Your name <input autocomplete="name"></label><label>Password <input type="password"></label><button>Request this booking</button>` };
try {
  assert.ok(t.host.install, "labs-guide.e2e.mjs needs the real host: pass --binary <path> or MINI_E2E_BINARY");
  const site = await t.browser.newPage({ viewport: { width: 1180, height: 680 } });
  await site.route("https://hall.example/**", (r) => r.fulfill({ contentType: "text/html", body: SITE[new URL(r.request().url()).pathname] ?? "" }));
  const engine = async (op, a) => {
    if (op === "create") return { id: "wv_1", engine: "system", kind: "native" };
    if (op === "eval") return { result: await site.evaluate(a.script) };
    if (op === "capture") return { mime: "image/png", data: (await site.screenshot()).toString("base64") };
    return op === "list" ? { webviews: [{ id: "wv_1" }] } : {};
  };
  const open = async (o = {}) => {
    await site.goto(URL_);
    const v = await t.open(APP, { w: 1180, h: 760, settings: { labsGuide: true }, params: { url: URL_ }, ...o, onPage: (page) => {
      const json = (route, body, status = 200) => route.fulfill({ status, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(body) });
      void page.route("**/api/v1/cap/host.webview/*", async (route) => { const op = new URL(route.request().url()).pathname.split("/").pop(); await json(route, await engine(op, route.request().postDataJSON() ?? {})); });
      void page.route("**/api/v1/status", async (route) => { const r = await route.fetch(); await json(route, { ...(await r.json()), role: "desktop" }); });
    } });
    await v.frame.getByRole("button", { name: "More", exact: true }).waitFor();
    await v.frame.getByRole("button", { name: "More", exact: true }).first().click();
    return v;
  };
  const record = async (frame) => {
    await (await browserMenuRow(frame, "Make a how-to guide…")).click();
    await frame.getByRole("region", { name: "Making a how-to guide" }).waitFor(); await site.waitForTimeout(900);
    await site.getByRole("link", { name: "Book" }).first().click(); await site.waitForTimeout(900);
    await site.getByLabel("Your name").pressSequentially("Rosa Marsh"); await site.waitForTimeout(700);
    await site.getByLabel("Password").pressSequentially("hunter2"); await site.waitForTimeout(700);
    await site.getByRole("button", { name: "Request this booking" }).click(); await site.waitForTimeout(700);
  };

  await check("switch off: no row in the menu", async () => {
    const { page, frame } = await open({ settings: {} });
    assert.ok(await browserMenuRow(frame, "Select part of the page…"));
    assert.equal(await browserMenuRow(frame, "Make a how-to guide…"), undefined);
    await page.close();
  });

  await check("what is done on a page becomes steps, without what was typed", async () => {
    const { page, frame } = await open();
    await record(frame);
    await snap(page, "guide-bar");
    await frame.getByRole("button", { name: "Finish" }).click();
    const editor = frame.getByRole("dialog", { name: "Your how-to guide" });
    await editor.waitFor();
    const says = await editor.getByRole("textbox").evaluateAll((all) => all.map((x) => x.value));
    assert.deepEqual(says, ["How to book a room", "Open hall.example", "Press “Book” for “Garden room”", "Type your name in “Your name”", "Type your password in “Password”", "Press “Request this booking”"]);
    // The address field has the open page's own address, as it should; nothing else may.
    assert.doesNotMatch(await frame.evaluate(() => { const all = document.documentElement.cloneNode(true); for (const x of all.querySelectorAll("[aria-label='Address and search']")) x.remove(); return all.innerHTML; }), /Rosa Marsh|hunter2|session=abc/);
    await snap(page, "guide-editor-light");
    await page.close();
  });

  for (const [theme, w] of [["dark", 1180], ["light", 380]]) {
    await check(`looks right: ${theme}, ${w} px`, async () => {
      const { page, frame } = await open({ theme, w });
      await record(frame);
      await frame.getByRole("button", { name: "Finish" }).click();
      await frame.locator(".gd").waitFor();
      await snap(page, `guide-${theme}-${w}`);
      assert.ok(await frame.evaluate(() => { const e = document.querySelector(".gd"); return e.scrollWidth <= e.clientWidth; }), "nothing runs off the side");
      await page.close();
    });
  }
} finally { await t.close(); }
done(t.errors);
