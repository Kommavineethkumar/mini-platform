// End-to-end check of Files' lab "About this file" (`labsFileStory`) against the real Mini host: a real note that links to a real file,
// a rename, and the link put right through Notes' own guarded save. `--binary <mini>` or MINI_E2E_BINARY; pictures go to MINI_SHOTS.
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { check, done, setup, snap } from "./lib.mjs";

const t = await setup();
const APP = "dev.mini.files", ROW = "About this file";
const invoke = async (action, input) => {
  const r = await fetch(`${t.host.url}/api/v1/actions/invoke`, { method: "POST", headers: { Authorization: `Bearer ${t.host.shellToken}`, "content-type": "application/json" }, body: JSON.stringify({ action, input, context: { workspace: t.host.workspaceId } }) });
  const answer = await r.json();
  assert.equal(answer.status, "ok", JSON.stringify(answer));
  return answer.output;
};
try {
  assert.ok(t.host.install, "labs-filestory.e2e.mjs needs the real host: pass --binary <path> or MINI_E2E_BINARY");
  await t.host.install("dev.mini.notes");
  const folder = join(t.host.workspace, "Trip");
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "plan-final-2.pdf"), "%PDF-1.4 Lisbon");
  writeFileSync(join(folder, "Packing list.md"), "# Packing list\n\n- Print [the plan](plan-final-2.pdf)\n");
  const note = await invoke("notes.create.v1", { text: "Lisbon plan\n\nPrint [the plan](Trip/plan-final-2.pdf) before we go" }), id = note.id ?? note.note.id;
  const open = (opts = {}) => t.open(APP, { w: 1100, h: 780, settings: { labsFileStory: true }, params: { path: "Trip/plan-final-2.pdf" }, ...opts });
  const row = async (frame) => { await frame.getByRole("button", { name: /^More for / }).click(); return frame.getByRole("menuitem", { name: ROW }); };

  await check("switch off: no row", async () => {
    const { page, frame } = await open({ settings: {} });
    assert.equal(await (await row(frame)).count(), 0);
    await page.close();
  });
  for (const [theme, w, h] of [["light", 1100, 780], ["dark", 1100, 780], ["light", 380, 740]]) await check(`the panel says what uses it: ${theme}, ${w} px`, async () => {
    const { page, frame } = await open({ theme, w, h });
    await (await row(frame)).click();
    await frame.getByText("1 note and 1 file point to it").waitFor();
    await frame.getByRole("button", { name: /In the note “Lisbon plan”/ }).waitFor();
    await snap(page, `filestory-${theme}-${w > 600 ? "wide" : "narrow"}`);
    await page.close();
  });
  await check("a rename offers to update the links, and Undo puts them back", async () => {
    const { page, frame } = await open(), text = async () => (await invoke("notes.get.v1", { id })).note.text, list = () => readFileSync(join(folder, "Packing list.md"), "utf8");
    await frame.getByRole("option", { name: "plan-final-2.pdf" }).press("F2");
    await frame.getByRole("dialog").getByRole("textbox").fill("Lisbon plan.pdf");
    await page.keyboard.press("Enter");
    await frame.getByRole("button", { name: "Update 2 links" }).click();
    await frame.getByText("Updated 2 links in 2 places.").waitFor();
    assert.match(await text(), /\(Trip\/Lisbon%20plan\.pdf\)/); assert.match(list(), /\(Lisbon%20plan\.pdf\)/);
    await snap(page, "filestory-updated");
    await frame.getByRole("region", { name: "Links to this file" }).getByRole("button", { name: "Undo" }).click();
    await frame.getByText("The links are as they were.").waitFor();
    assert.match(await text(), /plan-final-2\.pdf/); assert.match(list(), /plan-final-2\.pdf/);
    await page.close();
  });
} finally { await t.close(); }
done(t.errors);
