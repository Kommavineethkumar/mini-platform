// Pictures of the Agent's look (settings `look*`) on the real host, for looking at: a new chat and a short thread in
// the default look, with the forest backdrop, and with every other choice changed, plus the Appearance panel; wide and
// narrow, light and dark. It asserts nothing about looks; it fails only when a screen cannot be reached or the page throws.
//
//   MINI_HOST_BIN=/path/to/headless/mini node apps/agent/test/e2e/look-shots.mjs
//   env: SHOTS=/tmp/mini-look-shots (where the pictures go)   SIZE=wide|narrow   CHROME=<path>
//
// Needs the built Agent (`pnpm build`). Each picture is `<look>-<step>-<wide|narrow>-<light|dark>.png`.
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { createServer as createNetServer } from "node:net";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { chromePath } from "../../../../tools/chrome-path.mjs";
import { startMockModel } from "./mock-model.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
const agentVersion = JSON.parse(readFileSync(resolve(root, "apps/agent/dist/manifest.json"), "utf8")).version;
const { chromium } = createRequire(`${root}/package.json`)("playwright-core");
const base = process.env.TMPDIR || resolve(homedir(), ".hermes/cache/scratch");
const bin = process.env.MINI_HOST_BIN || process.env.MINI_E2E_BINARY || resolve(root, "target/debug/mini");
const SHOTS = process.env.SHOTS || "/tmp/mini-look-shots";
mkdirSync(SHOTS, { recursive: true });
const SIZES = { wide: { width: 1280, height: 860 }, narrow: { width: 400, height: 820 } };
const LOOKS = {
  default: {},
  forest: { lookBackdrop: "forest" },
  custom: { lookAccent: "violet", lookWidth: "wide", lookDensity: "compact", lookMessages: "flat", lookSide: "right", lookListWidth: 300 },
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () => new Promise((r) => { const s = createNetServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => r(p)); }); });
const model = await startMockModel(0);
const problems = [];

/** A host of its own with the Agent linked and the scripted model set, and a page that frames the Agent as the shell would, in the look `?look=` names. */
async function startHost() {
  const port = await freePort();
  const host = `http://127.0.0.1:${port}`;
  const profile = mkdtempSync(`${base}/look-shots-`);
  const proc = spawn(bin, ["serve", "--dev", "--profile", profile, "--port", String(port)], { env: { ...process.env, MINI_HOME: profile, MINI_KEYSTORE: "keyfile" }, stdio: "ignore" });
  const stop = () => proc.kill("SIGTERM");
  try {
    let up = false;
    for (let i = 0; i < 100 && !up; i++) {
      try { up = !!(await fetch(`${host}/api/v1/status`)); } catch { await sleep(100); }
    }
    if (!up) throw Error(`host failed to start: ${bin}`);
    const token = (await (await fetch(`${host}/api/v1/dev/shell-token`)).json()).token;
    const api = async (method, path, body) => {
      const r = await fetch(`${host}/api/v1${path}`, { method, headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: body === undefined ? undefined : JSON.stringify(body) });
      const v = await r.json();
      if (!r.ok) throw Error(`${path} ${r.status} ${JSON.stringify(v)}`);
      return v;
    };
    await api("POST", "/dev/link", { path: `${root}/apps/agent/dist` });
    await api("POST", "/models/providers", { id: "mock", kind: "openai_compatible", baseUrl: `http://127.0.0.1:${model.port}/v1`, models: ["mock-agent-1"], default: true });
    const workspace = (await api("GET", "/contexts")).active.workspace;
    const appToken = (await api("POST", "/apps/dev.mini.agent/token", { instance: "test" })).token;
    // The host serves an app's files to its own pages only, so the stand-in for the shell is answered under the
    // host's own address (the browser session routes `/look-shots` to this page) rather than from a server of ours.
    const pageFor = (look) => {
      const init = { mini: 1, type: "init", hostUrl: host, token: appToken, app: { id: "dev.mini.agent", version: agentVersion }, view: { id: "main", instance: "test", slot: "pane" }, context: { workspace }, theme: "light", settings: LOOKS[look] ?? {} };
      return `<!doctype html><body style="margin:0"><iframe id="f" style="display:block;border:0;width:100vw;height:100vh" sandbox="allow-scripts allow-forms allow-modals" src="${host}/apps/dev.mini.agent/${agentVersion}/ui/index.html?view=main&instance=test"></iframe><script>addEventListener("message",(e)=>{const m=e.data;if(m?.mini===1&&m.type==="hello")e.source.postMessage({...${JSON.stringify(init)},re:m.id},"*")})</script>`;
    };
    return { url: host, pageFor, stop };
  } catch (e) {
    stop();
    throw e;
  }
}

/** One short-lived browser on one look at one window size. */
async function session({ url, pageFor }, look, size) {
  const browser = await chromium.launch({ executablePath: chromePath(), args: ["--no-sandbox"] });
  try {
    const page = await browser.newPage({ viewport: SIZES[size] });
    page.on("pageerror", (e) => problems.push(`${look} (${size}): page error: ${String(e)}`));
    await page.route(`${url}/look-shots`, (r) => r.fulfill({ contentType: "text/html", body: pageFor(look) }));
    await page.goto(`${url}/look-shots`);
    const f = page.frameLocator("#f");
    const frame = () => page.frames().find((x) => x.url().includes("/apps/dev.mini.agent/"));
    await f.locator("#ag-input").waitFor({ timeout: 15000 });
    await sleep(600);
    const shot = async (step) => {
      for (const theme of ["light", "dark"]) {
        await frame().evaluate((dark) => document.documentElement.classList.toggle("dark", dark), theme === "dark");
        await sleep(200);
        await page.screenshot({ path: join(SHOTS, `${look}-${step}-${size}-${theme}.png`) });
      }
      await frame().evaluate(() => document.documentElement.classList.remove("dark"));
      console.log("shot", look, step, size);
    };
    await shot("new");
    if (look === "default") {
      // Appearance is a row behind the header's More menu, under its "More…".
      await f.locator("header").getByRole("button", { name: "More", exact: true }).click();
      await f.getByRole("menuitem", { name: "More…", exact: true }).click();
      await f.getByRole("menuitem", { name: "Appearance", exact: true }).click();
      await f.locator(".ag-look-pop").waitFor({ timeout: 5000 });
      await shot("panel");
      await page.keyboard.press("Escape");
    }
    await f.locator("#ag-input").fill("Say hello in one short line.");
    await f.locator("#ag-input").press("Enter");
    await f.locator(".msg-agent").first().waitFor({ timeout: 15000 });
    await sleep(900);
    await shot("thread");
  } finally {
    await browser.close().catch(() => {});
  }
}

const hostFor = await startHost();
try {
  for (const size of process.env.SIZE ? [process.env.SIZE] : Object.keys(SIZES)) {
    for (const look of Object.keys(LOOKS)) {
      try { await session(hostFor, look, size); } catch (e) { problems.push(`${look} (${size}): ${String(e).split("\n")[0]}`); }
    }
  }
} finally {
  hostFor.stop();
  model.server.close();
}
if (problems.length) { console.log(problems.join("\n")); process.exit(1); }
console.log("pictures in", SHOTS);
