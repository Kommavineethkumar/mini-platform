// End-to-end check of "Tidy this folder" in Files (on for everyone, off with its setting `labsTidy`) against the real Mini host: real worker, real folder on disk.
// `--binary <mini>` or MINI_E2E_BINARY; pictures go to MINI_SHOTS.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { check, done, setup, snap } from "./lib.mjs";

const t = await setup();
const APP = "dev.mini.files";
try {
  assert.ok(t.host.install, "labs-tidy.e2e.mjs needs the real host: pass --binary <path> or MINI_E2E_BINARY");
  const ws = t.host.workspace, desk = join(ws, "Shared desk");
  mkdirSync(join(desk, "Pictures"), { recursive: true });
  mkdirSync(join(desk, "2024 archive"), { recursive: true });
  const put = (name, month) => {
    writeFileSync(join(desk, name), `${name}\n`);
    const when = new Date(2026, month - 1, 14, 9);
    utimesSync(join(desk, name), when, when);
  };
  const loose = [
    ["Harbour launch plan.md", 3], ["Harbour launch budget.csv", 3], ["Harbour launch guest list.csv", 2], ["Harbour launch poster.svg", 2],
    ["NW-104 brief.md", 1], ["NW-104 costs.csv", 1], ["NW-104 floor plan.pdf", 2],
    ["Team rota January.csv", 1], ["Team rota February.csv", 2], ["Team rota March.csv", 3],
    ["Shopfront.png", 1], ["Counter sketch.jpg", 2], ["Window display.png", 3], ["Menu board.webp", 3], ["Signs.png", 3],
    ["Supplier contacts.md", 1], ["Opening checklist.md", 2], ["Welcome talk.pptx", 3], ["Interview with the baker.m4a", 2], ["Old website.zip", 1], ["Till export", 1],
  ];
  for (const [name, month] of loose) put(name, month);
  writeFileSync(join(desk, "Pictures/Signs.png"), "older signs");
  writeFileSync(join(desk, ".env"), "SECRET=1");
  writeFileSync(join(desk, ".notes"), "hidden");
  const before = readdirSync(desk).sort();

  const open = async (opts = {}) => {
    const v = await t.open(APP, { w: 1100, h: 760, settings: {}, ...opts });
    await v.frame.getByRole("option", { name: "Shared desk" }).click();
    await v.frame.locator(".file-row", { hasText: "Harbour launch plan.md" }).waitFor({ timeout: 20000 });
    return v;
  };
  const tidy = async (f) => { await f.getByRole("button", { name: "More", exact: true }).click(); await f.getByRole("menuitem", { name: "More…" }).click(); await f.getByRole("menuitem", { name: "Tidy this folder…" }).click(); const s = f.getByRole("dialog", { name: "Tidy Shared desk" }); await s.locator(".tidy-group").first().waitFor(); return s; };
  const line = (f) => f.locator('[data-mini-region="file-column/job-result"]');

  await check("switch off: nothing in the menu", async () => {
    const { page, frame } = await open({ settings: { labsTidy: false } });
    await frame.getByRole("button", { name: "More", exact: true }).click();
    await frame.getByRole("menuitem", { name: "Open Trash" }).waitFor();
    await frame.getByRole("menuitem", { name: "More…" }).click();
    assert.equal(await frame.getByRole("menuitem", { name: /Tidy/ }).count(), 0);
    await page.close();
  });

  const { page, frame } = await open();
  await check("shows every folder and file before anything moves", async () => {
    await frame.getByRole("button", { name: "More", exact: true }).click();
    await snap(page, "tidy-menu-light-wide");
    await page.keyboard.press("Escape");
    const sheet = await tidy(frame);
    await sheet.getByText("Already in “Pictures”").waitFor();
    await snap(page, "tidy-kind-light-wide");
    await sheet.getByRole("radio", { name: "By month" }).click();
    await sheet.getByRole("heading", { name: "2026-03 March" }).waitFor();
    await snap(page, "tidy-month-light-wide");
    await sheet.getByRole("radio", { name: "By name" }).click();
    assert.deepEqual(await sheet.locator("h3").allInnerTexts(), ["Harbour launch", "NW-104", "Team rota"]);
    await snap(page, "tidy-name-light-wide");
    assert.deepEqual(readdirSync(desk).sort(), before);
  });

  await check("leaves out, renames, moves for real, and one Undo puts everything back", async () => {
    const sheet = frame.getByRole("dialog", { name: "Tidy Shared desk" });
    await sheet.getByRole("radio", { name: "By kind" }).click();
    await sheet.getByText("1 file stays where it is").waitFor();
    await sheet.getByRole("button", { name: "Rename the folder Documents" }).focus();
    await page.keyboard.press("Enter");
    await page.keyboard.type("Reading");
    await page.keyboard.press("Enter");
    await snap(page, "tidy-chosen-light-wide");
    await sheet.getByRole("button", { name: "Move 19 files into 6 folders" }).click();
    await line(frame).getByText("Moved 19 items into 6 folders.").waitFor({ timeout: 30000 });
    await snap(page, "tidy-done-light-wide");
    assert.deepEqual(readdirSync(desk).sort(), [".env", ".notes", "2024 archive", "Archives", "Music", "Pictures", "Presentations", "Reading", "Signs.png", "Spreadsheets", "Till export"]);
    assert.equal(readFileSync(join(desk, "Pictures/Signs.png"), "utf8"), "older signs");
    assert.equal(readFileSync(join(desk, "Reading/NW-104 brief.md"), "utf8"), "NW-104 brief.md\n");
    await line(frame).getByRole("button", { name: "Undo" }).click();
    await line(frame).getByText("Put back 19 items. The 5 empty folders made for them are gone.").waitFor({ timeout: 30000 });
    assert.deepEqual(readdirSync(desk).sort(), before);
    assert.ok(existsSync(join(desk, "Pictures/Signs.png")));
    await snap(page, "tidy-undone-light-wide");
    await page.close();
  });

  for (const [theme, w, h] of [["dark", 1100, 760], ["light", 420, 700], ["dark", 420, 700]]) {
    await check(`looks right: ${theme}, ${w} px`, async () => {
      const v = await open({ theme, w, h });
      const sheet = await tidy(v.frame);
      const name = `${theme}-${w > 600 ? "wide" : "narrow"}`;
      await sheet.getByText("Already in “Pictures”").waitFor();
      await snap(v.page, `tidy-kind-${name}`);
      await sheet.getByRole("button", { name: "Rename the folder Pictures" }).click();
      await sheet.getByLabel("Folder name").fill("Till export");
      await sheet.getByText(/Something else here is called/).waitFor();
      assert.equal(await sheet.getByRole("button", { name: /^Move / }).isDisabled(), true);
      await snap(v.page, `tidy-wrong-${name}`);
      await sheet.getByRole("radio", { name: "By name" }).click();
      await snap(v.page, `tidy-name-${name}`);
      await v.page.close();
    });
  }
} finally { await t.close(); }
done(t.errors);
