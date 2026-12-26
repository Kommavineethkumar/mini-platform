// End-to-end check of Files' lab "A start page for Files" (`labsStart`) against the real Mini host: real worker, real folder on disk.
// `--binary <mini>` or MINI_E2E_BINARY; pictures go to MINI_SHOTS.
import assert from "node:assert/strict";
import { mkdirSync, renameSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { check, done, setup, snap } from "./lib.mjs";

const t = await setup();
const APP = "dev.mini.files", DAY = 86_400_000;
const at = (p) => join(t.host.workspace, p);
const put = (p, body, ago = 0) => { mkdirSync(join(at(p), ".."), { recursive: true }); writeFileSync(at(p), body); const day = new Date(Date.now() - ago * DAY); utimesSync(at(p), day, day); };
const invoke = async (action, input) => {
  const r = await fetch(`${t.host.url}/api/v1/actions/invoke`, { method: "POST", headers: { Authorization: `Bearer ${t.host.shellToken}`, "content-type": "application/json" }, body: JSON.stringify({ action, input, context: { workspace: t.host.workspaceId } }) });
  assert.ok(r.ok, `${action}: ${r.status}`);
};
const PICTURE = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP8z8Dwn4GBgYmBgYGBAQAWFgIBx1yKJwAAAABJRU5ErkJggg==", "base64");
const settings = { labsStart: true, labsFlags: true };
const open = (opts = {}) => t.open(APP, { w: 1100, h: 860, settings, ...opts });
const counted = (f) => f.locator(".start-kinds li").first().waitFor();
const row = (f, name) => f.locator(".file-row:not([inert])", { hasText: name });
const home = (f) => f.getByRole("button", { name: "Start page", exact: true });

try {
  assert.ok(t.host.install, "labs-filestart.e2e.mjs needs the real host: pass --binary <path> or MINI_E2E_BINARY");
  await t.host.install(APP);

  await check("an empty workspace begins with plain choices, and the first file opens", async () => {
    const { page, frame } = await open({ w: 420, h: 760, theme: "dark" });
    await frame.getByRole("heading", { name: "Nothing here yet" }).waitFor();
    await snap(page, "start-empty-dark-420");
    await frame.locator(".start-first").getByRole("button", { name: /New file/ }).click();
    await frame.getByRole("dialog").getByRole("textbox").fill("Plan.md");
    await page.keyboard.press("Enter");
    await frame.getByRole("heading", { name: "Plan.md" }).waitFor();
    await page.close();
    rmSync(at("Plan.md"));
  });

  put("Studio/Contracts/Lease.md", "# Lease for the workshop\n\n- Two years\n- The rent is 1,150 a month\n");
  put("Studio/Contracts/Harbour cafe.pdf", `%PDF-1.4 ${"c".repeat(90_000)}`, 2);
  put("Studio/Money/Invoice 2041.csv", "Item,Amount\nSign,310\nFixing,85\n", 0.01);
  put("Studio/Pictures/Harbour.png", PICTURE, 1.2); put("Studio/Pictures/Field.png", PICTURE, 3);
  put("Studio/Film/Opening.mp4", "v".repeat(300_000), 20);
  put("Home/Porto/Tickets.md", "Train at 9:12.\n", 7); put("Home/عقد الشقة.md", "عقد\n", 8);
  for (const p of ["Studio/Pictures/Harbour.png", "Studio/Money/Invoice 2041.csv", "Studio/Contracts/Lease.md"]) await invoke("files.read.v1", { path: p });
  for (const p of ["Studio/Contracts", "Studio/Money", "Home/Porto"]) await invoke("files.bookmark.add.v1", { path: p });

  await check("switch off: Files opens as it did, with none of the new buttons", async () => {
    const { page, frame } = await open({ settings: {} });
    await row(frame, "Studio").waitFor();
    assert.equal(await frame.locator(".start-ways, .start").count(), 0);
    await page.close();
  });

  const { page, frame } = await open();
  await check("the page: last files with a preview, bookmarks, the newest by day, and how much each kind takes", async () => {
    await counted(frame);
    assert.deepEqual(await frame.locator(".start-recent .start-name").allTextContents(), ["Lease.md", "Invoice 2041.csv", "Harbour.png"]);
    await frame.locator(".start-paper .h", { hasText: "Lease for the workshop" }).waitFor();
    await frame.locator(".start-peek.is-picture img").waitFor();
    assert.deepEqual(await frame.locator(".start-day h3").evaluateAll((all) => all.slice(0, 2).map((h) => h.textContent)), ["Today", "Yesterday"]);
    await frame.getByText(/^Counted /).waitFor();
    for (const [name, theme, w] of [["light-1100", "light", 1100], ["dark-1100", "dark", 1100], ["light-420", "light", 420]]) {
      const v = await open({ theme, w });
      await counted(v.frame);
      const over = await v.frame.evaluate(() => { const el = document.querySelector(".start"); return el.scrollWidth - el.clientWidth; });
      assert.equal(over, 0, `${name}: the page is wider than its pane`);
      await snap(v.page, `start-${name}`);
      await v.page.close();
    }
  });

  await check("a bookmark is dragged to another place, and stays there", async () => {
    const names = () => frame.locator(".start-pin .start-line-words > :first-child").allTextContents();
    assert.deepEqual(await names(), ["Contracts", "Money", "Porto"]);
    const from = await frame.locator(".start-pin").nth(2).boundingBox(), to = await frame.locator(".start-pin").nth(0).boundingBox();
    await page.mouse.move(from.x + 60, from.y + 20); await page.mouse.down();
    await page.mouse.move(from.x, from.y + 24, { steps: 4 }); await page.mouse.move(to.x + 60, to.y + 22, { steps: 8 }); await page.mouse.up();
    assert.deepEqual(await names(), ["Porto", "Contracts", "Money"]);
    assert.equal(await frame.locator(".start").count(), 1, "the press that ends a drag opens nothing");
    await frame.locator(".start-pin").nth(0).hover();
    await frame.getByRole("button", { name: "More for Porto" }).click();
    await frame.getByRole("menuitem", { name: "Move later" }).click();
    assert.deepEqual(await names(), ["Contracts", "Porto", "Money"]);
    const again = await open();
    await again.frame.locator(".start-pin").first().waitFor();
    assert.deepEqual(await again.frame.locator(".start-pin .start-line-words > :first-child").allTextContents(), ["Contracts", "Porto", "Money"]);
    await again.page.close();
  });

  await check("a press on a kind shows its files, and one of them opens in its folder", async () => {
    await frame.locator(".start-kinds button", { hasText: "Pictures" }).click();
    await frame.getByRole("heading", { name: "Pictures" }).waitFor();
    assert.equal(await frame.locator(".start-pictures li").count(), 2);
    await frame.locator(".start-pictures button", { hasText: "Field.png" }).click();
    await frame.locator(".file-row.selected", { hasText: "Field.png" }).waitFor();
    await frame.getByRole("button", { name: "Back to Pictures" }).click();
    await frame.getByRole("heading", { name: "Pictures" }).waitFor();
    await page.keyboard.press("Alt+ArrowLeft");
    await counted(frame);
  });

  await check("back and forward by button, key and mouse, with the file that was open", async () => {
    await frame.locator(".start-file", { hasText: "Lease.md" }).click();
    await frame.locator(".file-row.selected", { hasText: "Lease.md" }).waitFor();
    await frame.getByRole("navigation", { name: "Breadcrumbs" }).getByRole("button", { name: "Studio" }).click();
    await row(frame, "Money").click();
    await row(frame, "Invoice").waitFor();
    await frame.getByRole("button", { name: "Back to Studio" }).click();
    await row(frame, "Film").waitFor();
    const side = (button) => frame.evaluate((button) => window.dispatchEvent(new MouseEvent("mouseup", { button, bubbles: true, cancelable: true })), button);
    await side(3);
    await frame.getByRole("heading", { name: "Lease.md" }).waitFor();
    await side(4);
    await row(frame, "Film").waitFor();
    // A folder that went away meanwhile is passed over, with a word.
    renameSync(at("Studio/Money"), at("Studio/Bills"));
    await page.keyboard.press("Alt+ArrowRight");
    await page.getByText("Money is no longer here.").waitFor();
    renameSync(at("Studio/Bills"), at("Studio/Money"));
  });

  await check("Go to folder: a few letters of the path, and a whole path that is not there", async () => {
    await page.keyboard.press("Control+Shift+G");
    const field = frame.getByRole("combobox", { name: "Part of a folder’s name or path" });
    await field.fill("st con");
    await frame.getByRole("option", { name: "Contracts Studio" }).waitFor();
    await snap(page, "start-goto");
    await page.keyboard.press("Enter");
    await row(frame, "Lease.md").waitFor();
    await page.keyboard.press("Control+Shift+G");
    await field.fill("Studio/Nowhere");
    await page.keyboard.press("Enter");
    await frame.getByText("There is no folder “Studio/Nowhere” here.").waitFor();
    await page.keyboard.press("Escape");
  });

  await check("a bookmarked file follows a rename, and what waits stands on the page", async () => {
    await row(frame, "Lease.md").click();
    await frame.getByRole("heading", { name: "Lease.md" }).waitFor();
    await frame.locator(".preview-head [aria-haspopup=menu]").click();
    await frame.getByRole("menuitem", { name: "Bookmark this file" }).click();
    await row(frame, "Lease.md").click({ button: "right" });
    await frame.getByRole("menuitem", { name: "Mark…" }).click();
    await frame.getByLabel("What it waits for").fill("Omar’s signature");
    await page.keyboard.press("Enter");
    await invoke("files.rename.v1", { path: "Studio/Contracts/Lease.md", name: "Lease 2027.md" });
    await home(frame).click();
    await frame.locator(".start-pin", { hasText: "Lease 2027.md" }).waitFor();
    await frame.locator("[data-part=waiting] .start-line", { hasText: "Omar’s signature" }).waitFor();
  });

  await check("the person chooses what shows, and that Files opens where they left off", async () => {
    await frame.getByRole("button", { name: "Choose what shows" }).click();
    await frame.locator(".mini-check", { hasText: "Changed lately" }).click();
    await frame.locator(".mini-radio", { hasText: "where I left off" }).click();
    await snap(page, "start-choices");
    await page.keyboard.press("Escape");
    await frame.locator("[data-part=changes]").waitFor({ state: "detached" });
    await frame.locator(".start-pin", { hasText: "Money" }).click();
    await row(frame, "Invoice").waitFor();
    await page.waitForTimeout(1000);
    const next = await open();
    await row(next.frame, "Invoice").waitFor();
    assert.equal(await next.frame.locator(".start").count(), 0);
    await home(next.frame).click();
    await counted(next.frame);
    assert.equal(await next.frame.locator("[data-part=changes]").count(), 0);
    await next.page.close();
  });

  await check("edits that are not saved are asked about first, and wait on the page when they are kept", async () => {
    await home(frame).click();
    // Else the next window goes back to the file, with its edits, and not to the page.
    await frame.getByRole("button", { name: "Choose what shows" }).click();
    await frame.locator(".mini-radio", { hasText: "Show the start page" }).click();
    await page.keyboard.press("Escape");
    await frame.locator(".start-pin", { hasText: "Lease 2027.md" }).click();
    await frame.getByRole("heading", { name: "Lease 2027.md" }).waitFor();
    await frame.getByRole("button", { name: "Edit", exact: true }).click();
    await frame.locator("textarea").fill("# Lease for the workshop\n\n- Three years\n");
    await page.waitForTimeout(1200);
    await home(frame).click();
    await frame.getByRole("dialog").waitFor();
    assert.equal(await frame.locator(".start").count(), 0);
    const other = await open({ params: undefined });
    await other.frame.locator("[data-part=waiting] .start-line", { hasText: "Has edits that are not saved" }).waitFor();
    await other.page.close();
  });
  await page.close();
} finally { await t.close(); }
// The folders that were asked for on purpose and are not there answer 404, which Chrome writes to its console.
done(t.errors.filter((line) => !/status of 404/.test(line)));
