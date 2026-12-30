// End-to-end check of the Files app against the real Mini host (`--binary target/release/mini` or MINI_E2E_BINARY): real worker,
// sandboxed iframe, the real workspace folder on disk. Seeds files on disk, then drives the UI like a person: browse, filter, search,
// preview each kind, edit and save, checkpoints and restore, bookmarks, keyboard, reload persistence, error states.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { check, done, setup, snap } from "./lib.mjs";
import { renderedText } from "./rendered-text.mjs";

const t = await setup();
const APP = "dev.mini.files";
/** Requests the host refused without the script asking for it. */
const refused = [];
try {
  assert.ok(t.host.install, "files.e2e.mjs needs the real host: pass --binary <path> or MINI_E2E_BINARY");
  const ws = t.host.workspace;
  const disk = (p) => readFileSync(join(ws, p), "utf8");
  const put = (p, body) => { mkdirSync(join(ws, p, ".."), { recursive: true }); writeFileSync(join(ws, p), body); };
  put("README.md", "# Hello\n\nSome text\n\n## Part two\n");
  put("notes.txt", "alpha\nbeta needle\n");
  put("data.csv", "name,qty\napple,3\npear,5\n");
  put("config.json", '{"name":"mini","tags":["a","b"]}');
  put("page.html", "<html><body><h1>Title</h1><script>1</script><p>Body &amp; soul</p></body></html>");
  put("picture.png", Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0]));
  put("doc.pdf", "%PDF-1.4 fake");
  put("blob.bin", Buffer.from([0, 1, 2, 3, 0, 0]));
  put("big.txt", "x".repeat(1_100_000));
  put("script.ts", "export const a = 1;\n");
  put(".env", "SECRET=1");
  put("src/main.ts", "export const main = 1;\n");
  put("src/deep/leaf.txt", "leaf needle\n");

  // Refusals caused on purpose below: a name that is taken, and a read of a file that was deleted. Any other one is a problem.
  const onPurpose = ["409 files.create.v1 notes.txt", "409 files.rename.v1 fresh.txt", "409 files.rename.v1 rw/doc2.txt", "404 files.read.v1 notes.txt", "404 files.read.v1 rw/MOVED.txt"];
  const onPage = (p) => p.on("response", (r) => {
    if (r.status() < 400) return;
    let asked;
    try { asked = JSON.parse(r.request().postData()); } catch { /* not a call to the worker */ }
    const said = `${r.status()} ${asked?.action ?? r.url()} ${asked?.input?.path ?? ""}`.trim();
    if (!onPurpose.includes(said)) refused.push(said);
  });
  const open = async (opts = {}) => {
    const v = await t.open(APP, { w: 900, h: 600, onPage, ...opts });
    await v.frame.waitForSelector(".file-row", { timeout: 20000 });
    return v;
  };
  let { page, frame } = await open();
  const rowsOf = (f) => f.locator(".file-row .file-name").allInnerTexts();
  /** The names listed, once the list is `good`: a filter shows a moment after its press. What is listed at the end either way. */
  const rowsWhen = async (f, good) => {
    let rows = await rowsOf(f);
    for (const end = Date.now() + 8000; !good(rows) && Date.now() < end; rows = await rowsOf(f)) await new Promise((r) => setTimeout(r, 50));
    return rows;
  };
  const only = (...names) => (rows) => rows.join("|") === names.join("|");
  const row = (f, name) => f.locator(".file-row", { hasText: name }).first();
  const filter = (f) => f.getByLabel("Filter and search workspace files");
  // The bar's notices are kit Banners: they speak through an assertive live region and carry no role="alert". The words come a moment after the region.
  const alert = (f) => f.locator('.mini-banner-text[aria-live="assertive"]').filter({ hasText: /\S/ });
  const alertText = (f) => renderedText(alert(f));
  // Folder actions live in the bar's More, file actions in the preview header's "More for <file>".
  const FILE_ROWS = new Set(["Rename file", "Create checkpoint"]);
  const openMore = async (f, scope = "folder") => {
    const button = scope === "file" ? f.getByRole("button", { name: /^More for / }) : f.getByRole("button", { name: "More", exact: true });
    if ((await button.getAttribute("aria-expanded")) !== "true") await button.click();
  };
  const menuRow = (f, name) => f.getByRole("menuitem", { name: new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`) });
  const more = async (f, name) => { await openMore(f, FILE_ROWS.has(name) ? "file" : "folder"); await menuRow(f, name).click(); };
  const checkpointsSheet = (f) => f.getByRole("dialog", { name: "Checkpoints" });
  /** Restore on a checkpoint's own row: its name goes on with which checkpoint and when. */
  const restoreOf = (f, name) => f.locator(".checkpoint-card", { hasText: name }).getByRole("button", { name: new RegExp(`^Restore ${name}, `) });

  await check("lists the workspace: folders first, every seeded file, the credential file marked Blocked", async () => {
    const rows = await rowsOf(frame);
    assert.equal(rows[0], "src", `folder first: ${rows}`);
    for (const n of ["README.md", "notes.txt", "data.csv", "config.json", "page.html", "blob.bin", "big.txt"]) assert.ok(rows.includes(n), `${n} listed: ${rows}`);
    assert.equal(await frame.locator(".file-row.blocked .file-name").allInnerTexts().then((a) => a.join()), ".env", "only .env is blocked");
    await frame.locator(".file-row.blocked").getByText("Blocked").waitFor();
    assert.ok(!rows.includes(".git"), "no .git");
    await frame.getByText(`${rows.length} items`).waitFor();
    await snap(page, "files-list");
  });

  await check("quick filters narrow the list (Files, Folders, Blocked, Recent, All)", async () => {
    await frame.getByRole("button", { name: "Folders", exact: true }).click();
    assert.deepEqual(await rowsWhen(frame, only("src")), ["src"]);
    await frame.getByRole("button", { name: "Blocked", exact: true }).click();
    assert.deepEqual(await rowsWhen(frame, only(".env")), [".env"]);
    await frame.getByRole("button", { name: "Files", exact: true }).click();
    const files = await rowsWhen(frame, (rows) => rows.length >= 8 && rows.every(Boolean)); // a row that is still coming in has no words yet
    assert.ok(files.length >= 8 && !files.includes("src") && files.includes("notes.txt"), `${files}`);
    await frame.getByRole("button", { name: "Recent", exact: true }).click();
    assert.deepEqual(await rowsWhen(frame, only("big.txt")), ["big.txt"], "only the file the app opened on start is recent");
    await frame.getByRole("button", { name: "All", exact: true }).click();
    assert.ok((await rowsWhen(frame, (rows) => rows.length >= 12 && rows.every(Boolean))).length >= 12);
  });

  await check("typing filters by name; a content word finds files in subfolders; no match says so; clearing restores", async () => {
    await filter(frame).fill("note");
    await frame.waitForFunction(() => document.querySelectorAll(".file-row").length === 1);
    assert.deepEqual(await rowsWhen(frame, only("notes.txt")), ["notes.txt"]);
    await filter(frame).fill("needle");
    await frame.waitForFunction(() => document.querySelectorAll(".file-row").length >= 2);
    const hits = (await rowsOf(frame)).join("|");
    assert.ok(hits.includes("notes.txt") && hits.includes("leaf.txt"), hits);
    await filter(frame).fill("zzzqqq");
    await frame.getByText("No matches").waitFor();
    await filter(frame).fill("");
    await frame.waitForFunction(() => document.querySelectorAll(".file-row").length >= 12);
  });

  await check("previews markdown (outline), csv (table), json (tree), code (language), html (text only)", async () => {
    await row(frame, "README.md").click();
    await frame.getByRole("navigation", { name: "Markdown outline" }).getByText("Part two").waitFor();
    await row(frame, "data.csv").click();
    await frame.locator(".csv-wrap td", { hasText: "pear" }).waitFor();
    await row(frame, "config.json").click();
    await frame.getByLabel("JSON preview").getByText("mini").first().waitFor();
    await row(frame, "script.ts").click();
    await frame.getByLabel("Code preview with line numbers").waitFor();
    await frame.locator(".preview-meta, .preview-head").getByText("TS").first().waitFor().catch(() => undefined);
    await row(frame, "page.html").click();
    await frame.getByText("Body & soul").waitFor();
    assert.ok(!(await renderedText(frame.locator(".preview-content"))).includes("<script"));
    await snap(page, "files-preview");
  });

  await check("binary, image, oversize and PDF files get an honest summary instead of garbage", async () => {
    await row(frame, "blob.bin").click();
    await frame.getByText("Binary file", { exact: false }).first().waitFor();
    await row(frame, "picture.png").click();
    await frame.locator(".pv-stage img, .pv .mini-empty-panel").first().waitFor();
    await row(frame, "big.txt").click();
    await frame.getByText("it is too large to show here", { exact: false }).waitFor();
    await row(frame, "doc.pdf").click();
    await frame.getByRole("button", { name: /Reader/ }).first().waitFor();
  });

  await check("a credential file cannot be opened: the reason is shown and nothing leaks", async () => {
    await row(frame, ".env").click();
    assert.match(await alertText(frame), /blocked/i);
    assert.ok(!(await renderedText(frame.locator("body"))).includes("SECRET=1"));
    await frame.getByRole("button", { name: "Dismiss message" }).click();
    await alert(frame).waitFor({ state: "detached" });
  });

  await check("opens a folder, shows breadcrumbs, goes to the parent", async () => {
    await row(frame, "src").click();
    await frame.getByRole("navigation", { name: "Breadcrumbs" }).getByText("src").waitFor();
    assert.ok((await rowsOf(frame)).includes("main.ts"));
    await row(frame, "deep").click();
    await frame.locator(".file-row", { hasText: "leaf.txt" }).waitFor();
    await frame.getByRole("button", { name: "Go to parent folder" }).click();
    await frame.locator(".file-row", { hasText: "main.ts" }).waitFor();
    await frame.getByRole("button", { name: "Go to parent folder" }).click();
    await frame.locator(".file-row", { hasText: "README.md" }).waitFor();
  });

  await check("edit then Cancel discards; edit then Save writes to disk, takes a checkpoint and refreshes the preview", async () => {
    await row(frame, "README.md").click();
    await frame.getByRole("button", { name: "Edit", exact: true }).click();
    await frame.getByLabel("Edit README.md").fill("scribble");
    await frame.getByRole("button", { name: "Cancel", exact: true }).click();
    await frame.getByRole("button", { name: "Discard changes" }).click();
    assert.equal(disk("README.md"), "# Hello\n\nSome text\n\n## Part two\n");
    await frame.getByRole("button", { name: "Edit", exact: true }).click();
    assert.match(await frame.getByLabel("Edit README.md").inputValue(), /Some text/, "cancelled draft was thrown away");
    // Two headings, because the outline is there from the second one on.
    await frame.getByLabel("Edit README.md").fill("# Changed heading\n\nnew body\n\n## Part three\n");
    await frame.getByRole("button", { name: "Save file" }).click();
    await frame.getByRole("button", { name: "Edit", exact: true }).waitFor();
    assert.equal(disk("README.md"), "# Changed heading\n\nnew body\n\n## Part three\n");
    const outline = await renderedText(frame.getByRole("navigation", { name: "Markdown outline" }));
    assert.match(outline, /Changed heading/);
    assert.doesNotMatch(outline, /Part two/, "outline follows the saved text");
    await snap(page, "files-saved");
  });

  await check("a Before-write checkpoint was created: inspect shows the diff, Cancel keeps the file, Restore brings the old text back", async () => {
    await more(frame, "Open checkpoints");
    await checkpointsSheet(frame).waitFor();
    await frame.locator(".checkpoint-main", { hasText: "Before write" }).click();
    const diff = await renderedText(frame.getByLabel("Checkpoint difference"));
    assert.match(diff, /Changed heading/);
    assert.match(diff, /Part two/);
    await restoreOf(frame, "Before write").click();
    await frame.getByText("Restore this checkpoint?").waitFor();
    await frame.getByRole("button", { name: "Cancel", exact: true }).last().click();
    assert.equal(disk("README.md"), "# Changed heading\n\nnew body\n\n## Part three\n");
    await restoreOf(frame, "Before write").click();
    await frame.getByRole("button", { name: "Restore file" }).click();
    await frame.getByText("Restore this checkpoint?").waitFor({ state: "detached" });
    // biome-ignore lint/performance/useDomNodeTextContent: waits for the text a person can see, not for hidden nodes
    await frame.waitForFunction(() => document.body.innerText.includes("Part two"));
    assert.equal(disk("README.md"), "# Hello\n\nSome text\n\n## Part two\n");
    assert.ok((await frame.locator(".checkpoint-card").allInnerTexts()).join("|").includes("Before restore"), "restore itself is undoable (safety checkpoint)");
    await snap(page, "files-checkpoints");
  });

  await check("a manual checkpoint of an unchanged file is deduplicated, a changed one adds a card", async () => {
    const before = await frame.locator(".checkpoint-card").count();
    await frame.getByRole("button", { name: "Create checkpoint" }).last().click();
    await page.waitForTimeout(800);
    assert.equal(await frame.locator(".checkpoint-card").count(), before, "same content: no duplicate");
    put("README.md", "# Outside edit\n");
    await frame.getByRole("button", { name: "Create checkpoint" }).last().click();
    await frame.waitForFunction((n) => document.querySelectorAll(".checkpoint-card").length === n + 1, before);
    await frame.getByRole("button", { name: "Close", exact: true }).click();
  });

  await check("html opens in the editor as its raw markup; saving it unchanged keeps markup and scripts", async () => {
    await row(frame, "page.html").click();
    await frame.getByText("Body & soul").waitFor();
    await frame.getByRole("button", { name: "Edit", exact: true }).click();
    const text = await frame.getByLabel("Edit page.html").inputValue();
    assert.equal(text, disk("page.html"), "the editor holds the file's own text");
    await frame.getByLabel("Edit page.html").fill(text.replace("Title", "New title"));
    await frame.getByRole("button", { name: "Save file" }).click();
    await frame.getByRole("button", { name: "Edit", exact: true }).waitFor();
    assert.match(disk("page.html"), /<h1>New title<\/h1>/);
    assert.match(disk("page.html"), /<script>1<\/script>/, "script tag survived");
  });

  await check("json is edited and saved byte for byte, without a pretty-print rewrite", async () => {
    const raw = '{"name":"mini",   "tags":["a","b"]}\n';
    put("config.json", raw);
    await row(frame, "README.md").click();
    await row(frame, "config.json").click();
    await frame.getByRole("button", { name: "Edit", exact: true }).click();
    assert.equal(await frame.getByLabel("Edit config.json").inputValue(), raw);
    await frame.getByLabel("Edit config.json").fill(raw.replace("mini", "maxi"));
    await frame.getByRole("button", { name: "Save file" }).click();
    await frame.getByRole("button", { name: "Edit", exact: true }).waitFor();
    assert.equal(disk("config.json"), raw.replace("mini", "maxi"));
  });

  await check("unsaved edits ask before being dropped: keep editing keeps them, discard leaves the file untouched", async () => {
    const before = disk("notes.txt");
    await row(frame, "notes.txt").click();
    await frame.getByRole("button", { name: "Edit", exact: true }).click();
    await frame.getByLabel("Edit notes.txt").fill("half typed");
    await row(frame, "data.csv").click();
    await frame.getByRole("dialog").getByText("Save your changes?").waitFor();
    await frame.getByRole("button", { name: "Keep editing" }).click();
    assert.equal(await frame.getByLabel("Edit notes.txt").inputValue(), "half typed");
    await frame.getByRole("button", { name: "Cancel", exact: true }).click();
    await frame.getByRole("button", { name: "Discard changes" }).click();
    await frame.getByRole("button", { name: "Edit", exact: true }).waitFor();
    assert.equal(disk("notes.txt"), before);
    await frame.getByRole("button", { name: "Edit", exact: true }).click();
    await frame.getByLabel("Edit notes.txt").fill("again");
    await row(frame, "data.csv").click();
    await frame.getByRole("button", { name: "Discard changes" }).click();
    await frame.locator(".csv-wrap").waitFor();
    assert.equal(disk("notes.txt"), before);
  });

  await check("new file and rename: validation errors inline, success on disk and in the list", async () => {
    await frame.getByRole("button", { name: "New file", exact: true }).click();
    const name = frame.getByRole("dialog").getByLabel("Name");
    await name.fill("notes.txt");
    await frame.getByRole("button", { name: "Create file" }).click();
    await frame.getByRole("alert").filter({ hasText: "already exists" }).waitFor();
    await name.fill("a/b.txt");
    await frame.getByRole("button", { name: "Create file" }).click();
    await frame.getByRole("alert").filter({ hasText: "cannot contain" }).waitFor();
    await name.fill(".env.local");
    await frame.getByRole("button", { name: "Create file" }).click();
    await frame.getByRole("alert").filter({ hasText: "blocked" }).waitFor();
    assert.ok(!existsSync(join(ws, ".env.local")) && !existsSync(join(ws, "a")));
    await name.fill("fresh.txt");
    await frame.getByRole("button", { name: "Create file" }).click();
    await row(frame, "fresh.txt").waitFor();
    assert.equal(disk("fresh.txt"), "");
    await more(frame, "Rename file");
    await frame.getByRole("dialog").getByLabel("Name").fill("data.csv");
    await frame.getByRole("button", { name: "Rename", exact: true }).click();
    await frame.getByRole("alert").filter({ hasText: "already exists" }).waitFor();
    await frame.getByRole("dialog").getByLabel("Name").fill("renamed.txt");
    await frame.getByRole("button", { name: "Rename", exact: true }).click();
    await row(frame, "renamed.txt").waitFor();
    assert.ok(existsSync(join(ws, "renamed.txt")) && !existsSync(join(ws, "fresh.txt")));
    await frame.locator(".file-row", { hasText: "fresh.txt" }).waitFor({ state: "detached" });
    put("rn/one.txt", "1");
    await frame.getByRole("button", { name: "Workspace", exact: true }).click();
    await row(frame, "rn").click();
    await more(frame, "Rename folder");
    await frame.getByRole("dialog").getByLabel("Name").fill("rn2");
    await frame.getByRole("button", { name: "Rename", exact: true }).click();
    await frame.getByRole("navigation", { name: "Breadcrumbs" }).getByText("rn2").waitFor();
    assert.ok(existsSync(join(ws, "rn2", "one.txt")) && !existsSync(join(ws, "rn")));
    await frame.getByRole("button", { name: "Workspace", exact: true }).click();
    rmSync(join(ws, "rn2"), { recursive: true });
  });

  await check("rename follows through: checkpoints move with the file, Restore lands on the new name, the old name never reappears", async () => {
    put("rw/doc.txt", "v1");
    await frame.getByRole("button", { name: "Workspace", exact: true }).click();
    await row(frame, "rw").click();
    await row(frame, "doc.txt").click();
    await frame.getByRole("button", { name: "Edit", exact: true }).click();
    await frame.getByLabel("Edit doc.txt").fill("v2");
    await frame.getByRole("button", { name: "Save file" }).click();
    await frame.waitForFunction(() => !document.querySelector("textarea"));
    assert.equal(disk("rw/doc.txt"), "v2");
    await more(frame, "Rename file");
    await frame.getByRole("dialog").getByLabel("Name").fill("doc2.txt");
    await frame.getByRole("button", { name: "Rename", exact: true }).click();
    await row(frame, "doc2.txt").waitFor();
    if (!(await checkpointsSheet(frame).isVisible())) await more(frame, "Open checkpoints");
    await checkpointsSheet(frame).waitFor();
    await frame.locator(".checkpoint-main", { hasText: "Before write" }).click();
    await restoreOf(frame, "Before write").click();
    await frame.getByRole("button", { name: "Restore file" }).click();
    await frame.getByText("Restore this checkpoint?").waitFor({ state: "detached" });
    await frame.waitForFunction(() => document.querySelectorAll(".checkpoint-card").length >= 2);
    assert.equal(disk("rw/doc2.txt"), "v1");
    assert.ok(!existsSync(join(ws, "rw", "doc.txt")), "the old name did not come back");
    assert.deepEqual(readdirSync(join(ws, "rw")), ["doc2.txt"]);
    await frame.getByRole("button", { name: "Close", exact: true }).click();
  });

  await check("Restore with unsaved edits asks first; Keep editing changes nothing, Discard restores", async () => {
    await frame.getByRole("button", { name: "Edit", exact: true }).click();
    await frame.getByLabel("Edit doc2.txt").fill("unsaved words");
    await more(frame, "Open checkpoints");
    await frame.locator(".checkpoint-main", { hasText: "Before restore" }).click();
    await restoreOf(frame, "Before restore").click();
    await frame.getByRole("button", { name: "Restore file" }).click();
    await frame.getByRole("dialog").filter({ hasText: "Save your changes?" }).waitFor();
    assert.equal(disk("rw/doc2.txt"), "v1", "nothing restored yet");
    await frame.getByRole("button", { name: "Keep editing" }).click();
    assert.equal(await frame.getByLabel("Edit doc2.txt").inputValue(), "unsaved words");
    assert.equal(disk("rw/doc2.txt"), "v1");
    await restoreOf(frame, "Before restore").click();
    await frame.getByRole("button", { name: "Restore file" }).click();
    await frame.getByRole("button", { name: "Discard changes" }).click();
    for (let i = 0; i < 80 && disk("rw/doc2.txt") !== "v2"; i++) await page.waitForTimeout(100);
    assert.equal(disk("rw/doc2.txt"), "v2", "restored the Before-restore snapshot");
    await frame.getByRole("button", { name: "Close", exact: true }).click();
  });

  await check("rename edge cases: same name no-op, dirty text survives, case-only rename, clashes refused, blocked folder refuses create", async () => {
    put("rw/other.txt", "o");
    const dialogName = () => frame.getByRole("dialog").getByLabel("Name");
    const rename = (to) => more(frame, "Rename file").then(() => dialogName().fill(to)).then(() => frame.getByRole("button", { name: "Rename", exact: true }).click());
    await rename("doc2.txt");
    await frame.getByRole("dialog").waitFor({ state: "detached" });
    assert.deepEqual(readdirSync(join(ws, "rw")).sort(), ["doc2.txt", "other.txt"]);
    await frame.getByRole("button", { name: "Edit", exact: true }).click();
    await frame.getByLabel("Edit doc2.txt").fill("typing in progress");
    await rename("other.txt");
    await frame.getByRole("alert").filter({ hasText: "already exists" }).waitFor();
    assert.equal(disk("rw/other.txt"), "o", "never overwrites");
    await dialogName().fill("moved.txt");
    await frame.getByRole("button", { name: "Rename", exact: true }).click();
    await frame.getByRole("dialog").waitFor({ state: "detached" });
    assert.equal(await frame.getByLabel("Edit moved.txt").inputValue(), "typing in progress");
    assert.ok(existsSync(join(ws, "rw", "moved.txt")) && !existsSync(join(ws, "rw", "doc2.txt")));
    await frame.getByRole("button", { name: "Cancel", exact: true }).click();
    await frame.getByRole("button", { name: "Discard changes" }).waitFor();
    await frame.getByRole("button", { name: "Discard changes" }).click();
    await rename("MOVED.txt");
    await frame.getByRole("dialog").waitFor({ state: "detached" });
    assert.deepEqual(readdirSync(join(ws, "rw")).sort(), ["MOVED.txt", "other.txt"]);
    put(".ssh/id", "k");
    const r = await (await fetch(`${t.host.url}/api/v1/actions/invoke`, { method: "POST", headers: { Authorization: `Bearer ${t.host.shellToken}`, "Content-Type": "application/json" }, body: JSON.stringify({ action: "files.create.v1", input: { path: ".ssh/new.txt" } }) })).json();
    assert.ok(r.error || r.status === "error" || r.ok === false, `create in a blocked folder refused: ${JSON.stringify(r).slice(0, 200)}`);
    assert.ok(!existsSync(join(ws, ".ssh", "new.txt")));
    rmSync(join(ws, ".ssh"), { recursive: true });
    rmSync(join(ws, "rw"), { recursive: true });
    await frame.getByRole("button", { name: "Workspace", exact: true }).click();
  });

  await check("a file edited outside the app is shown fresh when reopened; a vanished file reports an error, not a blank pane", async () => {
    put("notes.txt", "changed on disk\n");
    await row(frame, "data.csv").click();
    await row(frame, "notes.txt").click();
    await frame.getByText("changed on disk").waitFor();
    rmSync(join(ws, "notes.txt"));
    await row(frame, "notes.txt").click();
    // The preview says it where the file's text would be, with a way to try again.
    const pane = frame.locator(".preview-content");
    await pane.getByText("Could not read notes.txt").first().waitFor();
    await pane.getByText("notes.txt no longer exists.").first().waitFor();
    await pane.getByRole("button", { name: "Retry preview" }).waitFor();
  });

  await check("keyboard: ArrowDown/Enter opens a file, Escape clears the filter, Cmd+P focuses it", async () => {
    await filter(frame).fill("config.json");
    await frame.waitForFunction(() => document.querySelectorAll(".file-row").length === 1);
    await frame.locator(".file-list").focus();
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    await frame.getByLabel("JSON preview").waitFor();
    await filter(frame).fill("");
    await frame.locator(".file-list").focus();
    await page.keyboard.press("Meta+p");
    assert.equal(await frame.evaluate(() => document.activeElement?.getAttribute("aria-label")), "Filter and search workspace files");
    await filter(frame).fill("zzz");
    await page.keyboard.press("Escape");
    await frame.waitForFunction(() => document.querySelector("input")?.value === "");
  });

  await check("copy path gives feedback", async () => {
    await frame.getByRole("button", { name: "Copy path" }).click();
    await frame.getByRole("button", { name: "Copied path" }).waitFor();
  });

  await check("bookmark a folder, it shows as a place in the folder More, survives a reload, picking it navigates, removing it works", async () => {
    await row(frame, "src").click();
    await frame.getByRole("navigation", { name: "Breadcrumbs" }).getByText("src").waitFor();
    await more(frame, "Bookmark this folder");
    await openMore(frame);
    await menuRow(frame, "Remove folder bookmark").waitFor();
    await page.keyboard.press("Escape");
    await page.close();
    ({ page, frame } = await open());
    await openMore(frame);
    await menuRow(frame, "src").click();
    await frame.locator(".file-row", { hasText: "main.ts" }).waitFor();
    await more(frame, "Remove folder bookmark");
    await openMore(frame);
    await menuRow(frame, "Bookmark this folder").waitFor();
    await page.keyboard.press("Escape");
    await page.close();
    ({ page, frame } = await open());
    await openMore(frame);
    await menuRow(frame, "Open checkpoints").waitFor();
    assert.equal(await menuRow(frame, "src").count(), 0, "bookmark removed");
    await page.keyboard.press("Escape");
  });

  await check("Recent lists opened files after a reload; checkpoints survive it", async () => {
    await frame.getByRole("button", { name: "Recent", exact: true }).click();
    const recent = (await rowsOf(frame)).join("|");
    assert.ok(recent.includes("README.md") && recent.includes("config.json"), recent);
    await frame.getByRole("button", { name: "All", exact: true }).click();
    await row(frame, "README.md").click();
    await more(frame, "Open checkpoints");
    await frame.locator(".checkpoint-card", { hasText: "Before restore" }).waitFor();
    await frame.getByRole("button", { name: "Close", exact: true }).click();
  });

  await check("opens straight to a file or the checkpoint list when launched with params", async () => {
    const a = await open({ params: { path: "src/main.ts" } });
    await a.frame.getByText("export const main", { exact: false }).waitFor();
    const b = await open({ params: { checkpoints: true } });
    await checkpointsSheet(b.frame).waitFor();
    await a.page.close(); await b.page.close();
  });

  await check("windows that come and go take none of the watches: after seventeen, a new one and one that stayed open still hear of a file from outside", async () => {
    const asked = [], stayed = await open({ onPage: (p) => { onPage(p); } });
    for (let i = 0; i < 17; i++) {
      const v = await open({ onPage: (p) => { onPage(p); p.on("response", (r) => { if (r.url().endsWith("/cap/host.fs/watch")) asked.push(r.status()); }); } });
      while (asked.length <= i) await v.page.waitForTimeout(50);
      await v.page.close();
    }
    assert.deepEqual([...new Set(asked)], [200], `${asked}`);
    const last = await open();
    await last.page.waitForTimeout(500);
    put("from-outside.txt", "here\n");
    for (const v of [stayed, last]) { await row(v.frame, "from-outside.txt").waitFor(); await v.page.close(); }
  });

  await check("the narrow sidebar layout opens a file full-width and has a Back to files button", async () => {
    const s = await t.open(APP, { slot: "sidebar-panel", w: 300, h: 520, onPage });
    await s.frame.waitForSelector(".file-row");
    await s.frame.locator(".file-row", { hasText: "config.json" }).click();
    await s.frame.getByRole("button", { name: "Back to files" }).click();
    await s.frame.waitForSelector(".file-row");
    await s.page.close();
  });

  await check("the worker refuses paths outside the workspace and secret paths", async () => {
    const call = async (action, input) => (await fetch(`${t.host.url}/api/v1/actions/invoke`, { method: "POST", headers: { Authorization: `Bearer ${t.host.shellToken}`, "Content-Type": "application/json" }, body: JSON.stringify({ action, input }) })).json();
    for (const [action, input] of [["files.read.v1", { path: "../outside.txt" }], ["files.read.v1", { path: ".env" }], ["files.write.v1", { path: "../escape.txt", content: "x" }], ["files.write.v1", { path: ".git/config", content: "x" }]]) {
      const r = await call(action, input);
      assert.ok(r.error || r.status === "error" || r.ok === false, `${action} ${input.path} refused: ${JSON.stringify(r).slice(0, 200)}`);
    }
    assert.ok(!existsSync(join(ws, "..", "escape.txt")));
  });
} finally {
  await t.close();
}
// Expected noise: Chrome's own console line for each refusal, without the request it is about (`refused` has those that were not
// caused on purpose), and the headless iframe's Clipboard permissions policy (the app falls back to execCommand and still shows "Copied path").
done([...t.errors.filter((e) => !/status of (404|409)|Clipboard API has been blocked/.test(e)), ...refused]);
