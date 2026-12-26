// End-to-end check of Files' lab "How the space changed in Files" (`labsOverTime`) against the real Mini host: real worker, real folder
// on disk. Past days are written into the app's own record, as a person would have them after some weeks.
// `--binary <mini>` or MINI_E2E_BINARY; pictures go to MINI_SHOTS.
import assert from "node:assert/strict";
import { mkdirSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { check, done, setup, snap } from "./lib.mjs";

const t = await setup();
const APP = "dev.mini.files", KEY = "files:space:days", DAY = 86_400_000, MB = 1024 * 1024;
const at = (p) => join(t.host.workspace, p);
const put = (p, size, ago = 0) => { mkdirSync(join(at(p), ".."), { recursive: true }); writeFileSync(at(p), "x".repeat(size)); const day = new Date(Date.now() - ago * DAY); utimesSync(at(p), day, day); };
const post = async (path, body, token = t.host.shellToken) => {
  const r = await fetch(`${t.host.url}/api/v1${path}`, { method: "POST", headers: { Authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(body) });
  assert.ok(r.ok, `${path}: ${r.status}`);
  return r.json();
};
const settings = { labsOverTime: true, labsStart: true, labsSpace: true };
const open = (opts = {}) => t.open(APP, { w: 1100, h: 860, settings, ...opts });
const sheet = (f) => f.getByRole("dialog", { name: "How the space changed" });
const more = async (f, row) => { await f.getByRole("button", { name: "More", exact: true }).first().click(); await f.getByRole("menuitem", { name: row }).click(); };
const p2 = (n) => String(n).padStart(2, "0"), name = (d) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;

try {
  assert.ok(t.host.install, "labs-fileovertime.e2e.mjs needs the real host: pass --binary <path> or MINI_E2E_BINARY");
  await t.host.install(APP);
  const { token } = await post(`/apps/${APP}/token`, {});
  const kept = async () => (await post("/cap/storage.kv/get", { key: KEY }, token)).value?.days ?? [];
  put("Film/Opening.mp4", 5 * MB, 4); put("Film/Rushes.mp4", 2 * MB, 30); put("Notes/Plan.md", 4000, 2); put("Notes/Old.md", 9000, 60);
  put("Site/package.json", 40); put("Site/node_modules/thing/index.js", 3 * MB); put("Loose.zip", MB, 50);

  await check("with the switch off there is no way in and nothing is kept", async () => {
    const { page, frame } = await open({ settings: { labsStart: true } });
    await frame.locator(".start-kinds li").first().waitFor();
    assert.equal(await frame.getByRole("button", { name: "Over time" }).count(), 0);
    assert.deepEqual(await kept(), []);
    await page.close();
  });

  await check("What takes up space keeps the day too, without the parts of programs", async () => {
    const { page, frame } = await open({ settings: { labsOverTime: true, labsSpace: true } });
    await more(frame, "What takes up space");
    await frame.getByRole("button", { name: "How the workspace changed over time" }).waitFor();
    await page.waitForFunction(() => true); for (let i = 0; i < 40 && !(await kept()).length; i++) await page.waitForTimeout(50);
    const [day] = await kept();
    assert.equal(day.files, 6); assert.deepEqual(day.loose, [MB, 1]); assert.equal(day.size, 8 * MB + 13_040);
    await snap(page, "over-from-space");
    await frame.getByRole("button", { name: "How the workspace changed over time" }).click();
    await sheet(frame).getByRole("heading", { name: "This is the first count" }).waitFor();
    await snap(page, "over-first");
    await page.close();
  });

  const [today] = await kept();
  const days = [60, 45, 40, 31, 24, 17, 12, 9, 7, 3, 1].map((back, i) => {
    const when = new Date(Date.now() - back * DAY), film = back > 4 ? 2 * MB : 7 * MB, old = Math.round(9000 * (0.4 + i * 0.05));
    const big = [...(back > 4 ? [] : [["Film/Opening.mp4", 5 * MB]]), ["Film/Rushes.mp4", 2 * MB], ["Loose.zip", MB], ["Notes/Old.md", old]];
    return { day: name(when), at: when.getTime(), files: big.length, size: film + MB + old, kinds: [["video", film, film > 2 * MB ? 2 : 1], ["zip", MB, 1], ["document", old, 1]], tops: [["Film", film, 1], ["Notes", old, 1]], loose: [MB, 1], big, allBig: true, ...(back === 31 ? { partly: true } : {}) };
  });
  await post("/cap/storage.kv/set", { key: KEY, value: { v: 1, days: [...days, today] } }, token);

  await check("the start page leads to what grew since a chosen day, by folder, kind and file", async () => {
    const { page, frame } = await open();
    await frame.getByRole("button", { name: "Over time" }).click();
    const s = sheet(frame);
    await s.getByText("5.0 MB more since").waitFor();
    await s.getByText("Film grew most, by 5.0 MB. Of the kinds of file, Video grew most, by 5.0 MB.").waitFor();
    await s.getByRole("button", { name: /^Opening\.mp4/ }).waitFor();
    await page.waitForTimeout(500); await snap(page, "over-light");
    const box = await s.getByRole("slider").boundingBox();
    await page.mouse.move(box.x + box.width * 0.5, box.y + 90); await s.locator(".over-tip").waitFor(); await snap(page, "over-hover");
    await page.mouse.click(box.x + 62, box.y + 90);
    await s.getByRole("button", { name: "The first count", pressed: true }).or(s.locator('[aria-label="Day to compare with"]')).first().waitFor();
    assert.equal(await s.locator("tbody tr").count(), 12);
    await s.getByRole("button", { name: /^Opening\.mp4/ }).click();
    await frame.getByRole("heading", { name: "Opening.mp4" }).waitFor();
    assert.equal(await sheet(frame).count(), 0);
    await page.close();
  });

  await check("the line is read by keyboard, and a kind has a line of its own", async () => {
    const { page, frame } = await open({ theme: "dark" });
    await frame.getByRole("button", { name: "Over time" }).click();
    const s = sheet(frame), line = s.getByRole("slider");
    await line.focus(); await page.keyboard.press("Home");
    assert.match(await line.getAttribute("aria-valuetext"), /3\.0 MB, 3 files/);
    await page.keyboard.press("Enter");
    await s.getByText("5.0 MB more since").waitFor();
    await s.getByRole("button", { name: /^Video, 7\.0 MB/ }).click();
    assert.match(await line.getAttribute("aria-label"), /^Video/);
    await s.getByRole("button", { name: "Numbers" }).click(); await page.waitForTimeout(400); await snap(page, "over-kind-dark");
    await s.getByRole("button", { name: "Show everything" }).click();
    assert.match(await line.getAttribute("aria-label"), /^Everything/);
    await page.close();
  });

  await check("a folder that is renamed keeps its past", async () => {
    await post("/actions/invoke", { action: "files.rename.v1", input: { path: "Film", name: "Movies" }, context: { workspace: t.host.workspaceId } });
    const days = await kept();
    assert.ok(days.every((d) => d.tops.some((x) => x[0] === "Movies") && !d.tops.some((x) => x[0] === "Film")));
    assert.equal(days[0].big[0][0], "Movies/Rushes.mp4");
  });

  await check("a small window holds all of it, and the record is cleared after a second yes", async () => {
    const { page, frame } = await open({ w: 420, h: 760 });
    await frame.getByRole("button", { name: "Over time" }).click();
    const s = sheet(frame);
    await s.getByRole("slider").waitFor(); await page.waitForTimeout(400); await snap(page, "over-420");
    assert.equal(await s.locator(".db").evaluate((e) => e.scrollWidth > e.clientWidth + 1), false);
    await s.getByRole("button", { name: "Clear the record…" }).click();
    await s.getByRole("button", { name: "Clear the record", exact: true }).click();
    await s.getByRole("heading", { name: "The record is cleared" }).waitFor();
    assert.deepEqual(await kept(), []);
    await snap(page, "over-cleared-420");
    await s.getByRole("button", { name: "Count now" }).click();
    await s.getByRole("heading", { name: "This is the first count" }).waitFor();
    assert.equal((await kept()).length, 1);
    await page.close();
  });
} finally { await t.close(); }
done(t.errors);
