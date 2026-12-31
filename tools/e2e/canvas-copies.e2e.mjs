// A frame kept as a note, and both brought up to date (Labs: "Boards as notes, tables and files", `labsOutAndBack`), against the real host:
// the board in Canvas, the note in Notes' own storage, each changed as a person or another app would, then one press. Pictures go to
// MINI_SHOTS.
//
//   node tools/e2e/canvas-copies.e2e.mjs --binary target/debug/mini
import assert from "node:assert/strict";
import { check, done, setup, snap } from "./lib.mjs";
import { emptyBoard, showLayers } from "./canvas.lib.mjs";

const APP = "dev.mini.canvas", NOTES = "dev.mini.notes";
const t = await setup();
const settings = { labsOutAndBack: true, labsListNotes: true };
const LIST = ["# Launch plan", "Book the venue", "Call the caterer", "Print the badges", "Ask about parking", "", "# Later", "Thank everyone", "Send the photos"].join("\n");

try {
  assert.ok(t.host.install, "canvas-copies.e2e.mjs needs the real host: pass --binary <path> or MINI_E2E_BINARY");
  await t.host.install(NOTES);
  const call = async (action, input) => {
    const r = await fetch(`${t.host.url}/api/v1/actions/invoke`, { method: "POST", headers: { authorization: `Bearer ${t.host.shellToken}`, "content-type": "application/json" }, body: JSON.stringify({ action, input }) });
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
    await showLayers(f);
    await f.locator("ul.layers").waitFor();
    const out = (await f.locator("ul.layers li button").allTextContents()).map((s) => s.trim());
    await f.getByRole("button", { name: "Close layers" }).click();
    return out;
  };
  const mark = (f) => f.locator(".copy-mark");

  await check("switch off: the Export menu offers to write the board up as a note, and there is no command", async () => {
    const { page, frame } = await look({ settings: { labsListNotes: true } });
    await emptyBoard(frame);
    await paste(frame, LIST);
    await shapes(frame, 8);
    await board(frame).focus();
    await page.keyboard.press("Escape");
    await frame.getByRole("button", { name: "Export", exact: true }).click();
    await row(frame, "Write up as a note").waitFor();
    assert.equal(await row(frame, "Keep as a note").count(), 0);
    await page.close();
  });

  const { page, frame } = await look();
  await shapes(frame, 8);
  await board(frame).focus();
  await page.keyboard.press("Shift+Digit1"); // the whole board in view, with the marks under its frames
  await check("a frame becomes a note, and says so under its corner", async () => {
    await shapes(frame, 8);
    await showLayers(frame);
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

  const back = async () => { await page.waitForTimeout(3200); await frame.evaluate(() => window.dispatchEvent(new Event("focus"))); };
  const pick = async (words) => {
    await showLayers(frame);
    await frame.locator("ul.layers li button").filter({ hasText: words }).first().click();
    await frame.getByRole("button", { name: "Close layers" }).click();
    await board(frame).focus();
  };
  const sheet = () => frame.getByRole("dialog", { name: "Bring both up to date" });

  await check("both sides changed: the mark counts, the sheet says what, and one press brings both up to date", async () => {
    await pick("Print the badges");
    await page.keyboard.press("Enter");
    await frame.locator("textarea.text-edit").fill("Print the name badges");
    await page.keyboard.press("Escape");
    const [note] = await notes();
    const theirs = "# Launch plan\n\nWe open the doors at nine.\n\n- [x] Book the big venue\n- Call the caterer\n- Print the badges\n- Hire a band\n\n```\nleave me alone\n```\n";
    await call("notes.update.v1", { id: note.id, text: theirs });
    await back();
    await frame.waitForFunction(() => /5 changes/.test(document.querySelector(".copy-mark")?.textContent ?? ""));
    await snap(page, "mark-changes-light-1300");
    await mark(frame).click();
    await frame.getByText("since both were the same", { exact: false }).first().waitFor();
    await snap(page, "panel-light-1300");
    await frame.getByRole("button", { name: "See the changes" }).click();
    await sheet().waitFor();
    // What the note no longer has is offered and not ticked.
    assert.equal(await sheet().getByRole("checkbox", { name: /Gone.*Ask about parking/ }).isChecked(), false);
    await snap(page, "sheet-light-1300");
    await sheet().getByRole("button", { name: "Bring up to date" }).click();
    await frame.getByText("Brought up to date. 1 change was left as it is").waitFor();
    await snap(page, "done-light-1300");
    assert.equal((await notes())[0].text, theirs.replace("Print the badges", "Print the name badges"));
    const on = (await words(frame)).join("\n");
    for (const w of ["We open the doors at nine.", "Book the big venue", "Hire a band", "Print the name badges", "Ask about parking"]) assert.match(on, new RegExp(w));
  });

  await check("a note in Trash says so", async () => {
    await call("notes.delete.v1", { id: (await notes())[0].id });
    const before = t.errors.length;
    await back();
    await frame.waitForFunction(() => document.querySelector(".copy-mark")?.textContent?.trim() === "Note in Trash");
    await board(frame).focus();
    await page.keyboard.press("Shift+Digit1"); // the frame grew with what came in
    await frame.locator(".toast-wrap").getByRole("button", { name: "Dismiss" }).click({ timeout: 2000 }).catch(() => {}); // it goes by itself too
    await mark(frame).click();
    await frame.getByRole("button", { name: "Make a new note" }).waitFor();
    await snap(page, "trash-light-1300");
    await frame.getByRole("button", { name: "Make a new note" }).click();
    await frame.waitForFunction(() => document.querySelector(".copy-mark")?.textContent?.trim() === "In Notes");
    // Notes refuses to read a note that is in Trash, which is how Canvas knows, and Chrome writes each refusal to the console.
    for (let i = t.errors.length - 1; i >= before; i--) if (/status of 409/.test(t.errors[i])) t.errors.splice(i, 1);
  });

  // The same three places in dark, and narrow.
  await call("notes.update.v1", { id: (await notes())[0].id, text: (await notes())[0].text.replace("Hire a band", "Hire a choir").concat("- Order flowers\n") });
  for (const theme of ["light", "dark"]) for (const w of [1300, 420]) {
    if (theme === "light" && w === 1300) continue;
    await check(`the mark, its panel and the sheet, ${theme}, ${w} wide`, async () => {
      const v = await look({ theme, w });
      await shapes(v.frame, "\\d+");
      await board(v.frame).focus();
      await v.page.keyboard.press("Shift+Digit1");
      await v.frame.waitForFunction(() => /2 changes/.test(document.querySelector(".copy-mark")?.textContent ?? ""));
      await snap(v.page, `mark-${theme}-${w}`);
      await mark(v.frame).focus();
      await v.page.keyboard.press("Enter");
      await snap(v.page, `panel-${theme}-${w}`);
      await v.frame.getByRole("button", { name: "See the changes" }).click();
      const d = v.frame.getByRole("dialog", { name: "Bring both up to date" });
      await d.waitFor();
      await snap(v.page, `sheet-${theme}-${w}`);
      const [box, bar] = [await d.boundingBox(), await d.locator(".copy-bar").boundingBox()];
      assert.ok(bar.x >= box.x && bar.x + bar.width <= box.x + box.width + 1, "the bar stands inside the sheet");
      assert.equal(await d.locator(".db").evaluate((e) => e.scrollWidth > e.clientWidth + 1), false, "nothing scrolls sideways");
      await v.page.close();
    });
  }
  await page.close();
} finally {
  await t.close();
}
done(t.errors);
