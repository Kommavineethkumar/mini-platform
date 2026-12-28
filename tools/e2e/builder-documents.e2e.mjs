// A document in Builder's preview, for real (docs/design/builder-app-records.md, "Files"): Asha has an app with a file field made, and
// opens a PDF and a Word file with a picture in the preview. Both are read in a worker that ends with the window, nothing is asked of the
// internet, and a broken file says so. Then an app too big to add to Mini is said to be.
//   CHROME=/path/to/chromium node tools/e2e/builder-documents.e2e.mjs [--binary target/debug/mini] [--out DIR]
// Not exercised: a model writing the app (a stand-in on this computer answers with a fixed page).
import { BUILDER, check, must, plan, run, team, until, written } from "./builder-rig.mjs";

const page = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Bills</title></head><body><main class="page"><h1>Bills</h1>
<label class="button">Add a bill<input id="file" type="file" hidden></label><ul id="list" class="list"></ul></main>
<script type="application/json" data-mini-tables>{"bills":{"one":"bill","title":"what","fields":{"what":"text!","paper":"file"}}}</script>
<script>
const bills = mini.table("bills"), list = document.getElementById("list");
function draw() { list.replaceChildren(...bills.all().map((b) => { const li = document.createElement("li"), open = document.createElement("button"); li.className = "item"; open.className = "button"; open.textContent = "Open " + b.what; open.addEventListener("click", () => mini.viewFile(b.paper)); li.append(open); return li; })); }
bills.onChange(draw); draw();
document.getElementById("file").addEventListener("change", async (e) => { const f = e.target.files[0]; if (f) await bills.add({ what: f.name, paper: await mini.keepFile(f) }); e.target.value = ""; });
</script></body></html>`;

/** A PDF of one page with these words, and a link that leads away. */
function pdf(text) {
  const drawn = `BT /F1 24 Tf 60 700 Td (${text}) Tj ET`;
  const parts = ["<</Type/Catalog/Pages 2 0 R>>", "<</Type/Pages/Count 1/Kids[3 0 R]>>", "<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Resources<</Font<</F1 4 0 R>>>>/Contents 5 0 R/Annots[<</Type/Annot/Subtype/Link/Rect[50 690 400 730]/A<</S/URI/URI(https://example.com/)>>>>]>>", "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>", `<</Length ${drawn.length}>>stream\n${drawn}\nendstream`];
  let out = "%PDF-1.4\n";
  const at = parts.map((p, i) => { const from = out.length; out += `${i + 1} 0 obj\n${p}\nendobj\n`; return from; }), table = out.length;
  return Buffer.from(`${out}xref\n0 ${parts.length + 1}\n0000000000 65535 f \n${at.map((n) => `${String(n).padStart(10, "0")} 00000 n \n`).join("")}trailer<</Size ${parts.length + 1}/Root 1 0 R>>\nstartxref\n${table}\n%%EOF`, "latin1");
}
/** Files put together as a zip, with nothing packed. */
function zip(files) {
  const crc = (b) => { let c = ~0; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; } return ~c >>> 0; };
  const local = [], central = [];
  let at = 0;
  for (const [name, data] of Object.entries(files)) {
    const n = Buffer.from(name), b = Buffer.from(data), head = Buffer.alloc(26);
    head.writeUInt16LE(20, 0); head.writeUInt32LE(crc(b), 10); head.writeUInt32LE(b.length, 14); head.writeUInt32LE(b.length, 18); head.writeUInt16LE(n.length, 22);
    const from = Buffer.alloc(14); from.writeUInt32LE(at, 10);
    local.push(Buffer.from("PK\x03\x04"), head, n, b);
    central.push(Buffer.from("PK\x01\x02\x14\x00", "latin1"), head, from, n);
    at += 30 + n.length + b.length;
  }
  const c = Buffer.concat(central), end = Buffer.alloc(18), many = Object.keys(files).length;
  end.writeUInt16LE(many, 4); end.writeUInt16LE(many, 6); end.writeUInt32LE(c.length, 8); end.writeUInt32LE(at, 12);
  return Buffer.concat([...local, c, Buffer.from("PK\x05\x06"), end]);
}
const GIF = Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64");
const word = zip({
  "word/document.xml": `<w:document xmlns:w="w" xmlns:a="a" xmlns:r="r" xmlns:wp="wp"><w:body><w:p><w:r><w:t>Move in on Monday</w:t></w:r></w:p><w:p><w:r><w:t>&lt;img src=x onerror=alert(1)&gt;</w:t></w:r></w:p><w:p><w:r><w:drawing><wp:inline><wp:docPr id="1" descr="The desk"/><a:blip r:embed="r1"/></wp:inline></w:drawing></w:r></w:p></w:body></w:document>`,
  "word/_rels/document.xml.rels": `<Relationships><Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/a.gif"/></Relationships>`,
  "word/media/a.gif": GIF,
});

await run(async () => {
  const { all: [asha] } = await team(["Asha"]);
  const away = [];
  let dialogs = 0, before = 0;
  asha.view.on("request", (r) => { const u = new URL(r.url()); if (/^https?:$/.test(u.protocol) && !["127.0.0.1", "localhost"].includes(u.hostname)) away.push(u.href); });
  asha.view.on("dialog", (d) => { dialogs++; void d.dismiss(); });
  // The viewer is closed to the page it stands in; here it is opened, to be read and pressed.
  await asha.view.addInitScript(() => { const attach = Element.prototype.attachShadow; Element.prototype.attachShadow = function (o) { return attach.call(this, { ...o, mode: "open" }); }; });
  await asha.view.reload();
  const preview = () => until("the preview", async () => { for (const f of asha.view.frames()) if (f.parentFrame() === asha.frame(BUILDER) && await f.locator("#file").count().catch(() => 0)) return f; return null; });
  const open = async (name, mimeType, buffer) => {
    const f = await preview();
    before = asha.view.workers().length;
    await f.locator("#file").setInputFiles({ name, mimeType, buffer });
    await f.getByRole("button", { name: `Open ${name}` }).click();
    return f.locator("mini-file");
  };
  const close = async (view) => { await view.getByRole("button", { name: "Close", exact: true }).click(); await until("no worker left", () => asha.view.workers().length <= before); };

  await asha.build("An app for our bills, with the paper of each", [plan("Bills"), written("Bills", page)], 1);
  await check("a PDF opens in the preview, its page drawn, with no link to press", async () => {
    const view = await open("July.pdf", "application/pdf", pdf("Water bill for July"));
    await view.getByText("Water bill for July").first().waitFor({ state: "attached" });
    must(await view.locator("canvas").count() > 0, "no page is drawn");
    must(await view.locator("a[href^='http']").count() === 0, "there is a link in it");
    await asha.picture("1-pdf");
    await close(view);
  });
  await check("a Word file opens with its words as text and its picture, and its worker ends with the window", async () => {
    const view = await open("Plan.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", word);
    await view.getByText("Move in on Monday").waitFor();
    await view.getByText("<img src=x onerror=alert(1)>").waitFor();
    await until("its picture", () => view.locator("img[alt='The desk']").evaluate((i) => i.naturalWidth === 1));
    await asha.picture("2-word");
    await close(view);
  });
  await check("a broken file says so", async () => {
    const view = await open("Broken.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", Buffer.from("PK\x03\x04 no more"));
    await view.getByText("This file is damaged").waitFor();
    await close(view);
  });
  await check("nothing was asked of the internet, and nothing in a file ran", async () => { must(away.length === 0, away.join(" ")); must(dialogs === 0, "a dialog came up"); });
  await check("an app too big to add is said to be", async () => {
    await asha.frame(BUILDER).evaluate(() => window.parent.postMessage({ type: "mini.builder.install", name: "Album", base64: "A".repeat(8 * 1024 * 1024 + 4) }, "*"));
    await asha.view.getByText("This app is too big to add to Mini.").first().waitFor();
    await asha.picture("3-too-big");
  });
});
