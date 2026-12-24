// End-to-end check of Files' lab "Pictures ready to send" (`labsSendReady`) against the real Mini host: real canvas, real folder on disk.
// `--binary <mini>` or MINI_E2E_BINARY; pictures go to MINI_SHOTS.
import assert from "node:assert/strict";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { check, done, setup, snap } from "./lib.mjs";

const t = await setup();
const APP = "dev.mini.files";
/** An EXIF block that names a phone and nothing else, put into a JPEG right after its start. */
const named = (jpeg) => {
  const tiff = Buffer.alloc(40);
  tiff.write("II*\0\x08\0\0\0\x01\0", "latin1"); tiff.writeUInt16LE(0x0110, 10); tiff.writeUInt16LE(2, 12); tiff.writeUInt32LE(8, 14); tiff.writeUInt32LE(26, 18); tiff.write("Pixel 8\0", 26, "latin1");
  const body = Buffer.concat([Buffer.from("Exif\0\0", "latin1"), tiff]), head = Buffer.from([0xff, 0xe1, 0, body.length + 2]);
  return Buffer.concat([jpeg.subarray(0, 2), head, body, jpeg.subarray(2)]);
};
try {
  assert.ok(t.host.install, "labs-sendready.e2e.mjs needs the real host: pass --binary <path> or MINI_E2E_BINARY");
  const folder = join(t.host.workspace, "For sale");
  mkdirSync(folder, { recursive: true });
  const first = await t.open(APP, { w: 900, h: 700, settings: {} });
  const photo = named(Buffer.from(await first.frame.evaluate(() => {
    const canvas = document.createElement("canvas"); canvas.width = 2400; canvas.height = 1800;
    const ctx = canvas.getContext("2d");
    for (let i = 0; i < 4000; i++) { ctx.fillStyle = `hsl(${i * 37 % 360} 60% ${30 + i % 50}%)`; ctx.fillRect(i * 97 % 2400, i * 61 % 1800, 90, 70); }
    return canvas.toDataURL("image/jpeg", 0.95).split(",")[1];
  }), "base64"));
  await first.page.close();
  for (const name of ["Bike.jpg", "Chair.jpg"]) writeFileSync(join(folder, name), photo);
  const open = async (opts = {}) => {
    const v = await t.open(APP, { w: 1100, h: 800, params: { folder: "For sale" }, settings: { labsSendReady: true }, ...opts });
    await v.frame.locator(".file-row", { hasText: "Bike.jpg" }).waitFor();
    await v.frame.getByRole("button", { name: "More", exact: true }).click();
    return v;
  };

  await check("switch off: no row in the menu", async () => {
    const { page, frame } = await open({ settings: {} });
    await frame.getByRole("menuitem", { name: "Open Trash" }).waitFor();
    assert.equal(await frame.getByRole("menuitem", { name: "Get pictures ready to send…" }).count(), 0);
    await page.close();
  });

  for (const [theme, w] of [["light", 1100], ["dark", 1100], ["light", 360]]) {
    await check(`sizes, a comparison, copies and Undo: ${theme}, ${w} px`, async () => {
      const { page, frame } = await open({ theme, w });
      await frame.getByRole("menuitem", { name: "Get pictures ready to send…" }).click();
      const sheet = frame.getByRole("dialog");
      await sheet.getByText("2 copies").waitFor({ timeout: 30_000 });
      await snap(page, `sendready-${theme}-${w}`);
      await sheet.getByRole("button", { name: /Bike\.jpg/ }).click();
      await sheet.getByRole("slider", { name: "Dividing line" }).focus();
      await page.keyboard.press("ArrowRight");
      await snap(page, `sendready-compare-${theme}-${w}`);
      await sheet.getByRole("button", { name: "Back" }).click();
      await sheet.getByRole("button", { name: "Make 2 copies" }).click();
      await frame.getByText("Made 2 copies in “Ready to send”").first().waitFor({ timeout: 30_000 });
      for (const name of ["Bike.jpg", "Chair.jpg"]) {
        const copy = readFileSync(join(folder, "Ready to send", name));
        assert.ok(copy.length < photo.length && !copy.includes("Pixel 8") && !copy.includes("Exif"));
        assert.ok(readFileSync(join(folder, name)).equals(photo), "the original is as it was");
      }
      await frame.getByRole("button", { name: "Undo" }).click();
      await frame.getByText("Moved the 2 copies to Trash.").first().waitFor();
      assert.deepEqual(readdirSync(folder).sort(), ["Bike.jpg", "Chair.jpg"]);
      await page.close();
    });
  }
} finally { await t.close(); }
done(t.errors);
