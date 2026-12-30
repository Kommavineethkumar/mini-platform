// Prompt 32 across two hosts: reviewing a versioned PDF in Reader (docs/design/document-review.md, docs/PORTAL_API.md "Document reviews").
//
//   node tools/e2e/doc-review.e2e.mjs [--binary target/debug/mini]      (or MINI_E2E_BINARY, as the gate runs it)
//
// One disposable `mini portal` and two separate `mini serve --dev` processes (own data folder, own profile, own account):
//   A — shares a three-page PDF for review, leaves a note, later uploads version 2 (a page moved, a page changed) as a revision
//       and answers B;
//   B — sees the missing-Reader fallback, installs Reader, opens the review from the Portal BEFORE it has any note, comments on
//       page 2 and (with version 2 already uploaded) on page 1, sees version 2 with the notes still on version 1
//       (the P32 brief: "Upload a revised copy with pages moved or removed and show which notes still point to the old version
//       rather than silently moving them").
// plus a third account (in the org, not in the project's workspace) and a stranger from another organisation, neither of whom
// may see the review, and B, who did not share it, may not add a revision or delete one.
// Not covered here (unit tests: apps/reader/test/review-panel.test.tsx, crates/mini-portal/tests/document_review.rs): a scan without a text layer, a passage note.
// API (setup a person does not do in this flow): the Portal owner, org, workspace, project, invites, and the two hosts joining
// ("POST /api/v1/accounts"), the context each host works in. Everything the two reviewers do in this flow is done on screen in
// Reader and the Portal app in Mini's own shell, except: the PDF is put into Reader through its own (hidden) file input
// with Playwright's setInputFiles, because a native file dialog cannot be driven; that is the same change handler the dialog calls.
// Read-backs of what the Portal stored use the reviewer's own host (`/api/v1/portal/{account}/…`) and are not "on screen".
import { spawn, spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { check, done, setup } from "./lib.mjs";

const run = Date.now().toString(36);
const enc = encodeURIComponent;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const bi = process.argv.indexOf("--binary");
const binary = bi > 0 ? process.argv[bi + 1] : process.env.MINI_E2E_BINARY;
if (!binary) { console.error("usage: node tools/e2e/doc-review.e2e.mjs --binary <path to mini> (or set MINI_E2E_BINARY)"); process.exit(2); }
const freePort = () => new Promise((ok, no) => { const s = createServer(); s.once("error", no); s.listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => ok(port)); }); });
const must = (cond, message) => { if (!cond) throw new Error(message); };
/** Wait for a condition (never a fixed sleep). */
async function until(what, fn, ms = 20000) {
  const end = Date.now() + ms; let last;
  for (;;) { try { const v = await fn(); if (v) return v; } catch (e) { last = e; } if (Date.now() > end) throw new Error(`timed out after ${ms} ms waiting for ${what}${last ? `: ${last.message}` : ""}`); await sleep(100); }
}

// ---- the PDFs: real, valid, three pages in version 1; version 2 changes page 1, moves the risk register from page 2 to page 3 and brings the appendix up to page 2.
function pdf(pages) {
  const objs = ["<< /Type /Catalog /Pages 2 0 R >>", `<< /Type /Pages /Kids [${pages.map((_, i) => `${3 + i * 2} 0 R`).join(" ")}] /Count ${pages.length} >>`];
  pages.forEach((lines, i) => {
    const content = `BT /F1 14 Tf 72 700 Td 18 TL ${lines.map((l) => `(${l}) Tj T*`).join(" ")} ET`;
    objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${3 + pages.length * 2} 0 R >> >> /Contents ${4 + i * 2} 0 R >>`);
    objs.push(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
  });
  objs.push("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
  let out = "%PDF-1.4\n"; const offs = [];
  objs.forEach((o, i) => { offs.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const x = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}
const V1_P1 = "Launch plan. The budget for the first quarter is forty thousand.";
const V1_P2 = "Risk register. The vendor contract expires in March.";
const V2_P1 = "Launch plan, revised. The budget for the first quarter is sixty thousand.";
const V1_P3 = "Appendix. The measurements are listed in table four.";
const PDF1 = pdf([[V1_P1], [V1_P2], [V1_P3]]);
const PDF2 = pdf([[V2_P1], [V1_P3], [V1_P2]]);
const sha = (b) => createHash("sha256").update(b).digest("hex");

// ---- processes
const tmpRoot = mkdtempSync(join(tmpdir(), "mini-doc-review-e2e-"));
const procs = [];
function spawnMini(label, args, home) {
  mkdirSync(home, { recursive: true });
  const p = { label, log: "", proc: spawn(binary, args, { env: { ...process.env, MINI_KEYSTORE: "keyfile", MINI_HOME: home, MINI_LOG_DIR: join(home, "logs") }, stdio: ["ignore", "pipe", "pipe"] }) };
  p.proc.stdout.on("data", (d) => { p.log += d; }); p.proc.stderr.on("data", (d) => { p.log += d; });
  procs.push(p);
  return p;
}
const portal = { url: "", ownerToken: "" };
async function startPortal() {
  const port = await freePort();
  portal.url = `http://127.0.0.1:${port}`;
  const p = spawnMini("portal", ["portal", "--data", join(tmpRoot, "portal-data"), "--listen", `127.0.0.1:${port}`], join(tmpRoot, "portal-home"));
  await until("mini portal to start", () => { if (p.proc.exitCode !== null) throw new Error(`mini portal exited early:\n${p.log.slice(-1500)}`); return /Mini portal running at/.test(p.log); });
  const code = /Setup code:\s*([A-Z0-9-]{20,})/.exec(p.log)?.[1];
  must(code, "the fresh portal printed no setup code");
  return code;
}
/** Straight to the Portal (operator setup, the stranger and the anonymous caller only). */
async function pcall(method, path, token, body) {
  const r = await fetch(`${portal.url}/portal/v1${path}`, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text(); let json; try { json = JSON.parse(text); } catch { json = text; }
  return { status: r.status, json };
}
const pok = async (...a) => { const r = await pcall(...a); must(r.status < 300, `portal ${a[0]} ${a[1]}: ${r.status} ${JSON.stringify(r.json).slice(0, 300)}`); return r.json; };

/** Every host `setup()` returned, in the order made: stopAll closes this list, not just the people who finished joining. */
const hosts = [];
/** Whether a `mini serve` for this host's port is still a running process (counted by the system, not by our own bookkeeping). */
const hostRunning = (t) => spawnSync("pgrep", ["-f", `serve --dev --port ${new URL(t.host.url).port} `]).status === 0;

/** One person: their own `mini serve --dev` (own folder and profile), Chrome on Mini's shell, and a call into the Portal as them. */
async function person(key, name, invite, wsId, org) {
  const t = await setup();
  hosts.push(t); // kept the moment setup() returns, so a throw anywhere below still gets this host closed by stopAll
  const email = `${key}-${run}@doc-review-e2e.test`, password = randomBytes(12).toString("base64url");
  const h = { key, name, email, t, host: t.host, acct: null, userId: null };
  const call = async (method, path, body) => {
    const r = await fetch(t.host.url + path, { method, headers: { Authorization: `Bearer ${t.host.shellToken}`, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await r.text(); let json; try { json = JSON.parse(text); } catch { json = text; }
    return { status: r.status, json };
  };
  h.call = call;
  h.api = (method, path, body) => call(method, `/api/v1/portal/${enc(h.acct)}/${path.replace(/^\//, "")}`, body);
  const joined = await call("POST", "/api/v1/accounts", { portalUrl: portal.url, email, password, name, inviteToken: invite });
  must(joined.status < 300, `${key} joining by invite: ${joined.status} ${JSON.stringify(joined.json).slice(0, 300)}`);
  h.acct = joined.json.id;
  const me = await h.api("GET", "/me");
  must(me.status === 200, `${key} GET /me: ${me.status}`);
  h.userId = me.json.user.id;
  const ctx = await call("PUT", "/api/v1/contexts/active", { account: h.acct, org, workspace: `${h.acct}/${wsId}` });
  must(ctx.status < 300, `${key} selecting the Portal workspace: ${ctx.status} ${JSON.stringify(ctx.json).slice(0, 300)}`);
  return h;
}

/** Every request a page made that was refused (403), as "METHOD path". Reader looks for PDFs in the workspace's folder, which a
 *  Portal workspace does not have on this computer until one is chosen: that one refusal is expected. */
const denied = [];
const watch = (p) => p.on("response", (r) => { if (r.status() === 403) denied.push(`${r.request().method()} ${new URL(r.url()).pathname}`); });
const NO_FOLDER = "POST /api/v1/cap/host.fs/list";
/** What the browser itself says of the shell's stylesheet preload, and of a refused request (those are counted in `denied`). */
const consoleOk = (e) => /warning: (A preload for '[^']+' is found, but is not used|The resource [^ ]+ was preloaded using link preload but not used)|error: Failed to load resource: the server responded with a status of 403/.test(e);
let ORG, WS, PROJ, A, B, dana;
const REVISE_REFUSED = 403, DELETE_REFUSED = 403; // pinned from the first real run; the Portal's own tests hold the reasons
const stopAll = async () => {
  for (const t of hosts) await t.close().catch(() => undefined);
  for (const p of procs) if (p.proc.exitCode === null) p.proc.kill("SIGTERM");
  await until("the processes to exit", async () => procs.every((p) => p.proc.exitCode !== null), 3000).catch(() => undefined);
  for (const p of procs) if (p.proc.exitCode === null) p.proc.kill("SIGKILL");
  await until("every process gone after SIGKILL", async () => procs.every((p) => p.proc.exitCode !== null || p.proc.signalCode !== null), 5000).catch(() => undefined);
  rmSync(tmpRoot, { recursive: true, force: true });
};
process.on("exit", () => { for (const p of procs) if (p.proc.exitCode === null) p.proc.kill("SIGKILL"); });

try {
  await check("setup: one Portal, two separate hosts (own process, data folder, profile, account), a third account outside the project", async () => {
    const code = await startPortal();
    const op = { email: `owner-${run}@doc-review-e2e.test`, password: randomBytes(12).toString("base64url") };
    const opToken = (await pok("POST", "/auth/register", null, { email: op.email, name: "Owner", password: op.password, setupCode: code })).token;
    ORG = (await pok("POST", "/orgs", opToken, { name: "Doc Review E2E", slug: `docreview-${run}` })).org.id;
    WS = (await pok("POST", `/orgs/${ORG}/workspaces`, opToken, { name: "Contracts" })).workspace.id;
    const OTHER = (await pok("POST", `/orgs/${ORG}/workspaces`, opToken, { name: "Elsewhere" })).workspace.id;
    PROJ = (await pok("POST", `/workspaces/${WS}/projects`, opToken, { name: "Vendor deal", slug: "vendor-deal" })).project.id;
    const inv = async (key, ws) => (await pok("POST", `/orgs/${ORG}/invites`, opToken, { email: `${key}-${run}@doc-review-e2e.test`, role: "member", workspaceIds: ws })).token;
    const [ia, ib, id] = [await inv("alice", [WS]), await inv("bob", [WS]), await inv("dana", [OTHER])];
    A = await person("alice", "Alice", ia, WS, ORG);
    B = await person("bob", "Bob", ib, WS, ORG);
    dana = await person("dana", "Dana", id, OTHER, ORG);
    must(new Set([A, B].map((h) => h.host.url)).size === 2 && new Set([A, B].map((h) => h.host.workspace)).size === 2, "the two hosts share a process or folder");
    must(new Set([A, B, dana].map((h) => h.userId)).size === 3, "accounts are shared");
  });
  const text = (f, sel = "body") => f.evaluate((q) => document.querySelector(q)?.textContent ?? "", sel);
  const has = (f, needle, sel) => async () => (await text(f, sel)).includes(needle);
  let ra, rb, pb, reviewId;
  await check("A opens the PDF in Reader and shares it for review: the panel shows the thread, not an error", async () => {
    ra = await A.t.open("dev.mini.reader", { shell: "Reader", w: 1100, h: 700, onPage: watch });
    await ra.frame.locator("input[type=file]").setInputFiles({ name: "vendor-plan.pdf", mimeType: "application/pdf", buffer: PDF1 });
    await until("the PDF to show", has(ra.frame, "Launch plan"));
    await ra.frame.getByRole("button", { name: "More" }).click({ force: true });
    await ra.frame.getByRole("menuitem", { name: /Share for review/ }).click();
    await ra.frame.getByRole("button", { name: "Share for review" }).click();
    await until("the thread after sharing", has(ra.frame, "Revision 1 of 1", "aside.review"));
    // The id of the review the share made: the one review in the project, read back by id (nothing was shared before this).
    const listed = await A.api("GET", `/projects/${PROJ}/document-reviews`);
    must(listed.status === 200 && listed.json.reviews.length === 1, `after the share the project lists ${JSON.stringify(listed.json).slice(0, 200)}, not one review`);
    reviewId = listed.json.reviews[0].id;
    const panel = await text(ra.frame, "aside.review");
    must(panel.includes("vendor-plan.pdf"), `the panel does not name the file: ${panel.slice(0, 300)}`);
    must(!/could not be opened|Open a PDF to share it/.test(await text(ra.frame)), "the panel or the page still shows an error or the empty state after a successful share");
  });
  const openPortalReview = async (title) => {
    pb = await B.t.open("dev.mini.portal", { shell: "Portal", w: 1100, h: 700, onPage: watch });
    await pb.frame.getByRole("button", { name: "Projects", exact: true }).first().click();
    await until("the project list", has(pb.frame, "Vendor deal"), 15000);
    await pb.frame.getByText("Vendor deal").first().click();
    await until("the review listed", has(pb.frame, title), 15000);
    // The title and its revision are two pieces of the row's one button.
    await pb.frame.getByRole("list", { name: "Document reviews" }).getByRole("button", { name: title }).click();
  };
  /** Only Reader takes the open.review intent here, so the shell opens it there without asking. */
  const sendToReader = async (needle) => {
    await until("Reader on B at the review", async () => {
      for (const f of pb.page.frames()) if (f.url().includes("/apps/dev.mini.reader/") && (await has(f, needle, "aside.review")().catch(() => false))) { rb = { page: pb.page, frame: f }; return true; }
      return false;
    }, 30000);
  };
  await check("B sees the review (no notes yet) in the project on the Portal and opens it in Reader", async () => {
    await openPortalReview("vendor-plan · Revision 1");
    await until("the review's open button", async () => (await pb.frame.getByRole("button", { name: "Open in Reader", exact: true }).count()) === 1, 15000);
    must((await text(pb.frame)).includes("No notes yet."), "the Portal does not say the review has no notes yet");
    // Reader is not installed on B yet: the Portal shows the page's text instead (the missing-Reader case).
    await pb.frame.getByRole("button", { name: "Open in Reader", exact: true }).click();
    await until("the text fallback", has(pb.frame, "Reader isn’t available here."), 15000);
    must((await text(pb.frame)).includes(V1_P1), "the fallback does not show the page text");
    must(!pb.page.frames().some((f) => f.url().includes("dev.mini.reader")), "a Reader frame exists although Reader is not installed");
    // B installs Reader (opening it from the app list does that), then comes back to the Portal and opens the same review.
    await B.t.open("dev.mini.reader", { shell: "Reader", w: 1100, h: 700, onPage: watch });
    await openPortalReview("vendor-plan · Revision 1");
    await pb.frame.getByRole("button", { name: "Open in Reader", exact: true }).click();
    await sendToReader("Revision 1 of 1");
    const panel = await text(rb.frame, "aside.review");
    must(panel.includes("Revision 1 of 1 · vendor-plan.pdf") && panel.includes("No comments yet."), `B's panel is not the review, without notes: ${panel.slice(0, 300)}`);
    await until("page 1 of the shared copy in B's Reader", has(rb.frame, V1_P1));
  });
  await check("A leaves the first note on page 1", async () => {
    await ra.frame.locator("#note-body").fill("Please check the budget figure on this page.");
    await ra.frame.getByRole("button", { name: "Add comment" }).click();
    await until("A's note listed", has(ra.frame, "Please check the budget figure", "aside.review"));
  });
  await check("B comments on page 2 of version 1 (it reaches A's screen with A's next write, below)", async () => {
    const pageBox = rb.frame.locator('input[inputmode="numeric"]').first();
    await pageBox.fill("2");
    await pageBox.press("Enter");
    await until("the comment form for page 2", has(rb.frame, "Comment on page 2", "aside.review"));
    await rb.frame.locator("#note-body").fill("The contract date may change: is March final?");
    await rb.frame.getByRole("button", { name: "Add comment" }).click();
    await until("B's note listed", has(rb.frame, "The contract date may change", "aside.review"));
    must((await text(rb.frame, "aside.review")).includes("On revision 1, page 2."), "B's note is not shown on revision 1, page 2");
    const view = await A.api("GET", `/projects/${PROJ}/document-reviews`);
    must(view.status === 200, `listing the project's reviews on A's host answered ${view.status}`);
    const mine = view.json.reviews.find((x) => x.id === reviewId);
    must(mine && mine.comments === 2, `A's host lists ${JSON.stringify(view.json).slice(0, 200)} for review ${reviewId}`);
    // The note has not arrived live. A's panel reads the Portal when A opens or writes (docs/release/open-items.md), so within a short
    // bounded wait B's note must NOT be on A's screen. This is asserted as a negative on purpose: the day notes start arriving live
    // this check fails, and the open-items entry is revisited instead of staying quietly wrong. It is on A's screen after A's next write, below.
    const arrivedLive = await until("B's note on A's screen, with no action by A", has(ra.frame, "The contract date may change", "aside.review"), 3000).then(() => true, () => false);
    must(!arrivedLive, "B's note reached A's screen with no action by A: notes now arrive live, so revisit the open-items entry and this check");
  });
  await check("B starts a note on page 1 of version 1 and leaves it unsent, before A uploads version 2", async () => {
    await rb.frame.locator('input[inputmode="numeric"]').first().fill("1");
    await rb.frame.locator('input[inputmode="numeric"]').first().press("Enter");
    await until("the comment form for page 1", has(rb.frame, "Comment on page 1", "aside.review"));
    await rb.frame.locator("#note-body").fill("Is sixty thousand the final budget?");
    must((await rb.frame.locator("#note-body").inputValue()) === "Is sixty thousand the final budget?", "B's typed note text is not in the field");
  });
  await check("A uploads version 2 (a page moved, a page changed) as a revision of the same review: the thread shows revision 2", async () => {
    await ra.frame.locator("input[type=file]").setInputFiles({ name: "vendor-plan.pdf", mimeType: "application/pdf", buffer: PDF2 });
    await until("version 2 shown", has(ra.frame, "Launch plan, revised"));
    await ra.frame.getByRole("button", { name: "More" }).click({ force: true });
    await ra.frame.getByRole("menuitem", { name: /Share for review/ }).click();
    await ra.frame.locator("#share-target").selectOption(reviewId);
    await ra.frame.getByRole("button", { name: "Share for review" }).click();
    await until("the thread on revision 2", has(ra.frame, "Revision 2 of 2", "aside.review"));
    const panel = await text(ra.frame, "aside.review");
    must(panel.includes("The contract date may change"), `B's note is not on A's screen after A's write: ${panel.slice(0, 600)}`);
    must(/On other revisions \(2\)/.test(panel), `A's panel does not list both notes as written on revision 1: ${panel.slice(0, 600)}`);
    must(panel.includes("Written on revision 1, page 1. Revision 2 still has a page 1, but its text is different, so the note is not matched to it."), `A's panel does not say A's own note stays on revision 1 with its page's text changed: ${panel.slice(0, 900)}`);
    must(panel.includes("Written on revision 1, page 2. In revision 2 it is on page 3."), `A's panel does not say B's note stays on revision 1 and where its page went: ${panel.slice(0, 900)}`);
  });
  await check("B, still reading version 1 with no reload, comments on page 1: the note is kept on version 1 and B sees it", async () => {
    // B typed the text before version 2 existed and has not sent it. What does B's screen say now, with version 2 in place?
    const beforeSend = await text(rb.frame, "aside.review");
    const toldBeforeSend = beforeSend.includes("A newer revision exists");
    console.log(`  note: before B sends, B's panel ${toldBeforeSend ? "already says" : "does not say"} that a newer revision exists`);
    must((await rb.frame.locator("#note-body").inputValue()) === "Is sixty thousand the final budget?", "B's unsent text was lost when version 2 arrived");
    must(toldBeforeSend === false, `B's panel changed before B sent (it now tells B about the newer revision): revisit open-items and this check: ${beforeSend.slice(0, 400)}`);
    await rb.frame.getByRole("button", { name: "Add comment" }).click();
    await until("B's late note listed", has(rb.frame, "Is sixty thousand the final budget?", "aside.review"));
    const view = await B.api("GET", `/document-reviews/${reviewId}`);
    must(view.status === 200, `B reading the review (late note) answered ${view.status}`);
    const late = view.json.comments.find((n) => n.body === "Is sixty thousand the final budget?");
    must(late && late.revision === 1 && late.anchor.page === 1, `the late note was not stored on revision 1, page 1: ${JSON.stringify(late).slice(0, 300)}`);
    must(late.contentHash === sha(PDF1), "the late note does not carry the hash of the copy B was reading");
    const panel = await text(rb.frame, "aside.review");
    must(panel.includes("A newer revision exists"), `B is not told a newer revision exists: ${panel.slice(0, 500)}`);
  });
  await check("B sees version 2 on the Portal, and the notes still point to version 1, not moved", async () => {
    await openPortalReview("vendor-plan · Revision 2");
    await until("B's notes", has(pb.frame, "Page 2 of revision 1"), 15000);
    const portalText = await text(pb.frame);
    must(portalText.includes("Page 2 of revision 1, now on page 3"), `the Portal does not say the note stays on revision 1 and where its page went: ${portalText.slice(-700)}`);
    must(portalText.split("Page 1 of revision 1, no longer in revision 2").length === 3, `the Portal does not say the page-1 notes stay on revision 1: ${portalText.slice(-700)}`);
    must(portalText.split(" of revision 1, ").length === 4, "the Portal does not say of each of the three notes that it is on the older revision");
  });
  await check("B opens revision 2 in Reader from the old note: the newer-revision line, then the new copy's text", async () => {
    await pb.frame.getByRole("button", { name: /^Open in Reader: note \d+, revision 1, page 2$/ }).click();
    await sendToReader("A newer revision exists");
    // Reader may still be redrawing the panel for the note just sent (the earlier check left the same line on screen), so wait for the line rather than read once.
    await until("the newer-revision line to say notes stay put", has(rb.frame, "Notes stay on the revision they were written on.", "aside.review"), 15000);
    await rb.frame.getByRole("button", { name: "Open revision 2" }).click();
    await until("revision 2 in B's Reader", has(rb.frame, "Revision 2 of 2", "aside.review"));
    await until("version 2's text on page 1", has(rb.frame, V2_P1));
    const panel = await text(rb.frame, "aside.review");
    must(panel.includes("Written on revision 1, page 2. In revision 2 it is on page 3."), `B's panel does not say the note stays on revision 1: ${panel.slice(0, 700)}`);
  });
  await check("A's answer cites the exact revision and page B saw; the Portal holds the file A shared and nothing else", async () => {
    await ra.frame.getByLabel("Reply to Bob").first().fill("March is final.");
    await ra.frame.getByLabel("Reply to Bob").first().press("Enter");
    await until("A's reply with its citation", has(ra.frame, "March is final", "aside.review"));
    const view = await B.api("GET", `/document-reviews/${reviewId}`);
    must(view.status === 200, `B reading the review (what A answered) answered ${view.status}`);
    const bobNote = view.json.comments.find((n) => n.body.includes("contract date"));
    const answer = bobNote.replies.find((r) => r.body.includes("March is final"));
    must(bobNote.revision === 1 && bobNote.anchor.page === 2 && bobNote.onLatest.state === "moved" && bobNote.onLatest.pages[0] === 3, `Bob's note: ${JSON.stringify(bobNote).slice(0, 300)}`);
    must(answer && answer.cites.revision === 1 && answer.cites.page === 2, `the answer does not cite revision 1, page 2: ${JSON.stringify(answer).slice(0, 300)}`);
    const r1 = await B.api("GET", `/document-reviews/${reviewId}/revisions/1?pdf=1`);
    must(r1.status === 200, `B reading revision 1 with its file answered ${r1.status}`);
    must(r1.json.revision.sha256 === sha(PDF1) && Buffer.from(r1.json.pdf, "base64").equals(PDF1), "revision 1 held by the Portal is not exactly the file A shared");
    const r2 = await B.api("GET", `/document-reviews/${reviewId}/revisions/2?pdf=1`);
    must(r2.status === 200, `B reading revision 2 with its file answered ${r2.status}`);
    must(r2.json.revision.sha256 === sha(PDF2) && r2.json.revision.fileName === "vendor-plan.pdf", "revision 2 is not exactly the revised file");
    must(r1.json.pages.length === 3 && r1.json.pages[1].text.includes(V1_P2), "the pages held for revision 1 are not the three pages of the shared file");
  });
  await check("B, who did not share it, cannot add a revision or delete one", async () => {
    const revise = await B.api("POST", `/document-reviews/${reviewId}/revisions`, { baseRevision: 2, fileName: "vendor-plan.pdf", pdf: PDF2.toString("base64"), pages: [{ page: 1, text: V2_P1 }] });
    must(revise.status === REVISE_REFUSED, `B adding a revision answered ${revise.status}: ${JSON.stringify(revise.json).slice(0, 200)}`);
    const aView = await A.api("GET", `/document-reviews/${reviewId}`);
    must(aView.status === 200, `A reading the review (snapshot id) answered ${aView.status}`);
    const snap = aView.json.revisions[0].snapshotId ?? null;
    const bView = await B.api("GET", `/document-reviews/${reviewId}`);
    must(bView.status === 200, `B reading the review (after the refused upload) answered ${bView.status}`);
    const after = bView.json;
    must(after.review.latestRevision === 2 && after.revisions.length === 2, "B's refused upload changed the review");
    must(snap, `A's review has no snapshot id to delete with: ${JSON.stringify(aView.json.revisions[0]).slice(0, 200)}`);
    const del = await B.api("DELETE", `/orgs/${ORG}/snapshots/${snap}`);
    must(del.status === DELETE_REFUSED, `B deleting a revision's snapshot answered ${del.status}, not ${DELETE_REFUSED}`);
    const still = await A.api("GET", `/document-reviews/${reviewId}`);
    must(still.status === 200 && still.json.revisions.length === 2, "the refused delete changed the review");
    // On screen. What A has, which is how A uploaded revision 2: with a PDF open and no review on it, Reader's More menu has
    // "Share for review…" and its panel has a "Share as" list that includes this review. Open the same PDF on B and look at both.
    const shareControls = async (r) => {
      await r.frame.locator("input[type=file]").setInputFiles({ name: "vendor-plan.pdf", mimeType: "application/pdf", buffer: PDF2 });
      await until("version 2 opened for the comparison", has(r.frame, "Launch plan, revised"));
      await r.frame.getByRole("button", { name: "More" }).click({ force: true });
      // Count the menu's items only once the menu is on screen; a count taken before it renders is 0 whatever it offers.
      await r.frame.getByRole("menu", { name: "More" }).waitFor({ state: "visible", timeout: 20000 });
      const items = await r.frame.getByRole("menuitem", { name: /Share for review/ }).count();
      if (items) await r.frame.getByRole("menuitem", { name: /Share for review/ }).click();
      const targets = items ? await r.frame.locator(`#share-target option[value="${reviewId}"]`).count() : 0;
      return { items, targets };
    };
    const a = await shareControls(ra);
    must(a.items === 1 && a.targets === 1, `A's Reader does not offer the upload (menu item ${a.items}, "Share as" entry ${a.targets}), so the comparison with B means nothing`);
    const b = await shareControls(rb);
    const portalControls = await pb.frame.getByRole("button", { name: /upload|new revision|delete|remove/i }).count();
    must(portalControls === 0, `the Portal review row offers B ${portalControls} upload or delete controls`);
    if (b.items === 0 || b.targets === 0) {
      console.log("  note: B's Reader offers no way to upload a revision to this review (menu item 0 or no entry for it)");
    } else {
      // Reader offers B the upload (it cannot know who may revise): the refusal must then be said on B's screen, and nothing changes.
      await rb.frame.locator("#share-target").selectOption(reviewId);
      await rb.frame.getByRole("button", { name: "Share for review" }).click();
      await until("the refusal on B's screen", async () => /Only the person who shared|cannot add|not allowed|can't/i.test(await text(rb.frame, "aside.review")), 10000);
      console.log("  note: B's Reader offers the upload; the refusal is said on B's screen");
      must(denied.filter((x) => /\/document-reviews\/[^/]+\/revisions$/.test(x)).length === 1, `the refused upload was not asked of the Portal once: ${denied.join(", ")}`);
      const afterB = await A.api("GET", `/document-reviews/${reviewId}`);
      must(afterB.json.revisions.length === 2, "B's offered upload changed the review");
    }
  });
  await check("a viewer without access cannot see the review, its notes or its file: Dana (same organisation, other workspace) and a stranger (a member of a second organisation)", async () => {
    const reg = await pcall("POST", "/auth/register", null, { email: `stranger-${run}@else.test`, name: "Stranger", password: randomBytes(12).toString("base64url") });
    must(reg.status < 300 && reg.json.token, `the stranger could not register: ${reg.status}`);
    // The stranger is a real member of a second organisation with its own workspace and project (setup through the Portal API).
    const sOrg = (await pok("POST", "/orgs", reg.json.token, { name: "Other Org", slug: `otherorg-${run}` })).org.id;
    const sWs = (await pok("POST", `/orgs/${sOrg}/workspaces`, reg.json.token, { name: "Theirs" })).workspace.id;
    await pok("POST", `/workspaces/${sWs}/projects`, reg.json.token, { name: "Their deal", slug: "their-deal" });
    must(sOrg !== ORG, "the stranger's organisation is the review's organisation");
    for (const path of [`/document-reviews/${reviewId}`, `/document-reviews/${reviewId}/revisions/1?pdf=1`, `/document-reviews/${reviewId}/revisions/2`, `/projects/${PROJ}/document-reviews`]) {
      const asDana = await dana.api("GET", path);
      const asStranger = await pcall("GET", path, reg.json.token);
      for (const [who, r] of [["Dana (same organisation, other workspace)", asDana], ["the stranger (other organisation)", asStranger]]) {
        must(r.status === 404, `${path} answered ${r.status} for ${who}, not 404`);
        const body = JSON.stringify(r.json);
        must(!body.includes("vendor-plan") && !body.includes("Launch plan") && !body.includes("contract") && !body.includes("Risk register"), `${path} gave text of the review to ${who}`);
      }
    }
    const dm = await dana.api("POST", `/document-reviews/${reviewId}/comments`, { revision: 1, contentHash: sha(PDF1), page: 1, body: "hello" });
    must(dm.status === 404, `Dana adding a note answered ${dm.status}`);
    const sm = await pcall("POST", `/document-reviews/${reviewId}/comments`, reg.json.token, { revision: 1, contentHash: sha(PDF1), page: 1, body: "hello" });
    must(sm.status === 404, `the stranger adding a note answered ${sm.status}`);
  });
  await check("nothing else was refused", async () => {
    const other = denied.filter((x) => x !== NO_FOLDER && !/^POST .*\/document-reviews\/[^/]+\/revisions$/.test(x));
    must(!other.length, other.join(", "));
  });
} finally {
  await stopAll();
  const leaked = hosts.filter(hostRunning).length + procs.filter((q) => q.proc.exitCode === null && q.proc.signalCode === null).length;
  console.log(`  leaked hosts and Portals after stopAll: ${leaked} (of ${hosts.length} hosts and ${procs.length} Portal processes)`);
}
done(hosts.flatMap((t) => t.errors).filter((e) => !consoleOk(e)));
