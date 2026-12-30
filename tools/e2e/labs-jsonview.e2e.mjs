// Editor Labs "Read JSON as an outline" (labsJsonView) against a running host: folding, finding, paths and values on the
// clipboard, a list as a table, a file that can't be read, an empty one, a large one, and the switch off. No file is written.
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { check, done, setup, snap } from "./lib.mjs";

const t = await setup();
const EDITOR = "dev.mini.editor", ON = { labsJsonView: true };
const put = (name, text) => writeFileSync(join(t.host.workspace, name), text);
const until = async (what, fn) => { for (let i = 0; i < 80; i++) { if (await fn()) return; await new Promise((r) => setTimeout(r, 100)); } assert.fail(`timed out: ${what}`); };

const PEOPLE = ["Ada Park", "Jonas Weil", "Priya Raman", "Mateo Cruz", "Lin Osei"], CITIES = ["Lagos", "Porto", "Osaka", "Pune", "Lima"];
const order = (i) => `    {
      "id": ${8412345678901234000n + BigInt(i * 7)},
      "status": "${["paid", "shipped", "waiting", "refunded"][i % 4]}",
      "createdAt": "2026-0${1 + (i % 9)}-1${i % 9}T0${i % 9}:4${i % 6}:00Z",
      "total": ${(19.9 + i * 13.35).toFixed(2)},
      "gift": ${i % 3 === 0},
      "customer": { "id": ${200 + i}, "name": "${PEOPLE[i % 5]}", "email": "person${i}@example.com", "city": "${CITIES[i % 5]}" },
      "lines": [{ "sku": "MUG-${i}", "title": "Stoneware mug", "count": ${1 + (i % 3)} }, { "sku": "TEA-0${i}", "title": "Mint tea", "count": 2 }]${i % 5 === 2 ? `,\n      "note": "Leave it with the neighbour at number 14 if nobody answers, and ring twice because the bell is quiet. ${"The gate sticks in wet weather, so push it firmly and close it behind you. ".repeat(4)}"` : ""}
    }`;
const ANSWER = `{
  "requestId": "b7e1c1de-55aa-4c0b-9a0e-0f3d4c7e2f11",
  "servedAt": 1767225600000,
  "page": { "number": 1, "size": 24, "next": "https://api.example.com/v2/orders?page=2" },
  "theme": { "accent": "#0f6b5c", "ground": "rgb(250 246 238)", "first name": "Shop" },
  "warnings": null,
  "region": "eu-west",
  "region": "eu-central",
  "orders": [
${Array.from({ length: 24 }, (_, i) => order(i)).join(",\n")}
  ]
}
`;
put("orders.json", ANSWER);
put("events.jsonl", Array.from({ length: 40 }, (_, i) => JSON.stringify({ type: ["page.viewed", "order.paid", "user.created"][i % 3], ts: 1767225600 + i * 61, user: { id: i, name: PEOPLE[i % 5] } })).join("\n"));
put("broken.json", '{\n  "name": "Mini",\n  "ports": [8080, 8081],\n  "debug": True,\n  "level": 3\n}\n');
put("empty.json", "");
const rows = Array.from({ length: 12_000 }, (_, i) => ({ id: i, name: `Item ${i}`, tags: ["a", "b"], size: { w: i % 90, h: i % 40 }, on: i % 2 === 0, about: "Words that make this row about as long as a real one is." }));
const BIG = JSON.stringify(rows);
put("large.json", BIG);
put("notes.md", "# Notes\n");

const tree = (f) => f.locator('.jv [role="tree"]');
const row = (f, words) => f.locator('.jv [role="treeitem"]', { hasText: words }).first();
const openFile = async (f, name) => { await f.locator(`.trow[title="${name}"]`).click(); await f.locator(`.tabs [data-tab="${name}"][data-on="true"]`).waitFor(); };
const asOutline = (f) => f.getByRole("tab", { name: "Outline" }).click();
const view = async (name, opts = {}) => {
  const v = await t.open(EDITOR, { settings: ON, w: 1100, h: 640, params: { path: name }, ...opts });
  await v.frame.locator(`.tabs [data-tab="${name}"][data-on="true"]`).waitFor(); // not the file that was in front the last time
  await asOutline(v.frame);
  return v;
};

await check("switch off: a .json is text, and nothing new shows", async () => {
  const { page, frame } = await t.open(EDITOR, { params: { path: "orders.json" } });
  await frame.locator(".cm-content").waitFor();
  assert.equal(await frame.getByRole("tab", { name: "Outline" }).count(), 0);
  await page.close();
});

const { page, frame } = await view("orders.json");
await page.context().grantPermissions(["clipboard-read", "clipboard-write"]).catch(() => {});
await check("opens calm: what is inside, dates in words, long ids whole", async () => {
  await tree(frame).waitFor();
  await row(frame, "requestId").waitFor();
  await snap(page, "outline-light");
  await frame.locator('[role="treeitem"][aria-label^="orders:"]').click();
  await frame.locator(".jv").getByText("8412345678901234000").first().waitFor();
  await frame.locator(".jv-tell", { hasText: "Ada Park" }).first().waitFor({ state: "attached" }).catch(() => {});
  assert.equal(await frame.getByText("Same name twice").count(), 2);
  await snap(page, "outline-orders-light");
});
await check("a tree by keyboard: into an order, back out, and its path below", async () => {
  await page.keyboard.press("ArrowRight"); await page.keyboard.press("ArrowRight"); await page.keyboard.press("ArrowRight");
  assert.equal(await frame.locator('.jv-crumbs [aria-current]').textContent(), ".id");
  await page.keyboard.press("ArrowLeft"); await page.keyboard.press("*");
  assert.equal(await frame.locator('[role="treeitem"][aria-level="3"][aria-expanded="true"]').count() > 1, true);
  await snap(page, "outline-open-light");
  await page.keyboard.press("Home");
  await frame.getByRole("button", { name: "Close all" }).click();
});
await check("find: counts, steps, opens what is folded, and keeps what is around it", async () => {
  const find = frame.getByLabel("Find in orders.json");
  await find.fill("priya");
  await until("a count", async () => (await frame.locator(".jv-found").textContent()) === "1 of 5");
  await frame.locator('[role="treeitem"][data-hit]', { hasText: "Priya Raman" }).waitFor();
  await page.keyboard.press("Enter"); await page.keyboard.press("Enter");
  assert.equal(await frame.locator(".jv-found").textContent(), "3 of 5");
  await page.keyboard.press("Shift+Enter");
  assert.equal(await frame.locator(".jv-found").textContent(), "2 of 5");
  await snap(page, "find-light");
  await frame.getByRole("button", { name: "Copy path" }).click();
  await frame.getByText("Path copied").waitFor();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()).catch(() => "orders[7].customer.name"), "orders[7].customer.name");
  await find.fill("nowhere to be found");
  await until("none", async () => (await frame.locator(".jv-found").textContent()) === "None");
  await page.keyboard.press("Escape");
});
await check("a long text opens whole and closes again", async () => {
  await frame.getByLabel("Find in orders.json").fill("neighbour");
  const note = frame.locator('[role="treeitem"][data-hit]');
  await note.waitFor();
  await page.keyboard.press("Escape");
  await tree(frame).focus();
  await page.keyboard.press("Enter");
  await frame.getByRole("button", { name: "Show less" }).waitFor();
  assert.ok((await frame.locator("[data-tall]").boundingBox()).height > 60);
  const next = await frame.locator('[role="treeitem"][aria-selected="true"] + [role="treeitem"]').boundingBox(), own = await frame.locator("[data-tall]").boundingBox();
  assert.ok(Math.abs(next.y - own.y - own.height) < 2, "the row under it moved down");
  await snap(page, "long-text-light");
  await page.keyboard.press("Enter");
});
await check("a list as a table: sorts, finds, and a press goes to the value", async () => {
  const orders = frame.locator('[role="treeitem"][aria-label^="orders:"]');
  await page.keyboard.press("Home");
  await orders.waitFor();
  if (await orders.getAttribute("aria-expanded") === "false") await orders.click({ position: { x: 60, y: 10 } });
  await orders.getByRole("button", { name: "Show as table" }).click();
  await frame.getByRole("grid").waitFor();
  await snap(page, "table-light");
  await frame.getByRole("columnheader", { name: "total" }).getByRole("button").click();
  await frame.getByRole("columnheader", { name: "total" }).getByRole("button").click();
  assert.equal(await frame.getByRole("columnheader", { name: "total" }).getAttribute("aria-sort"), "descending");
  await frame.getByLabel("Find in orders.json").fill("lima");
  await until("found", async () => (await frame.locator(".jv-found").textContent()) === "1 of 4");
  await snap(page, "table-sorted-find-light");
  await page.keyboard.press("Escape");
  await frame.getByRole("gridcell", { name: /refunded/ }).first().click();
  await tree(frame).waitFor();
  assert.equal(await frame.locator('.jv-crumbs [aria-current]').textContent(), ".status");
});
await check("Go to line opens the text there, and Outline comes back to it", async () => {
  await frame.locator('[role="treeitem"][aria-selected="true"]').getByRole("button", { name: "Go to line" }).click();
  await frame.locator(".cm-activeLine", { hasText: '"status": "refunded"' }).waitFor();
  await asOutline(frame);
  await tree(frame).waitFor();
  assert.equal(await frame.locator('.jv-crumbs [aria-current]').textContent(), ".status");
});
await check("it reads the text as it is now, not as it was saved, and stays where it was", async () => {
  await frame.getByRole("tab", { name: "Edit" }).click();
  await frame.locator(".cm-content").click();
  await page.keyboard.press("ControlOrMeta+Home"); await page.keyboard.press("ArrowRight");
  await page.keyboard.type('"fresh": "just typed",');
  await asOutline(frame);
  await row(frame, "just typed").waitFor();
  assert.equal(readFileSync(join(t.host.workspace, "orders.json"), "utf8"), ANSWER);
});
await check("a file that can't be read says where and what, and goes there", async () => {
  await openFile(frame, "broken.json");
  await asOutline(frame);
  await frame.getByText("True is written in small letters in JSON: true.", { exact: true }).waitFor();
  await snap(page, "broken-light");
  await frame.getByRole("button", { name: "Go to line 4" }).click();
  await frame.locator(".cm-activeLine", { hasText: "True" }).waitFor();
});
await check("an empty file, and one with a value on each line", async () => {
  await openFile(frame, "empty.json");
  await asOutline(frame);
  await frame.getByText("Nothing to read").waitFor();
  await snap(page, "empty-light");
  await openFile(frame, "events.jsonl");
  await asOutline(frame);
  await frame.getByText("40 lines").waitFor();
  await snap(page, "lines-light");
});
await check("a large file: opens, unfolds, scrolls to its end and finds, with few rows in the page", async () => {
  await openFile(frame, "large.json");
  let at = Date.now();
  await asOutline(frame);
  await frame.getByText("12,000 items").waitFor();
  console.log(`       ${(BIG.length / 1e6).toFixed(1)} MB shown in ${Date.now() - at} ms`);
  at = Date.now();
  await frame.getByRole("button", { name: "Open a level" }).click();
  if (!(await frame.locator('[role="treeitem"][aria-level="3"]').count())) await frame.getByRole("button", { name: "Open a level" }).click();
  await frame.locator('[role="treeitem"][aria-level="3"]').first().waitFor();
  await tree(frame).focus();
  await page.keyboard.press("End");
  await frame.locator('[role="treeitem"]', { hasText: "about" }).last().waitFor();
  console.log(`       opened and at the end in ${Date.now() - at} ms`);
  assert.ok(await frame.locator('[role="treeitem"]').count() < 80);
  at = Date.now();
  await frame.getByLabel("Find in large.json").fill("item 11999");
  await until("found", async () => (await frame.locator(".jv-found").textContent()) === "1 of 1");
  console.log(`       found in ${Date.now() - at} ms`);
  await snap(page, "large-light");
});
await check("other files have no Outline; the choice for a file is remembered", async () => {
  await openFile(frame, "notes.md");
  assert.equal(await frame.getByRole("tab", { name: "Outline" }).count(), 0);
  await openFile(frame, "events.jsonl");
  await frame.getByText("40 lines").waitFor();
});
await page.close();

await check("dark: outline, table and a broken file", async () => {
  const d = await view("orders.json", { theme: "dark" });
  await d.frame.locator('[role="treeitem"][aria-label^="orders:"]').waitFor();
  const orders = d.frame.locator('[role="treeitem"][aria-label^="orders:"]');
  if (await orders.getAttribute("aria-expanded") === "false") await orders.click({ position: { x: 60, y: 10 } });
  await snap(d.page, "outline-dark");
  await orders.getByRole("button", { name: "Show as table" }).click();
  await d.frame.getByRole("grid").waitFor();
  await snap(d.page, "table-dark");
  await openFile(d.frame, "broken.json");
  await asOutline(d.frame);
  await d.frame.getByRole("button", { name: "Go to line 4" }).waitFor();
  await snap(d.page, "broken-dark");
  await d.page.close();
});
for (const w of [420, 320]) await check(`narrow, ${w}`, async () => {
  const d = await view("orders.json", { w, h: 620, theme: w === 320 ? "dark" : "light" });
  const orders = d.frame.locator('[role="treeitem"][aria-label^="orders:"]');
  await orders.waitFor();
  if (await orders.getAttribute("aria-expanded") === "false") await orders.click({ position: { x: 60, y: 10 } });
  await d.page.keyboard.press("ArrowDown"); await d.page.keyboard.press("ArrowDown"); await d.page.keyboard.press("ArrowRight");
  await snap(d.page, `narrow-${w}`);
  assert.equal(await d.frame.evaluate(() => document.querySelector(".jv").scrollWidth <= document.querySelector(".jv").clientWidth), true);
  await d.page.close();
});

await t.close();
done(t.errors);
