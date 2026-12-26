// Mini's bot icons (docs/design/bot-icons.md) in Mini's own shell on the real host: a bot wears the icon that goes with its job, a new one gets
// an icon drawn for it, the profile changes it, and the Classic icons bring the orb back in an app that is already open.
// A stand-in on this computer answers for the AI model.
//   MINI_E2E_BINARY=target/debug/mini node tools/e2e/bot-icons.e2e.mjs
import assert from "node:assert/strict";
import http from "node:http";
import { check, done, setup, snap } from "./lib.mjs";

const KETTLE = `@@IDEA a kettle
@@HUE 350
@@FACE 30 38
@@back
<path d="M16 22Q16 6 31 6T46 22" fill="none" stroke="deep" stroke-width="6" stroke-linecap="round"/><path d="M46 36L58 25Q61 24 60 28L52 48Z" fill="deep"/>
@@body
<path d="M18 19H42Q52 26 53 44V50Q53 58 45 58H15Q7 58 7 50V44Q8 26 18 19Z" fill="lit"/>`;
const asked = { draw: 0, shown: 0 };
const model = http.createServer((req, res) => {
  let body = "";
  req.on("data", (d) => { body += d; });
  req.on("end", () => {
    const { messages = [], stream } = JSON.parse(body || "{}");
    const drawing = /You draw the icon of one bot/.test(JSON.stringify(messages[0] ?? ""));
    const shown = /data:image\/png;base64,/.test(JSON.stringify(messages.at(-1) ?? ""));
    if (drawing) { asked.draw++; if (shown) asked.shown++; }
    const text = !drawing ? "Hello." : shown ? "@@OK" : KETTLE;
    const choice = (more) => JSON.stringify({ choices: [{ index: 0, ...more }] });
    res.setHeader("content-type", stream ? "text/event-stream" : "application/json");
    res.end(stream ? `data: ${choice({ delta: { content: text } })}\n\ndata: ${choice({ delta: {}, finish_reason: "stop" })}\n\ndata: [DONE]\n\n` : choice({ message: { role: "assistant", content: text }, finish_reason: "stop" }));
  });
});
await new Promise((ok) => model.listen(0, "127.0.0.1", ok));

const t = await setup();
if (!t.host.install) { console.log("This check needs the real host: MINI_E2E_BINARY=target/debug/mini"); process.exit(1); }
const api = async (method, path, body) => {
  const r = await fetch(t.host.url + path, { method, headers: { Authorization: `Bearer ${t.host.shellToken}`, "Content-Type": "application/json" }, body: body && JSON.stringify(body) });
  const json = await r.json().catch(() => null);
  assert.ok(r.ok, `${method} ${path}: ${r.status} ${JSON.stringify(json)}`);
  return json;
};
const invoke = (action, input) => api("POST", "/api/v1/actions/invoke", { action, input });

try {
  await api("POST", "/api/v1/models/providers", { id: "stand", kind: "openai_compatible", baseUrl: `http://127.0.0.1:${model.address().port}/v1`, models: ["m1"], default: true });
  let page, f;

  await check("a bot wears the icon of its job in the Agent", async () => {
    await t.host.install("dev.mini.agent");
    await invoke("agent.bot.create.v1", { title: "Inbox helper", role: "Sorts mail" });
    const opened = await t.open("dev.mini.agent", { w: 1300, h: 820, shell: "Agent" });
    page = opened.page; f = opened.frame;
    const chats = f.getByRole("button", { name: "Show chats" });
    if (await chats.isVisible().catch(() => false)) await chats.click();
    await f.locator('.mini-bot[data-icon="mail"] .mini-bot-icon').first().waitFor();
  });

  await check("a new bot gets an icon drawn for it, shown to the model once", async () => {
    await f.getByRole("button", { name: "More ways to start" }).click();
    await f.getByRole("menuitem", { name: "New bot" }).click();
    const d = f.getByRole("dialog").first();
    await d.getByRole("tab", { name: "Identity" }).click();
    await d.getByLabel("Bot name").fill("Tea time");
    await d.getByRole("button", { name: "Create bot" }).click();
    await f.locator(".mini-bot[data-drawn] img").first().waitFor({ timeout: 20000 });
    assert.deepEqual(asked, { draw: 2, shown: 1 });
    await snap(page, "bot-icons-drawn");
  });

  await check("its profile goes back to one of Mini's icons", async () => {
    await f.getByRole("button", { name: "More for Tea time" }).click();
    await f.getByRole("menuitem", { name: "Edit profile" }).click();
    const d = f.getByRole("dialog").first();
    await d.getByRole("tab", { name: "Profile" }).click();
    await d.locator('[data-bot-icon="music"]').click();
    await d.getByRole("button", { name: "Save profile" }).click();
    await d.getByText("Saved.").waitFor();
    await page.keyboard.press("Escape");
    await f.locator('.mini-bot[data-icon="music"]').first().waitFor();
    assert.equal(await f.locator(".mini-bot[data-drawn]").count(), 0);
  });

  await check("the Classic icons bring the orb back in the open app, and Jelly takes it away", async () => {
    const icon = f.locator('.mini-bot[data-icon="mail"] .mini-bot-icon').first();
    assert.equal(await icon.isVisible(), true);
    await api("PUT", "/api/v1/settings/core", { "appearance.iconPack": "classic" });
    await icon.waitFor({ state: "hidden" });
    await api("PUT", "/api/v1/settings/core", { "appearance.iconPack": "jelly" });
    await icon.waitFor({ state: "visible" });
  });
} finally {
  await t.close();
  model.close();
}
// Chrome's notes on the shell page's own stylesheet preload and on focus in a frame of another origin say nothing about bots.
done(t.errors.filter((e) => !/preload|Blocked autofocusing|focus-without-user-activation|status of 404/.test(e)));
