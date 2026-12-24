// End-to-end check of Files' lab "Start a folder the way you always do" (`labsFolderSetup`) against the real Mini host: a real folder is
// kept, a new one is made from it on disk, and Undo takes it back. `--binary <mini>` or MINI_E2E_BINARY; pictures go to MINI_SHOTS.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { check, done, setup, snap } from "./lib.mjs";

const t = await setup();
const APP = "dev.mini.files", KEEP = "Keep this layout…", NEW = "New from a layout…", year = new Date().getFullYear();
const put = (path, text) => { const at = join(t.host.workspace, path); mkdirSync(dirname(at), { recursive: true }); writeFileSync(at, text); };
const all = (path, base = join(t.host.workspace, path)) => readdirSync(base, { recursive: true }).map(String).sort();
try {
  assert.ok(t.host.install, "labs-foldersetup.e2e.mjs needs the real host: pass --binary <path> or MINI_E2E_BINARY");
  for (const name of ["North bakery 2025", "Quay books 2025"]) for (const kid of ["Brief", "Final files"]) mkdirSync(join(t.host.workspace, "Clients", name, kid), { recursive: true });
  const mine = "Clients/Harbour cafe 2026";
  for (const kid of ["Brief", "Contract and invoices", "Research/Photos of the place", "Work in progress", "Final files", "Messages"]) mkdirSync(join(t.host.workspace, mine, kid), { recursive: true });
  put(`${mine}/README.md`, "# Harbour cafe\n\nNew menu and signs for Harbour cafe, 2026.\n\nFirst call: 2026-03-14\n");
  put(`${mine}/Checklist.md`, "- [ ] Contract signed\n- [ ] First invoice sent\n");
  put(`${mine}/Brief/Harbour cafe brief template.md`, "# Brief for Harbour cafe\n");
  put(`${mine}/Contract and invoices/Invoice template.csv`, "Client,Item,Amount\nHarbour cafe,,\n");
  for (const n of [1, 2, 3, 4, 5]) put(`${mine}/Work in progress/harbour-cafe-menu-v${n}.svg`, "<svg/>");
  put(`${mine}/Research/Opening hours.txt`, "8 to 6");
  put(`${mine}/.env`, "KEY=1"); put(`${mine}/.git/config`, "x"); put(`${mine}/.DS_Store`, "x");
  const open = async (opts = {}, folder = "Clients") => {
    const v = await t.open(APP, { w: 1100, h: 800, settings: { labsFolderSetup: true }, ...opts });
    for (const part of folder.split("/").filter(Boolean)) await v.frame.getByRole("option", { name: part }).first().dblclick();
    return v;
  };
  const more = async (frame, row) => { await frame.getByRole("button", { name: "More", exact: true }).click(); const item = frame.getByRole("menuitem", { name: row }); if (!await item.count()) await frame.getByRole("menuitem", { name: "More…" }).click(); return item; };

  await check("switch off: the + makes a file and the menus are as before", async () => {
    const { page, frame } = await open({ settings: {} });
    await frame.getByRole("button", { name: "New file", exact: true }).waitFor();
    assert.equal(await frame.getByRole("button", { name: "New", exact: true }).count(), 0);
    await frame.getByRole("button", { name: "More", exact: true }).click();
    await frame.getByRole("menuitem", { name: "Open Trash" }).waitFor();
    assert.equal(await frame.getByRole("menuitem", { name: NEW }).count(), 0);
    await page.close();
  });
  await check("examples stand ready for a person who has none", async () => {
    const { page, frame } = await open();
    await frame.getByRole("button", { name: "New", exact: true }).click();
    await snap(page, "layouts-new-menu-light");
    await frame.getByRole("menuitem", { name: NEW }).click();
    await frame.getByText("Examples to start with").waitFor();
    await snap(page, "layouts-examples-light-wide");
    await page.close();
  });
  await check("keeps a folder: the client and the year are blanks, starters are ticked", async () => {
    const { page, frame } = await open({}, mine);
    await (await more(frame, KEEP)).click();
    await frame.getByLabel("What to call “Harbour cafe”").waitFor();
    assert.equal(await frame.getByLabel("What to call “Harbour cafe”").inputValue(), "Client");
    assert.equal(await frame.getByLabel("What to call “2026”").inputValue(), "Year");
    await frame.getByText(/inside it too, in 3 places/).waitFor();
    await snap(page, "layouts-keep-light-wide");
    assert.equal(await frame.getByRole("dialog").getByText(".env").count(), 0);
    await frame.getByText("Never kept").scrollIntoViewIfNeeded();
    await snap(page, "layouts-keep-light-wide-end");
    await frame.getByRole("button", { name: "Keep layout" }).click();
    await frame.getByRole("dialog").waitFor({ state: "detached" });
    await page.close();
  });
  await check("makes a new one with new words, shows it, and Undo takes it back", async () => {
    const { page, frame } = await open();
    await frame.getByRole("button", { name: "New", exact: true }).click();
    await frame.getByRole("menuitem", { name: NEW }).click();
    await frame.getByRole("button", { name: /^Client project/ }).click();
    const client = frame.getByRole("textbox", { name: "Client" });
    await client.fill("Vale garden");
    await frame.getByRole("button", { name: "Make 8 folders and 4 files" }).waitFor();
    await snap(page, "layouts-fill-light-wide");
    await frame.getByRole("button", { name: "Make 8 folders and 4 files" }).click();
    const made = `Clients/Vale garden ${year}`;
    await frame.getByText(`Made “Vale garden ${year}” with 7 folders and 4 files.`).first().waitFor();
    await snap(page, "layouts-made-light-wide");
    assert.equal(readFileSync(join(t.host.workspace, made, "README.md"), "utf8"), `# Vale garden\n\nNew menu and signs for Vale garden, ${year}.\n\nFirst call: 2026-03-14\n`);
    assert.ok(all(made).includes(join("Brief", "Vale garden brief template.md")));
    assert.ok(!all(made).some((path) => /\.env|\.git|svg|DS_Store/.test(path)));
    await frame.getByRole("button", { name: "Undo", exact: true }).click();
    await frame.getByText("Undone. What was made is in Trash.").first().waitFor();
    assert.ok(!existsSync(join(t.host.workspace, made)));
    await page.close();
  });
  await check("adds only what is missing, replaces nothing, and Undo leaves what was changed since", async () => {
    put(`Clients/Vale garden ${year}/README.md`, "my own words");
    mkdirSync(join(t.host.workspace, `Clients/Vale garden ${year}`, "Brief"), { recursive: true });
    const { page, frame } = await open({ theme: "dark" });
    await frame.getByRole("button", { name: "New", exact: true }).click();
    await frame.getByRole("menuitem", { name: NEW }).click();
    await snap(page, "layouts-choose-dark-wide");
    await frame.getByRole("button", { name: /^Client project/ }).click();
    await frame.getByRole("textbox", { name: "Client" }).fill("Vale garden");
    await frame.getByText("3 items are here already").waitFor();
    await snap(page, "layouts-here-dark-wide");
    await frame.getByRole("button", { name: /^Make 6 folders and 3 files/ }).click();
    await frame.getByText(/^Added 6 folders and 3 files/).first().waitFor();
    assert.equal(readFileSync(join(t.host.workspace, `Clients/Vale garden ${year}`, "README.md"), "utf8"), "my own words");
    put(`Clients/Vale garden ${year}/Checklist.md`, "changed since, by hand");
    await frame.getByRole("button", { name: "Undo", exact: true }).click();
    await frame.getByText(/Changed since, so it was left/).first().waitFor();
    await snap(page, "layouts-undo-part-dark-wide");
    assert.equal(readFileSync(join(t.host.workspace, `Clients/Vale garden ${year}`, "Checklist.md"), "utf8"), "changed since, by hand");
    assert.ok(!existsSync(join(t.host.workspace, `Clients/Vale garden ${year}`, "Messages")));
    await page.close();
  });
  await check("straight into an empty folder, and any words can be a blank", async () => {
    mkdirSync(join(t.host.workspace, "Spring trip"), { recursive: true });
    const { page, frame } = await open({}, "Spring trip");
    await frame.getByRole("button", { name: "New", exact: true }).click();
    await frame.getByRole("menuitem", { name: NEW }).click();
    await frame.getByRole("button", { name: /^Examples/ }).click();
    await frame.getByRole("button", { name: /^.*Trip.*Asks for Place/ }).click();
    await frame.getByRole("radio", { name: "This folder" }).click();
    await frame.getByRole("textbox", { name: "Place" }).fill("Porto");
    await frame.getByRole("button", { name: "Make 5 folders and 3 files" }).click();
    await frame.getByText(/^Added 5 folders and 3 files to “Spring trip”/).first().waitFor();
    assert.match(readFileSync(join(t.host.workspace, "Spring trip", "Day by day.md"), "utf8"), /^# Porto, /);
    await (await more(frame, KEEP)).click();
    await frame.getByRole("button", { name: "2 other files, not kept" }).click();
    await frame.getByRole("dialog").locator("label", { hasText: "Day by day.md" }).click();
    await frame.getByRole("button", { name: "Mark other words" }).click();
    await frame.getByRole("textbox", { name: "Words that change" }).fill("Porto");
    await frame.getByRole("textbox", { name: "What to call them" }).fill("Town");
    await snap(page, "layouts-mark-light-wide");
    await frame.getByRole("button", { name: "Add blank" }).click();
    await frame.getByText(/Fill in Town inside it too/).waitFor();
    await page.close();
  });
  await check("renames, deletes with Undo, and changes from the folder again", async () => {
    const { page, frame } = await open();
    await frame.getByRole("button", { name: "New", exact: true }).click();
    await frame.getByRole("menuitem", { name: NEW }).click();
    await frame.getByRole("button", { name: "More for Client project" }).first().click();
    await frame.getByRole("menuitem", { name: "Delete layout" }).click();
    await frame.getByRole("button", { name: "Undo", exact: true }).click();
    await frame.getByRole("button", { name: "More for Client project" }).first().click();
    await frame.getByRole("menuitem", { name: "Rename" }).click();
    await frame.getByRole("textbox", { name: "Name of the layout" }).fill("Studio client");
    await frame.getByRole("button", { name: "Rename", exact: true }).click();
    await frame.getByRole("button", { name: "More for Studio client" }).click();
    await frame.getByRole("menuitem", { name: "Change it from its folder…" }).click();
    await frame.getByText("Change “Studio client”").waitFor();
    await frame.getByLabel("What to call “Harbour cafe”").waitFor();
    await snap(page, "layouts-change-light-wide");
    await frame.getByRole("button", { name: "Change layout" }).click();
    await frame.getByRole("dialog").waitFor({ state: "detached" });
    await page.close();
  });
  for (const [theme, w] of [["light", 380], ["dark", 380]]) await check(`looks right: ${theme}, ${w} px`, async () => {
    const { page, frame } = await open({ theme, w, h: 780 });
    await frame.getByRole("button", { name: "New", exact: true }).click();
    await frame.getByRole("menuitem", { name: NEW }).click();
    await frame.getByRole("button", { name: /^Studio client/ }).waitFor();
    await snap(page, `layouts-choose-${theme}-narrow`);
    await frame.getByRole("button", { name: /^Studio client/ }).click();
    await frame.getByRole("textbox", { name: "Client" }).fill("Zoë: flowers");
    await frame.getByRole("alert").first().waitFor();
    await snap(page, `layouts-fill-${theme}-narrow`);
    await page.close();
    const keep = await open({ theme, w, h: 780 }, mine);
    await (await more(keep.frame, KEEP)).click();
    await keep.frame.getByLabel("What to call “Harbour cafe”").waitFor();
    await snap(keep.page, `layouts-keep-${theme}-narrow`);
    await keep.page.close();
  });
} finally { await t.close(); }
// The one 409 is the host refusing to move a folder to Trash that changed since: that is what the check above is about.
done(t.errors.filter((said) => !/409 \(Conflict\)/.test(String(said))));
