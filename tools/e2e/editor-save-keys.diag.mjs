// Diagnostic, not a gate script (not in gate-list.txt; always exits 0 unless it crashes).
// Shows what the Editor does with the old e2e key presses (Control+End, type, Control+s) and the macOS ones
// (Meta+End, type, Meta+s), each in a fresh app against the real host:
//   (a) where the typed text lands in the document, and whether the tab is marked dirty
//   (b) for the End and s keydowns: defaultPrevented before CodeMirror, after CodeMirror (= what App.tsx's window
//       handler sees at its `if (e.defaultPrevented) return`), and after the window handler
//   (c) the host.fs.write request the save sends, and the response
//   (d) the file bytes on disk afterwards, and the tab's dirty state after the save
//   (e) the same stages for the quick open (p) and find (f) chords, and whether each opened its panel
// Run: node tools/e2e/editor-save-keys.diag.mjs --binary $CARGO_TARGET_DIR/debug/mini
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setup } from "./lib.mjs";

// The same lib.rs as editor.e2e.mjs.
const LIB = "pub enum Slot {\n    Sidebar,\n    FullPage,\n}\n\nimpl Slot {\n    pub fn from_manifest(s: &str) -> Option<Slot> {\n        match s {\n            \"sidebar-panel\" => Some(Slot::Sidebar),\n            _ => None,\n        }\n    }\n}\n";
const EDIT = "// edited by test";

async function run(mod) {
  const t = await setup();
  const log = (...a) => console.log(`[${mod}]`, ...a);
  const ws = t.host.workspace;
  const put = (p, c) => { mkdirSync(join(ws, p, ".."), { recursive: true }); writeFileSync(join(ws, p), c); };
  put("src/lib.rs", LIB);
  put("src/main.rs", "fn main() {}\n");
  const net = [];
  const onPage = (page) => {
    page.on("request", (r) => { if (/host\.fs[./]write/.test(r.url())) net.push(`REQ ${r.method()} ${new URL(r.url()).pathname} ${r.postData()}`); });
    page.on("response", async (r) => { if (/host\.fs[./]write/.test(r.url())) net.push(`RESP ${r.status()} ${await r.text().catch(() => "?")}`); });
  };
  try {
    const { page, frame } = await t.open("dev.mini.editor", { w: 1100, h: 620, onPage });
    log("navigator.platform:", await frame.evaluate(() => navigator.platform));
    await frame.click('.trow:has-text("src")');
    await frame.click('.trow:has-text("lib.rs")');
    await frame.waitForSelector(".cm-content");
    await frame.evaluate(() => {
      // Stage listeners. Window capture runs first; CodeMirror's keydown is on .cm-content; the document bubble
      // listener runs after it and before any window bubble listener; the window bubble listener added here runs
      // after App.tsx's (added at mount), which is the only other keydown listener on window.
      const rec = (stage) => (e) => {
        if (e.key !== "End" && !("spf".includes(e.key.toLowerCase()) && (e.metaKey || e.ctrlKey))) return;
        if (!window.__stages) window.__stages = [];
        window.__stages.push(`${e.metaKey ? "Meta+" : ""}${e.ctrlKey ? "Control+" : ""}${e.key} ${stage}: defaultPrevented=${e.defaultPrevented}`);
      };
      window.addEventListener("keydown", rec("before CodeMirror (window capture)"), true);
      document.addEventListener("keydown", rec("after CodeMirror, as App.tsx:562 sees it (document bubble)"));
      window.addEventListener("keydown", rec("after App.tsx window handler (window bubble)"));
    });
    await frame.click(".cm-content");
    const caret = () => frame.evaluate(() => {
      const l = document.querySelector(".cm-activeLine");
      return l ? [...document.querySelectorAll(".cm-line")].indexOf(l) + 1 : -1;
    });
    log("caret line after click:", await caret());
    await page.keyboard.press(`${mod}+End`);
    log("caret line after", `${mod}+End:`, await caret());
    await page.keyboard.type(`\n${EDIT}`);
    const dirty = await frame.waitForSelector('.tab[aria-selected="true"] .dirty', { timeout: 3000 }).then(() => true, () => false);
    const doc = await frame.evaluate(() => [...document.querySelectorAll(".cm-line")].map((l) => l.textContent));
    log("(a) edit on document line", doc.findIndex((l) => l.includes(EDIT)) + 1, "of", doc.length, "| document ends with it:", doc.at(-1) === EDIT, "| tab marked dirty:", dirty);
    await page.keyboard.press(`${mod}+s`);
    await frame.waitForSelector('text="Saved"', { timeout: 5000 }).catch(() => {});
    await page.waitForTimeout(300);
    const stages = await frame.evaluate(() => window.__stages ?? []);
    log(`(b) keydown stages:\n    ${stages.join("\n    ")}`);
    log("(c)", net.length ? net.join("\n    ") : "no host.fs.write request");
    const disk = readFileSync(join(ws, "src/lib.rs"), "utf8");
    const after = await frame.locator('.tab[aria-selected="true"] .dirty').count();
    log("(d) disk contains edit:", disk.includes(EDIT), "| ends with it (editor.e2e.mjs regex /\\/\\/ edited by test$/):", /\/\/ edited by test$/.test(disk), "| tab dirty after save:", after > 0);
    log("(d) disk bytes:", JSON.stringify(disk));
    // The other two chords editor.e2e.mjs pressed with Control, with the caret in the editor as in that script.
    await frame.evaluate(() => { window.__stages = []; });
    await frame.click(".cm-content");
    await page.keyboard.press(`${mod}+p`);
    const qo = await frame.waitForSelector(".qo input", { timeout: 2000 }).then(() => true, () => false);
    if (qo) {
      await page.waitForTimeout(300);
      await page.keyboard.press("Escape");
      await frame.waitForSelector(".qo-scrim", { state: "detached", timeout: 3000 });
    }
    await frame.click(".cm-content");
    await page.keyboard.press(`${mod}+f`);
    const search = await frame.waitForSelector(".cm-search", { timeout: 2000 }).then(() => true, () => false);
    log(`(e) ${mod}+p opens quick open:`, qo, `| ${mod}+f opens the search panel:`, search);
    const keyStages = await frame.evaluate(() => window.__stages);
    log(`(e) keydown stages:\n    ${keyStages.join("\n    ")}`);
  } finally { await t.close(); }
}

await run("Control");
await run("Meta");
