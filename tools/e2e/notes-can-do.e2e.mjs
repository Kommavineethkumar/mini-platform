// "What Notes can do" in Mini's own shell: from the start page and a note's menu to the page of Notes' optional features, one of them
// turned on there and met in Notes, and Undo after a block is changed from its menu. Needs the built shell:
//   MINI_DEV_UI=$PWD/ui/shell/dist CHROME=/path/to/chrome [MINI_SHOTS=dir] node tools/e2e/notes-can-do.e2e.mjs --binary target/debug/mini
import assert from "node:assert/strict";
import { check, done, setup, snap } from "./lib.mjs";

const t = await setup(), APP = "dev.mini.notes";
const act = async (action, input) => {
  const r = await fetch(`${t.host.url}/api/v1/actions/invoke`, { method: "POST", headers: { Authorization: `Bearer ${t.host.shellToken}`, "content-type": "application/json" }, body: JSON.stringify({ action, input }) });
  const body = await r.json();
  assert.equal(body.status, "ok", JSON.stringify(body));
  return body.output;
};
const TRIP = "# Trip\n\n> [!note] Bags\n> One only.\n\n> [!columns]\n> Left\n>\n> ---\n>\n> Right\n\n![[Money#Shared]]\n";
try {
  assert.ok(t.host.install, "notes-can-do.e2e.mjs needs the real host: pass --binary <path> or MINI_E2E_BINARY");
  await t.host.install(APP);
  await act("notes.create.v1", { text: "# Money\n\n## Shared\n\nFlat 420\n\n## Mine\n\nTrams 85" });
  const { id } = await act("notes.create.v1", { text: TRIP });
  const text = async () => (await act("notes.get.v1", { id })).note.text;
  const { page, frame } = await t.open(APP, { shell: "Notes", w: 1240, h: 800 });
  await page.getByRole("button", { name: "Skip for now" }).click({ timeout: 2500 }).catch(() => {});
  const cards = page.locator(".lab-card");

  await check("the start page leads to the page, straight on Notes", async () => {
    await snap(page, "cando-start");
    await frame.getByRole("button", { name: /What Notes can do/ }).focus(); await page.keyboard.press("Enter");
    await cards.first().waitFor();
    await page.locator(".lab-place h2", { hasText: "Notes" }).waitFor();
    assert.ok(await cards.count() > 20, String(await cards.count()));
    await snap(page, "cando-page");
  });
  await check("one is turned on there, and is in Notes at once", async () => {
    await page.getByRole("switch", { name: "See your notes as cards" }).click();
    await page.getByRole("region", { name: "Settings" }).getByRole("button", { name: "Open Notes" }).click();
    await frame.getByRole("button", { name: /cards/i }).first().waitFor();
    await snap(page, "cando-on");
  });
  await check("a note's menu leads there too", async () => {
    await frame.locator("button.item", { hasText: "Trip" }).click();
    await frame.locator('.editor-actions button[aria-label="More"]').click();
    await frame.locator(".mi", { hasText: "More…" }).click();
    await frame.locator(".mi", { hasText: "What Notes can do" }).click();
    await page.locator(".lab-place h2", { hasText: "Notes" }).waitFor();
    await page.emulateMedia({ colorScheme: "dark" }); await snap(page, "cando-dark");
    await page.setViewportSize({ width: 430, height: 900 }); await snap(page, "cando-narrow");
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth) <= 1);
    await page.emulateMedia({ colorScheme: "light" }); await page.setViewportSize({ width: 1280, height: 960 });
    await page.getByRole("region", { name: "Settings" }).getByRole("button", { name: "Open Notes" }).click();
  });

  await check("Undo takes back each change made from a block's menu", async () => {
    await frame.getByText("Preview", { exact: true }).first().click();
    await frame.locator(".md-columns").waitFor();
    const until = async (ok) => { for (let i = 0; i < 60 && !ok(await text()); i++) await page.waitForTimeout(100); return text(); };
    for (const [button, row, changed] of [
      ["Change this box", "Warning", (s) => s.includes("[!warning] Bags")],
      ["Change these columns", "First one wider", (s) => s.includes("[!columns|2:1]")],
      ["Change these columns", "Add a column", (s) => s.includes("New column")],
      [/^More for/, "Keep the words here", (s) => s.includes("Flat 420")],
      [/^More for/, "Stop showing it here", (s) => !s.includes("Money")],
    ]) {
      await frame.getByRole("button", { name: button }).first().focus(); await page.keyboard.press("Enter");
      await frame.locator(".mi", { hasText: row }).first().click();
      const now = await until((s) => s !== TRIP);
      assert.ok(changed(now), `${row}: ${JSON.stringify(now)}`);
      await page.getByRole("button", { name: "Undo" }).first().click();
      assert.equal(await until((s) => s === TRIP), TRIP, row);
    }
  });
} finally { await t.close(); }
done(t.errors.filter((e) => !e.includes("404 (Not Found)")));
