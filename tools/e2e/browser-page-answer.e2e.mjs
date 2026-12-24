// "Get one thing from a page" against the dev host: the real package, its real worker and view. The site, and the model, are written
// answers (net.fetch/request, model/*), so it runs anywhere. Pictures go to MINI_SHOTS.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { check, done, setup, snap } from "./lib.mjs";

const APP = "dev.mini.browser", SCENE = `/api/v1/dev/apps/${APP}`, t = await setup();
const sample = (name) => readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../../apps/browser/src/pageAnswer/samples", name), "utf8");
const api = async (method, path, body) => {
  const r = await fetch(`${t.host.url}${path}`, { method, headers: { Authorization: `Bearer ${t.host.shellToken}`, "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
  return r.json();
};
const site = (body, more = {}) => ({ "net.fetch/request": { status: 200, headers: { "content-type": "text/html; charset=utf-8" }, url: "https://baths.example/prices", size: body.length, body }, "schedule/list": { schedules: [] }, "schedule/set": {}, "schedule/remove": {}, "notify/toast": { ok: true }, "model/models": { models: [] }, ...more });
const scene = (answers) => api("PUT", SCENE, { answers });
const kv = async () => (await api("GET", SCENE)).kv;
const openAnswers = async (frame) => { await frame.getByRole("button", { name: "More", exact: true }).click(); const more = frame.getByRole("menuitem", { name: "More…" }); if (await more.count()) await more.click(); await frame.getByRole("menuitem", { name: "Answers", exact: true }).click(); };
const ask = async (frame, what, url) => { await frame.getByLabel("What do you want?").fill(what); if (url) await frame.getByLabel("From which page?").fill(url); };
const row = (over) => ({ id: "p_seed", ask: "seed", state: "done", startedAt: Date.now() - 9e6, endedAt: Date.now() - 9e6, seen: true, on: { url: "https://baths.example/", title: "Baths" }, answer: "Seed", said: { says: "found", by: "mini", parts: [{ text: "Seed", line: "Seed" }] }, ...over });

try {
  // The Answers row in More is there once there is an answer.
  await api("PUT", SCENE, { answers: site(sample("shop-kettle.html")), kv: { "browser.jobs": [row()] } });
  const { page, frame } = await t.open(APP, { w: 1100, h: 700 });

  await check("a page is named on the Answers page, and only what was asked for comes back", async () => {
    await openAnswers(frame);
    await frame.getByRole("button", { name: "Get one thing from a page" }).click();
    await snap(page, "page-answer-form");
    await frame.getByRole("button", { name: "Get it", exact: true }).click();
    await frame.getByText("Say what you want from the page.").waitFor();
    await ask(frame, "cord length", "baths.example/prices");
    await frame.getByRole("button", { name: "Get it", exact: true }).click();
    await frame.locator(".job-item .job-answer", { hasText: "75 cm" }).waitFor();
    assert.equal((await kv())["browser.jobs"][0].said.parts[0].label, "Cord length");
    await snap(page, "page-answer-list");
  });

  await check("one that comes again shows its time, asks when to tell, and says so on its row", async () => {
    await scene(site(sample("weather.html")));
    await frame.getByRole("button", { name: "Get one thing from a page" }).click();
    await ask(frame, "when is sunset", "weather.example/today");
    await frame.getByLabel("When?").selectOption("day");
    await frame.getByLabel("At", { exact: true }).fill("07:30");
    await snap(page, "page-answer-form-daily");
    await frame.getByRole("button", { name: "Get it", exact: true }).click();
    await frame.locator(".job-item .job-answer", { hasText: "18:09" }).waitFor();
    await frame.getByText("Every day at 07:30, when it is different").waitFor();
    const list = (await kv())["browser.watch.list"].watches;
    assert.equal(list.length, 1); assert.deepEqual(list[0].rule, { kind: "answer", speak: "different" });
  });

  await check("what Mini cannot find by itself waits for one yes, then the model's words are the page's", async () => {
    await scene(site(sample("weather.html"), { "model/models": { models: [{ id: "m" }] }, "model/complete": { text: JSON.stringify({ found: "no" }) } }));
    await frame.getByRole("button", { name: "Get one thing from a page" }).click();
    await ask(frame, "will it rain on Sunday?", "weather.example/today");
    await frame.getByRole("button", { name: "Get it", exact: true }).click();
    await frame.getByRole("button", { name: "Use my AI service" }).waitFor();
    await snap(page, "page-answer-needs-model");
    await frame.getByRole("button", { name: "Use my AI service" }).click();
    await frame.getByText("The page doesn’t seem to say.").waitFor();
    assert.equal((await kv())["browser.pageAnswer.model"], true);
  });

  await check("a page that cannot be read says why", async () => {
    await scene(site("", { "net.fetch/request": { status: 401, headers: {}, url: "https://club.example/me", body: "" } }));
    await frame.getByRole("button", { name: "Get one thing from a page" }).click();
    await ask(frame, "my balance", "club.example/me");
    await frame.getByRole("button", { name: "Get it", exact: true }).click();
    await frame.getByText("This page needs a sign-in", { exact: false }).waitFor();
    await snap(page, "page-answer-sign-in");
  });

  await check("the card stands under the page on another tab, wide and narrow, light and dark", async () => {
    const jobs = [row({ id: "p1", ask: "price of a day pass", answer: "£9.00", was: "£8.50", seen: undefined, visitor: true, said: { says: "found", by: "model", parts: [{ text: "£9.00", line: "Day pass, any time £9.00" }] }, pages: [{ url: "https://baths.example/", title: "Baths" }], cited: true, repeat: { watch: "w_none", when: "every day at 08:00", speak: "different" } })];
    for (const [theme, w] of [["light", 1100], ["dark", 1100], ["light", 420], ["dark", 420]]) {
      await api("PUT", SCENE, { answers: site(""), kv: { "browser.jobs": jobs } });
      const o = await t.open(APP, { theme, w, h: 700 });
      await o.frame.locator(".job-strip .job-answer", { hasText: "£9.00" }).waitFor();
      await o.frame.getByText("Before £8.50").waitFor();
      const over = await o.frame.evaluate(() => { const e = document.querySelector(".job-strip"); return e.scrollWidth - e.clientWidth; });
      assert.ok(over <= 1, `the card is ${over}px too wide at ${w}`);
      await snap(o.page, `page-answer-card-${theme}-${w}`);
      await o.page.close();
    }
  });
} finally { await t.close(); }
done();
