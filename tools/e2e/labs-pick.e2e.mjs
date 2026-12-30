// End-to-end check of Files' lab "Pick several files" (`labsPick`) against the real Mini host: real worker, real folder on disk.
// `--binary <mini>` or MINI_E2E_BINARY; pictures go to MINI_SHOTS.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { check, done, setup, snap } from "./lib.mjs";

const t = await setup();
const APP = "dev.mini.files";
try {
  assert.ok(t.host.install, "labs-pick.e2e.mjs needs the real host: pass --binary <path> or MINI_E2E_BINARY");
  const ws = t.host.workspace;
  const put = (p, body) => { mkdirSync(join(ws, p, ".."), { recursive: true }); writeFileSync(join(ws, p), body); };
  const on = (p) => existsSync(join(ws, p));
  put("Archive/2025 plan.md", "# 2025\n");
  put("Client visits/Harbour cafe.md", "# Harbour cafe\n");
  put("Workshop/room list.csv", "room,seats\nNorth,12\n");
  put("Workshop agenda.md", "# Workshop agenda\n\n- 9:30 Welcome\n- 10:00 What we learned this spring\n- 11:15 Plan the summer menu\n\nBring the printed price list.\n");
  put("Budget draft.csv", "item,amount\nPaper,40\nPrinting,120\n");
  put("Interview notes draft.md", "# Interview notes\n\nFive short talks with people who come in every week.\n");
  put("Launch checklist draft.md", "# Launch checklist\n\n- Signs printed\n");
  put("Logo sketch.svg", "<svg xmlns='http://www.w3.org/2000/svg'/>");
  put("Price list.csv", "item,price\nTea,3\n");
  put("Supplier contacts.md", "# Suppliers\n");
  put(".env", "SECRET=1");
  put("Archive/Price list.csv", "item,price\nTea,2\n");

  const open = async (opts = {}) => {
    const v = await t.open(APP, { w: 1100, h: 680, settings: { labsPick: true }, ...opts });
    await v.frame.waitForSelector(".file-row", { timeout: 20000 });
    return v;
  };
  // A long name is cut in its middle on screen, so a row goes by its title, which has it whole.
  const row = (f, name) => f.locator(`.file-list .file-row[title="${name}"]`);
  const picked = (f) => f.locator('.file-row[aria-selected="true"]').evaluateAll((all) => all.map((r) => r.title));
  const bar = (f) => f.getByRole("group", { name: "Picked items" });
  const line = (f) => f.locator('[data-mini-region="file-column/job-result"]');
  const mod = { modifiers: ["Control"] };

  await check("switch off: no box, no bar, one selection as before", async () => {
    const { page, frame } = await open({ settings: {} });
    assert.equal(await frame.locator(".pick-box, .pick-bar").count(), 0);
    assert.equal(await frame.getByRole("listbox").getAttribute("aria-multiselectable"), null);
    await row(frame, "Price list.csv").click(mod);
    assert.deepEqual(await picked(frame), ["Price list.csv"]);
    await page.close();
  });

  const { page, frame } = await open();
  await check("picking with Ctrl, Shift, the box and the keyboard", async () => {
    await row(frame, "Budget draft.csv").hover();
    await snap(page, "pick-hover-light-wide");
    await row(frame, "Budget draft.csv").click(mod);
    await row(frame, "Launch checklist draft.md").click({ modifiers: ["Shift"] });
    assert.deepEqual(await picked(frame), ["Budget draft.csv", "Interview notes draft.md", "Launch checklist draft.md"]);
    await row(frame, "Price list.csv").locator("[data-pick-box]").click({ force: true });
    await bar(frame).getByText("4 picked").waitFor();
    await snap(page, "pick-bar-light-wide");
    await frame.getByRole("listbox").focus();
    await page.keyboard.press("Escape");
    assert.deepEqual(await picked(frame), []);
    await page.keyboard.press("Control+a");
    await bar(frame).getByText("10 picked").waitFor();
    await bar(frame).getByText("1 blocked item left out.").waitFor();
    await page.keyboard.press("Escape");
    await row(frame, "Price list.csv").click();
    await page.keyboard.press("Space");
    assert.deepEqual(await picked(frame), ["Price list.csv"]);
    await page.keyboard.press("Shift+ArrowDown");
    assert.deepEqual(await picked(frame), ["Price list.csv", "Supplier contacts.md"]);
    await page.keyboard.press("Escape");
  });

  await check("moves several to a folder on disk, a taken name gets a number, and Undo puts them back", async () => {
    await row(frame, "Price list.csv").click(mod);
    await row(frame, "Supplier contacts.md").click(mod);
    await row(frame, "Archive").click(mod);
    await bar(frame).getByRole("button", { name: "Move to…" }).click();
    await snap(page, "pick-move-light-wide");
    await frame.getByRole("button", { name: "Cancel" }).click();
    await row(frame, "Archive").click(mod);
    await bar(frame).getByRole("button", { name: "Move to…" }).click();
    const dialog = frame.getByRole("dialog", { name: "Move 2 items" });
    await dialog.getByRole("button", { name: "Archive" }).click();
    await dialog.getByRole("button", { name: "Move here" }).click();
    await line(frame).getByText("Moved 2 items to “Archive”.").waitFor();
    assert.ok(on("Archive/Price list 2.csv") && on("Archive/Supplier contacts.md") && !on("Price list.csv"));
    await snap(page, "pick-result-light-wide");
    await line(frame).getByRole("button", { name: "Undo" }).click();
    await line(frame).getByText("Put back 2 items.").waitFor();
    assert.ok(on("Price list.csv") && on("Supplier contacts.md") && !on("Archive/Price list 2.csv") && on("Archive/Price list.csv"));
    await line(frame).getByRole("button", { name: "Dismiss" }).click();
  });

  await check("renames several with a preview, refuses a clash, and takes it back", async () => {
    for (const name of ["Budget draft.csv", "Interview notes draft.md", "Launch checklist draft.md", "Workshop agenda.md"]) await row(frame, name).click(mod);
    await bar(frame).getByRole("button", { name: "Rename…" }).click();
    const sheet = frame.getByRole("dialog", { name: "Rename 4 items" });
    await sheet.getByLabel("Words to look for").fill(" draft");
    await sheet.getByText("3 of 4 change. The rest stay as they are.").waitFor();
    await snap(page, "pick-rename-light-wide");
    await sheet.getByLabel("Put instead").fill("/x");
    assert.equal(await sheet.getByRole("button", { name: "Rename 3" }).isDisabled(), true);
    await snap(page, "pick-rename-wrong-light-wide");
    await sheet.getByLabel("Put instead").fill("");
    await sheet.getByRole("button", { name: "Rename 3" }).click();
    await line(frame).getByText("Renamed 3 items.").waitFor();
    assert.ok(on("Budget.csv") && on("Interview notes.md") && on("Launch checklist.md") && !on("Budget draft.csv"));
    await line(frame).getByRole("button", { name: "Undo" }).click();
    await line(frame).getByText("Put back 3 items.").waitFor();
    assert.ok(on("Budget draft.csv") && !on("Budget.csv"));
    await line(frame).getByRole("button", { name: "Dismiss" }).click();
  });

  await check("moves several to Trash and Undo restores them with their words", async () => {
    await row(frame, "Workshop").click(mod);
    await row(frame, "Logo sketch.svg").click(mod);
    await bar(frame).getByRole("button", { name: "Move to Trash" }).click();
    await line(frame).getByText("Moved 2 items to Trash.").waitFor();
    assert.ok(!on("Workshop") && !on("Logo sketch.svg"));
    await line(frame).getByRole("button", { name: "Undo" }).click();
    await line(frame).getByText("Put back 2 items.").waitFor();
    assert.equal(readFileSync(join(ws, "Workshop/room list.csv"), "utf8"), "room,seats\nNorth,12\n");
    await page.close();
  });

  for (const [theme, w, h] of [["dark", 1100, 680], ["light", 420, 640], ["dark", 420, 640]]) {
    await check(`looks right: ${theme}, ${w} px`, async () => {
      const v = await open({ theme, w, h });
      const name = `${theme}-${w > 600 ? "wide" : "narrow"}`;
      for (const n of ["Client visits", "Budget draft.csv", "Interview notes draft.md", "Price list.csv"]) await row(v.frame, n).click(mod);
      await snap(v.page, `pick-bar-${name}`);
      await bar(v.frame).getByRole("button", { name: "Rename…" }).click();
      const sheet = v.frame.getByRole("dialog", { name: "Rename 4 items" });
      await sheet.getByRole("radio", { name: "Number them" }).click();
      await sheet.getByLabel("Name for all of them").fill("Spring review");
      await sheet.getByText("All 4 new names are free to use.").waitFor();
      await snap(v.page, `pick-rename-${name}`);
      await sheet.getByRole("button", { name: "Cancel" }).click();
      await bar(v.frame).getByRole("button", { name: "More for picked items" }).click();
      await v.frame.getByRole("menuitem", { name: "Copy names" }).waitFor();
      await snap(v.page, `pick-menu-${name}`);
      await v.page.close();
    });
  }
} finally { await t.close(); }
done(t.errors);
