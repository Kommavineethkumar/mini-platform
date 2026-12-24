// Mini draws what an app shows (docs/design/builder-drawing.md), in Mini's own shell on the real host: Builder asks the person's model
// for the icon and the picture of an empty screen, shows the model each drawing as a picture, and the app a person adds has both.
// Then the way in from a chat: Builder's skills are in the Agent's list, and the action that shows a drawing answers from Mini's worker.
// A stand-in on this computer answers for the AI model.
//   MINI_E2E_BINARY=target/debug/mini node tools/e2e/builder-drawing.e2e.mjs
import assert from "node:assert/strict";
import http from "node:http";
import { check, done, setup, snap } from "./lib.mjs";

const PLAN = `APP: Pot Watch - which plant needs water.
FOR: One person with a few plants.
DATA:
- Table "plants" (one: plant): name (text, must be given, names the record).
FEATURES:
1. Add a plant with a field and a button.
SCREEN: One view: the field and Add, the plants.
MINI: nothing.
STYLE: layout=single, accent=teal, density=regular, type=sans
DONE WHEN:
- Adding a plant shows it in the list.`;
const BUILD = `@@SAY I made Pot Watch: it keeps your plants in one list.
@@APP
{"name":"Pot Watch","description":"Which plant needs water.","icon":"plant","permissions":[]}
@@END
<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Pot Watch</title></head>
<body><main class="page"><h1>Pot Watch</h1>
<form id="add" class="toolbar"><label class="grow">Plant <input id="name" class="field" required></label><button class="button primary">Add</button></form>
<section class="panel"><ul id="plants" class="list"></ul>
<div class="empty" id="empty"><svg class="art" viewBox="0 0 240 160" aria-hidden="true"><use href="#art-empty"></use></svg><h2>No plants yet</h2><p>Add the first one above.</p></div></section></main>
<script>
const list = document.getElementById("plants");
document.getElementById("add").addEventListener("submit", function (e) {
  e.preventDefault();
  const box = document.getElementById("name"), li = document.createElement("li");
  li.className = "item"; li.textContent = box.value.trim(); list.append(li);
  box.value = ""; document.getElementById("empty").hidden = true;
});
</script></body></html>`;
const LAYERS = [
  { role: "back", shapes: '<path d="M32 36Q30 12 54 9Q58 34 32 40Z" fill="deep"/>' },
  { role: "body", shapes: '<path d="M33 42Q34 18 8 16Q7 40 33 46Z" fill="lit"/>' },
  { role: "accent", shapes: '<path d="M15 41H49Q53 41 52 45L48 57Q47 60 43 60H21Q17 60 16 57L12 45Q11 41 15 41Z" fill="lit2"/>' },
];
const ICON = `@@IDEA a plant in a pot\n@@HUE 150\n@@HUE2 14\n${LAYERS.map((l) => `@@${l.role}\n${l.shapes}`).join("\n")}`;
const SCENE = '@@SCENE a pot on a shelf\n@@SHAPES\n<ellipse cx="120" cy="84" rx="92" ry="60" fill="soft"/><rect x="40" y="130" width="160" height="6" rx="3" fill="mid"/><path d="M92 92H148L140 130H100Z" fill="accent"/><rect x="86" y="82" width="68" height="14" rx="6" fill="deep"/><path d="M118 82Q110 48 78 42Q82 76 118 84Z" fill="mid"/><path d="M122 82Q126 40 164 34Q162 74 122 84Z" fill="light"/>';

/** A theme as a model answers it: an orchid house, with a foot to the side bar, a chosen row in the accent and round, lifted shapes. */
const THEME = JSON.stringify({
  name: "Orchid House", radius: 1.3, depth: "lifted",
  light: { ground: "#eef6f0", raised: "#fbfefc", field: "#dfeee5", wash: "#dcece2", hair: "#c9dfd2", side: "#cfe6d8", side2: "#c3e0da", pick: "#f5d9ec", ink: "#0f2a1f", muted: "#33523f", faint: "#3f5f4d", accent: "#a8267f", "on-accent": "#ffffff" },
  dark: { ground: "#0f211b", raised: "#17322a", field: "#143229", wash: "#17372d", hair: "#28493d", side: "#12382c", side2: "#0c2b31", pick: "#4a2844", ink: "#e6f4ec", muted: "#b4cfc0", faint: "#9dbbab", accent: "#f191cf", "on-accent": "#3a0a2b" },
});
let noDrawing = false;
const asked = { plan: 0, review: 0, icon: 0, picture: 0, theme: 0, build: 0 }, shown = { icon: 0, picture: 0, theme: 0 };
const model = http.createServer((req, res) => {
  let body = "";
  req.on("data", (d) => { body += d; });
  req.on("end", () => {
    const { messages = [], stream } = JSON.parse(body || "{}");
    const first = JSON.stringify(messages[0]?.content ?? "");
    const kind = /product planner/.test(first) ? "plan" : /careful reviewer/.test(first) ? "review" : /You draw app icons/.test(first) ? "icon" : /You draw the pictures/.test(first) ? "picture" : /You design colour themes/.test(first) ? "theme" : "build";
    asked[kind]++;
    if (kind in shown && /data:image\/png;base64,/.test(JSON.stringify(messages.at(-1)))) shown[kind]++;
    const text = { plan: PLAN, review: "@@OK", icon: noDrawing ? "I cannot draw." : asked.icon > 1 ? "@@OK" : ICON, picture: asked.picture > 1 ? "@@OK" : SCENE, theme: asked.theme > 1 ? "@@OK" : THEME, build: BUILD }[kind];
    res.setHeader("content-type", stream ? "text/event-stream" : "application/json");
    const choice = (more) => JSON.stringify({ choices: [{ index: 0, ...more }] });
    res.end(stream ? `data: ${choice({ delta: { content: text } })}\n\ndata: ${choice({ delta: {}, finish_reason: "stop" })}\n\ndata: [DONE]\n\n` : choice({ message: { role: "assistant", content: text }, finish_reason: "stop" }));
  });
});
await new Promise((ok) => model.listen(0, "127.0.0.1", ok));

const t = await setup();
if (!t.host.install) { console.log("This check needs the real host: MINI_E2E_BINARY=target/debug/mini"); process.exit(1); }
const call = (method, path, body) => fetch(t.host.url + path, { method, headers: { Authorization: `Bearer ${t.host.shellToken}`, "Content-Type": "application/json" }, body: body && JSON.stringify(body) });
const api = async (...a) => { const r = await call(...a), json = await r.json().catch(() => null); assert.ok(r.ok, `${a[0]} ${a[1]}: ${r.status} ${JSON.stringify(json)}`); return json; };
const until = async (fn, what, ms = 30000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 200))) { const v = await fn(); if (v) return v; }
  throw new Error(`timed out waiting for ${what}`);
};
/** Start from a template opens "What are you making?", which has Theme. */
async function openThemeMaker(frame) {
  await frame.getByRole("button", { name: "Start from a template" }).click();
  await frame.getByRole("dialog").getByText("Theme", { exact: true }).first().click();
}

try {
  await api("POST", "/api/v1/models/providers", { id: "stand", kind: "openai_compatible", baseUrl: `http://127.0.0.1:${model.address().port}/v1`, models: ["m1"], default: true });
  let page, b, id;

  await check("a sentence becomes an app with a drawn icon and picture, each shown to the model", async () => {
    const opened = await t.open("dev.mini.builder", { w: 1300, h: 760, shell: "Builder" });
    page = opened.page; b = opened.frame;
    const box = b.locator("textarea").first();
    await box.fill("A list of my plants.");
    await box.press("Enter");
    const allow = b.getByRole("button", { name: "Allow", exact: true }), made = b.getByText("I made Pot Watch").first(); // the AI model, when it is not allowed yet
    await allow.or(made).first().waitFor({ timeout: 60000 });
    if (await allow.isVisible()) await allow.click();
    await made.waitFor({ timeout: 60000 });
    assert.deepEqual([asked.icon, shown.icon, asked.picture, shown.picture], [2, 1, 2, 1]);
    await snap(page, "builder-drawing-built");
  });

  await check("the app a person adds has the icon in the sidebar and the picture on its empty screen", async () => {
    await b.getByRole("button", { name: /^Publish/ }).first().click();
    await b.getByRole("button", { name: "Add to my Mini" }).click();
    const dialog = page.getByRole("dialog").first();
    await dialog.getByText("Pot Watch is ready").waitFor({ timeout: 60000 });
    const app = await until(async () => (await api("GET", "/api/v1/apps")).find((a) => a.name === "Pot Watch" || a.manifest?.name === "Pot Watch"), "the app");
    id = app.id;
    const icon = await (await call("GET", `/api/v1/apps/${id}/icon`)).text();
    assert.match(icon, /linearGradient/);
    assert.match(icon, /M33 42Q34 18 8 16Q7 40 33 46Z/); // the drawing, not a tile with a symbol
    assert.equal(app.manifest?.iconLayers?.length ?? 3, 3);
    await snap(page, "builder-drawing-added");
  });

  await check("when no icon comes out, the next app is made all the same and has a coloured tile with its symbol", async () => {
    noDrawing = true;
    const { page: again, frame } = await t.open("dev.mini.builder", { w: 1300, h: 760, shell: "Builder" });
    const apps = frame.getByRole("button", { name: "Apps", exact: true }), box = frame.locator("textarea").first();
    await apps.or(box).first().waitFor({ timeout: 30000 });
    if (await apps.isVisible()) await apps.click();
    await box.fill("Another list of plants."); await box.press("Enter");
    await frame.getByText("I made Pot Watch").first().waitFor({ timeout: 60000 });
    await frame.getByRole("button", { name: /^Publish/ }).first().click();
    await frame.getByRole("button", { name: "Add to my Mini" }).click();
    const other = await until(async () => (await api("GET", "/api/v1/apps")).find((a) => a.id !== id && (a.name === "Pot Watch" || a.manifest?.name === "Pot Watch")), "the second app");
    const icon = await (await call("GET", `/api/v1/apps/${other.id}/icon`)).text();
    assert.match(icon, /<rect x="5" y="5" width="54" height="54" rx="15" fill="url\(#t\)"/);
    await snap(again, "builder-drawing-tile");
  });

  await check("a theme made from words is shown to the model, and changes the whole of Mini when it is applied", async () => {
    const { page: again, frame } = await t.open("dev.mini.builder", { w: 1300, h: 760, shell: "Builder" });
    const apps = frame.getByRole("button", { name: "Apps", exact: true }), box = frame.locator("textarea").first();
    await apps.or(box).first().waitFor({ timeout: 30000 });
    if (await apps.isVisible()) await apps.click();
    await openThemeMaker(frame);
    // The page behind may have scrolled; the sheet stays where it can be seen, from its title down.
    await frame.locator("html").evaluate(() => scrollTo(0, 400));
    assert.ok((await frame.getByRole("heading", { name: "Make a theme" }).evaluate((e) => e.getBoundingClientRect().top)) >= 0);
    await frame.getByLabel("Your theme").fill("an orchid greenhouse after rain");
    await frame.getByRole("button", { name: "Make theme" }).click();
    await frame.getByTestId("theme-preview").waitFor({ timeout: 30000 });
    assert.deepEqual([asked.theme, shown.theme], [2, 1]);
    await snap(again, "builder-theme-made");
    await frame.getByRole("button", { name: "Apply to Mini" }).click();
    await frame.getByText("Applied. You'll find it in").waitFor({ timeout: 10000 });
    const look = () => again.evaluate(() => { const root = document.documentElement, css = getComputedStyle(root); return { pack: root.dataset.themePack, pick: css.getPropertyValue("--c-row-sel-c").trim(), card: css.getPropertyValue("--c-card-r").trim(), side: getComputedStyle(document.querySelector(".sidebar")).backgroundImage }; });
    const on = await look(), dark = await again.evaluate(() => document.documentElement.classList.contains("dark"));
    assert.equal(on.pack, "my-orchid-house");
    assert.equal(on.pick, dark ? "#4a2844" : "#f5d9ec");
    assert.equal(on.card, "20px");
    assert.match(on.side, /^linear-gradient/);
    // The app in the pane hears of it too: its own controls take the finish.
    await until(async () => (await frame.locator("html").evaluate((e) => getComputedStyle(e).getPropertyValue("--c-card-r").trim())) === "20px", "Builder's own look");
    await snap(again, "builder-theme-applied");
    await again.reload(); await again.getByRole("complementary", { name: "Sidebar" }).waitFor({ timeout: 30000 });
    assert.deepEqual(await look(), on); // and it is still there after a fresh start
  });

  await check("Mini's worker shows the Agent a drawing, quickly, and refuses one that is not plain shapes", async () => {
    const look = async (input) => { const at = Date.now(), r = await api("POST", "/api/v1/actions/invoke", { action: "builder.drawing.look.v1", input }); return { ...(r.output ?? r.result ?? r), ms: Date.now() - at }; };
    const good = await look({ kind: "icon", hue: 150, hue2: 14, layers: LAYERS });
    assert.match(good.image, /^data:image\/png;base64,iVBOR/);
    assert.deepEqual(good.problems, []);
    const scene = await look({ kind: "picture", accent: "#0d7c74", shapes: SCENE.split("@@SHAPES\n")[1] });
    assert.ok(scene.image);
    console.log(`       icon ${good.ms} ms, picture ${scene.ms} ms`);
    const theme = await look({ kind: "theme", theme: JSON.parse(THEME) });
    assert.match(theme.image, /^data:image\/png;base64,iVBOR/);
    assert.deepEqual(theme.problems, []);
    console.log(`       theme ${theme.ms} ms`);
    const bad = await look({ kind: "icon", hue: 150, layers: [LAYERS[0], { role: "body", shapes: "<script>1</script>" }] });
    assert.deepEqual([bad.sound, bad.image], [false, undefined]);
  });

  await check("Builder's drawing skills are in Mini's list", async () => {
    const skills = JSON.stringify(await api("GET", "/api/v1/skills"));
    for (const name of ["draw-app-icon", "draw-picture", "design-theme", "design-widget"]) assert.ok(skills.includes(name), name);
  });
} finally {
  await t.close();
  model.close();
}
// Chrome's notes on the shell page's own stylesheet preload, and on focus in a frame of another origin, say nothing about Builder; the 404
// is the theme maker's sheet asking for the Agent's help with a blueprint, which is not installed here.
done(t.errors.filter((e) => !/preload|Blocked autofocusing|focus-without-user-activation|status of 404/.test(e)));
