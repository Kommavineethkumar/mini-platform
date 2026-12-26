// The icon, the cover and the gallery of cards in a real browser: the app's own worker on a store in memory, and pictures that are
// drawn here. Run from the app directory: CHROME_PATH=… node ../editor/test/run-browser.mjs test/look.browser.cjs
// SHOTS=<folder> keeps a picture of each step.
const { chromium } = require("playwright-core");
const assert = require("node:assert/strict");
const { mkdirSync } = require("node:fs");

const MOCK = (sdk) => `
export * from ${JSON.stringify(sdk + "?real")};
import worker from "/src/worker.ts";
import { fakeCtx } from "/test/fake-ctx.ts";
const seed = JSON.parse(sessionStorage.getItem("seed") ?? "{}");
const fake = fakeCtx();
const DAY = 86400000, now = Date.now();
for (const n of seed.notes ?? []) fake.store.set("note:" + n.id, { pinned: false, createdAt: now - n.ago * DAY, updatedAt: now - n.ago * DAY, ...n, ago: undefined });
for (let i = 0; i < (seed.many ?? 0); i++) { const at = now - i * DAY / 8, id = "n_m" + String(100000 - i); fake.store.set("note:" + id, { id, pinned: false, createdAt: at, updatedAt: at, text: "Note number " + i + "\\n" + "Some words about this and that. ".repeat(1 + i % 5) + "\\n- [ ] One thing\\n#tag" + (i % 40), ...(i % 4 === 0 ? { look: { icon: ["🌱","📚","🍋"][i % 3], cover: ["gradient:dawn","pattern:waves","color:blue"][i % 3] } } : {}) }); }
fake.store.set("cards:view", seed.view ?? { on: false });
const heard = new Map(), on = (name, cb) => { const s = heard.get(name) ?? new Set(); s.add(cb); heard.set(name, s); return () => s.delete(cb); };
window.fake = fake; window.reads = 0;
const picture = async (path) => {
  window.reads++;
  const c = document.createElement("canvas"); c.width = 1400; c.height = 1050; const g = c.getContext("2d");
  const hue = [...path].reduce((n, x) => n + x.charCodeAt(0), 0) % 360, sky = g.createLinearGradient(0, 0, 0, 1050);
  sky.addColorStop(0, "hsl(" + hue + " 70% 78%)"); sky.addColorStop(.6, "hsl(" + (hue + 40) + " 75% 86%)"); sky.addColorStop(1, "hsl(" + (hue + 60) + " 50% 60%)");
  g.fillStyle = sky; g.fillRect(0, 0, 1400, 1050); g.fillStyle = "hsl(" + (hue + 50) + " 90% 92%)"; g.beginPath(); g.arc(980, 330, 90, 0, 7); g.fill();
  for (let k = 0; k < 4; k++) { g.fillStyle = "hsl(" + (hue + 150 + k * 8) + " " + (22 + k * 6) + "% " + (62 - k * 12) + "%)"; g.beginPath(); g.moveTo(0, 1050); for (let x = 0; x <= 1400; x += 20) g.lineTo(x, 560 + k * 110 + Math.sin(x / (150 + k * 40) + k * 2) * (70 - k * 10)); g.lineTo(1400, 1050); g.fill(); }
  return c.toDataURL("image/jpeg", .9).split(",")[1];
};
const cap = async (id, op, input) => {
  if (id === "actions.invoke" && input?.action === "files.picture.read.v1") return { status: "ok", output: { data: await picture(input.input.path), mediaType: "image/jpeg" } };
  throw Object.assign(new Error("not here"), { code: "not_found" });
};
export const mini = {
  context: { workspace: "local:ws_1", account: "acc_1" }, settings: seed.settings ?? {}, view: { slot: "pane", params: {} }, ready: async () => {}, on, handle: () => () => {}, cap,
  typed: () => ({ call: async (name, input) => { const r = await worker[name](input ?? {}, fake.ctx); if (/update|create|delete|restore/.test(name)) for (const cb of heard.get("storage.changed") ?? []) cb({ key: "note:" + (input?.id ?? r?.id), workspace: "local:ws_1" }); return r; } }),
  kv: { get: async (k) => fake.store.get(k) ?? null, set: async (k, v) => { fake.store.set(k, structuredClone(v)); }, delete: async (k) => { fake.store.delete(k); }, list: async (p) => [...fake.store.keys()].filter((k) => k.startsWith(p)).sort(), getMany: async (ks) => Object.fromEntries(ks.map((k) => [k, fake.store.get(k)])) },
  ui: { setTitle() {}, toast() {}, toastError(e) { console.log("toastError " + e); }, openView() {} }, sidebar: { on: () => () => {} }, updateSettings: async (s) => { Object.assign(mini.settings, s); for (const cb of heard.get("settings") ?? []) cb({ ...mini.settings }); },
  links: { of: async () => [] }, call: async () => { throw Object.assign(new Error("not here"), { code: "not_found" }); },
};
`;

const P = (name) => `![](Pictures/${encodeURIComponent(name)}.png)`;
const NOTES = [
  { id: "n_1", ago: 0, text: `# Lisbon in May\n\nTram 28 early, before the heat.\n\n${P("Alfama")}\n\n- [x] Flights\n- [ ] Flat near Graça\n- [ ] Pastéis list\n\n#trip #family`, look: { icon: "🌞", cover: "Pictures/Alfama.png", at: 60 } },
  { id: "n_2", ago: 0.1, text: "# Kitchen refit\n\nQuotes are in. Worktop first, then the floor.\n\n| What | Cost |\n| --- | --- |\n| Worktop | 1,200 |\n| Floor | 860 |\n\n#home", look: { icon: "🍳", cover: "pattern:grid" }, pinned: true },
  { id: "n_3", ago: 0.3, text: "# Reading list\n\n1. The Overstory\n2. Piranesi\n3. A Month in the Country\n\n#books", look: { icon: "📚", cover: "gradient:dusk" } },
  { id: "n_4", ago: 1.2, text: "# Standup\n\n- Shipped the picker\n- [ ] Look at the list again\n\n#work", look: { cover: "color:teal" } },
  { id: "n_5", ago: 2.4, text: "Buy oat milk and stamps" },
  { id: "n_6", ago: 3, text: "# Garden\n\nSow peas in March. Move the fig out of the wind.\n\n#home #garden", look: { icon: "🌱", cover: "pattern:leaves" } },
  { id: "n_7", ago: 9, text: `# Saturday walk\n\n${P("Ridge")}\n\nUp by the reservoir, down through the wood.\n\n#trip` },
  { id: "n_8", ago: 14, text: "# Interview questions\n\nWhat did you change your mind about this year?\n\n> Listen more than you talk.\n\n#work", look: { icon: "💬" } },
  { id: "n_9", ago: 33, text: "# Birthday for Noor\n\n- [ ] Cake\n- [ ] Lanterns\n- [ ] Playlist\n\n#family", look: { icon: "🎂", cover: "pattern:confetti" } },
  { id: "n_10", ago: 41, text: "# Aurora trip, one day\n\nTromsø or Abisko. New moon weeks only.\n\n#trip", look: { icon: "🌌", cover: "gradient:aurora" } },
  { id: "n_11", ago: 47, text: "# Budget\n\nUnder what we said for the first time.\n\n```\nrent 1200\nfood 410\n```\n\n#home", kind: "clip" },
  { id: "n_12", ago: 70, text: "# Swim\n\nThree times a week, before work.", look: { icon: "🏊", cover: "pattern:waves" } },
];
const SETTINGS = { labsCards: true, labsPictures: true, labsNoteLook: true, labsPickNotes: true, sort: "recent" };

(async () => {
  const shots = process.env.SHOTS;
  if (shots) mkdirSync(shots, { recursive: true });
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true, args: ["--no-sandbox"] });
  const context = await browser.newContext({ viewport: { width: 1180, height: 800 } });
  const page = await context.newPage(), errors = [];
  page.on("pageerror", (e) => errors.push(e.stack ?? e.message));
  page.on("console", (m) => { if ((m.type() === "error" && !m.text().startsWith("[vite]")) || m.text().startsWith("toastError")) errors.push(m.text()); });
  await page.routeWebSocket("**/*", (ws) => ws.close());
  await page.route(/\/sdk\/js\/src\/index\.ts(\?(?!real).*)?$/, (r) => r.fulfill({ contentType: "text/javascript", body: MOCK(new URL(r.request().url()).pathname) }));
  const open = async (seed) => {
    await page.goto(`${process.env.TEST_BASE_URL}/icon.svg`).catch(() => {});
    await page.evaluate((s) => sessionStorage.setItem("seed", JSON.stringify(s)), { settings: SETTINGS, notes: NOTES, ...seed });
    await page.goto(`${process.env.TEST_BASE_URL}/`);
    await page.waitForSelector(".notes .item");
    await page.waitForTimeout(700);
  };
  const shot = async (name) => { if (shots) await page.screenshot({ path: `${shots}/${name}.png` }); };
  const dark = (on) => page.evaluate((d) => document.documentElement.classList.toggle("dark", d), on);
  const stored = (id) => page.evaluate((i) => window.fake.store.get(`note:${i}`), id);
  await require("./look.steps.cjs")({ context, page, open, shot, dark, stored, assert, NOTES });
  assert.deepEqual(errors, []);
  await browser.close();
  console.log("Icon, cover and gallery checks passed");
})().catch((e) => { console.error(e); process.exit(1); });
