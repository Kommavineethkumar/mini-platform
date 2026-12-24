// End-to-end check of Files' lab "A folder's own notes" (`labsFolderNote`) against the real Mini host: real worker, real folder on disk.
// `--binary <mini>` or MINI_E2E_BINARY; pictures go to MINI_SHOTS.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { check, done, setup, snap } from "./lib.mjs";

const t = await setup();
const APP = "dev.mini.files";
try {
  assert.ok(t.host.install, "labs-foldernote.e2e.mjs needs the real host: pass --binary <path> or MINI_E2E_BINARY");
  const ws = t.host.workspace;
  const put = (p, body) => { mkdirSync(join(ws, p, ".."), { recursive: true }); writeFileSync(join(ws, p), body); };
  put("Spring workshop/README.md", `# Spring workshop

Everything for the half day with the whole team on **12 May**.

- [Plan for the day](Plan.md) is the page to read first
- The budget is in \`Budget.csv\`; ask Priya before adding a row
- Photos go into *Photos*, after the day

## Who does what

| What | Who |
| --- | --- |
| Room and chairs | Tomas |
| Coffee and fruit | Ana |
| Printed price lists | Jun |
`);
  put("Spring workshop/Plan.md", "# Plan\n\n- 9:30 Welcome\n");
  put("Spring workshop/Budget.csv", "item,amount\nPaper,40\n");
  put("Spring workshop/Photos/readme.txt", "Name each photo by its time.\nThe best five go to the website.\n");
  put("Spring workshop/Photos/list.txt", "none yet\n");
  put("Client visits/Harbour cafe.md", "# Harbour cafe\n");
  put("Client visits/North bakery.md", "# North bakery\n");
  put("Price list.csv", "item,price\nTea,3\n");

  const open = async (opts = {}) => {
    const v = await t.open(APP, { w: 1100, h: 700, settings: { labsFolderNote: true }, ...opts });
    await v.frame.waitForSelector(".file-row", { timeout: 20000 });
    return v;
  };
  const row = (f, name) => f.locator(".file-list .file-row", { has: f.locator(".file-name", { hasText: new RegExp(`^${name.replace(/[.]/g, "\\.")}$`) }) });
  const note = (f) => f.getByRole("region", { name: "About this folder" });
  const add = (f) => f.getByRole("button", { name: "Add a note about this folder" });

  await check("switch off: the empty preview is as before", async () => {
    const { page, frame } = await open({ settings: {} });
    await row(frame, "Spring workshop").click();
    await row(frame, "Plan.md").waitFor();
    await frame.getByText("Choose a file to preview").waitFor();
    assert.equal(await note(frame).count() + await add(frame).count(), 0);
    await page.close();
  });

  const { page, frame } = await open();
  await check("a folder's README is laid out beside its files; choosing a file puts it away; its link opens a file", async () => {
    await add(frame).waitFor();
    await row(frame, "Spring workshop").click();
    await note(frame).getByRole("heading", { name: "Spring workshop" }).waitFor();
    await snap(page, "note-light-wide");
    await row(frame, "Budget.csv").click();
    await note(frame).waitFor({ state: "detached" });
    await row(frame, "Photos").click();
    await note(frame).getByText("Name each photo by its time.").waitFor();
    await snap(page, "note-text-light-wide");
    await frame.getByRole("button", { name: "Go to parent folder" }).click();
    await note(frame).getByRole("button", { name: "Plan for the day" }).click();
    await frame.locator(".preview-title strong", { hasText: "Plan.md" }).waitFor();
  });
  await check("where there is none, a press makes README.md and opens it for writing; it is saved on disk", async () => {
    await frame.getByRole("navigation", { name: "Breadcrumbs" }).getByRole("button", { name: "Workspace" }).click();
    await row(frame, "Client visits").click();
    await row(frame, "North bakery.md").waitFor();
    const v = { page, frame };
    await snap(v.page, "note-offer-light-wide");
    await add(v.frame).focus();
    await v.page.keyboard.press("Enter");
    await v.frame.getByRole("textbox", { name: "Edit README.md" }).waitFor();
    assert.equal(readFileSync(join(ws, "Client visits/README.md"), "utf8"), "# Client visits\n\n");
    await v.page.keyboard.type("One page for each visit, named by the place.");
    await snap(v.page, "note-write-light-wide");
    await v.frame.getByRole("button", { name: "Save file" }).click();
    await v.frame.getByRole("button", { name: "Edit", exact: true }).waitFor();
    assert.equal(readFileSync(join(ws, "Client visits/README.md"), "utf8"), "# Client visits\n\nOne page for each visit, named by the place.");
    await v.page.close();
  });
  await check("a note changed outside Mini is read again", async () => {
    const v = await open();
    await row(v.frame, "Client visits").click();
    await note(v.frame).getByText("One page for each visit").waitFor();
    put("Client visits/README.md", "# Client visits\n\nNew words from another program.\n");
    await note(v.frame).getByText("New words from another program.").waitFor({ timeout: 15000 });
    await v.page.close();
  });
  await check("looks right: dark, 1100 px", async () => {
    const v = await open({ theme: "dark" });
    await snap(v.page, "note-offer-dark-wide");
    await row(v.frame, "Spring workshop").click();
    await note(v.frame).getByRole("heading", { name: "Spring workshop" }).waitFor();
    await snap(v.page, "note-dark-wide");
    await v.page.close();
  });
  for (const theme of ["light", "dark"]) await check(`narrow: the offer is in More, ${theme}`, async () => {
    const v = await open({ theme, w: 420, h: 720 });
    await v.frame.getByRole("button", { name: "More", exact: true }).click();
    await v.frame.getByRole("menuitem", { name: "More…" }).click();
    await v.frame.getByRole("menuitem", { name: "Add a note about this folder" }).waitFor();
    await snap(v.page, `note-menu-${theme}-narrow`);
    if (theme === "dark") {
      await v.frame.getByRole("menuitem", { name: "Add a note about this folder" }).click();
      await v.frame.getByRole("textbox", { name: "Edit README.md" }).waitFor();
      assert.ok(existsSync(join(ws, "README.md")));
      await snap(v.page, "note-write-dark-narrow");
    }
    await v.page.close();
  });
} finally { await t.close(); }
done(t.errors);
