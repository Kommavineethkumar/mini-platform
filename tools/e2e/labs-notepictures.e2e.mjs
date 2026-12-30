// "Pictures in notes" (labs, Notes `labsPictures`) against the real built packages and host: a paste and a drop kept on disk by
// Files, the note's text and Undo, how they are drawn, the large view, and a file that is gone. `--binary <mini>` is needed.
import assert from "node:assert/strict";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { check, done, setup, snap } from "./lib.mjs";

const APP = "dev.mini.notes", on = { labsPictures: true };
const t = await setup();
let taken = Infinity; // the errors that stood before the picture was taken away
const act = async (action, input) => {
  const r = await fetch(`${t.host.url}/api/v1/actions/invoke`, { method: "POST", headers: { Authorization: `Bearer ${t.host.shellToken}`, "content-type": "application/json" }, body: JSON.stringify({ action, input }) });
  const body = await r.json();
  assert.equal(body.status, "ok", JSON.stringify(body));
  return body.output;
};
const value = (frame) => frame.locator("textarea.body").inputValue();
/** Hand the text box pictures drawn here, as a clipboard or a drag would. */
const give = (frame, kind, names, w = 1200, h = 500) => frame.locator("textarea.body").evaluate(async (ta, [how, list, cw, ch]) => {
  const data = new DataTransfer();
  for (const [i, name] of list.entries()) {
    const c = document.createElement("canvas"); c.width = cw; c.height = ch;
    const g = c.getContext("2d"); g.fillStyle = i ? "teal" : "tomato"; g.fillRect(0, 0, cw, ch); g.fillStyle = "white"; g.fillRect(40, 40, cw - 80, 60);
    data.items.add(new File([await new Promise((ok) => c.toBlob(ok, "image/png"))], name, { type: "image/png" }));
  }
  const r = ta.getBoundingClientRect(), at = { bubbles: true, cancelable: true, clientX: r.left + 60, clientY: r.bottom - 20 };
  ta.dispatchEvent(how === "paste" ? new ClipboardEvent("paste", { ...at, clipboardData: data }) : new DragEvent(how, { ...at, dataTransfer: data }));
}, [kind, names, w, h]);
const NOTE = "# Kitchen refit\n\nThe tiler comes on Tuesday.";

try {
  assert.ok(t.host.install, "labs-notepictures.e2e.mjs needs the real host: pass --binary <path> or MINI_E2E_BINARY");
  await t.host.install("dev.mini.files"); await t.host.install(APP);
  const { id } = await act("notes.create.v1", { text: NOTE });
  const kept = (name) => join(t.host.workspace, "Pictures", name);

  await check("off: a pasted picture is nobody's", async () => {
    const { page, frame } = await t.open(APP, { params: { noteId: id } });
    await frame.waitForSelector("textarea.body");
    await give(frame, "paste", ["image.png"]);
    await page.waitForTimeout(600);
    assert.equal(await value(frame), NOTE);
    assert.equal(existsSync(kept("Kitchen refit.png")), false);
    await page.close();
  });

  const { page, frame } = await t.open(APP, { params: { noteId: id }, settings: on, w: 1100, h: 760 });
  await frame.waitForSelector("textarea.body");
  await check("a paste is kept on disk under the note's name; one Undo takes its line back, and Redo returns it", async () => {
    await frame.locator("textarea.body").evaluate((ta) => { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); });
    await give(frame, "paste", ["image.png"]);
    await frame.locator(".note-pic.ready").waitFor();
    assert.equal(await value(frame), `${NOTE}\n\n![Kitchen refit](Pictures/Kitchen%20refit.png)\n\n`);
    assert.equal(readFileSync(kept("Kitchen refit.png")).subarray(1, 4).toString(), "PNG");
    await page.keyboard.press("ControlOrMeta+z");
    assert.equal(await value(frame), NOTE);
    await page.keyboard.press("ControlOrMeta+Shift+z");
    await page.keyboard.type("Then the sink.");
    assert.ok((await value(frame)).endsWith("refit.png)\n\nThen the sink."));
  });
  await check("two dropped together stand side by side and equally tall", async () => {
    await give(frame, "dragover", ["Before.png", "After.png"]); await frame.locator(".pic-drop").waitFor();
    await give(frame, "drop", ["Before.png", "After.png"], 800, 600);
    await frame.locator(".note-pic.ready").nth(2).waitFor();
    await snap(page, "notepictures-write");
    await frame.locator('[aria-label="Editor mode"]').getByText("Preview").click();
    await frame.locator(".md-pics img").nth(2).waitFor();
    const [a, b] = await Promise.all([1, 2].map((i) => frame.locator(".md-pics img").nth(i).boundingBox()));
    assert.ok(Math.abs(a.y - b.y) < 2 && Math.abs(a.height - b.height) < 2 && b.x > a.x + a.width - 2, JSON.stringify([a, b]));
    await snap(page, "notepictures-preview");
  });
  await check("a press shows it large; the arrows go on; Escape gives the keyboard back", async () => {
    await frame.getByRole("button", { name: "Show Kitchen refit large" }).click();
    await frame.locator(".pic-stage img").waitFor(); await snap(page, "notepictures-large");
    await page.keyboard.press("ArrowRight");
    await frame.getByRole("dialog", { name: "Before" }).waitFor();
    await page.keyboard.press("Escape");
    assert.equal(await frame.evaluate(() => document.activeElement?.className), "md-pic-open");
  });
  await page.close();

  await check("a file that is gone is said so in its place, dark and narrow too", async () => {
    rmSync(kept("Before.png")); taken = t.errors.length;
    const n = await t.open(APP, { params: { noteId: id }, settings: on, theme: "dark", w: 360, h: 700 });
    await n.frame.locator('[aria-label="Editor mode"]').getByText("Preview").click();
    await n.frame.getByText("This picture is not on this device").waitFor();
    await snap(n.page, "notepictures-narrow-dark"); await n.page.close();
  });
} finally { await t.close(); }
// The last check takes a picture away under the note: the host's answer (404) is what it is about.
done(t.errors.filter((e, i) => i < taken || !e.includes("404 (Not Found)")));
