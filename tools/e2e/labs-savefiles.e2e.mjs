// End-to-end check of Canvas's "Save to Files" (Labs, `labsOutAndBack`) against the real Mini host: a real board, Files' real worker
// and a real folder on disk. `--binary <mini>` or MINI_E2E_BINARY; pictures go to MINI_SHOTS.
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { check, done, setup, snap } from "./lib.mjs";

const t = await setup();
const APP = "dev.mini.canvas";
const settings = { labsOutAndBack: true };
try {
  assert.ok(t.host.install, "labs-savefiles.e2e.mjs needs the real host: pass --binary <path> or MINI_E2E_BINARY");
  const ws = t.host.workspace, at = (p) => join(ws, p);
  const dialog = (f) => f.getByRole("dialog", { name: "Save to Files" });
  const says = (f, words) => dialog(f).getByText(words).first().waitFor();
  const command = async (v, label) => {
    await v.frame.getByRole("application", { name: /^Canvas with/ }).focus();
    await v.page.keyboard.press("/");
    await v.frame.getByRole("combobox", { name: "Search commands" }).waitFor();
    // The field is focused a moment after it is shown: a letter typed before that is a tool's key.
    await v.frame.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Search commands");
    await v.page.keyboard.type(label);
    await v.frame.getByRole("option", { name: label }).first().click();
  };
  const save = (v) => command(v, "Save to Files");
  const press = (f, name) => dialog(f).getByRole("button", { name, exact: true }).click();
  /** Whether the board has something on it, so a view waits for it. */
  let drawn = false;
  const open = async (opts = {}) => { const v = await t.open(APP, { w: 1300, h: 800, settings, ...opts }); if (drawn) await v.frame.getByRole("application", { name: /^Canvas with [1-9]/ }).waitFor(); return v; };
  await t.host.install("dev.mini.files");

  const main = await open();
  await command(main, "Add layout: Look back");
  drawn = true;
  await main.page.keyboard.press("Escape");

  await check("switch off: the export menu is as before", async () => {
    const v = await open({ settings: {} });
    await v.frame.getByRole("button", { name: "Export", exact: true }).click();
    await v.frame.getByRole("menuitem", { name: "Download PNG" }).waitFor();
    assert.equal(await v.frame.getByRole("menuitem", { name: "Save to Files…" }).count(), 0);
    await v.page.close();
  });
  await check("the first save: from the menu, by name, into Pictures", async () => {
    await main.frame.getByRole("button", { name: "Export", exact: true }).click();
    const row = main.frame.getByRole("menuitem", { name: "Save to Files…" });
    await row.waitFor();
    await snap(main.page, "menu-light-wide");
    await row.click();
    await dialog(main.frame).locator(".files-sheet img").waitFor();
    await snap(main.page, "new-light-wide");
    await dialog(main.frame).getByRole("textbox", { name: "Name" }).fill("Launch plan");
    await main.page.keyboard.press("Enter");
    await says(main.frame, "Saved to Files as Launch plan.png");
    assert.deepEqual([...readFileSync(at("Pictures/Launch plan.png")).subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47]);
    await snap(main.page, "saved-light-wide");
    await main.page.keyboard.press("Escape");
  });
  await check("after a reload it is up to date; a change to the board is brought into the same file", async () => {
    const v = await open();
    await save(v);
    await says(v.frame, "This is up to date.");
    await snap(v.page, "uptodate-light-wide");
    await v.page.keyboard.press("Escape");
    const before = readFileSync(at("Pictures/Launch plan.png"));
    await v.frame.getByRole("tablist", { name: "Tool" }).getByRole("tab", { name: "Rectangle", exact: true }).click();
    const b = await v.frame.getByRole("application", { name: /^Canvas with/ }).boundingBox();
    await v.page.mouse.move(b.x + 60, b.y + 60); await v.page.mouse.down(); await v.page.mouse.move(b.x + 160, b.y + 140, { steps: 4 }); await v.page.mouse.up();
    await v.page.keyboard.press("Escape"); await v.page.keyboard.press("Escape");
    await save(v);
    await says(v.frame, "The board has changed since.");
    await snap(v.page, "changed-light-wide");
    await press(v.frame, "Update the file");
    await says(v.frame, "Launch plan.png is up to date now");
    assert.ok(!readFileSync(at("Pictures/Launch plan.png")).equals(before));
    assert.deepEqual(readdirSync(at("Pictures")), ["Launch plan.png"]);
    await v.page.close();
  });
  await check("slides: a real PowerPoint file, one slide to a frame", async () => {
    const v = await open();
    await save(v);
    await dialog(v.frame).getByRole("radio", { name: "Slides" }).click();
    await dialog(v.frame).getByText(/^\d+ slides?$/).waitFor();
    await dialog(v.frame).locator(".files-sheet img").first().waitFor();
    await snap(v.page, "slides-light-wide");
    await dialog(v.frame).getByRole("textbox", { name: "Name" }).fill("Launch plan");
    await press(v.frame, "Save to Files");
    await says(v.frame, "Saved to Files as Launch plan.pptx");
    const deck = readFileSync(at("Presentations/Launch plan.pptx"));
    assert.ok(deck.includes("ppt/presentation.xml"));
    await v.page.close();
  });
  await check("a file changed in the folder is never written over", async () => {
    writeFileSync(at("Presentations/Launch plan.pptx"), "mine now");
    const v = await open();
    await save(v);
    await says(v.frame, "“Launch plan.pptx” was changed after it was saved here");
    await snap(v.page, "theirs-light-wide");
    await press(v.frame, "Save as a new file");
    await dialog(v.frame).getByText(/^Saved to Files as .*\.pptx$/).waitFor();
    assert.equal(readFileSync(at("Presentations/Launch plan.pptx"), "utf8"), "mine now");
    assert.equal(readdirSync(at("Presentations")).length, 2);
    await v.page.close();
  });
  await check("a file that is gone is said, and a new one offered", async () => {
    unlinkSync(at("Pictures/Launch plan.png"));
    const v = await open();
    await save(v);
    await dialog(v.frame).getByRole("radio", { name: "Picture" }).click();
    await says(v.frame, "“Launch plan.png” was moved, renamed or deleted.");
    await snap(v.page, "gone-light-wide");
    await v.page.keyboard.press("Escape");
    assert.ok(!existsSync(at("Pictures/Launch plan.png")));
    await v.page.close();
  });
  for (const [theme, w, h] of [["dark", 1300, 800], ["light", 420, 760], ["dark", 420, 760]]) await check(`looks right: ${theme}, ${w} px`, async () => {
    const v = await open({ theme, w, h }), name = `${theme}-${w > 600 ? "wide" : "narrow"}`;
    await v.frame.getByRole("button", { name: "Export", exact: true }).click();
    await v.frame.getByRole("menuitem", { name: "Save to Files…" }).waitFor();
    await snap(v.page, `menu-${name}`);
    await v.frame.getByRole("menuitem", { name: "Save to Files…" }).click();
    await dialog(v.frame).locator(".files-sheet img").first().waitFor();
    await v.page.mouse.move(1, 1);
    await snap(v.page, `slides-kept-${name}`);
    await dialog(v.frame).getByRole("radio", { name: "Picture" }).click();
    await dialog(v.frame).locator(".files-sheet img").first().waitFor();
    await snap(v.page, `gone-${name}`);
    await v.page.close();
  });
  await check("no Files: said in words, with a way to try again", async () => {
    const r = await fetch(`${t.host.url}/api/v1/apps/dev.mini.files/disable`, { method: "POST", headers: { authorization: `Bearer ${t.host.shellToken}`, "content-type": "application/json" }, body: "{}" });
    assert.ok(r.ok, `disable: ${r.status} ${await r.text()}`);
    const v = await open({ w: 420, h: 760 });
    await save(v);
    await says(v.frame, "Files is turned off.");
    await snap(v.page, "off-light-narrow");
    await v.page.close();
  });
} finally { await t.close(); }
done(t.errors);
