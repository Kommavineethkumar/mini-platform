// End-to-end check of the Reader against the dev host: the real packed package (packages/.local/dev.mini.reader.minipkg), the real SDK
// handshake, the real worker.js, a sandboxed iframe under the host's CSP (so pdf.js's blob worker is proven to start there), and
// the agent's actions through POST /api/v1/actions/invoke (the ui-handled ones round-trip through the open view).
import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { check, done, setup, snap } from "./lib.mjs";

const fixtures = join(dirname(fileURLToPath(import.meta.url)), "../../apps/reader/test/fixtures");
/** A one-page text PDF whose content stream is padded to about `pad` bytes (valid xref), to exercise big-file reads. */
function paddedPdf(pad, { unused = false } = {}) {
  const text = "BT /F1 18 Tf 72 700 Td (Padded big book, page one) Tj ET\n";
  const content = unused ? text : text + " ".repeat(pad);
  const objs = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>",
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"];
  // `unused`: the padding is a stream nothing refers to, so showing page one only needs the head and the xref at the tail of the file.
  if (unused) objs.push(`<< /Length ${pad} >>\nstream\n${" ".repeat(pad)}\nendstream`);
  let out = "%PDF-1.4\n"; const offs = [];
  objs.forEach((o, i) => { offs.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const x = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}
const t = await setup();
const invoke = async (action, input = {}) => {
  const r = await fetch(`${t.host.url}/api/v1/actions/invoke`, { method: "POST", headers: { Authorization: `Bearer ${t.host.shellToken}`, "content-type": "application/json" }, body: JSON.stringify({ action, input, context: { workspace: t.host.workspaceId } }) });
  return r.json();
};
/** The toolbar goes away while a page is read; the pointer at the top of the page brings it back, as for a person. */
const toolbar = async (page) => {
  const stage = await page.locator("#frame").boundingBox();
  await page.mouse.move(stage.x + stage.width / 2, stage.y + 40);
  await page.mouse.move(stage.x + stage.width / 2, stage.y + 30);
};
try {
  mkdirSync(join(t.host.workspace, "docs"), { recursive: true });
  copyFileSync(join(fixtures, "structured-fixture.pdf"), join(t.host.workspace, "docs/structured.pdf"));
  copyFileSync(join(fixtures, "two-column-fixture.pdf"), join(t.host.workspace, "docs/columns.pdf"));

  const { page, frame } = await t.open("dev.mini.reader", { slot: "full-page", w: 1000, h: 640, params: { path: "docs/structured.pdf" } });
  await check("opens a workspace PDF from view params: canvas drawn, text layer selectable (pdf.js worker started in the sandbox)", async () => {
    await frame.waitForSelector(".page.drawn", { timeout: 20000 });
    const ink = await frame.$eval(".page canvas", (c) => { const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] < 128) n++; return n; });
    assert.ok(ink > 500, `dark pixels: ${ink}`);
    await frame.waitForFunction(() => /Structured Reflow Fixture/.test(document.querySelector(".textLayer")?.textContent ?? ""));
    await snap(page, "reader-page-light");
  });

  await check("the glass toolbar is there and frosted", async () => {
    const blur = await frame.$eval("[role=toolbar] .lg-filter", (e) => getComputedStyle(e).backdropFilter);
    assert.match(blur, /blur\(7px\)/);
  });

  await check("the agent reads the open PDF through the dispatcher (ui actions round-trip through the view)", async () => {
    const info = await invoke("reader.info.v1");
    assert.equal(info.status, "ok", JSON.stringify(info));
    assert.equal(info.output.title, "Structured Reflow Fixture");
    assert.equal(info.output.hasText, true);
    const text = await invoke("reader.text.v1", { fromPage: 1, toPage: 1 });
    assert.match(text.output.pages[0].text, /def add\(a, b\):\n {2}return a \+ b/);
    const hit = await invoke("reader.search.v1", { query: "aligned cells" });
    assert.equal(hit.output.total, 1);
    const cite = await invoke("reader.cite.v1", { page: 1, quote: "E = mc^2" });
    assert.equal(cite.output.text, "[Structured Reflow Fixture, p. 1] “E = mc^2”");
    const bad = await invoke("reader.text.v1", { path: "../outside.pdf" });
    assert.notEqual(bad.status, "ok");
    assert.match(JSON.stringify(bad), /leaves the active workspace/);
  });

  await check("an agent can name another PDF and the Reader opens it first", async () => {
    const r = await invoke("reader.text.v1", { path: "docs/columns.pdf" });
    assert.equal(r.status, "ok", JSON.stringify(r));
    assert.ok(r.output.pages[0].text.indexOf("Left column sentence 8") < r.output.pages[0].text.indexOf("Right column sentence 1"));
    const back = await invoke("reader.open.v1", { path: "docs/structured.pdf" });
    assert.equal(back.output.title, "Structured Reflow Fixture");
  });

  await check("reading position and the library are kept by the real worker.js", async () => {
    const lib = await invoke("reader.library.list.v1");
    assert.equal(lib.status, "ok", JSON.stringify(lib));
    assert.deepEqual(lib.output.documents.map((d) => d.path).sort(), ["docs/columns.pdf", "docs/structured.pdf"]);
    const widget = await invoke("reader.widget.continue.v1");
    assert.equal(widget.output.kind, "list");
    assert.deepEqual(widget.output.items[0].open.params.path, "docs/structured.pdf");
  });

  await check("the Continue-reading widget is private: titles are marked, the glance and subtitle say only how much is read", async () => {
    const quiet = (w) => {
      assert.ok(w.glance.text.length <= 24);
      assert.ok(w.items.length > 0 && w.items.every((i) => i.private === true));
      assert.doesNotMatch(JSON.stringify({ title: w.title, subtitle: w.subtitle, glance: w.glance }), /structured|columns|survey|\.pdf/i);
    };
    // Both PDFs opened so far have one page, so they count as read.
    const read = (await invoke("reader.widget.continue.v1")).output;
    assert.deepEqual([read.glance.text, read.subtitle], ["All read", "finished"]);
    quiet(read);
    // One left at page 4 of 10 comes first, and only its figures are said.
    const place = { path: "docs/survey.pdf", title: "Survey", page: 4, pages: 10 };
    assert.equal((await invoke("reader.progress.save.v1", place)).status, "ok");
    const w = (await invoke("reader.widget.continue.v1")).output;
    assert.match(w.glance.text, /^Reading · \d+%$/);
    assert.deepEqual([w.value, w.subtitle, w.items[0].title], [6, "pages left", "Survey"]);
    quiet(w);
    assert.equal((await invoke("reader.forget.v1", { path: place.path })).status, "ok");
  });

  await check("a workspace PDF bigger than a single small read (5 MB) opens: ranged reads on a new host, one whole read on an older one", async () => {
    writeFileSync(join(t.host.workspace, "docs/big.pdf"), paddedPdf(5 * 1024 * 1024));
    const big = await t.open("dev.mini.reader", { slot: "full-page", w: 900, h: 560, params: { path: "docs/big.pdf" } });
    await big.frame.waitForSelector(".page.drawn", { timeout: 30000 });
    await big.frame.waitForFunction(() => /Padded big book/.test(document.querySelector(".textLayer")?.textContent ?? ""), null, { timeout: 30000 });
    await big.page.close();
  });

  await check("a PDF over the old 10 MB whole-file limit (10.5 MB, generated here, never committed) streams in 2 MiB host.fs slices, not in one read", async () => {
    const size = Math.round(10.5 * 1024 * 1024);
    writeFileSync(join(t.host.workspace, "docs/huge.pdf"), paddedPdf(size, { unused: true }));
    const reads = [];
    const huge = await t.open("dev.mini.reader", {
      slot: "full-page", w: 900, h: 560, params: { path: "docs/huge.pdf" },
      onPage: (pg) => pg.on("request", (rq) => {
        if (rq.method() !== "POST" || !/\/api\/v1\/cap\/host\.fs\/read$/.test(rq.url())) return;
        try { const b = JSON.parse(rq.postData() ?? "{}"); reads.push({ offset: b.offset, length: b.length }); } catch { /* not JSON */ }
      }),
    });
    await huge.frame.waitForSelector(".page.drawn", { timeout: 30000 });
    await huge.frame.waitForFunction(() => /Padded big book/.test(document.querySelector(".textLayer")?.textContent ?? ""), null, { timeout: 30000 });
    assert.ok(reads.length >= 2, `expected several ranged host.fs reads, saw ${JSON.stringify(reads)}`);
    assert.ok(reads.every((r) => r.length !== undefined && r.length <= 2 * 1024 * 1024), `every read must be a ranged slice of at most 2 MiB: ${JSON.stringify(reads)}`);
    const total = reads.reduce((n, r) => n + r.length, 0);
    assert.ok(total < size, `the Reader read ${total} of ${size} bytes: it should only need the head and the tail of this file`);
    await huge.page.close();
  });

  await check("the open.file hand-off opens the PDF", async () => {
    const viaIntent = await t.open("dev.mini.reader", { slot: "full-page", w: 900, h: 560, params: { intent: "open.file", data: { path: "${workspace}/docs/structured.pdf", mime: "application/pdf" } } });
    await viaIntent.frame.waitForSelector(".page.drawn", { timeout: 20000 });
    await viaIntent.page.close();
  });

  await check("reading view: real article, Mini dark theme is followed, A+ works", async () => {
    await toolbar(page);
    await frame.click('button[aria-label="Reading view"]');
    await frame.waitForSelector("article.reflow");
    assert.equal(await frame.locator("article h1").textContent(), "Structured Reflow Fixture");
    await page.evaluate(() => window.__shell.setTheme("dark"));
    await frame.waitForFunction(() => document.querySelector(".reader")?.dataset.reading === "dark");
    const px = () => frame.$eval("article.reflow", (a) => parseFloat(getComputedStyle(a).fontSize));
    const before = await px();
    await frame.click('button[aria-label="Larger text size"]');
    assert.equal(await px(), before + 2);
    await snap(page, "reader-reflow-dark");
  });

  await check("preferences persist through the worker: a new view starts in the saved mode and view", async () => {
    await toolbar(page);
    await frame.click('button[aria-label="Appearance"]');
    await frame.click('[role=radio]:has-text("Sepia")');
    await frame.waitForTimeout(600); // preferences are saved 400 ms after the last change
    const prefs = await invoke("reader.prefs.get.v1");
    assert.equal(prefs.output.prefs.mode, "sepia");
    const again = await t.open("dev.mini.reader", { slot: "full-page", w: 1000, h: 640, params: { path: "docs/columns.pdf" } });
    await again.frame.waitForFunction(() => document.querySelector(".reader")?.dataset.reading === "sepia");
    await again.frame.waitForSelector("article.reflow"); // view `reflow` was chosen above, so it is kept
    await snap(again.page, "reader-sepia-columns");
    await again.page.close();
  });

  await check("a thin pane reflows by itself (auto view) and does not scroll sideways", async () => {
    await invoke("reader.prefs.save.v1", { view: "auto", mode: "auto" });
    const side = await t.open("dev.mini.reader", { slot: "sidebar-panel", w: 340, h: 560, params: { path: "docs/structured.pdf" } });
    await side.frame.waitForSelector("article.reflow");
    const overflow = await side.frame.$eval(".stage", (s) => s.scrollWidth - s.clientWidth);
    assert.ok(overflow <= 1, `horizontal overflow ${overflow}`);
    await snap(side.page, "reader-sidebar-panel");
    await side.page.close();
  });

  await check("a missing or non-PDF file is explained inside the view", async () => {
    const gone = await t.open("dev.mini.reader", { slot: "full-page", w: 800, h: 500, params: { path: "docs/nope.pdf" } });
    await gone.frame.waitForSelector("[role=alert]");
    const message = await gone.frame.locator("[role=alert]").first().textContent();
    assert.match(message, /not in the workspace any more/);
    assert.doesNotMatch(message, /\/var\/|\/tmp\/|mini-ws/, "the host's absolute path must not reach the person");
    await gone.page.close();
    // the failed stat is a genuine 404 the browser logs; it is the point of this check, not a problem
    for (let i = t.errors.length - 1; i >= 0; i--) if (/404/.test(t.errors[i])) t.errors.splice(i, 1);
  });
} finally {
  await t.close();
}
done(t.errors);
