// Layer-count experiment: does asking the model for more design layers before
// the build give a better app?
//
//   node tools/builder-eval/layers.mjs [--ids d1,a1] [--counts 0,4,8,max] [--out tmp/builder-eval/layers-1]
//
// Every condition uses the same build prompt and the same bare envelope (one
// HTML file, no Mini kit, no sanitizer); only the layer block differs. This
// isolates the layer count from the Builder's other limits. Resumable: an app
// whose app.html exists is skipped.
import { parseArgs } from "node:util";
import { mkdirSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "../..");
const { values: argv } = parseArgs({
  options: {
    ids: { type: "string", default: "d1,a1" },
    counts: { type: "string", default: "0,4,8,max" },
    out: { type: "string", default: join(ROOT, "tmp/builder-eval/layers-1") },
    model: { type: "string", default: process.env.BUILDER_EVAL_MODEL || "qwen4:35b-a3b" },
    "build-tokens": { type: "string", default: "16000" },
    "base-url": { type: "string", default: process.env.BUILDER_EVAL_OLLAMA_URL || "http://stellar:11434" },
  },
});
const OUT = resolve(argv.out);
const BUILD_TOKENS = Number(argv["build-tokens"]) || 16000;
const BASE = argv["base-url"].replace(/\/+$/, "");
const prompts = Object.values(JSON.parse(readFileSync(join(HERE, "prompts.json"), "utf8"))).flat();
const chosen = argv.ids.split(",").map((id) => prompts.find((p) => p.id === id.trim()));
if (chosen.includes(undefined)) throw new Error("unknown prompt id in --ids");
const counts = argv.counts.split(",").map((c) => c.trim());

async function chat(messages, numPredict, logFile) {
  const started = Date.now();
  const body = { model: argv.model, messages, stream: true, think: false, options: { temperature: 0.4, num_predict: numPredict } };
  const res = await fetch(`${BASE}/api/chat`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  if (!res.ok) throw new Error(`ollama ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const dec = new TextDecoder();
  let buf = "", text = "", last = {};
  for await (const chunk of res.body) {
    buf += dec.decode(chunk, { stream: true });
    for (let i = buf.indexOf("\n"); i >= 0; i = buf.indexOf("\n")) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line) continue;
      const v = JSON.parse(line);
      if (v.error) throw new Error(`ollama: ${v.error}`);
      text += v.message?.content ?? "";
      if (v.done) last = v;
    }
  }
  const log = { seconds: (Date.now() - started) / 1000, done_reason: last.done_reason, eval_count: last.eval_count, prompt_eval_count: last.prompt_eval_count, messages, text };
  writeFileSync(logFile, JSON.stringify(log, null, 2));
  return log;
}

const PLAN_SYSTEM = `You plan how a small web app will be designed and built, as a stack of LAYERS ordered from lowest to highest.
A layer is one kind of decision, settled once so the builder never has to guess. Low layers are things like type and colour; middle layers are things like surfaces, components and layout; high layers are things like content, data, functionality and polish. Add layers that this particular app needs (for example charts, game feel, gestures, empty states, keyboard use).
Every layer must decide something no other layer decides.
Reply with only a JSON array: [{"name": "...", "decides": "one sentence"}], lowest layer first.`;

function countRule(c) {
  if (c === "max") return "Write as many distinct layers as you can that genuinely improve this app. Aim for at least 12; more is better as long as each one decides something new.";
  return `Write exactly ${c} layers.`;
}

const LAYER_SYSTEM = `You write ONE layer of an app's design-and-build specification. Lower layers are already settled; build on them and never contradict them.
Give concrete decisions with exact values (sizes in px, hex colours for light and dark, names, counts, sample data, behaviours), as short bullet points. No code, no explanation, no restating lower layers. At most 220 words.`;

const BUILD_SYSTEM = `You build one complete, working web app as a single HTML file with inline CSS and JavaScript.
Rules: no external resources of any kind (no CDN, no web fonts, no remote images). Support light and dark with prefers-color-scheme. Save the person's data in localStorage and start with realistic sample data. Every control must work.
Make it look and feel like a polished, modern product.
Reply with only the HTML file, starting with <!doctype html>.`;

function parseLayers(text) {
  const a = text.indexOf("["), b = text.lastIndexOf("]");
  const arr = JSON.parse(text.slice(a, b + 1));
  return arr.filter((l) => l && l.name).map((l) => ({ name: String(l.name), decides: String(l.decides ?? "") }));
}

function extractHtml(text) {
  const t = text.replace(/```[a-z]*\n?/gi, "");
  const start = t.search(/<!doctype html|<html/i);
  if (start < 0) return t;
  const end = t.toLowerCase().lastIndexOf("</html>");
  return end > start ? t.slice(start, end + 7) : t.slice(start);
}

const { chromium } = await import(pathToFileURL(join(ROOT, "node_modules/playwright-core/index.mjs")).href);
const { chromePath } = await import(pathToFileURL(join(ROOT, "tools/chrome-path.mjs")).href);

// One browser per app: a browser left idle through a long model call can be closed under us.
async function render(file, dir) {
  const browser = await chromium.launch({ executablePath: chromePath() });
  try {
    return await renderIn(browser, file, dir);
  } finally {
    await browser.close().catch(() => {});
  }
}

async function renderIn(browser, file, dir) {
  const out = {};
  for (const theme of ["light", "dark"]) {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: theme });
    const page = await ctx.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(String(e.message).slice(0, 200)));
    page.on("dialog", (d) => d.dismiss().catch(() => {}));
    // A real file URL: a page set from a string has no origin, so localStorage is denied.
    await page.goto(pathToFileURL(file).href, { waitUntil: "load" });
    await page.waitForTimeout(800);
    await page.screenshot({ path: join(dir, `${theme}.png`) });
    const r = { errors };
    if (theme === "light") {
      await page.screenshot({ path: join(dir, "light-full.png"), fullPage: true });
      const buttons = await page.locator("button:visible").all();
      r.buttons = buttons.length;
      let changed = 0, tried = 0;
      for (const b of buttons.slice(0, 12)) {
        const before = await page.evaluate(() => document.body.innerHTML.length + ":" + document.body.innerText);
        try { await b.click({ timeout: 1500 }); } catch { continue; }
        tried++;
        await page.waitForTimeout(250);
        const after = await page.evaluate(() => document.body.innerHTML.length + ":" + document.body.innerText);
        if (after !== before) changed++;
      }
      r.clicksTried = tried;
      r.clicksChanged = changed;
      r.errorsAfterClicks = errors.length;
      await page.screenshot({ path: join(dir, "light-after-clicks.png") });
    }
    out[theme] = r;
    await ctx.close();
  }
  return out;
}

const results = [];
for (const p of chosen) {
  for (const c of counts) {
    const key = `${p.id}-L${c}`;
    const dir = join(OUT, key);
    mkdirSync(dir, { recursive: true });
    const recFile = join(dir, "record.json");
    const old = existsSync(recFile) ? JSON.parse(readFileSync(recFile, "utf8")) : {};
    const rec = { key, id: p.id, ask: p.ask, condition: c, layers: old.layers ?? [], layerSeconds: old.layerSeconds ?? 0, layerTokens: old.layerTokens ?? 0 };
    try {
      // Each stage is saved and reused, so a rerun only repeats what is missing.
      let spec = "";
      const specFile = join(dir, "spec.md");
      if (c !== "0" && existsSync(specFile)) spec = readFileSync(specFile, "utf8");
      else if (c !== "0") {
        rec.layers = []; rec.layerSeconds = 0; rec.layerTokens = 0;
        console.error(`[layers] ${key}: planning layers`);
        const plan = await chat([{ role: "system", content: PLAN_SYSTEM }, { role: "user", content: `App: ${p.ask}\n\n${countRule(c)}` }], 2500, join(dir, "plan.json"));
        rec.layerSeconds += plan.seconds; rec.layerTokens += plan.eval_count ?? 0;
        const layers = parseLayers(plan.text);
        for (const [i, l] of layers.entries()) {
          console.error(`[layers] ${key}: layer ${i + 1}/${layers.length} ${l.name}`);
          const user = `App: ${p.ask}\n\n${spec ? `Settled lower layers:\n${spec}\n\n` : ""}Write layer ${i + 1} of ${layers.length}: ${l.name}\nIt decides: ${l.decides}`;
          const out = await chat([{ role: "system", content: LAYER_SYSTEM }, { role: "user", content: user }], 700, join(dir, `layer-${String(i + 1).padStart(2, "0")}.json`));
          rec.layerSeconds += out.seconds; rec.layerTokens += out.eval_count ?? 0;
          spec += `## Layer ${i + 1}: ${l.name}\n${out.text.trim()}\n\n`;
          rec.layers.push(l.name);
        }
        writeFileSync(specFile, spec);
      }
      const buildFile = join(dir, "build.json");
      let build = existsSync(buildFile) ? JSON.parse(readFileSync(buildFile, "utf8")) : null;
      // A build cut off by a smaller cap than the one asked for now is built again.
      if (!build || (build.done_reason === "length" && (build.eval_count ?? 0) < BUILD_TOKENS)) {
        console.error(`[layers] ${key}: building`);
        const user = spec ? `App: ${p.ask}\n\nFollow this layered specification exactly; every layer is binding.\n\n${spec}` : `App: ${p.ask}`;
        build = await chat([{ role: "system", content: BUILD_SYSTEM }, { role: "user", content: user }], BUILD_TOKENS, buildFile);
      }
      const html = extractHtml(build.text);
      writeFileSync(join(dir, "app.html"), html);
      Object.assign(rec, {
        buildSeconds: build.seconds, buildTokens: build.eval_count, buildPromptTokens: build.prompt_eval_count,
        truncated: build.done_reason === "length" || !/<\/html>/i.test(html), htmlBytes: Buffer.byteLength(html),
      });
      rec.render = await render(join(dir, "app.html"), dir);
    } catch (e) {
      rec.error = String(e?.message ?? e).slice(0, 400);
    }
    writeFileSync(recFile, JSON.stringify(rec, null, 2));
    results.push(rec);
    writeFileSync(join(OUT, "results.json"), JSON.stringify(results, null, 2));
    console.error(`[layers] ${key}: done ${JSON.stringify({ layers: rec.layers.length, bytes: rec.htmlBytes, truncated: rec.truncated, error: rec.error })}`);
  }
}
writeFileSync(join(OUT, "results.json"), JSON.stringify(results, null, 2));
console.log(results.map((r) => `${r.key}\tlayers=${r.layers.length}\tbytes=${r.htmlBytes}\ttrunc=${r.truncated}\terrs=${r.render?.light?.errors?.length}\tclicks=${r.render?.light?.clicksChanged}/${r.render?.light?.clicksTried}\tlayerS=${Math.round(r.layerSeconds)}\tbuildS=${Math.round(r.buildSeconds ?? 0)}${r.error ? `\tERROR ${r.error}` : ""}`).join("\n"));
