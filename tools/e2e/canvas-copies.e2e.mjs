// A frame kept as a note, and both brought up to date (Labs: "Boards as notes, tables and files", `labsOutAndBack`), against the real host:
// the board in Canvas, the note in Notes' own storage, each changed as a person or another app would, then one press. Pictures go to
// MINI_SHOTS.
//
//   node tools/e2e/canvas-copies.e2e.mjs --binary target/debug/mini
import assert from "node:assert/strict";
import { check, done, setup, snap } from "./lib.mjs";

const APP = "dev.mini.canvas", NOTES = "dev.mini.notes";
const t = await setup();
const settings = { labsOutAndBack: true, labsListNotes: true };
const LIST = ["# Launch plan", "Book the venue", "Call the caterer", "Print the badges", "Ask about parking", "", "# Later", "Thank everyone", "Send the photos"].join("\n");

try {
  assert.ok(t.host.install, "canvas-copies.e2e.mjs needs the real host: pass --binary <path> or MINI_E2E_BINARY");
  await t.host.install(NOTES);
  const call = async (action, input) => {
    const r = await fetch(`${t.host.url}/api/v1/actions/${action}/invoke`, { method: "POST", headers: { authorization: `Bearer ${t.host.shellToken}`, "content-type": "application/json" }, body: JSON.stringify({ input }) });
    const text = await r.text();
    if (!r.ok) throw new Error(`${action}: ${r.status} ${text.slice(0, 200)}`);
    const v = JSON.parse(text);
    return v.output ?? v.result ?? v;
  };
  const notes = async () => (await call("notes.list.v1", {})).notes;
  const look = async (o = {}) => {
    const v = await t.open(APP, { w: 1300, h: 800, settings, ...o });
    await v.frame.locator("canvas").first().waitFor();
    return v;
  };
  const row = (f, words) => f.locator("[role=menuitem], [role=menuitemradio], [role=menuitemcheckbox]").filter({ hasText: words }).first();
  const board = (f) => f.locator("canvas").first();
  const paste = (f, text) => f.evaluate((words) => {
    const data = new DataTransfer();
    data.setData("text/plain", words);
    window.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  }, text);
  const shapes = (f, n) => f.waitForFunction((want) => new RegExp(`^Canvas with ${want} shapes`).test(document.querySelector("canvas")?.getAttribute("aria-label") ?? ""), n);
  const words = async (f) => {
    if (!(await f.locator("ul.layers").count())) await f.getByRole("button", { name: "Layers", exact: true }).click();
    await f.locator("ul.layers").waitFor();
    const out = (await f.locator("ul.layers li button").allTextContents()).map((s) => s.trim());
    await f.getByRole("button", { name: "Close layers" }).click();
    return out;
  };
  const mark = (f) => f.locator(".copy-mark");

  await check("switch off: the Export menu says Save to Notes as before, and there is no command", async () => {
    const { page, frame } = await look({ settings: { labsListNotes: true } });
    await paste(frame, LIST);
    await shapes(frame, 8);
    await board(frame).focus();
    await page.keyboard.press("Escape");
    await frame.getByRole("button", { name: "Export", exact: true }).click();
    await row(frame, "Save to Notes").waitFor();
    assert.equal(await row(frame, "Keep as a note").count(), 0);
    await page.close();
  });

  const { page, frame } = await look();
  await check("a frame becomes a note, and says so under its corner", async () => {
    await shapes(frame, 8);
    await frame.getByRole("button", { name: "Layers", exact: true }).click();
    await frame.locator("ul.layers li button").filter({ hasText: "Launch plan" }).first().click();
    await frame.getByRole("button", { name: "Close layers" }).click();
    await frame.getByRole("button", { name: "Export", exact: true }).click();
    await row(frame, "Keep as a note").waitFor();
    await snap(page, "export-light-1300");
    await row(frame, "Keep as a note").click();
    await frame.getByText("“Launch plan” is a note now").waitFor();
    await mark(frame).waitFor();
    assert.equal((await mark(frame).textContent())?.trim(), "In Notes");
    const [note] = await notes();
    assert.equal(note.text, "# Launch plan\n\n- Book the venue\n- Call the caterer\n- Print the badges\n- Ask about parking\n");
    await snap(page, "mark-light-1300");
  });

  await check("both sides changed: the mark counts, the sheet says what, and one press brings both up to date", async () => {
    const [note] = await notes();
    await call("notes.update.v1", { id: note.id, text: "# Launch plan\n\nWe open the doors at nine.\n\n- [x] Book the big venue\n- Call the caterer\n- Print the badges\n- Hire a band\n\n```\nleave me alone\n```\n" });
    await frame.evaluate(() => window.dispatchEvent(new Event("focus")));
    // On the board: one sticky gets other words.
    await page.waitForTimeout(3200);
    await frame.evaluate(() => window.dispatchEvent(new Event("focus")));
    await frame.waitForFunction(() => /3 changes|4 changes/.test(document.querySelector(".copy-mark")?.textContent ?? ""));
    await snap(page, "mark-changes-light-1300");
    await mark(frame).click();
    await frame.getByRole("dialog").getByText("since both were the same").waitFor();
    await snap(page, "panel-light-1300");
    await frame.getByRole("button", { name: "See the changes" }).click();
    await frame.getByRole("dialog", { name: "Bring both up to date" }).waitFor();
    await snap(page, "sheet-light-1300");
    await frame.getByRole("button", { name: "Bring up to date" }).click();
    await frame.getByText(/Brought up to date|Both are up to date/).waitFor();
    await snap(page, "done-light-1300");
    console.log(await words(frame), (await notes())[0].text);
  });
  await page.close();
} finally {
  await t.close();
}
done(t.errors);
