// End-to-end check of Files' lab "Find a file you half remember" (`labsFinder`) against the real Mini host: real worker, real folder on disk.
// `--binary <mini>` or MINI_E2E_BINARY; pictures go to MINI_SHOTS.
import assert from "node:assert/strict";
import { mkdirSync, truncateSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { check, done, setup, snap } from "./lib.mjs";

const t = await setup();
const APP = "dev.mini.files", DAY = 86_400_000;
try {
  assert.ok(t.host.install, "labs-filefinder.e2e.mjs needs the real host: pass --binary <path> or MINI_E2E_BINARY");
  /** A file, how many days ago it changed, and its size when that matters. */
  const put = (p, ago, body = "x", size) => {
    const file = join(t.host.workspace, p);
    mkdirSync(join(file, ".."), { recursive: true });
    writeFileSync(file, body);
    if (size) truncateSync(file, Math.round(size));
    const at = new Date(Date.now() - ago * DAY - 60_000);
    utimesSync(file, at, at);
  };
  const MB = 1024 * 1024;
  put("Studio/Clients/Harbour cafe/2026/Invoices/Invoice 2041 Harbour cafe.pdf", 22, "%PDF-1.4", 240_000);
  put("Studio/Clients/Harbour cafe/2026/Menu board, final.psd", 3, "8BPS", 42 * MB);
  put("Studio/Clients/Harbour cafe/Shopfront in the morning.jpg", 0, "\xff\xd8", 7.4 * MB);
  put("Studio/Clients/North bakery/Letter about the sign.md", 12, "# The sign over the door\n\nDear Ines,\n\nThe invoice for the sign went out on Monday. The lettering is brass, as we said, and the wall needs two days to dry.\n");
  put("Studio/Clients/North bakery/Bread van.png", 65, "PNG", 6.1 * MB);
  put("Studio/Money/Invoices sent.csv", 24, "Invoice,Client,Amount\n2041,Harbour cafe,310\n2042,North bakery,145\n");
  put("Studio/Money/Invoice template.xlsx", 210, "PK", 18_000);
  put("Studio/Money/Year plan.xlsx", 1, "PK", 61_000);
  put("Studio/Money/Notes for the accountant.txt", 26, "Ask about the late fee.\nEvery invoice under 50 is paid by card.\n");
  put("Home/Porto/Tickets Porto to Lisbon.pdf", 40, "%PDF-1.4", 90_000);
  put("Home/Porto/Tram 28.mp4", 38, "x", 130 * MB);
  put("Home/Recipes/Soup, white bean.md", 90, "Beans, sage, a lemon.\n");
  put("Home/تقرير الشقة.docx", 9, "PK", 30_000);
  put("Home/A very long name for a scan of the second page of the letter from the housing association about the roof and the invoice for the work on it.pdf", 5, "%PDF-1.4", 800_000);
  put("Home/Old photos.zip", 420, "PK", 88 * MB);
  put(".env", 1, "SECRET=invoice"); put("Studio/node_modules/thing/invoice.js", 1, "invoice");

  const open = async (opts = {}) => {
    const v = await t.open(APP, { w: 1100, h: 760, settings: { labsFinder: true, labsPreviews: true }, ...opts });
    await v.frame.locator(".file-row", { hasText: "Studio" }).waitFor();
    return v;
  };
  const panel = (f) => f.getByRole("region", { name: "Find a file" });
  const field = (f) => panel(f).getByRole("combobox");
  const start = async (f) => { await f.getByRole("button", { name: "More", exact: true }).click(); await f.getByRole("menuitem", { name: "Find a file…" }).click(); await field(f).waitFor(); };
  const names = (f) => panel(f).locator(".finder-row .finder-name").allTextContents();
  const idle = (f) => panel(f).getByRole("button", { name: "Stop" }).waitFor({ state: "detached", timeout: 60_000 });
  const ask = async (f, text) => { await field(f).fill(text); await f.waitForTimeout(260); await idle(f); };

  await check("switch off: no row, no link, no panel", async () => {
    const { page, frame } = await open({ settings: {} });
    await frame.getByRole("button", { name: "More", exact: true }).click();
    await frame.getByRole("menuitem", { name: "Open Trash" }).waitFor();
    assert.equal(await frame.getByRole("menuitem", { name: "Find a file…" }).count(), 0);
    await page.keyboard.press("Escape");
    await frame.getByRole("combobox", { name: "Filter and search workspace files" }).fill("zzzz");
    await frame.getByText("No matches", { exact: true }).waitFor();
    assert.equal(await frame.getByRole("button", { name: "More ways to find" }).count(), 0);
    await page.close();
  });

  for (const [theme, w] of [["light", 1100], ["dark", 1100], ["light", 380], ["dark", 380]]) {
    await check(`what it was, when, and a word in it: ${theme}, ${w} px`, async () => {
      const { page, frame } = await open({ theme, w });
      await start(frame);
      await panel(frame).getByText("Start with").waitFor();
      await snap(page, `start-${theme}-${w}`);
      await ask(frame, "invoice");
      const all = await names(frame);
      assert.ok(all.includes("Notes for the accountant.txt") && all.includes("Letter about the sign.md"), "words inside text files are found");
      assert.ok(!all.some((n) => n === ".env" || n === "invoice.js"), "hidden files and program parts are left out");
      await snap(page, `words-${theme}-${w}`);
      await ask(frame, "it was a spreadsheet, a few weeks ago, something with invoice");
      assert.deepEqual(await names(frame), ["Invoices sent.csv"]);
      await panel(frame).getByRole("button", { name: "Changed: A few weeks ago" }).waitFor();
      await panel(frame).getByRole("button", { name: "Remove A few weeks ago" }).click();
      await panel(frame).getByText("Invoice template.xlsx").waitFor();
      assert.equal(await field(frame).inputValue(), "it was a spreadsheet, something with invoice");
      await snap(page, `phrase-${theme}-${w}`);
      await field(frame).press("ArrowDown");
      if (w > 620) await frame.getByRole("heading", { name: "Invoices sent.csv" }).waitFor();
      await snap(page, `chosen-${theme}-${w}`);
      await panel(frame).locator(".finder-chips").getByRole("button", { name: "Size" }).click();
      await frame.getByRole("menuitem", { name: "Over 10 MB" }).waitFor();
      await snap(page, `size-${theme}-${w}`);
      await frame.getByRole("menuitem", { name: "Over 10 MB" }).click();
      await panel(frame).getByText("No file fits all of this").waitFor();
      await snap(page, `none-${theme}-${w}`);
      await page.close();
    });
  }

  await check("keep a search, find it again, remove it and take that back", async () => {
    const { page, frame } = await open();
    await start(frame);
    await ask(frame, "pictures over 5 mb");
    assert.deepEqual((await names(frame)).sort(), ["Bread van.png", "Menu board, final.psd", "Shopfront in the morning.jpg"]);
    await panel(frame).getByRole("button", { name: "Keep search" }).click();
    await frame.getByRole("textbox", { name: "Name" }).fill("Big pictures");
    await snap(page, "keep-light");
    await page.keyboard.press("Enter");
    await panel(frame).getByText("Kept", { exact: true }).waitFor();
    await panel(frame).locator(".finder-chips").getByRole("button", { name: "Kind: Pictures" }).click();
    await frame.getByRole("menu", { name: "Kind of file" }).waitFor();
    await snap(page, "kind-light");
    await page.keyboard.press("Escape");
    await panel(frame).getByRole("button", { name: "Start over" }).click();
    await panel(frame).getByText("Big pictures").waitFor();
    await snap(page, "kept-light");
    await panel(frame).getByRole("button", { name: "Remove Big pictures" }).click();
    await panel(frame).getByRole("button", { name: "Undo" }).click();
    await panel(frame).getByText("Big pictures").click();
    await panel(frame).getByText("Bread van.png").waitFor();
    await page.close();
  });

  await check("dates of one's own, everywhere from a folder, and to the file's own folder", async () => {
    const { page, frame } = await open();
    await frame.locator(".file-row", { hasText: "Home" }).click();
    await frame.locator(".file-row", { hasText: "Porto" }).waitFor();
    await start(frame);
    await ask(frame, "invoice");
    assert.equal((await names(frame)).length, 1, "only this folder at first");
    await panel(frame).getByRole("button", { name: "Look in: Home" }).click();
    await frame.getByRole("menuitem", { name: "Everywhere here" }).click();
    await panel(frame).getByText("Invoices sent.csv").waitFor();
    await panel(frame).locator(".finder-chips").getByRole("button", { name: "Changed" }).click();
    await snap(page, "when-light");
    await frame.getByRole("menuitem", { name: "Between two dates…" }).click();
    const iso = (ago) => new Date(Date.now() - ago * DAY).toISOString().slice(0, 10);
    await frame.getByLabel("From", { exact: true }).fill(iso(30)); await frame.getByLabel("To", { exact: true }).fill(iso(20));
    await snap(page, "dates-light");
    await frame.getByRole("button", { name: "Show these files" }).click();
    await idle(frame);
    await panel(frame).getByText("Letter about the sign.md").waitFor({ state: "detached" });
    await panel(frame).getByText("Invoice 2041 Harbour cafe.pdf").click();
    await panel(frame).getByRole("button", { name: "Show in its folder" }).click();
    await frame.locator(".file-row.selected", { hasText: "Invoice 2041 Harbour cafe.pdf" }).waitFor();
    await start(frame);
    assert.equal(await field(frame).inputValue(), "invoice", "the search is still there");
    await page.close();
  });

  await check("from a search that found nothing", async () => {
    const { page, frame } = await open();
    await frame.getByRole("combobox", { name: "Filter and search workspace files" }).fill("bread pictures");
    await frame.getByRole("button", { name: "More ways to find" }).waitFor();
    await snap(page, "offer-light");
    await frame.getByRole("button", { name: "More ways to find" }).click();
    await panel(frame).getByText("Bread van.png").waitFor();
    await page.close();
  });

  await check("5,000 files in 400 folders", async () => {
    for (let i = 0; i < 5000; i++) put(`Archive/Box ${i % 400}/Receipt ${i}.${i % 3 ? "txt" : "pdf"}`, i % 700, `Paid ${i} for tea`);
    const { page, frame } = await open();
    const began = Date.now();
    await start(frame);
    await field(frame).fill("receipt pdf");
    await panel(frame).getByText(/^1,667 files$/).waitFor();
    console.log(`  1,667 of 5,000 files after ${Date.now() - began} ms`);
    assert.ok(await panel(frame).locator(".finder-row").count() < 60, "only the rows in sight are on the page");
    const again = Date.now();
    await field(frame).fill("tea");
    await panel(frame).getByText(/files$/).first().waitFor(); await frame.waitForTimeout(260); await idle(frame);
    console.log(`  words inside ${(await panel(frame).locator(".finder-foot p").textContent())} ${Date.now() - again} ms`);
    await snap(page, "many-light");
    await page.close();
  });
} finally { await t.close(); }
done(t.errors);
