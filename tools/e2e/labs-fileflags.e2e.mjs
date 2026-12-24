// End-to-end check of Files' lab "Files to come back to" (`labsFlags`) against the real Mini host: real worker, real folder on disk.
// `--binary <mini>` or MINI_E2E_BINARY; pictures go to MINI_SHOTS.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { check, done, setup, snap } from "./lib.mjs";

const t = await setup();
const APP = "dev.mini.files";
try {
  assert.ok(t.host.install, "labs-fileflags.e2e.mjs needs the real host: pass --binary <path> or MINI_E2E_BINARY");
  const at = (p) => join(t.host.workspace, p);
  const put = (p, body = "x") => { mkdirSync(join(at(p), ".."), { recursive: true }); writeFileSync(at(p), body); };
  put("Studio/Contracts/Lease for the workshop.md", "# Lease for the workshop\n\nBetween Harbour Property and the studio, from 1 February.\n\n- Two years, with a break after the first\n- The rent is 1,150 a month\n- The roof light is repaired before we move in\n\nSigned by both sides on page 4.\n");
  put("Studio/Contracts/Harbour cafe, menu boards.pdf", "%PDF-1.4 contract");
  put("Studio/Contracts/A very long name for the second agreement with the housing association about the roof, the gutters and the back door.md", "Second agreement.\n");
  put("Studio/Contracts/Insurance.md", "Policy 7731.\n");
  put("Studio/Money/Invoice 2041 North bakery.csv", "Item,Amount\nSign,310\nFixing,85\n");
  put("Studio/Money/Year plan.md", "# Year plan\n");
  put("Studio/Drafts/Logo A.md", "Round.\n"); put("Studio/Drafts/Logo B.md", "Square, wide.\n"); put("Studio/Drafts/Logo C.md", "Only the letters.\n");
  put("Home/Porto/Tickets.md", "Train at 9:12.\n"); put("Home/عقد الشقة.md", "عقد\n"); put("Home/Recipes.md", "Beans, sage, a lemon.\n");

  const settings = { labsFlags: true, labsPick: true, labsPreviews: true };
  // Kept with the host too, as Settings › Labs keeps it: the worker reads it there before it takes a mark along.
  await t.host.install(APP);
  const saved = await fetch(`${t.host.url}/api/v1/apps/${APP}/settings`, { method: "PUT", headers: { Authorization: `Bearer ${t.host.shellToken}`, "Content-Type": "application/json" }, body: JSON.stringify(settings) });
  assert.ok(saved.ok, `the switch was not saved: ${saved.status}`);
  const open = async (opts = {}) => {
    const v = await t.open(APP, { w: 1100, h: 760, settings, ...opts });
    await v.frame.locator(".file-row", { hasText: "Studio" }).waitFor();
    return v;
  };
  const row = (f, name) => f.locator(".file-row:not([inert])", { hasText: name });
  const go = async (f, ...names) => { for (const name of names) { await row(f, name).click(); await row(f, name).waitFor({ state: "detached" }); } };
  const menu = async (f, name) => { await row(f, name).click({ button: "right" }); await f.getByRole("menuitem", { name: /^(Mark…|Change mark…)$/ }).click(); return f.getByRole("dialog", { name: /^Mark/ }); };
  const more = async (f, item) => { await f.locator(".toolbar").getByRole("button", { name: "More", exact: true }).click(); await f.getByRole("menuitem", { name: item }).click(); };
  const page = (f) => f.getByRole("region", { name: "Marked files" });

  await check("switch off: no row in any menu, and the files do not change", async () => {
    const { page: p, frame } = await open({ settings: { labsPick: true } });
    await row(frame, "Studio").click({ button: "right" });
    await frame.getByRole("menuitem", { name: "Rename" }).waitFor();
    assert.equal(await frame.getByRole("menuitem", { name: "Mark…" }).count(), 0);
    await p.keyboard.press("Escape");
    await p.close();
  });

  await check("a mark with words and a day, from the row's menu, with the keyboard", async () => {
    const { page: p, frame } = await open();
    await go(frame, "Studio", "Contracts");
    const form = await menu(frame, "Lease for the workshop");
    await form.getByLabel("What it waits for").waitFor();
    assert.equal(await frame.evaluate(() => document.activeElement?.getAttribute("type")), "radio", "the marks have the keyboard first");
    await snap(p, "form-empty-light-1100");
    await form.getByLabel("What it waits for").fill("Omar’s signature, then to the landlord");
    await form.getByLabel("Day", { exact: true }).fill("whenever");
    await p.keyboard.press("Enter");
    await form.getByText("Try “friday”").waitFor();
    await snap(p, "form-day-light-1100");
    await form.getByLabel("Day", { exact: true }).fill("tomorrow");
    await snap(p, "form-filled-light-1100");
    await p.keyboard.press("Enter");
    await form.waitFor({ state: "detached" });
    await row(frame, "Lease for the workshop").locator(".flag-due", { hasText: "tomorrow" }).waitFor();
    // Once more for another file: the mark used lately takes one press.
    const again = await menu(frame, "Harbour cafe");
    await again.getByRole("group", { name: "Used lately" }).waitFor();
    await snap(p, "form-lately-light-1100");
    await again.getByRole("group", { name: "Used lately" }).getByRole("button").first().click();
    await row(frame, "Harbour cafe").locator(".flag-on").waitFor();
    const late = await menu(frame, "second agreement");
    await late.getByRole("radio", { name: "Waiting" }).check();
    await late.getByLabel("What it waits for").fill("A stamp from the association");
    await late.getByLabel("Day", { exact: true }).fill(new Date(Date.now() - 2 * 86_400_000).toISOString().slice(0, 10));
    await late.getByRole("button", { name: "Mark", exact: true }).click();
    await row(frame, "second agreement").locator(".flag-due", { hasText: "2 days late" }).waitFor();
    await row(frame, "Lease for the workshop").click();
    await frame.getByRole("group", { name: "Mark", exact: true }).getByText("Omar’s signature").waitFor();
    await snap(p, "rows-light-1100");
    await p.close();
  });

  await check("three drafts at once, a folder, and names of one's own", async () => {
    const { page: p, frame } = await open();
    await go(frame, "Studio", "Drafts");
    for (const n of ["Logo A", "Logo B", "Logo C"]) await row(frame, n).click({ modifiers: ["Control"] });
    await frame.getByRole("button", { name: "More for picked items" }).click();
    await frame.getByRole("menuitem", { name: "Mark…" }).click();
    const form = frame.getByRole("dialog", { name: "Mark the picked items" });
    await form.getByRole("radio", { name: "To compare" }).check();
    await form.getByLabel("What it waits for").fill("Choose one with Ines");
    await form.getByRole("button", { name: "Next week" }).click();
    await snap(p, "form-many-light-1100");
    await form.getByRole("button", { name: "Change names" }).click();
    await form.getByLabel(/now called To pay/).fill("To pay out");
    await snap(p, "form-names-light-1100");
    await form.getByRole("button", { name: "Save names" }).click();
    await form.getByText("To pay out").waitFor();
    assert.equal(await form.getByLabel("What it waits for").inputValue(), "Choose one with Ines", "what was typed is still there");
    await form.getByRole("button", { name: "Mark", exact: true }).click();
    await frame.locator(".flag-on").nth(2).waitFor();
    assert.equal(await frame.locator(".file-row.picked").count(), 0, "they are let go of");
    await frame.getByRole("navigation", { name: "Breadcrumbs" }).getByRole("button", { name: "Studio" }).click();
    await row(frame, "Drafts").getByText("3 marked").waitFor();
    const money = await menu(frame, "Money");
    await money.getByRole("radio", { name: "To pay out" }).check();
    await money.getByRole("button", { name: "Mark", exact: true }).click();
    await row(frame, "Money").locator(".flag-on").waitFor();
    await snap(p, "folders-light-1100");
    await go(frame, "Money");
    const bill = await menu(frame, "Invoice 2041");
    await bill.getByRole("radio", { name: "To pay out" }).check();
    await bill.getByLabel("Day", { exact: true }).fill("today");
    await p.keyboard.press("Enter");
    await row(frame, "Invoice 2041").locator(".flag-due", { hasText: "today" }).waitFor();
    await p.close();
  });

  for (const [theme, w] of [["light", 1100], ["dark", 1100], ["light", 380], ["dark", 380]]) {
    await check(`the page of everything marked: ${theme}, ${w} px`, async () => {
      const { page: p, frame } = await open({ theme, w });
      if (theme === "light" && w === 1100) { await go(frame, "Home"); for (const n of ["عقد", "Recipes"]) { const f = await menu(frame, n); await f.getByRole("radio", { name: "Keep" }).check(); await f.getByRole("button", { name: "Mark", exact: true }).click(); await row(frame, n).locator(".flag-on").waitFor(); } }
      await frame.locator(".toolbar").getByRole("button", { name: "More", exact: true }).click();
      await frame.getByRole("menuitem", { name: /^Marked/ }).waitFor();
      await snap(p, `menu-${theme}-${w}`);
      await frame.getByRole("menuitem", { name: /^Marked/ }).click();
      await page(frame).getByRole("heading", { name: /^Late/ }).waitFor();
      await frame.waitForTimeout(300);
      assert.deepEqual((await page(frame).locator("h3").allTextContents()).slice(0, 2), ["Late1", "Today1"]);
      await snap(p, `page-${theme}-${w}`);
      await page(frame).getByRole("button", { name: /^.*Lease for the workshop/ }).first().click();
      await frame.getByRole("heading", { name: "Lease for the workshop.md" }).waitFor();
      await frame.waitForTimeout(200);
      await snap(p, `page-open-${theme}-${w}`);
      if (w < 620) { await frame.getByRole("button", { name: "Back to files" }).click(); await page(frame).waitFor(); assert.ok(await frame.evaluate(() => document.activeElement?.closest(".flag-item")?.textContent.includes("Lease")), "back on the row that opened it"); }
      await page(frame).getByRole("radio", { name: "By mark" }).click();
      await page(frame).getByRole("heading", { name: /^To compare/ }).waitFor();
      await snap(p, `page-by-mark-${theme}-${w}`);
      await page(frame).getByRole("button", { name: "Done with Insurance.md" }).waitFor({ state: "detached" });
      await p.close();
    });
  }

  await check("Done with Undo, from the page and from the open file", async () => {
    const { page: p, frame } = await open();
    await more(frame, /^Marked/);
    await page(frame).locator(".flag-item").first().waitFor();
    const n = await page(frame).locator(".flag-item").count();
    await page(frame).getByRole("button", { name: "Done with Recipes.md" }).click();
    await page(frame).getByText("“Recipes.md” is done.").last().waitFor();
    assert.equal(await page(frame).locator(".flag-item").count(), n - 1);
    assert.ok(await frame.evaluate(() => !!document.activeElement?.closest(".flags-page")), "the keyboard stays on the page");
    await snap(p, "done-light-1100");
    await page(frame).getByRole("button", { name: "Undo" }).click();
    await page(frame).getByRole("button", { name: "Done with Recipes.md" }).waitFor();
    await page(frame).getByRole("button", { name: /^To compare/ }).click();
    await frame.waitForTimeout(100);
    assert.equal(await page(frame).locator(".flag-item").count(), 3, "one mark at a time");
    await p.keyboard.press("Escape");
    await page(frame).waitFor({ state: "detached" });
    await frame.waitForTimeout(60);
    assert.equal(await frame.evaluate(() => document.activeElement?.getAttribute("aria-label")), "More", "the keyboard is back on More");
    await p.close();
  });

  await check("marks follow a rename, a move and Trash, and the page finds what moved elsewhere", async () => {
    const { page: p, frame } = await open();
    await go(frame, "Studio");
    await row(frame, "Drafts").click({ button: "right" });
    await frame.getByRole("menuitem", { name: "Rename" }).click();
    const name = frame.getByRole("dialog").getByRole("textbox");
    await name.fill("drafts"); await p.keyboard.press("Enter");
    await row(frame, "drafts").getByText("3 marked").waitFor();
    await go(frame, "drafts");
    await row(frame, "Logo C").click({ button: "right" });
    await frame.getByRole("menuitem", { name: "Move to Trash" }).click();
    await row(frame, "Logo C").waitFor({ state: "detached" });
    // In another app: one goes to a new folder, one gets another name, one goes for good.
    mkdirSync(at("Studio/Signed"), { recursive: true });
    renameSync(at("Studio/Contracts/Lease for the workshop.md"), at("Studio/Signed/Lease for the workshop.md"));
    renameSync(at("Studio/Contracts/Harbour cafe, menu boards.pdf"), at("Studio/Signed/Harbour cafe, signed.pdf"));
    rmSync(at("Home/Recipes.md"));
    await more(frame, /^Marked/);
    await page(frame).getByText("3 marked files are not where they were.").waitFor();
    await page(frame).getByText("1 marked item is in Trash.").waitFor();
    await snap(p, "gone-light-1100");
    await page(frame).getByRole("button", { name: "Find them" }).click();
    await page(frame).locator(".flags-foot").getByText("Found 1 of 3.").waitFor();
    await page(frame).getByText("same size, another name").waitFor();
    await page(frame).getByText("Nothing here has its name or its size.").waitFor();
    await snap(p, "found-light-1100");
    await page(frame).getByRole("button", { name: "Use Studio/Signed/Harbour cafe, signed.pdf" }).click();
    await page(frame).getByText("Nothing here has its name or its size.").waitFor();
    await page(frame).getByRole("button", { name: "Remove the mark of Recipes.md" }).click();
    await page(frame).getByRole("button", { name: "Open Trash" }).click();
    await frame.getByRole("dialog").getByRole("button", { name: /Put back/ }).first().click();
    await page(frame).getByRole("button", { name: "Done with Logo C.md" }).waitFor({ state: "attached" });
    assert.ok(existsSync(at("Studio/drafts/Logo C.md")));
    await p.close();
  });

  await check("1,000 marked files: to mark, to show, to rename the folder they are in", async () => {
    for (let i = 0; i < 1000; i++) put(`Archive/scan ${String(i).padStart(4, "0")}.txt`, `page ${i}`);
    const { page: p, frame } = await open();
    await go(frame, "Archive");
    await frame.locator('.file-row[aria-setsize="1000"]').first().waitFor(); // a long folder draws only the rows in sight
    await row(frame, "scan 0003").click({ modifiers: ["Control"] });
    await p.keyboard.press("Control+a");
    await frame.getByText("1000 picked").waitFor();
    await frame.getByRole("button", { name: "More for picked items" }).click();
    await frame.getByRole("menuitem", { name: "Mark…" }).click();
    let began = Date.now();
    await frame.getByRole("dialog", { name: "Mark the picked items" }).getByRole("button", { name: "Mark", exact: true }).click();
    await frame.waitForFunction(() => ((rows) => rows.length > 5 && rows.every((row) => row.querySelector(".flag-on")))([...document.querySelectorAll(".file-row")]), undefined, { timeout: 60_000 });
    console.log(`  marked in ${Date.now() - began} ms`);
    began = Date.now();
    await more(frame, /^Marked/);
    await page(frame).locator(".flag-item").nth(199).waitFor({ state: "attached" });
    console.log(`  page in ${Date.now() - began} ms, the menu's two presses among them`);
    await page(frame).getByRole("button", { name: "Show 200 more" }).waitFor({ state: "attached" });
    await p.keyboard.press("Escape");
    await frame.getByRole("navigation", { name: "Breadcrumbs" }).getByRole("button", { name: "Workspace" }).click();
    await row(frame, "Archive").getByText("1,000 marked").waitFor();
    await row(frame, "Archive").click({ button: "right" });
    await frame.getByRole("menuitem", { name: "Rename" }).click();
    await frame.getByRole("dialog").getByRole("textbox").fill("Old scans");
    began = Date.now();
    await p.keyboard.press("Enter");
    await row(frame, "Old scans").getByText("1,000 marked").waitFor({ timeout: 30_000 });
    console.log(`  followed the folder's new name in ${Date.now() - began} ms`);
    await p.close();
  });
} finally { await t.close(); }
done(t.errors);
