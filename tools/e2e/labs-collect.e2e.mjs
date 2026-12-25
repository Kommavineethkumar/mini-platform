// End-to-end check of the Browser's "Save what's on this page" (setting `labsCollect`, on by default) against the real Mini host. The fake shell has no native
// page, so `host.webview` is answered here by a second page of the same Chrome: its scripts and requests are real, the site is made up.
// `--binary <mini>` or MINI_E2E_BINARY; pictures go to MINI_SHOTS.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { browserMenuRow, check, done, setup, snap } from "./lib.mjs";

const t = await setup();
const APP = "dev.mini.browser", URL_ = "https://college.example/ecology";
let more = "";
const page_ = () => `<!doctype html><title>Coastal Ecology | Fernhill</title><h1>Coastal Ecology</h1><ul><li><a href="/w1.pdf">Week 1: Tides (PDF)</a></li><li><a href="/w2.pdf">Week 2</a></li>${more}</ul><table><tr><td>Handbook</td><td><a href="/file(3).pdf">Download</a></td></tr></table><a href="/viewer.exe">Viewer</a>`;
try {
  assert.ok(t.host.install, "labs-collect.e2e.mjs needs the real host: pass --binary <path> or MINI_E2E_BINARY");
  await t.host.install("dev.mini.files");
  const site = await t.browser.newPage({ viewport: { width: 1180, height: 680 } });
  await site.route("https://college.example/**", (r) => { const p = new URL(r.request().url()).pathname; return p === "/ecology" ? r.fulfill({ contentType: "text/html", body: page_() }) : r.fulfill({ contentType: p.endsWith("exe") ? "application/x-msdownload" : "application/pdf", body: `%PDF ${p}` }); });
  const engine = async (op, a) => (op === "create" ? { id: "wv_1", engine: "system", kind: "native", loading: false } : op === "eval" ? { result: await site.evaluate(a.script).catch(() => null) } : op === "list" ? { webviews: [{ id: "wv_1", loading: false }] } : {});
  const open = async (o = {}) => {
    await site.goto(URL_);
    const v = await t.open(APP, { w: 1180, h: 760, params: { url: URL_ }, ...o, onPage: (page) => {
      const json = (route, body) => route.fulfill({ contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(body) });
      void page.route("**/api/v1/cap/host.webview/*", async (route) => json(route, await engine(new URL(route.request().url()).pathname.split("/").pop(), route.request().postDataJSON() ?? {})));
      void page.route("**/api/v1/status", async (route) => { const r = await route.fetch(); await json(route, { ...(await r.json()), role: "desktop" }); });
    } });
    await v.frame.getByRole("button", { name: "More", exact: true }).first().click();
    return v;
  };
  const row = (frame) => browserMenuRow(frame, "Save what’s on this page…");
  const at = (name) => `${t.host.workspace}/Coastal Ecology/${name}`;

  await check("switch off: no row in the menu", async () => {
    const { page, frame } = await open({ settings: { labsCollect: false } });
    await frame.getByRole("menuitem", { name: "Find in page" }).waitFor();
    assert.equal(await row(frame), undefined);
    await page.close();
  });
  await check("the files go to one folder with a note, and Undo takes them away", async () => {
    const { page, frame } = await open();
    await (await row(frame)).click();
    await snap(page, "collect-light");
    await frame.getByRole("button", { name: "Save 3 files" }).click();
    await frame.getByText("Saved 3 files in “Coastal Ecology”").waitFor();
    assert.equal(readFileSync(at("Week 1 - Tides.pdf"), "utf8"), "%PDF /w1.pdf");
    assert.ok(existsSync(at("Handbook.pdf")) && existsSync(at("README.md")) && !existsSync(at("Viewer.exe")));
    await frame.getByRole("button", { name: "Undo" }).click();
    await frame.getByText("Moved 3 files to Trash").waitFor();
    assert.ok(!existsSync(at("Handbook.pdf")));
    await frame.getByRole("button", { name: "Save 3 files" }).click();
    await frame.getByText("Saved 3 files").waitFor();
    await page.close();
  });
  await check("coming back ticks only what is new", async () => {
    more = `<li><a href="/w3.pdf">Week 3</a></li>`;
    const { page, frame } = await open({ theme: "dark" });
    await (await row(frame)).click();
    await frame.getByText(/^1 new since/).waitFor();
    await frame.getByRole("button", { name: "Save 1 file" }).waitFor();
    await snap(page, "collect-again-dark");
    await page.close();
  });
  await check("nothing runs off the side at 380 px", async () => {
    const { page, frame } = await open({ w: 380 });
    await (await row(frame)).click();
    await frame.locator(".clt-foot").waitFor();
    await snap(page, "collect-narrow");
    assert.ok(await frame.evaluate(() => { const e = document.querySelector(".clt"); return e.scrollWidth <= e.clientWidth; }));
    await page.close();
  });
} finally { await t.close(); }
// The project's folder has no README.md yet when it is looked for, which Chrome notes as a 404.
done(t.errors.filter((e) => !/status of 404/.test(e)));
