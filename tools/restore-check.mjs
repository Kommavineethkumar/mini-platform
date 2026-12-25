// Two real Minis: does a backup make a new computer feel like the old one?
//
//   node tools/restore-check.mjs [path to the mini binary]      (default: target/debug/mini)
//
// It fills the first with made-up things in the built-in apps, through the apps' own actions, backs it up, and restores the
// file on a second that was never used. Then it asks every app on both for everything it lists and compares the answers,
// undoes the restore, and compares the second with how it was. Nothing leaves this computer; both profiles are removed.
//
// An answer that is not the same twice on the first Mini (a clock, how busy the computer is) says nothing and is left out.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const bin = process.argv[2] ?? "target/debug/mini";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PASSPHRASE = "made up words for a check";

class Host {
  static async start(name) {
    const h = new Host();
    h.name = name;
    h.dir = mkdtempSync(join(tmpdir(), "mini-restore-"));
    h.profile = join(h.dir, "profile");
    h.proc = spawn(bin, ["serve", "--dev", "--profile", h.profile, "--port", String(20_000 + Math.floor(Math.random() * 20_000))], { env: { ...process.env, MINI_KEYSTORE: "keyfile" }, stdio: "ignore" });
    for (let i = 0; i < 200 && !existsSync(`${h.profile}/runtime.json`); i++) await sleep(100);
    h.rt = JSON.parse(readFileSync(`${h.profile}/runtime.json`, "utf8"));
    return h;
  }
  async call(method, path, body) {
    const r = await fetch(`http://127.0.0.1:${this.rt.port}${path}`, { method, headers: { authorization: `Bearer ${this.rt.shellToken}`, "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const text = await r.text();
    try { return { status: r.status, body: JSON.parse(text) }; } catch { return { status: r.status, body: text }; }
  }
  async need(method, path, body) {
    const r = await this.call(method, path, body);
    if (r.status >= 300) throw new Error(`${this.name}: ${method} ${path} answered ${r.status}: ${JSON.stringify(r.body).slice(0, 400)}`);
    return r.body;
  }
  async act(action, input = {}) {
    const r = await this.call("POST", "/api/v1/actions/invoke", { action, input });
    const b = r.body;
    return r.status < 300 && b.status !== "denied" && b.status !== "pending" ? { ok: true, output: b.output ?? b } : { ok: false, why: b?.error?.message ?? b?.status ?? r.status };
  }
  async install(id) {
    const r = await this.need("POST", "/api/v1/apps/install", { source: { kind: "catalog", from: "local", packageId: id }, scope: { kind: "user" } });
    if (r.status !== "review") return;
    const grants = (r.review.capabilities ?? []).map((c) => c.id ?? c.capability).filter(Boolean);
    await this.need("POST", "/api/v1/apps/install/confirm", { reviewId: r.review.id ?? r.review.reviewId, grants });
  }
  /** kB of memory the process has at its most (Linux). */
  peak() { try { return Number(/VmHWM:\s+(\d+)/.exec(readFileSync(`/proc/${this.proc.pid}/status`, "utf8"))?.[1] ?? 0); } catch { return 0; } }
  stop() { this.proc.kill(); rmSync(this.dir, { recursive: true, force: true }); }
}

const day = (n) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const PNG = Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), Buffer.alloc(2000, 7)]).toString("base64");
/** Made-up things, one app after the other. */
const FILL = [
  ["notes.create.v1", { text: "# Kitchen refit\n\nPaint is **sage green**.\n- [ ] Measure the shelf\n- [x] Ask Ravi about the tiles" }],
  ["notes.create.v1", { text: "Grandma's lentil soup: slow and with lemon", pinned: true }],
  ["bills.add.v1", { name: "Rent", amount: "12000", howOften: "1 month", next: day(6) }],
  ["bills.add.v1", { name: "Music", amount: 119, howOften: "1 month", next: day(12), freeTrial: true }],
  ["habits.add.v1", { name: "Read", every: "day" }],
  ["habits.add.v1", { name: "Water", amount: 8, unit: "glasses" }],
  ["chores.add.v1", { name: "Water the plants", rhythm: "3 days" }],
  ["cookbook.dish.add.v1", { name: "Dal", serves: 4, ingredients: ["200 g lentils", "1 lemon"], steps: ["Boil the lentils.", "Add the lemon."] }],
  ["cookbook.shopping.add.v1", { text: "Lemons" }],
  ["flashcards.cards.add.v1", { deck: "Spanish", cards: [{ front: "gato", back: "cat" }, { front: "perro", back: "dog" }] }],
  ["belongings.add.v1", { name: "Sewing machine", place: "Hall cupboard", price: 8000 }],
  ["keepintouch.person.add.v1", { name: "Asha Example", circles: ["Family"], every: "month" }],
  ["people.add.v1", { name: "Ravi Example" }],
  ["trips.add.v1", { name: "Hampi", from: day(20), to: day(23) }],
  ["trips.todo.add.v1", { text: "Book the bus" }],
  ["sharedcosts.group.add.v1", { name: "Weekend in Goa", people: ["Asha", "Ravi"] }],
  ["sharedcosts.cost.add.v1", { what: "Dinner", amount: 900 }],
  ["spending.add.v1", { amount: 250, what: "Coffee and cake", category: "Food" }],
  ["spending.limit.set.v1", { limit: 20000 }],
  ["capital.backlog.add.v1", { title: "Write the outline", category: "Artifact Creation", energy: "High", minutes: 60 }],
  ["teamboard.task.create.v1", { title: "Paint the shelf" }],
  ["platform.reminder.set.v1", { id: "stretch", text: "Stretch", daily: "15:00", tzOffsetMinutes: 0 }],
  ["platform.clock.add.v1", { city: "Tokyo" }],
  ["articles.words.add.v1", { kind: "watched", text: "gardening" }],
  ["agent.bot.create.v1", { title: "Weekly tidy", role: "Tidies notes", instructions: "Suggest which notes to merge.", mode: "read" }],
  ["browser.bookmark.add.v1", { url: "https://example.com/garden", title: "Garden" }],
  ["recipes.save.v1", { recipe: { title: "Friday list", actions: ["notes.list.v1"], steps: [{ label: "Notes", action: "notes.list.v1", input: {} }] } }],
  ["creative.idea.add.v1", { text: "A lamp from a jam jar" }],
];
const SETTINGS = { "appearance": "dark", "appearance.accent": "violet", "appearance.density": "compact", "sidebar.layout": "one", "palette.quicklinks": [{ title: "Dictionary", url: "https://example.com/?q={query}" }] };
/** How busy the computer is. */
const NOT_ASKED = new Set(["dev.mini.sysmon"]);
/** What is in the workspace's folder: the person's own files, which are not in a backup. The picture is looked for on the disk. */
const FOLDER = new Set(["files.list.v1", "files.large.v1"]);

const manifests = async (h) => (await h.need("GET", "/api/v1/apps")).map((a) => a.manifest ?? a);
/** Everything the apps answer when asked for what they have: each action that only reads and needs no input. */
async function lists(h) {
  const out = new Map();
  for (const m of await manifests(h)) {
    if (NOT_ASKED.has(m.id)) continue;
    for (const a of m.actions ?? []) {
      if (a.sideEffect !== "none" || (a.input ?? a.inputSchema)?.required?.length || a.handler !== "worker" || FOLDER.has(a.id)) continue;
      const r = await h.act(a.id);
      out.set(a.id, r.ok ? r.output : { refused: String(r.why) });
    }
  }
  return out;
}
/** What is the same thing on both: without the time now and the time a file was written, and with one name for the workspace. */
const plain = (v, ws) => JSON.stringify(v, (k, x) => k === "now" || k === "mtime" || k === "modifiedAt" ? undefined : (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x)).replaceAll(ws.replace("local:", ""), "THIS");
const active = async (h) => (await h.need("GET", "/api/v1/contexts")).active.workspace;

const problems = [];
const say = (line) => console.log(line);
const [a, b] = [await Host.start("old"), await Host.start("new")];
try {
  const ids = (await a.need("GET", "/api/v1/catalog")).filter((e) => e.source === "local" && !/engine|theme/.test(e.packageId)).map((e) => e.packageId);
  for (const id of ids) await a.install(id);
  const [wa, wb] = [await active(a), await active(b)];
  const folder = join(a.dir, "Home things");
  mkdirSync(folder); writeFileSync(join(folder, "diary.txt"), "the person's own file");
  await a.need("PATCH", `/api/v1/local/workspaces/${encodeURIComponent(wa)}`, { folder });
  await a.need("PUT", "/api/v1/settings", SETTINGS);
  mkdirSync(join(a.profile, "skills", "triage"), { recursive: true });
  writeFileSync(join(a.profile, "skills", "triage", "SKILL.md"), "---\nname: triage\ndescription: Sort the mail\n---\n\nRead it first.\n");

  const filled = new Set(); let refused = 0;
  const put = async (action, input) => { const r = await a.act(action, input); if (r.ok) filled.add(action.split(".")[0]); else { refused++; say(`  (not filled: ${action}: ${String(r.why).slice(0, 160)})`); } return r; };
  for (const [action, input] of FILL) await put(action, input);
  const kept = await put("files.picture.keep.v1", { name: "Shelf (front).png", mediaType: "image/png", data: PNG });
  if (kept.ok) await put("notes.create.v1", { text: `# Shelf\n\n![Shelf](${kept.output.path.replaceAll(" ", "%20").replaceAll("(", "%28").replaceAll(")", "%29")})` });
  say(`Filled ${filled.size} apps with ${FILL.length + 2 - refused} things.`);

  // Installed before the restore too, as somebody would who looked at Mini first, so that the answers can be compared after the undo.
  for (const id of ids) await b.install(id);
  const [first, second] = [await lists(a), await lists(a)];
  const steady = [...first.keys()].filter((k) => plain(first.get(k), wa) === plain(second.get(k), wa));
  const before = await lists(b);

  const made = await a.need("POST", "/api/v1/data/backup", { passphrase: PASSPHRASE });
  say(`The backup: ${made.bytes} bytes, ${JSON.stringify(made.counts)}`);
  const seen = await b.need("POST", "/api/v1/data/restore/preview", { file: made.file, passphrase: PASSPHRASE, into: "auto" });
  if (seen.place?.into !== "here") problems.push(`the new Mini was not taken for new: ${JSON.stringify(seen.place)}`);
  const { restored } = await b.need("POST", "/api/v1/data/restore", { file: made.file, passphrase: PASSPHRASE, into: "auto" });
  say(`Restored: ${JSON.stringify({ kv: restored.kv?.added, settings: restored.settings, pictures: restored.pictures, skills: restored.skills, into: restored.into?.name })}`);
  await sleep(1500);

  const after = await lists(b);
  let same = 0;
  const apps = new Set();
  for (const k of steady) {
    const [x, y] = [plain(first.get(k), wa), plain(after.get(k), wb)];
    if (x === y) { same++; if (x !== plain(before.get(k), wb)) apps.add(k.split(".")[0]); continue; }
    let i = 0; while (x[i] === y[i]) i++;
    problems.push(`${k} differs after the restore:\n    old …${x.slice(Math.max(0, i - 60), i + 100)}\n    new …${y.slice(Math.max(0, i - 60), i + 100)}`);
  }
  say(`${same} of ${steady.length} lists are the same on both, and show what came back in: ${[...apps].sort().join(", ")}.`);
  const settings = await b.need("GET", "/api/v1/settings");
  for (const [k, v] of Object.entries(SETTINGS)) if (JSON.stringify(settings[k]) !== JSON.stringify(v)) problems.push(`the setting ${k} is ${JSON.stringify(settings[k])}`);
  const tree = await b.need("GET", "/api/v1/contexts");
  if (tree.local.length !== 1) problems.push(`there are ${tree.local.length} workspaces`);
  if (kept.ok && !existsSync(join(tree.local[0].folder ?? "/none", kept.output.path))) problems.push("the picture did not come back");

  const { undone } = await b.need("POST", "/api/v1/data/restore/undo", {});
  say(`Undone: ${JSON.stringify(undone)}`);
  if (undone.changed) say(`  (${undone.changed} rows changed since the restore and stayed)`);
  const again = await lists(b);
  for (const k of steady) if (plain(before.get(k), wb) !== plain(again.get(k), wb)) {
    const [x, y] = [plain(before.get(k), wb), plain(again.get(k), wb)]; let i = 0; while (x[i] === y[i]) i++;
    problems.push(`${k} is not as before after the undo:\n    before …${x.slice(Math.max(0, i - 60), i + 100)}\n    now    …${y.slice(Math.max(0, i - 60), i + 100)}`);
  }
  if ((await b.need("GET", "/api/v1/settings"))["appearance.accent"] !== undefined) problems.push("the settings are not as before after the undo");
} finally { a.stop(); b.stop(); }

for (const p of problems) say(`PROBLEM ${p}`);
say(problems.length ? `${problems.length} problems.` : "No problems.");
process.exit(problems.length ? 1 : 0);
