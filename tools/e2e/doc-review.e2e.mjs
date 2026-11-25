// Prompt 32 across two hosts: reviewing a versioned PDF in Reader (docs/design/document-review.md, docs/PORTAL_API.md "Document reviews").
//
//   node tools/e2e/doc-review.e2e.mjs [--binary target/debug/mini]      (or MINI_E2E_BINARY, as the gate runs it)
//
// One disposable `mini portal` and two separate `mini serve --dev` processes (own data folder, own profile, own account):
//   A — shares a two-page PDF for review, leaves a note, later uploads version 2 as a revision and answers B;
//   B — sees the missing-Reader fallback, installs Reader, opens the review from the Portal, comments on page 2, sees version 2
//       with the note still on version 1 ("nobody's note silently moves").
// plus a third account (in the org, not in the project's workspace) that must not see the review.
// Not covered here (unit tests: apps/reader/test/review-panel.test.tsx, crates/mini-portal/tests/document_review.rs): a scan without a text layer, a passage note.
// API (setup a person does not do in this flow): the Portal owner, org, workspace, project, invites, and the two hosts joining
// ("POST /api/v1/accounts"), the context each host works in. Everything the two reviewers do in this flow is done on screen in
// Reader and the Portal app in Mini's own shell, except: the PDF is put into Reader through its own (hidden) file input
// with Playwright's setInputFiles, because a native file dialog cannot be driven; that is the same change handler the dialog calls.
// Read-backs of what the Portal stored use the reviewer's own host (`/api/v1/portal/{account}/…`) and are not "on screen".
import { spawn } from "node:child_process";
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

// ---- the PDFs: real, valid, two pages each, text layer on both. Version 2 changes both pages visibly.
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
const V2_P2 = "Risk register, revised. The vendor contract was renewed through September.";
const PDF1 = pdf([[V1_P1], [V1_P2]]);
const PDF2 = pdf([[V2_P1], [V2_P2]]);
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

/** One person: their own `mini serve --dev` (own folder and profile), Chrome on Mini's shell, and a call into the Portal as them. */
async function person(key, name, invite, wsId, org) {
  const t = await setup();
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

let ORG, WS, PROJ, A, B, dana;
const stopAll = async () => {
  for (const h of [A, B]) await h?.t.close().catch(() => undefined);
  for (const p of procs) if (p.proc.exitCode === null) p.proc.kill("SIGTERM");
  await until("the processes to exit", async () => procs.every((p) => p.proc.exitCode !== null), 3000).catch(() => undefined);
  for (const p of procs) if (p.proc.exitCode === null) p.proc.kill("SIGKILL");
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
    ra = await A.t.open("dev.mini.reader", { shell: "Reader", w: 1100, h: 700 });
    await ra.frame.locator("input[type=file]").setInputFiles({ name: "vendor-plan.pdf", mimeType: "application/pdf", buffer: PDF1 });
    await until("the PDF to show", has(ra.frame, "Launch plan"));
    await ra.frame.getByRole("button", { name: "More" }).click({ force: true });
    await ra.frame.getByRole("menuitem", { name: /Share for review/ }).click();
    await ra.frame.getByRole("button", { name: "Share for review" }).click();
    await until("the thread after sharing", has(ra.frame, "Revision 1 of 1", "aside.review"));
    const panel = await text(ra.frame, "aside.review");
    must(panel.includes("vendor-plan.pdf"), `the panel does not name the file: ${panel.slice(0, 300)}`);
    must(!/could not be opened|Open a PDF to share it/.test(await text(ra.frame)), "the panel or the page still shows an error or the empty state after a successful share");
  });
  await check("A leaves the first note on page 1 (the review link B follows: the Portal offers Open in Reader on a note)", async () => {
    await ra.frame.locator("#note-body").fill("Please check the budget figure on this page.");
    await ra.frame.getByRole("button", { name: "Add comment" }).click();
    await until("A's note listed", has(ra.frame, "Please check the budget figure", "aside.review"));
  });
  await check("B sees the review in the project on the Portal and opens it in Reader", async () => {
    pb = await B.t.open("dev.mini.portal", { shell: "Portal", w: 1100, h: 700 });
    await pb.frame.getByRole("button", { name: "Projects", exact: true }).first().click();
    await until("the project list", has(pb.frame, "Vendor deal"), 15000);
    await pb.frame.getByText("Vendor deal").first().click();
    await until("the review listed", has(pb.frame, "vendor-plan · rev 1"), 15000);
    await pb.frame.getByText("vendor-plan · rev 1").first().click();
    // Reader is not installed on B yet: the Portal shows the page's text instead (the missing-Reader case).
    await pb.frame.getByRole("button", { name: "Open in Reader" }).first().click();
    await until("the text fallback", has(pb.frame, "Reader is not installed"), 15000);
    must((await text(pb.frame)).includes(V1_P1), "the fallback does not show the page text");
    must(!pb.page.frames().some((f) => f.url().includes("dev.mini.reader")), "a Reader frame exists although Reader is not installed");
    // B installs Reader (opening it from the app list does that), then comes back to the Portal and follows the same note.
    await B.t.open("dev.mini.reader", { shell: "Reader", w: 1100, h: 700 });
    pb = await B.t.open("dev.mini.portal", { shell: "Portal", w: 1100, h: 700 });
    await pb.frame.getByRole("button", { name: "Projects", exact: true }).first().click();
    await until("the project list", has(pb.frame, "Vendor deal"), 15000);
    await pb.frame.getByText("Vendor deal").first().click();
    await until("the review listed", has(pb.frame, "vendor-plan · rev 1"), 15000);
    await pb.frame.getByText("vendor-plan · rev 1").first().click();
    await pb.frame.getByRole("button", { name: "Open in Reader" }).first().click();
    // The shell asks which app receives the open.review intent; the person picks Reader and sends.
    await pb.page.getByRole("button", { name: "Send", exact: true }).click({ timeout: 15000 });
    await until("Reader on B at the review", async () => {
      for (const f of pb.page.frames()) if (f.url().includes("/apps/dev.mini.reader/") && (await has(f, "Revision 1 of 1", "aside.review")().catch(() => false))) { rb = { page: pb.page, frame: f }; return true; }
      return false;
    }, 30000);
    const panel = await text(rb.frame, "aside.review");
    must(panel.includes("Revision 1 of 1 · vendor-plan.pdf") && panel.includes("Please check the budget figure"), `B's panel is not the review: ${panel.slice(0, 300)}`);
    must((await text(rb.frame)).includes(V1_P2), "B's Reader does not show the shared copy's second page");
  });
  await check("B comments on page 2 of version 1 and A sees it", async () => {
    const pageBox = rb.frame.locator('input[inputmode="numeric"]').first();
    await pageBox.fill("2");
    await pageBox.press("Enter");
    await until("the comment form for page 2", has(rb.frame, "Comment on page 2", "aside.review"));
    await rb.frame.locator("#note-body").fill("The contract date may change: is March final?");
    await rb.frame.getByRole("button", { name: "Add comment" }).click();
    await until("B's note listed", has(rb.frame, "The contract date may change", "aside.review"));
    must((await text(rb.frame, "aside.review")).includes("On revision 1, page 2."), "B's note is not shown on revision 1, page 2");
    // The Portal keeps it too (read back through A's host: the same Portal, another person).
    const view = await A.api("GET", `/projects/${PROJ}/document-reviews`);
    must(view.status === 200 && view.json.reviews[0].comments === 2, `A's host lists ${JSON.stringify(view.json).slice(0, 200)}`);
    reviewId = view.json.reviews[0].id;
  });
  await check("A uploads version 2 as a revision of the same review: the thread shows revision 2 and B's note stays on revision 1", async () => {
    await ra.frame.locator("input[type=file]").setInputFiles({ name: "vendor-plan.pdf", mimeType: "application/pdf", buffer: PDF2 });
    await until("version 2 shown", has(ra.frame, "Risk register, revised"));
    await ra.frame.getByRole("button", { name: "More" }).click({ force: true });
    await ra.frame.getByRole("menuitem", { name: /Share for review/ }).click();
    await ra.frame.locator("#share-target").selectOption(reviewId);
    await ra.frame.getByRole("button", { name: "Share for review" }).click();
    await until("the thread on revision 2", has(ra.frame, "Revision 2 of 2", "aside.review"));
    const panel = await text(ra.frame, "aside.review");
    must(/On other revisions \(2\)/.test(panel), `A's panel does not list both notes as written on revision 1: ${panel.slice(0, 600)}`);
    must(panel.includes("Written on revision 1, page 2. Revision 2 no longer has this page."), `A's panel does not say B's note stays on revision 1: ${panel.slice(0, 900)}`);
  });
  await check("B sees version 2, and the note still points to version 1, not moved", async () => {
    pb = await B.t.open("dev.mini.portal", { shell: "Portal", w: 1100, h: 700 });
    await pb.frame.getByRole("button", { name: "Projects", exact: true }).first().click();
    await until("the project list", has(pb.frame, "Vendor deal"), 15000);
    await pb.frame.getByText("Vendor deal").first().click();
    await until("the review at revision 2", has(pb.frame, "vendor-plan · rev 2"), 15000);
    await pb.frame.getByText("vendor-plan · rev 2").first().click();
    await until("B's notes", has(pb.frame, "Points to rev 1, p. 2"), 15000);
    const portalText = await text(pb.frame);
    must(portalText.includes("Points to rev 1, p. 2 · not in rev 2"), `the Portal does not say the note stays on revision 1: ${portalText.slice(-700)}`);
    must(portalText.includes("2 on an older revision"), "the Portal does not count the notes on an older revision");
  });
  await check("B opens revision 2 in Reader from the old note: the newer-revision line, then the new copy's text", async () => {
    await pb.frame.getByRole("button", { name: "Open in Reader" }).last().click();
    await pb.page.getByRole("button", { name: "Send", exact: true }).click({ timeout: 15000 }).catch(() => undefined); // asked once unless remembered
    await until("B's Reader at revision 1 with the newer-revision line", async () => {
      for (const f of pb.page.frames()) if (f.url().includes("/apps/dev.mini.reader/") && (await has(f, "A newer revision exists", "aside.review")().catch(() => false))) { rb.frame = f; return true; }
      return false;
    }, 30000);
    must((await text(rb.frame, "aside.review")).includes("Notes stay on the revision they were written on."), "the newer-revision line does not say notes stay put");
    await rb.frame.getByRole("button", { name: "Open revision 2" }).click();
    await until("revision 2 in B's Reader", has(rb.frame, "Revision 2 of 2", "aside.review"));
    await until("version 2's text", has(rb.frame, V2_P2));
    must(!(await text(rb.frame)).includes(V1_P2), "B's Reader still shows version 1's text on revision 2");
    must((await text(rb.frame, "aside.review")).includes("Written on revision 1, page 2. Revision 2 no longer has this page."), "B's panel does not say the note stays on revision 1");
  });
  await check("A's answer cites the exact revision and page B saw; the Portal holds the file A shared and nothing else", async () => {
    await ra.frame.getByLabel("Reply to Bob").fill("March is final; the new text says September.");
    await ra.frame.getByLabel("Reply to Bob").press("Enter");
    await until("A's reply with its citation", has(ra.frame, "March is final", "aside.review"));
    const view = await B.api("GET", `/document-reviews/${reviewId}`);
    const bobNote = view.json.comments.find((n) => n.author.name === "Bob");
    const answer = bobNote.replies.find((r) => r.body.includes("March is final"));
    must(bobNote.revision === 1 && bobNote.anchor.page === 2 && bobNote.onLatest.state === "not_found", `Bob's note: ${JSON.stringify(bobNote).slice(0, 300)}`);
    must(answer && answer.cites.revision === 1 && answer.cites.page === 2, `the answer does not cite revision 1, page 2: ${JSON.stringify(answer).slice(0, 300)}`);
    const r1 = await B.api("GET", `/document-reviews/${reviewId}/revisions/1?pdf=1`);
    must(r1.json.revision.sha256 === sha(PDF1) && Buffer.from(r1.json.pdf, "base64").equals(PDF1), "revision 1 held by the Portal is not exactly the file A shared");
    const r2 = await B.api("GET", `/document-reviews/${reviewId}/revisions/2?pdf=1`);
    must(r2.json.revision.sha256 === sha(PDF2) && r2.json.revision.fileName === "vendor-plan.pdf", "revision 2 is not exactly the revised file");
    must(r1.json.pages.length === 2 && r1.json.pages[1].text.includes(V1_P2), "the pages held for revision 1 are not the two pages of the shared file");
  });
  await check("a viewer without access (a member of another workspace) cannot see the review, its notes or its file", async () => {
    for (const path of [`/document-reviews/${reviewId}`, `/document-reviews/${reviewId}/revisions/1?pdf=1`, `/projects/${PROJ}/document-reviews`]) {
      const r = await dana.api("GET", path);
      must(r.status === 403 || r.status === 404, `${path} answered ${r.status} for a viewer without access`);
      must(!JSON.stringify(r.json).includes("vendor-plan") && !JSON.stringify(r.json).includes("Launch plan"), `${path} leaked the review to a viewer without access`);
    }
  });
} finally {
  await stopAll();
}
done([]);
