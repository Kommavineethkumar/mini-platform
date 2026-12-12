// Exercise the packaged Editor in an opaque-origin frame. No browser state survives the checkpoint.
import assert from "node:assert/strict";
import { readFileSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { check, done, setup } from "./lib.mjs";

if (!process.env.MINI_E2E_BINARY && !process.argv.includes("--binary")) {
  console.error("The Editor checkpoint rehearsal needs --binary or MINI_E2E_BINARY.");
  process.exit(2);
}
const t = await setup();
const file = join(t.host.workspace, "recovery.txt");
try {
  await check("Editor restores an acknowledged draft after frame removal and preserves an external edit", async () => {
    writeFileSync(file, "original");
    const { page, frame } = await t.open("dev.mini.editor", { params: { path: "recovery.txt" } });
    const sandbox = await page.locator("#frame").getAttribute("sandbox");
    assert.ok(sandbox !== null && !sandbox.split(/\s+/).includes("allow-same-origin"));
    await frame.click(".cm-content");
    await page.keyboard.press("ControlOrMeta+a");
    const draft = "A draft from the first view · 先";
    await page.keyboard.insertText(draft);
    await frame.waitForSelector('.tab[aria-selected="true"] .dirty');
    await page.evaluate(() => {
      window.__shell.send({ type: "visibility", visible: false });
      window.__shell.send({ type: "command", name: "view.checkpoint.v1", id: "checkpoint1", args: {} });
    });
    const reply = await page.waitForFunction(() => window.__shell.messages.find(
      (m) => m.type === "commandResult" && m.re === "checkpoint1"));
    assert.equal((await reply.jsonValue()).output?.saved, true);
    await page.locator("#frame").evaluate(el => el.remove());
    await page.close();
    assert.equal(readFileSync(file, "utf8"), "original");

    const disk = "A different edit on disk";
    writeFileSync(file, disk);
    const future = new Date(Date.now() + 5000);
    utimesSync(file, future, future);
    const other = await t.open("dev.mini.editor", { fresh: true });
    await other.frame.getByRole("button", { name: "Compare versions", exact: true }).click();
    assert.equal(await other.frame.locator('[aria-label="Your draft"] pre').textContent(), draft);
    assert.equal(await other.frame.locator('[aria-label="Disk version"] pre').textContent(), disk);
    assert.equal(readFileSync(file, "utf8"), disk);
  });
} finally {
  await t.close();
}
done(t.errors);
