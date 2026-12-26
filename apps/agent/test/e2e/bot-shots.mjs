// Pictures of the bot screens on the real host, for looking at: every screen a person meets a bot on, wide and
// narrow, light and dark, in the Classic look or (LOOK=liquid) Liquid Glass. It asserts nothing about looks; it fails only when a screen cannot be reached, the page
// throws, or something runs off the side of a screen. A scripted model answers, so no key is needed.
//
// It then walks the same journey with the keyboard alone (Tab to a thing, Enter to use it, Escape to leave) and
// fails when Tab never reaches a control, a dialog opens without taking the keyboard or closes without giving it
// back, or the control that has the keyboard shows neither an outline nor a shadow. With REDUCE=1 it also fails on
// anything still looping or moving across the screen.
//
//   MINI_HOST_BIN=/path/to/headless/mini node apps/agent/test/e2e/bot-shots.mjs
//   env: SHOTS=/tmp/mini-bot-shots (where the pictures go)   REDUCE=1 (ask for reduced motion)
//        SIZE=wide|narrow (one window size only)   CHROME=<path> (default: see tools/chrome-path.mjs)
//        LOOK=classic|liquid (default classic)
//
// Needs the built Agent (`pnpm build`, an earlier gate step). Each picture is `<step>-<wide|narrow>-<light|dark>.png`,
// with `-liquid` before the extension under LOOK=liquid.
//
// Liquid Glass in a browser: the desktop window draws real glass under the page and the app paints no ground of its
// own. A browser has no glass, so the framing page stands in for it: a wallpaper of strong colours under the theme's
// content floor (ui/shell glassBridge.ts TINT_FLOOR, the least tint the shell ever lets through), which is the
// hardest case the shell allows for reading text. The app itself is told the look the way the shell tells it.
//
// Why the walk is cut into short sessions: the installed Chrome this was written against (158, under Playwright
// 1.65, on a managed Mac) quits by itself about thirty seconds after launch, even on a blank page.
// tools/chrome-path.mjs says why and now picks a browser that stays up, but the sessions stay short so the walk
// also runs where the installed Chrome is the only one. Each window size gets its own host and profile, and each
// session is a fresh browser on that host, picking the journey up from what the host has stored. A window is also
// never resized once it is open: after a resize, clicks stopped reaching the framed app.
import { spawn } from "node:child_process";
import { createServer } from "node:http";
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
const chrome = chromePath();
const SHOTS = process.env.SHOTS || "/tmp/mini-bot-shots";
mkdirSync(SHOTS, { recursive: true });
const LIQUID = process.env.LOOK === "liquid";
/** What stands in for the window's glass: the theme's ground at the content floor, over the wallpaper. */
const GLASS_FLOOR = { light: "rgba(250,250,251,.74)", dark: "rgba(12,12,14,.78)" };
const WALLPAPER = "linear-gradient(125deg,#ff5e3a 0%,#ffd23f 22%,#2bd4a4 45%,#2f7df6 68%,#8a3ffc 86%,#111 100%)";
const SIZES = { wide: { width: 1280, height: 860 }, narrow: { width: 400, height: 820 } };
/** A session that runs longer than this is too close to the browser's own end to trust; it is reported. */
const SESSION_BUDGET_MS = 24_000;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () =>
  new Promise((r) => {
    const s = createNetServer();
    s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => r(p)); });
  });
const model = await startMockModel(0);
const problems = [];

/** Runs in the Agent's page: what sticks out past the right edge of the window, outermost first. */
function overflowing() {
  const W = document.documentElement.clientWidth;
  // Measured from the page's own left edge: a page that has slid sideways (a focused field pulls
  // it over) still has something past its edge, even though nothing is past the window's.
  const slid = window.scrollX;
  const out = [];
  for (const el of document.querySelectorAll("body *")) {
    const box = el.getBoundingClientRect();
    const r = { width: box.width, height: box.height, left: box.left + slid, right: box.right + slid };
    if (!r.width || !r.height || r.right <= W + 1 || r.left >= W) continue;
    const cs = getComputedStyle(el);
    if (cs.visibility === "hidden" || cs.position === "fixed" && cs.opacity === "0") continue;
    // Inside something that scrolls sideways on purpose (a table, a code block) is not a fault.
    let scrolls = false;
    for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
      const o = getComputedStyle(p).overflowX;
      if (o === "auto" || o === "scroll" || o === "hidden" || o === "clip") { scrolls = true; break; }
    }
    if (scrolls) continue;
    if (out.some((x) => x.el.contains(el))) continue;
    out.push({ el, sig: `${el.tagName.toLowerCase()}.${String(el.className).split(/\s+/).slice(0, 2).join(".")} right=${Math.round(r.right)} of ${W}` });
  }
  return out.slice(0, 5).map((x) => x.sig);
}

/** A host of its own with the Agent linked and the scripted model set, and a page that frames the Agent as the shell would. */
async function startHost() {
  const port = await freePort();
  const host = `http://127.0.0.1:${port}`;
  const profile = mkdtempSync(`${base}/bot-shots-`);
  const proc = spawn(bin, ["serve", "--dev", "--profile", profile, "--port", String(port)], { env: { ...process.env, MINI_HOME: profile, MINI_KEYSTORE: "keyfile" }, stdio: "ignore" });
  let server;
  const stop = () => { if (server) server.close(); proc.kill("SIGTERM"); };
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
    for (const app of ["agent", "recipes", "notes"]) await api("POST", "/dev/link", { path: `${root}/apps/${app}/dist` });
    await api("POST", "/models/providers", { id: "mock", kind: "openai_compatible", baseUrl: `http://127.0.0.1:${model.port}/v1`, models: ["mock-agent-1"], default: true });
    // The page below stands in for the shell: it frames the Agent's "test" instance and answers its first message with
    // what the shell would say (where the host is, the instance's token, the workspace, the theme).
    const workspace = (await api("GET", "/contexts")).active.workspace;
    const appToken = (await api("POST", "/apps/dev.mini.agent/token", { instance: "test" })).token;
    const init = { mini: 1, type: "init", hostUrl: host, token: appToken, app: { id: "dev.mini.agent", version: agentVersion }, view: { id: "main", instance: "test", slot: "pane" }, context: { workspace }, theme: "light", ...(LIQUID ? { material: "liquid" } : {}), settings: {} };
    server = createServer((_req, res) => {
      res.writeHead(200, { "content-type": "text/html" });
      const glass = LIQUID ? `<div style="position:fixed;inset:0;background:${WALLPAPER}"></div><div id="floor" style="position:fixed;inset:0;background:${GLASS_FLOOR.light}"></div>` : "";
      res.end(`<!doctype html><body style="margin:0">${glass}<iframe id="f" style="position:relative;display:block;border:0;width:100vw;height:100vh" sandbox="allow-scripts allow-forms allow-modals" src="${host}/apps/dev.mini.agent/${agentVersion}/ui/index.html?view=main&instance=test"></iframe><script>addEventListener("message",(e)=>{const m=e.data;if(m?.mini===1&&m.type==="hello")e.source.postMessage({...${JSON.stringify(init)},re:m.id},"*")})</script>`);
    });
    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    return { url: `http://127.0.0.1:${server.address().port}`, stop };
  } catch (e) {
    stop();
    throw e;
  }
}

/** Runs in the Agent's page: what is still looping, or sliding and growing, when the person asked for less motion. */
function moving() {
  const out = [];
  for (const a of document.getAnimations()) {
    if (a.playState !== "running") continue;
    const timing = a.effect?.getComputedTiming?.() ?? {};
    const props = new Set((a.effect?.getKeyframes?.() ?? []).flatMap((k) => Object.keys(k)));
    const travels = ["transform", "translate", "scale", "rotate", "top", "left", "width", "height"].some((k) => props.has(k));
    if (timing.iterations !== Infinity && !(travels && Number(timing.duration) > 0)) continue;
    const el = a.effect?.target;
    out.push(`${el?.tagName?.toLowerCase() ?? "?"}.${String(el?.className ?? "").split(/\s+/).slice(0, 2).join(".")} ${a.animationName ?? a.transitionProperty ?? "animation"}`);
  }
  return [...new Set(out)].slice(0, 5);
}

/** Runs in the Agent's page: what has the keyboard, as its user would know it (its name, whether it shows, where it sits). */
function focused() {
  const el = document.activeElement;
  if (!el || el === document.body) return { name: "", ring: false, inDialog: false, selected: null };
  const text = (ids) => (ids ?? "").split(/\s+/).filter(Boolean).map((i) => document.getElementById(i)?.textContent ?? "").join(" ");
  const labelled = el.id ? document.querySelector(`label[for="${CSS.escape(el.id)}"]`)?.textContent : "";
  const name = (el.getAttribute("aria-label") || text(el.getAttribute("aria-labelledby")) || labelled || el.textContent || "").replace(/\s+/g, " ").trim();
  const cs = getComputedStyle(el);
  const ring = (cs.outlineStyle !== "none" && cs.outlineWidth !== "0px") || cs.boxShadow !== "none";
  return { name, ring, inDialog: !!el.closest("[role=dialog], [role=alertdialog]"), selected: el.getAttribute("aria-selected") };
}

/** One short-lived browser on the host's page at one window size; `go` gets the tools to walk and to take pictures. */
async function session(url, size, name, go) {
  const started = Date.now();
  const browser = await chromium.launch({ executablePath: chrome, args: ["--no-sandbox"] });
  let gone = false;
  browser.on("disconnected", () => { gone = true; });
  try {
    const page = await browser.newPage({ viewport: SIZES[size], reducedMotion: process.env.REDUCE ? "reduce" : "no-preference" });
    page.on("pageerror", (e) => problems.push(`${name} (${size}): page error: ${String(e)}`));
    page.on("console", (m) => { if (m.type() === "error") console.log("CONSOLE", m.text().slice(0, 300)); });
    await page.goto(url);
    const f = page.frameLocator("#f");
    const frame = () => page.frames().find((x) => x.url().includes("/apps/dev.mini.agent/"));
    await f.locator("#ag-input").waitFor({ timeout: 15000 });
    await sleep(600);
    const shot = async (step) => {
      for (const theme of ["light", "dark"]) {
        await frame().evaluate((dark) => document.documentElement.classList.toggle("dark", dark), theme === "dark");
        // A frame whose colour scheme differs from its page's is given an opaque ground, so the page follows the theme.
        if (LIQUID) await page.evaluate(([scheme, floor]) => { document.documentElement.style.colorScheme = scheme; document.getElementById("floor").style.background = floor; }, [theme, GLASS_FLOOR[theme]]);
        await sleep(200);
        await page.screenshot({ path: join(SHOTS, `${step}-${size}-${theme}${LIQUID ? "-liquid" : ""}.png`) });
      }
      for (const sig of await frame().evaluate(overflowing)) problems.push(`${step} (${size}): runs off the side: ${sig}`);
      if (process.env.REDUCE) for (const sig of await frame().evaluate(moving)) problems.push(`${step} (${size}): still moving under Reduce Motion: ${sig}`);
      await frame().evaluate(() => document.documentElement.classList.remove("dark"));
      if (LIQUID) await page.evaluate((floor) => { document.documentElement.style.colorScheme = "light"; document.getElementById("floor").style.background = floor; }, GLASS_FLOOR.light);
      await sleep(150);
      console.log("shot", step, size);
    };
    const reach = async (what, walk) => {
      try { await walk(); } catch (e) {
        console.log("FAILED", String(e).split("\n").slice(0, 4).join(" | "));
        console.log("SCREEN", (await f.locator("body").textContent().catch((x) => `no screen: ${String(x).split("\n")[0]}`) ?? "").slice(0, 1500));
        throw Error(`${size}: could not reach ${what}: ${String(e).split("\n")[0]}`);
      }
    };
    const button = (label) => f.getByRole("button", { name: label, exact: true }).first();
    const tab = (label) => f.getByRole("tab", { name: new RegExp(`^${label}`) }).first();
    await go({ page, f, frame, size, shot, reach, button, tab });
  } catch (e) {
    if (gone) throw Error(`${name} (${size}): the browser closed itself ${Date.now() - started} ms after launch; give this session fewer screens`);
    throw e;
  } finally {
    await browser.close().catch(() => {});
    const took = Date.now() - started;
    console.log("session", name, size, `${took} ms`);
    if (took > SESSION_BUDGET_MS) problems.push(`${name} (${size}): took ${took} ms, too near the browser's own end; give this session fewer screens`);
  }
}

/** The chat list is tucked away in a framed or narrow pane: bring it out when the thing wanted is not on screen. */
const withList = async ({ button }, wanted) => {
  if (!(await wanted.isVisible()) && (await button("Show chats").isVisible())) await button("Show chats").click({ timeout: 8000 });
};
/** The Bots page is a row of the chat list, and of the chat header's More menu while the list is closed. */
const openBots = async (t) => {
  const row = t.button("Bots");
  if (await row.isVisible()) return row.click({ timeout: 8000 });
  await t.button("More").click({ timeout: 8000 });
  await t.f.getByRole("menuitem", { name: "Bots", exact: true }).click({ timeout: 8000 });
};
const openScout = async (t) => {
  const { f } = t;
  if (await f.locator(".bot-presence").isVisible()) return;
  const row = f.getByText("Scout", { exact: true }).first();
  await withList(t, row);
  await row.click({ timeout: 8000 });
  await f.locator(".bot-presence").waitFor({ timeout: 8000 });
  await sleep(400);
};
const openStudio = async (t) => {
  const { f, button, tab } = t;
  await openScout(t);
  await button("More for Scout").click({ timeout: 8000 });
  await f.getByText("Open Bot Studio").click({ timeout: 8000 });
  await tab("Profile").waitFor({ timeout: 8000 });
  await sleep(500);
};

/** Before any bot exists: the first screen, the empty Bots page, and the create flow up to its second step. */
async function meeting(t) {
  const { f, shot, reach, button } = t;
  await shot("01-first-run");
  await reach("the Bots page", async () => { await openBots(t); await f.getByText("Start from a template").first().waitFor({ timeout: 8000 }); });
  await shot("02-bots-empty");
  await reach("the create flow", async () => { await button("New bot").click({ timeout: 8000 }); await f.getByLabel("Describe your bot").waitFor({ timeout: 8000 }); });
  await shot("03-create-start");
  await reach("the Identity step", async () => {
    await button("Next").click({ timeout: 8000 });
    await f.getByLabel("Bot name").fill("Scout", { timeout: 8000 });
    await f.getByLabel("Tagline").fill("Reads the release notes so you do not have to");
    await f.getByLabel("About").fill("Scout watches the deploy channel every morning and tells the team what changed, what broke and what needs a person.");
  });
  await shot("04-create-identity");
}

/** The rest of the create flow, to the new bot's empty chat. The flow keeps nothing until Create, so it starts over. */
async function creating(t) {
  const { f, shot, reach, button } = t;
  await reach("the Behaviour step", async () => {
    await openBots(t);
    await button("New bot").click({ timeout: 8000 });
    await button("Next").click({ timeout: 8000 });
    await f.getByLabel("Bot name").fill("Scout", { timeout: 8000 });
    await f.getByLabel("Tagline").fill("Reads the release notes so you do not have to");
    await f.getByLabel("About").fill("Scout watches the deploy channel every morning and tells the team what changed, what broke and what needs a person.");
    await button("Next").click({ timeout: 8000 });
    await f.getByLabel("Role").fill("Field researcher", { timeout: 8000 });
    await f.getByLabel("Instructions").fill("Always respond concisely. Say what changed first, then what it means.");
  });
  await shot("05-create-behaviour");
  await reach("the create flow's Advanced settings", async () => { await f.locator("details.bot-advanced > summary").first().click({ timeout: 8000 }); });
  await shot("06-create-advanced");
  await reach("the First words step", async () => {
    await button("Next").click({ timeout: 8000 });
    await f.getByLabel("Greeting").fill("Morning. Want the short version of what shipped overnight?", { timeout: 8000 });
  });
  await shot("07-create-first-words");
  await reach("the new bot's chat", async () => { await button("Create bot").click({ timeout: 8000 }); await f.locator(".bot-presence").waitFor({ timeout: 10000 }); await sleep(600); });
  await shot("08-bot-chat-empty");
}

/** Talking to the bot: a reply, its profile, its menu. */
async function talking(t) {
  const { page, f, shot, reach, button } = t;
  await reach("a reply from the bot", async () => {
    await openScout(t);
    await f.locator("#ag-input").fill("Hello");
    await f.locator("#ag-input").press("Enter");
    await f.getByText("Hello! I'm Mini's agent", { exact: false }).first().waitFor({ timeout: 10000 });
    await sleep(1200);
  });
  await shot("09-bot-chat-reply");
  await reach("the bot's profile", async () => { await f.locator(".bot-presence-who").click({ timeout: 8000 }); await f.getByRole("dialog", { name: /profile/i }).waitFor({ timeout: 8000 }); await sleep(400); });
  await shot("10-profile-sheet");
  await page.keyboard.press("Escape");
  await sleep(400);
  await reach("the bot's menu", async () => { await button("More for Scout").click({ timeout: 8000 }); await f.getByText("Open Bot Studio").waitFor({ timeout: 8000 }); });
  await shot("11-bot-menu");
}

/** Bot Studio, who it is and how it behaves. */
async function studioSettings(t) {
  const { f, shot, reach, tab } = t;
  await reach("Bot Studio", () => openStudio(t));
  await shot("12-studio-profile");
  await reach("Bot Studio, Behaviour", async () => { await tab("Behaviour").click({ timeout: 8000 }); await sleep(400); });
  await shot("13-studio-behaviour");
  await reach("Bot Studio, Behaviour, Advanced", async () => { await f.locator("[role=tabpanel]:not([hidden]) details.bot-advanced > summary").first().click({ timeout: 8000 }); await sleep(300); });
  await shot("14-studio-behaviour-advanced");
}

/** Bot Studio, what it does on its own and what it has done; then the Bots page now that there is a bot. */
async function studioWork(t) {
  const { page, f, shot, reach, tab } = t;
  await reach("Bot Studio, Automation", async () => { await openStudio(t); await tab("Automation").click({ timeout: 8000 }); await sleep(400); });
  await shot("15-studio-automation");
  await reach("Bot Studio, Test", async () => { await tab("Test").click({ timeout: 8000 }); await sleep(400); });
  await shot("16-studio-test");
  await reach("Bot Studio, Activity", async () => { await tab("Activity").click({ timeout: 8000 }); await sleep(800); });
  await shot("17-studio-activity");
  await page.keyboard.press("Escape");
  await sleep(400);
  await reach("the Bots page with a bot on it", async () => {
    if (!(await f.getByRole("list", { name: "Your bots" }).isVisible())) await openBots(t);
    await f.getByRole("list", { name: "Your bots" }).waitFor({ timeout: 8000 });
    await sleep(400);
  });
  await shot("18-bots-home");
}

/** The journey again with the keyboard alone, once a bot exists: the Bots page, the create flow and out of it, the bot's chat. */
async function keysToChat(t) {
  const { page, f, size, reach } = t;
  const { at, tabTo } = keys(t);
  await reach("the Bots page by keyboard", async () => {
    // Bots is a row of the open chat list, and of the header's More menu while the list is closed.
    if (await t.button("Bots").isVisible()) await tabTo(/^Bots$/);
    else {
      await tabTo(/^More$/);
      await page.keyboard.press("Enter");
      await f.getByRole("menuitem", { name: "Bots", exact: true }).waitFor({ timeout: 8000 });
      for (let i = 0; i < 40 && (await at()).name === "More"; i++) await sleep(50);
      for (let i = 0; i < 12 && (await at()).name !== "Bots"; i++) await page.keyboard.press("ArrowDown");
      if ((await at()).name !== "Bots") throw Error(`the arrow keys never reached Bots; the keyboard is on "${(await at()).name}"`);
    }
    await page.keyboard.press("Enter");
    await f.getByRole("list", { name: "Your bots" }).waitFor({ timeout: 8000 });
  });
  await reach("the create flow by keyboard, and back out of it", async () => {
    await tabTo(/^New bot$/);
    await page.keyboard.press("Enter");
    await f.getByLabel("Describe your bot").waitFor({ timeout: 8000 });
    await sleep(300);
    if (!(await at()).inDialog) problems.push(`keyboard (${size}): the create flow opened without taking the keyboard`);
    await page.keyboard.press("Escape");
    await f.getByLabel("Describe your bot").waitFor({ state: "hidden", timeout: 8000 });
    await sleep(300);
    const back = (await at()).name;
    if (back !== "New bot") problems.push(`keyboard (${size}): leaving the create flow put the keyboard on "${back || "nothing"}", not back on New bot`);
  });
  await reach("the bot's chat by keyboard", async () => {
    await tabTo(/^(?!More for).*Scout/);
    await page.keyboard.press("Enter");
    await f.locator(".bot-presence").waitFor({ timeout: 8000 });
  });
}

/** Bot Studio with the keyboard alone: the bot's menu by arrow keys, the Studio's tabs by arrow keys, Escape to leave. */
async function keysToStudio(t) {
  const { page, f, size, shot, reach, tab } = t;
  const { at, tabTo } = keys(t);
  await openScout(t);
  await reach("the bot's menu by keyboard", async () => {
    await tabTo(/^More for Scout$/);
    await page.keyboard.press("Enter");
    await f.getByText("Open Bot Studio").waitFor({ timeout: 8000 });
    // The menu takes the keyboard a moment after it is drawn; a person is never faster than that, a script is.
    for (let i = 0; i < 40 && (await at()).name === "More for Scout"; i++) await sleep(50);
    if ((await at()).name === "More for Scout") throw Error("the bot's menu opened without taking the keyboard");
    for (let i = 0; i < 8 && (await at()).name !== "Open Bot Studio"; i++) await page.keyboard.press("ArrowDown");
    if ((await at()).name !== "Open Bot Studio") throw Error(`the arrow keys never reached Open Bot Studio; the keyboard is on "${(await at()).name}"`);
  });
  await reach("Bot Studio by keyboard", async () => {
    await page.keyboard.press("Enter");
    await tab("Profile").waitFor({ timeout: 8000 });
    await sleep(400);
    if (!(await at()).inDialog) problems.push(`keyboard (${size}): Bot Studio opened without taking the keyboard`);
  });
  await reach("Bot Studio's next tab by keyboard", async () => {
    await tabTo(/^Profile/, (here) => here.selected === "true");
    await page.keyboard.press("ArrowRight");
    await sleep(300);
    const here = await at();
    if (!/^Behaviour/.test(here.name) || here.selected !== "true") throw Error(`Right arrow on the Profile tab put the keyboard on "${here.name}", selected ${here.selected}`);
  });
  await shot("19-keyboard-studio-tab");
  await reach("the way out of Bot Studio by keyboard", async () => {
    await page.keyboard.press("Escape");
    await tab("Profile").waitFor({ state: "hidden", timeout: 8000 });
    await sleep(300);
    if (!(await at()).name) problems.push(`keyboard (${size}): leaving Bot Studio left the keyboard on nothing`);
  });
}

/** Starting the bot fresh: the question, the emptied chat, the filed chat on the profile, and that chat opened to read. Last, since it empties the chat. */
async function startingFresh(t) {
  const { page, f, shot, reach, button } = t;
  await reach("the Start fresh question", async () => {
    await openScout(t);
    await f.getByText("Hello! I'm Mini's agent", { exact: false }).first().waitFor({ timeout: 8000 });
    await button("More for Scout").click({ timeout: 8000 });
    await f.getByRole("menuitem", { name: "Start fresh" }).click({ timeout: 8000 });
    await f.getByRole("alertdialog", { name: /Start fresh with Scout/ }).waitFor({ timeout: 8000 });
    await sleep(300);
  });
  await shot("20-start-fresh-question");
  await reach("the bot's chat, emptied", async () => {
    await f.getByRole("alertdialog").getByRole("button", { name: "Start fresh", exact: true }).click({ timeout: 8000 });
    await f.getByRole("alertdialog").waitFor({ state: "hidden", timeout: 8000 });
    await f.getByText("Hello! I'm Mini's agent", { exact: false }).first().waitFor({ state: "hidden", timeout: 8000 });
    await sleep(600);
  });
  await shot("21-chat-after-fresh");
  await reach("the filed chat on the bot's profile", async () => {
    await f.locator(".bot-presence-who").click({ timeout: 8000 });
    const past = f.getByRole("region", { name: "Past chats" });
    await past.getByRole("button", { name: /^Read / }).first().waitFor({ timeout: 8000 });
    await past.scrollIntoViewIfNeeded();
    await sleep(400);
  });
  await shot("22-profile-past-chats");
  await reach("the filed chat, opened to read", async () => {
    await f.getByRole("region", { name: "Past chats" }).getByRole("button", { name: /^Read / }).first().click({ timeout: 8000 });
    const reader = f.getByRole("dialog", { name: /^Past chat:/ });
    await reader.getByText("Hello! I'm Mini's agent", { exact: false }).first().waitFor({ timeout: 8000 });
    if (await reader.locator("textarea, input, [contenteditable]").count()) problems.push(`starting fresh (${t.size}): the filed chat can be typed into`);
    await sleep(400);
  });
  await shot("23-past-chat-read");
  await page.keyboard.press("Escape");
}

/** Tab until the keyboard is on the thing wanted, the way a person would; says so when what it lands on does not show it. */
function keys({ page, frame, size }) {
  const at = () => frame().evaluate(focused);
  const tabTo = async (want, also = () => true) => {
    for (let i = 0; i < 240; i++) {
      await page.keyboard.press("Tab");
      const here = await at();
      if (!want.test(here.name) || !also(here)) continue;
      if (!here.ring) problems.push(`keyboard (${size}): "${here.name}" has the keyboard and shows neither an outline nor a shadow`);
      return here;
    }
    throw Error(`Tab never reached ${want}`);
  };
  return { at, tabTo };
}

const JOURNEY = [["meeting", meeting], ["creating", creating], ["talking", talking], ["studio settings", studioSettings], ["studio work", studioWork], ["keyboard to the chat", keysToChat], ["keyboard in the Studio", keysToStudio], ["starting fresh", startingFresh]];

try {
  for (const size of Object.keys(SIZES).filter((s) => !process.env.SIZE || s === process.env.SIZE)) {
    const host = await startHost();
    try {
      for (const [name, go] of JOURNEY) await session(host.url, size, name, go);
    } finally {
      host.stop();
    }
  }
  if (problems.length) { console.log(problems.join("\n")); throw Error(`${problems.length} problem(s) on the bot screens`); }
  console.log("PASS", SHOTS);
} finally {
  model.server.close();
}
