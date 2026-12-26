#!/usr/bin/env node
// Files (Labs, "Icons, columns and groups"): one folder as icons, in columns and in groups, with everything the list does still working
// in each of them, against the real host. Run on its own:
//   node tools/e2e/labs-fileviews.e2e.mjs --binary target/debug/mini      (MINI_SHOTS=<folder> keeps pictures)
import assert from "node:assert/strict";
import { existsSync, mkdirSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { check, done, setup, snap } from "./lib.mjs";

const APP = "dev.mini.files", DAY = 86_400_000;
const PICTURE = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAGElEQVR42mP4z8AARwzEcfDJDRqzkDkAAGhPP8GTq6HGAAAAAElFTkSuQmCC", "base64");
const t = await setup();
const at = (path) => join(t.host.workspace, path);
const put = (path, body = "x", ago = 0) => { mkdirSync(dirname(at(path)), { recursive: true }); writeFileSync(at(path), body); const when = new Date(Date.now() - ago * DAY); utimesSync(at(path), when, when); };
const invoke = (action, input) => fetch(`${t.host.url}/api/v1/actions/invoke`, { method: "POST", headers: { Authorization: `Bearer ${t.host.shellToken}`, "content-type": "application/json" }, body: JSON.stringify({ action, input, context: { workspace: t.host.workspaceId } }) }).then((r) => r.json());
const ON = { labsViews: true, labsPick: true, labsLook: true, labsFlags: true };
const open = (opts = {}) => t.open(APP, { settings: ON, ...opts });
const row = (f, name) => f.locator(".file-list .file-row", { hasText: name }).first();
const names = (f) => f.locator(".file-list .file-row[data-flip-key]").evaluateAll((all) => all.map((el) => el.dataset.flipKey.split("/").at(-1)));
const view = (f, name) => f.locator(".views-looks").getByRole("button", { name: new RegExp(`^${name}`) });
const options = (f) => f.getByRole("button", { name: "Group, sort and view" });
const group = async (page, f, name) => { await options(f).click(); await f.getByRole("radiogroup", { name: "Group by" }).getByRole("radio", { name }).click(); await page.keyboard.press("Escape"); };
const cursor = (f) => f.locator(".file-list .file-row.selected").getAttribute("data-flip-key");

try {
  assert.ok(t.host.install, "labs-fileviews.e2e.mjs needs the real host: pass --binary <path> or MINI_E2E_BINARY");
  await t.host.install(APP);
  for (let i = 0; i < 5; i++) put(`Studio/Mix/Shot ${i}.png`, PICTURE, i * 4);
  put("Studio/Mix/Notes about the roof and the gutters of the workshop.md", "# Notes\n\nFirst words\n- one\n", 1);
  put("Studio/Mix/data.csv", "a,b,c\n1,2,3\n", 3); put("Studio/Mix/app.ts", "const a = 1;\n", 12); put("Studio/Mix/Film.mp4", "v".repeat(3_000_000), 50); put("Studio/Mix/Sub/x.txt");
  put("Studio/Contracts/Lease.md", "# Lease\n\n- Two years\n"); put("Home/Porto/Tickets.md", "Train at 9:12.\n", 7);
  for (let i = 0; i < 3000; i++) put(`Many/Photo ${i}.${i % 3 ? "txt" : "png"}`, i % 3 ? "t" : PICTURE, i / 10);

  await check("switch off: Files as it was, with none of the new buttons", async () => {
    const { page, frame } = await open({ settings: {} });
    await row(frame, "Studio").waitFor();
    assert.equal(await frame.locator(".views-bar, .views-head, .views-columns").count(), 0);
    await page.close();
  });

  const { page, frame } = await open();
  await check("icons: the pictures themselves, the arrows go in lines, a press opens the preview beside them", async () => {
    await row(frame, "Studio").click(); await row(frame, "Mix").click(); await row(frame, "Shot 0").waitFor();
    await view(frame, "Icons").click();
    await frame.locator(".tile .start-peek.is-picture img").nth(4).waitFor();
    assert.equal(await frame.locator(".preview-column").isVisible(), false);
    await snap(page, "views-icons-light");
    const across = await frame.locator(".views-grid").evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(" ").length), all = await names(frame);
    await frame.locator(".file-list").focus();
    await page.keyboard.press("ArrowDown"); await page.keyboard.press("ArrowRight"); await page.keyboard.press("ArrowDown");
    assert.equal((await cursor(frame)).split("/").at(-1), all[Math.min(all.length - 1, 1 + across)]);
    assert.equal(await frame.locator(".preview-column").isVisible(), false, "the arrows alone open nothing");
    await row(frame, "Shot 2").click();
    await frame.getByRole("heading", { name: "Shot 2.png" }).waitFor();
    await snap(page, "views-icons-open");
    await frame.locator(".file-list").focus();
    await page.keyboard.press("Escape");
    await frame.locator(".preview-column").waitFor({ state: "hidden" });
  });

  await check("icons keep what the list does: picking, the menu, rename, Quick look, a drag into a folder", async () => {
    await row(frame, "Shot 1").click({ modifiers: ["Control"] }); await row(frame, "Shot 3").click({ modifiers: ["Shift"] });
    await frame.locator(".tile.picked").nth(2).waitFor();
    assert.equal(await frame.locator(".tile.picked").count(), 3);
    await page.keyboard.press("Escape");
    await row(frame, "app.ts").click({ button: "right" });
    await frame.getByRole("menuitem", { name: /^Rename/ }).click();
    await frame.getByRole("dialog").getByRole("textbox").fill("main.ts");
    await page.keyboard.press("Enter");
    await row(frame, "main.ts").waitFor();
    await frame.locator(".file-list").focus();
    await page.keyboard.press("Home"); await page.keyboard.press("End"); await page.keyboard.press("Space");
    // By its own name: the window that asked for the new name may still be on its way out.
    await frame.locator(".look-win:not([inert])").waitFor();
    await page.keyboard.press("Escape");
    await frame.locator(".look-win:not([inert])").waitFor({ state: "detached" });
    await row(frame, "data.csv").dragTo(row(frame, "Sub"));
    await row(frame, "data.csv").waitFor({ state: "detached" });
    assert.ok(existsSync(at("Studio/Mix/Sub/data.csv")));
  });

  await check("groups: by kind and by change, a heading folds its own and stays in sight", async () => {
    await group(page, frame, "Kind");
    assert.deepEqual(await frame.locator(".views-head-name").allTextContents(), ["Folders", "Documents", "Pictures", "Video", "Code"]);
    await snap(page, "views-icons-groups");
    await frame.getByRole("button", { name: "Pictures, 5 items" }).click();
    assert.ok(!(await names(frame)).some((n) => n.startsWith("Shot")));
    assert.match(await frame.locator(".folder-summary").first().innerText(), /1 folder · 8 files/);
    await page.keyboard.press("Enter");
    await row(frame, "Shot 0").waitFor();
    await group(page, frame, "Changed");
    assert.equal((await frame.locator(".views-head-name").allTextContents())[0], "Today");
    await page.keyboard.press("Alt+1");
    await frame.locator(".file-list:not(.views-icons) .views-head").first().waitFor();
    await snap(page, "views-list-groups");
  });

  await check("each folder keeps its own view, also after a rename, until one view is used for all", async () => {
    await frame.locator("nav button", { hasText: "Studio" }).click();
    await row(frame, "Contracts").waitFor();
    assert.equal(await frame.locator(".views-head").count(), 0, "the folder above is a plain list");
    await invoke("files.rename.v1", { path: "Studio/Mix", name: "Mixed" });
    await row(frame, "Mixed").click();
    await frame.locator(".views-head").first().waitFor();
    await view(frame, "Icons").click();
    await options(frame).click(); await frame.locator(".mini-check", { hasText: "Same view in every folder" }).click(); await page.keyboard.press("Escape");
    await frame.locator("nav button", { hasText: "Studio" }).click();
    await frame.locator(".views-icons .file-row", { hasText: "Contracts" }).waitFor();
    await page.waitForTimeout(300);
    const next = await open({ params: { folder: "Home" } });
    await next.frame.locator(".views-icons .file-row", { hasText: "Porto" }).waitFor();
    await next.page.close();
    await options(frame).click(); await frame.locator(".mini-check", { hasText: "Same view in every folder" }).click(); await page.keyboard.press("Escape");
    await view(frame, "List").click();
    await frame.locator(".file-list:not(.views-icons) .file-row", { hasText: "Contracts" }).waitFor();
    await row(frame, "Mixed").click();
    await frame.locator(".views-icons .views-head").first().waitFor();
    await frame.locator("nav button", { hasText: "Studio" }).click();
    await frame.locator(".file-list:not(.views-icons) .file-row", { hasText: "Contracts" }).waitFor();
  });

  await check("columns: the way here beside the list, the arrows go in and out, a file has its preview at the end", async () => {
    await page.keyboard.press("Alt+3");
    await frame.locator(".views-column", { hasText: "Workspace" }).waitFor();
    await row(frame, "Contracts").click();
    await row(frame, "Lease").waitFor();
    await frame.locator(".views-column").nth(1).waitFor();
    await frame.locator('.views-column [aria-current="true"]').nth(1).waitFor();
    await row(frame, "Lease").click();
    await frame.getByRole("heading", { name: "Lease.md" }).waitFor();
    await snap(page, "views-columns-light");
    await frame.locator(".file-list").focus();
    await page.keyboard.press("ArrowLeft");
    await row(frame, "Mixed").waitFor();
    assert.equal(await cursor(frame), "Studio/Contracts");
    await frame.locator(".views-column.ahead .file-row", { hasText: "Lease" }).waitFor();
    await snap(page, "views-columns-ahead");
    await page.keyboard.press("ArrowRight");
    await row(frame, "Lease").waitFor();
    assert.equal(await cursor(frame), "Studio/Contracts/Lease.md");
    // A folder beside the list takes what is dropped on it, and has the list's own menu.
    await row(frame, "Lease").dragTo(frame.locator(".views-column .file-row", { hasText: "Home" }));
    await row(frame, "Lease").waitFor({ state: "detached" });
    assert.ok(existsSync(at("Home/Lease.md")));
    await frame.locator(".views-column .file-row", { hasText: "Many" }).click({ button: "right" });
    await frame.getByRole("menuitem", { name: "Copy path" }).waitFor();
    await page.keyboard.press("Escape");
  });

  await check("a folder of 3,000 stays quick: a part is drawn, the end is a key away", async () => {
    await frame.locator(".views-column .file-row", { hasText: "Many" }).click();
    await row(frame, "Photo 0").waitFor();
    await page.keyboard.press("Alt+2"); await frame.locator(".views-icons").waitFor();
    await group(page, frame, "Kind");
    await frame.locator(".file-list").focus();
    const began = Date.now();
    await page.keyboard.press("End");
    await row(frame, "Photo 2997").waitFor();
    assert.ok(Date.now() - began < 1500, `${Date.now() - began} ms`);
    assert.ok(await frame.locator(".file-list .file-row").count() < 260);
    const box = await frame.locator(".file-list").evaluate((el) => ({ end: el.scrollTop + el.clientHeight, all: el.scrollHeight }));
    assert.ok(box.all - box.end < 40, JSON.stringify(box));
    await frame.locator(".file-list").evaluate((el) => { el.scrollTop = el.scrollHeight / 2; });
    await page.waitForTimeout(400);
    assert.ok(await frame.locator(".views-head").first().isVisible());
    await snap(page, "views-many");
  });
  await page.close();

  await check("a narrow pane: the same views behind one button, dark", async () => {
    const narrow = await open({ w: 420, h: 760, theme: "dark", params: { folder: "Studio/Mixed" } });
    await row(narrow.frame, "Shot 0").waitFor();
    await narrow.frame.locator(".tile .start-peek.is-picture img").first().waitFor();
    await snap(narrow.page, "views-narrow-dark");
    await options(narrow.frame).click();
    await narrow.frame.getByRole("radio", { name: "List" }).waitFor();
    await snap(narrow.page, "views-narrow-menu");
    await narrow.page.close();
    const wide = await open({ theme: "dark", params: { folder: "Studio/Mixed" } });
    await wide.frame.locator(".tile .start-peek.is-picture img").first().waitFor();
    await wide.page.waitForTimeout(500);
    await snap(wide.page, "views-icons-dark");
    await wide.page.close();
  });
} finally { await t.close(); }
done(t.errors);
