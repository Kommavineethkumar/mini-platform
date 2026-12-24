#!/usr/bin/env node
// The agent's search over every app (core/search-apps.ts) on a real host with the real apps: things are put into the apps through
// their own actions (Schedule adds an event only in its open view, so it is asked here and has none), a chat is asked for them in plain words, and the scripted local model only says which words to search. What is
// checked is what the model was sent back, so it proves the apps' real answers are read right. No network beyond loopback.
//   pnpm build && cargo build -p mini --no-default-features && node apps/agent/test/e2e/search-apps.e2e.mjs
import { createServer } from "node:http";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { bootHost, root } from "./host-tools-lib.mjs";

const log = (...a) => console.log("[search-apps]", ...a);
const day = (n) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const APPS = ["agent", "platform", "notes", "files", "teamboard", "schedule", "browser", "bills", "spending", "sharedcosts", "trips", "belongings", "keepintouch", "cookbook", "flashcards", "chores", "habits", "moldable", "capital", "recipes", "builder", "people", "reader", "canvas", "vault"];

const PUT = [
  ["notes.create.v1", { text: "Roof\nTwo estimates so far. Harlan says 8,400 with new gutters." }],
  ["notes.create.v1", { text: "Cabin wifi\nThe name is pinecone, the password is on the router." }],
  ["files.write.v1", { path: "Home/roof-quote-harlan.txt", content: "Quote for the roof\nTotal 8,400", createDirs: true }],
  ["teamboard.task.create.v1", { title: "Call the roofer back", notes: "Ask about gutters" }],
  ["browser.bookmark.add.v1", { url: "https://tiles.example/azulejo", title: "Azulejo tile museum" }],
  ["bills.add.v1", { name: "Car insurance", amount: 310, howOften: "every year", next: day(30), kind: "Insurance" }],
  ["spending.add.v1", { text: "45 lamp oil" }],
  ["trips.add.v1", { name: "Lisbon", from: day(40), to: day(45), places: "Lisbon, Sintra" }],
  ["trips.plan.add.v1", { trip: "Lisbon", text: "Tram 28 to Graca", day: day(41), time: "10:00" }],
  ["belongings.add.v1", { name: "Cordless drill", place: "Garage" }],
  ["keepintouch.person.add.v1", { name: "Omar Haddad", how: "Neighbour", note: "He is moving in June" }],
  ["cookbook.dish.add.v1", { name: "Lentil soup", ingredients: ["200 g red lentils", "1 lemon"], steps: ["Boil"] }],
  ["flashcards.cards.add.v1", { deck: "Birds", front: "Which bird is a goldfinch?", back: "Red face, yellow wing" }],
  ["chores.add.v1", { name: "Clean the filters", rhythm: "every month", place: "Kitchen" }],
  ["habits.add.v1", { name: "Stretch", every: "day" }],
  ["capital.backlog.add.v1", { title: "Write the grant letter", category: "Learning", energy: "High", minutes: 60 }],
  ["platform.reminder.set.v1", { text: "Water the ferns", at: `${day(2)}T09:00Z` }],
];
/** Real documents, put into the workspace's folder: a PDF form, a long PDF, a Word file, a locked PDF and one that is damaged. */
const documents = (dir) => {
  mkdirSync(join(dir, "Papers"), { recursive: true });
  for (const [from, to] of [["form-tenancy.pdf", "scan 0412.pdf"], ["long-fixture.pdf", "book.pdf"], ["form-lease-aes256.pdf", "locked.pdf"]]) copyFileSync(join(root, "apps/reader/test/fixtures", from), join(dir, "Papers", to));
  writeFileSync(join(dir, "Papers/broken.pdf"), "%PDF-1.5\nnothing more");
  execFileSync("python3", ["-c", `import sys, zipfile
z = zipfile.ZipFile(sys.argv[1], "w", zipfile.ZIP_DEFLATED)
z.writestr("[Content_Types].xml", "<Types/>")
z.writestr("word/document.xml", '<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>The marmalade competition is judged in Penrith, and entries close on 3 February.</w:t></w:r></w:p></w:body></w:document>')
z.close()`, join(dir, "Papers/letter 7.docx")]);
};
/** What a person asks, and what has to be among the first three. */
const ASK = [
  ["Where is the quote for the roof?", "[Files] roof-quote-harlan.txt"], ["what did Harlan say about gutters", "[Notes] Roof"], ["which roofer do I have to call", "[Board] Call the roofer back"],
  ["that museum with the tiles", "[Bookmarks] Azulejo tile museum"], ["when does the car insurance renew", "[Bills] Car insurance"],
  ["what did I pay for lamp oil", "[Spending] lamp oil"], ["which tram were we taking to Graca", "[Trips] Tram 28 to Graca"], ["where is my drill", "[Belongings] Cordless drill"],
  ["who is moving in June", "[Keep in touch] Omar Haddad"], ["the soup with lentils", "[Cookbook] Lentil soup"], ["the card about goldfinches", "[Flashcards] Which bird is a goldfinch?"],
  ["filters in the kitchen", "[Chores] Clean the filters"], ["the grant letter", "[Capital] Write the grant letter"], ["ferns", "[Reminders] Water the ferns"], ["cabin wifi password", "[Notes] Cabin wifi"],
  ["what is the lettings firm on Quay Street", "[Documents in Files] scan 0412.pdf"], ["when do entries for the marmalade competition close", "[Documents in Files] letter 7.docx"],
];

/** Searches for the person's own words, then ends. Keeps what each request held. */
const seen = [];
const server = createServer(async (req, res) => {
  if (req.method === "GET") { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ data: [{ id: "scripted" }] })); return; }
  let raw = "";
  for await (const c of req) raw += c;
  const body = JSON.parse(raw), messages = body.messages ?? [];
  const said = (m) => (typeof m?.content === "string" ? m.content : (m?.content ?? []).map((c) => c.text ?? "").join(""));
  const answered = messages.filter((m) => m.role === "tool").at(-1);
  const offered = (body.tools ?? []).some((t) => t.function?.name === "search_apps");
  const question = ASK.map(([q]) => q).find((q) => messages.some((m) => m.role === "user" && said(m).includes(q)));
  if (answered) seen.push({ question, text: said(answered), tools: (body.tools ?? []).map((t) => t.function?.name) });
  res.writeHead(200, { "content-type": "text/event-stream" });
  const send = (o) => res.write(`data: ${JSON.stringify({ id: "x", object: "chat.completion.chunk", model: body.model, ...o })}\n\n`);
  if (!answered && offered && question) send({ choices: [{ index: 0, delta: { role: "assistant", tool_calls: [{ index: 0, id: `c${seen.length}`, type: "function", function: { name: "search_apps", arguments: JSON.stringify({ question }) } }] } }] });
  else send({ choices: [{ index: 0, delta: { role: "assistant", content: answered ? "Found it." : offered ? "Nothing to do." : "search_apps was not offered." } }] });
  send({ choices: [{ index: 0, delta: {}, finish_reason: !answered && offered && question ? "tool_calls" : "stop" }], usage: { prompt_tokens: 10, completion_tokens: 5 } });
  res.end("data: [DONE]\n\n");
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));

let h, failed = 0;
const check = (ok, what) => { if (!ok) failed++; log(ok ? "ok  " : "FAIL", what); };
try {
  h = await bootHost({ name: "search-apps", apps: APPS, log });
  log("installed", h.installed.length, "of", APPS.length);
  await h.api("POST", "/models/providers", { id: "scripted", kind: "openai_compatible", baseUrl: `http://127.0.0.1:${server.address().port}/v1`, models: ["scripted"], default: true });
  const ws = await h.api("POST", "/local/workspaces", { name: "Search", seedStarter: true });
  const context = { workspace: ws.id };
  await h.call("PUT", "/contexts/active", context);
  const invoke = async (action, input) => {
    let r = await h.call("POST", "/actions/invoke", { action, input, context, waitMs: 30_000 });
    if (r.body?.status === "pending") r = { ok: false, status: 202, body: r.body };
    return r;
  };
  for (const [action, input] of PUT) {
    const r = await invoke(action, input);
    if (!r.ok || r.body?.status !== "ok") log("could not put", action, r.status, JSON.stringify(r.body).slice(0, 200));
  }
  const put = readdirSync(h.profile, { recursive: true }).find((f) => f.endsWith(join("Home", "roof-quote-harlan.txt")));
  documents(join(h.profile, put, "../.."));
  const times = [];
  for (const [question, want] of ASK) {
    const from = seen.length, began = Date.now();
    const r = await invoke("agent.ask.v1", { prompt: question, mode: "read" });
    times.push(Date.now() - began);
    const got = seen[from];
    const top = (got?.text ?? "").split("\n").filter((l) => /^\d+\. /.test(l)).slice(0, 3);
    check(top.some((l) => l.includes(want)), `${question} -> ${want}${top.some((l) => l.includes(want)) ? "" : `\n      got ${got ? got.text.slice(0, 900) : JSON.stringify(r.body).slice(0, 300)}`}`);
  }
  const words = seen[0]?.text ?? "";
  if (process.env.SHOW) log(`\n${words}`);
  check(!/Did not answer/.test(words), `every app answered${/Did not answer:.*/.exec(words)?.[0] ? `: ${/Did not answer:.*/.exec(words)[0]}` : ""}`);
  check(/Not looked through:.*People.*Vault/s.test(words), "says what it does not reach");
  const missed = /documents in Files: [^\n]*?\)(?=;)/.exec(words)?.[0] ?? "";
  check(/locked\.pdf \(/.test(missed) && /broken\.pdf \(/.test(missed), `names the documents that were not read: ${missed}`);
  check(seen[0]?.tools.some((t) => /^files__read/.test(t)), "brings the tool that reads the first result");
  const pending = await h.call("GET", "/requests?status=pending");
  const waiting = Array.isArray(pending.body) ? pending.body : pending.body?.requests ?? [];
  check(waiting.length === 0, `leaves no question on the person's screen (${waiting.length})`);
  log("a whole turn took", Math.round(times.sort((a, b) => a - b)[Math.floor(times.length / 2)]), "ms (median)");
} finally {
  await h?.stop();
  if (h && !process.env.KEEP) rmSync(h.profile, { recursive: true, force: true });
  server.close();
}
log(failed ? `${failed} FAILED` : "PASS");
process.exitCode = failed ? 1 : 0;
