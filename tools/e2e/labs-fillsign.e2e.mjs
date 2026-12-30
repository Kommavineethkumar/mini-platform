// End-to-end check of the Reader's lab "Fill in and sign" (`labsFillSign`) against the real Mini host: real workers, real folder on disk.
// `--binary <mini>` or MINI_E2E_BINARY; pictures go to MINI_SHOTS.
import assert from "node:assert/strict";
import { copyFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { check, done, setup, snap } from "./lib.mjs";

const t = await setup();
try {
  assert.ok(t.host.install, "labs-fillsign.e2e.mjs needs the real host: pass --binary <path> or MINI_E2E_BINARY");
  await t.host.install("dev.mini.files");
  const at = (name) => join(t.host.workspace, "Flat", name), from = (f) => new URL(`../../apps/reader/test/fixtures/${f}`, import.meta.url).pathname;
  mkdirSync(at(""), { recursive: true });
  copyFileSync(from("form-tenancy.pdf"), at("Tenancy.pdf"));
  const open = async (file, opts = {}) => {
    const v = await t.open("dev.mini.reader", { w: 1000, h: 860, params: { path: `Flat/${file}` }, settings: { labsFillSign: true }, ...opts });
    await v.frame.waitForSelector("canvas, .reflow", { timeout: 20000 });
    return v;
  };
  const begin = async (v) => { await v.frame.locator(".fill-offer").getByRole("button", { name: "Fill in and sign" }).click(); await v.frame.locator(".fill-bar").waitFor(); };

  await check("switch off: no offer", async () => {
    const v = await open("Tenancy.pdf", { settings: {} });
    await v.page.waitForTimeout(2500);
    assert.equal(await v.frame.locator(".fill-offer").count(), 0);
    await v.page.close();
  });
  await check("a form with fields: type, save beside it, the original stays as it was", async () => {
    const v = await open("Tenancy.pdf"), before = readFileSync(at("Tenancy.pdf"));
    await begin(v);
    await v.frame.getByRole("button", { name: "Next empty" }).click();
    await v.page.keyboard.type("Zoë Łukasz"); await v.page.keyboard.press("Tab");
    await snap(v.page, "fillsign-fields-light");
    await v.frame.locator(".fill-bar").getByRole("button", { name: "Done" }).click();
    await v.frame.getByRole("dialog").getByRole("button", { name: "Save a filled copy" }).click();
    for (let i = 0; i < 40 && !existsSync(at("Tenancy (filled in).pdf")); i++) await v.page.waitForTimeout(250);
    const copy = readFileSync(at("Tenancy (filled in).pdf"));
    assert.ok(copy.subarray(0, before.length).equals(before), "the copy is the original with the answers added after it");
    assert.ok(readFileSync(at("Tenancy.pdf")).equals(before));
    await v.page.close();
  });
  for (const [theme, w] of [["light", 1000], ["dark", 1000], ["dark", 390]]) await check(`a page with only ruled lines: ${theme}, ${w} px`, async () => {
    // Each its own copy: a form begun once offers to go on with it instead.
    copyFileSync(from("form-trip.pdf"), at(`Trip ${theme} ${w}.pdf`));
    const v = await open(`Trip ${theme} ${w}.pdf`, { theme, w });
    await begin(v);
    await v.frame.locator('.fill-blank[aria-label*="Child\'s name"]').click();
    await v.page.keyboard.type("Amélie Żuk"); await v.page.keyboard.press("Enter");
    await snap(v.page, `fillsign-lines-${theme}-${w}`);
    await v.page.close();
  });
} finally { await t.close(); }
done(t.errors);
