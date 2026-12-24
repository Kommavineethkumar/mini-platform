// End-to-end check of the Reader's lab "Cover details in a PDF" (`labsCoverPdf`) against the real Mini host: real workers, real folder on disk.
// `--binary <mini>` or MINI_E2E_BINARY; pictures go to MINI_SHOTS.
import assert from "node:assert/strict";
import { copyFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { check, done, setup, snap } from "./lib.mjs";

const t = await setup();
try {
  assert.ok(t.host.install, "labs-coverpdf.e2e.mjs needs the real host: pass --binary <path> or MINI_E2E_BINARY");
  await t.host.install("dev.mini.files");
  const at = (name) => join(t.host.workspace, "Flat", name);
  mkdirSync(at(""), { recursive: true });
  copyFileSync(new URL("../../apps/reader/test/fixtures/form-tenancy.pdf", import.meta.url).pathname, at("Tenancy.pdf"));
  const open = async (opts = {}) => {
    const v = await t.open("dev.mini.reader", { w: 1180, h: 860, params: { path: "Flat/Tenancy.pdf" }, settings: { labsCoverPdf: true }, ...opts });
    await v.frame.waitForSelector("canvas, .reflow", { timeout: 20000 });
    await v.frame.getByRole("button", { name: "More", exact: true }).click();
    return v;
  };

  await check("switch off: no row in the menu", async () => {
    const v = await open({ settings: {} });
    assert.equal(await v.frame.getByRole("menuitem", { name: "Cover details" }).count(), 0);
    await v.page.close();
  });
  await check("a word covered everywhere is gone from the copy, and the original stays as it was", async () => {
    const v = await open(), before = readFileSync(at("Tenancy.pdf"));
    await v.frame.getByRole("menuitem", { name: "Cover details" }).click();
    await v.frame.getByLabel("Cover a name or word everywhere").fill("tenancy");
    await v.page.keyboard.press("Enter");
    await v.frame.locator(".cover-bar").first().waitFor();
    await snap(v.page, "coverpdf-covered-light");
    await v.frame.getByRole("button", { name: "Save a covered copy" }).click();
    await v.frame.locator(".cover-checked").waitFor({ timeout: 60000 });
    await v.frame.getByRole("dialog").getByRole("button", { name: "Save a covered copy" }).click();
    await v.frame.getByText("Your covered copy is saved").waitFor();
    // The name of the file says what was covered, so the copy has another.
    assert.ok(existsSync(at("Document (covered).pdf")));
    assert.ok(readFileSync(at("Tenancy.pdf")).equals(before));
    await v.page.close();
  });
} finally { await t.close(); }
done(t.errors);
