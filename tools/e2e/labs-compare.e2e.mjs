// End-to-end check of Files' lab "Compare two files" (`labsCompare`) against the real Mini host: real worker, real folder on disk.
// `--binary <mini>` or MINI_E2E_BINARY; pictures go to MINI_SHOTS.
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import { check, done, setup, snap } from "./lib.mjs";

const t = await setup();
const APP = "dev.mini.files";
/** A small real PNG: soft bands of colour. */
const png = (w, h, seed) => {
  const crcs = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcs[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const body = Buffer.concat([Buffer.from(type), data]), len = Buffer.alloc(4), sum = Buffer.alloc(4); len.writeUInt32BE(data.length); sum.writeUInt32BE(crc(body)); return Buffer.concat([len, body, sum]); };
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const o = y * (w * 3 + 1) + 1 + x * 3, k = Math.floor((x + y) / 60) % 3; raw[o] = 90 + k * 45 + seed; raw[o + 1] = 140 + k * 20; raw[o + 2] = 130 - k * 25; }
  const head = Buffer.alloc(13); head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
};
try {
  assert.ok(t.host.install, "labs-compare.e2e.mjs needs the real host: pass --binary <path> or MINI_E2E_BINARY");
  const ws = t.host.workspace, day = 86_400;
  const put = (p, body, days = 1) => { mkdirSync(join(ws, p, ".."), { recursive: true }); writeFileSync(join(ws, p), body); const at = Date.now() / 1000 - days * day; utimesSync(join(ws, p), at, at); };
  const plan = (o) => `# Spring workshop\n\nA half day for the whole team, with a guest from the bakery.\n\n## Before the day\n\n- ${o.room} is booked from ${o.from} to 13:00\n- Twelve chairs, one long table\n- Coffee and fruit for everyone\n- Printed price lists on every seat\n${o.name}
## The morning

- 9:30 Welcome and a short round of names
- 9:50 What people told us this spring
- 10:30 Break
- 10:45 Work in three small groups
- 11:45 Each group shows one idea
- 12:15 ${o.close}

${o.who}
## The three groups

1. The summer menu: what stays, what goes
2. The counter: how to make the wait shorter
3. The window: what people see from the street

Each group has one hour, one large sheet of paper and a person who writes.
${o.after}
## After the day

- Photos of every sheet go into the shared folder
- One page with what we decided, by Friday
`;
  const filler = `\n## Who brings what\n\n${["the projector", "tape and pens", "the large sheets", "the first-aid box", "fruit", "name labels", "the camera", "a clock", "music", "the keys"].map((x, i) => `- ${["Priya", "Tomas", "Ana", "Jun"][i % 4]} brings ${x}`).join("\n")}\n`;
  const older = plan({ room: "The small hall", from: "9:00", name: "", close: "Close", who: filler, after: "" });
  const newer = plan({ room: "The garden room", from: "8:30", name: "- Name labels for the guests\n", close: "What happens next, and close", who: filler, after: "\nPriya walks between the groups and keeps the time.\n" });
  put("Workshop plan (copy).md", older, 9);
  put("Workshop plan.md", newer, 2);
  put("Workshop invitation.md", "Dear all\n", 3);
  put("Client list.csv", "Client,City\nHarbour cafe,Porto\n", 4);
  const orders = (rows) => `${["Order,Client,Item,Amount,Due", ...rows].join("\n")}\n`;
  const base = Array.from({ length: 18 }, (_, i) => `W-${101 + i},${["Harbour cafe", "North bakery", "Green grocer"][i % 3]},${["Menus", "Labels", "Window sign", "Price cards"][i % 4]},${40 + i * 7},2026-06-${String(2 + i).padStart(2, "0")}`);
  put("Orders June.csv", orders(base), 6);
  put("Archive/Orders June.csv", orders(base.map((r, i) => i === 3 ? r.replace(",61,", ",48,") : i === 12 ? r.replace("2026-06-14", "2026-06-10") : r).filter((_, i) => i !== 16).concat("W-140,Harbour cafe,Loyalty cards,85,2026-06-29")), 20);
  put("Sign draft.png", png(480, 300, 0), 5);
  put("Sign final.png", png(960, 600, 20), 1);
  put("Notes for Windows.txt", "Bring keys\r\nLock the back door\r\n", 3);
  put("Notes.txt", "Bring keys\nLock the back door\n", 3);
  put("Recording.m4a", Buffer.from(Array.from({ length: 6000 }, (_, i) => (i * 37) & 255)), 3);
  put("Recording copy.m4a", Buffer.from(Array.from({ length: 6000 }, (_, i) => (i * 37) & 255)), 3);

  const open = async (opts = {}) => {
    const v = await t.open(APP, { w: 1100, h: 760, settings: { labsCompare: true, labsPick: true, labsPreviews: true }, ...opts });
    await v.frame.waitForSelector(".file-row", { timeout: 20000 });
    return v;
  };
  const row = (f, name) => f.locator(".file-list .file-row", { has: f.locator(".file-name", { hasText: new RegExp(`^${name.replace(/[().]/g, "\\$&")}$`) }) });
  const sheet = (f) => f.getByRole("dialog", { name: "Compare two files" });
  const answer = (f) => sheet(f).locator(".cmp-answer h3").textContent();
  const start = async (f, name) => {
    await row(f, name).click();
    await f.getByRole("button", { name: `More for ${name}` }).click();
    await f.getByRole("menuitem", { name: "Compare with…" }).click();
    return f.getByRole("dialog", { name: `Compare ${name} with…` });
  };

  await check("switch off: nothing new in the menu or the bar", async () => {
    const { page, frame } = await open({ settings: { labsPick: true } });
    await row(frame, "Workshop plan.md").click();
    await frame.getByRole("button", { name: "More for Workshop plan.md" }).click();
    await frame.getByRole("menuitem", { name: "Rename file" }).waitFor();
    assert.equal(await frame.getByRole("menuitem", { name: "Compare with…" }).count(), 0);
    await page.close();
  });

  const { page, frame } = await open();
  await check("the picker puts the most alike name first; the comparison says which is newer and what differs", async () => {
    const pick = await start(frame, "Workshop plan.md");
    await pick.locator(".file-row").first().waitFor();
    assert.equal(await pick.locator(".file-row .file-name").first().textContent(), "Workshop plan (copy).md");
    assert.equal(await frame.evaluate(() => document.activeElement?.getAttribute("aria-label")), "Search for the other file");
    await snap(page, "compare-picker-light-wide");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    await sheet(frame).locator(".cmp-text").waitFor();
    assert.equal(await answer(frame), "4 places differ");
    assert.match(await sheet(frame).locator(".cmp-card").first().textContent(), /copy.*\n?.*Older/);
    assert.match(await sheet(frame).locator(".cmp-card").nth(1).textContent(), /Newer, by 7 days/);
    await snap(page, "compare-text-light-wide");
  });
  await check("keys go from place to place; equal lines open; Escape closes and gives the focus back", async () => {
    await page.keyboard.press("n"); await page.keyboard.press("n"); await page.keyboard.press("n");
    assert.equal(await sheet(frame).locator(".cmp-count").textContent(), "3 of 4");
    await page.keyboard.press("p");
    assert.equal(await sheet(frame).locator(".cmp-count").textContent(), "2 of 4");
    await snap(page, "compare-at-light-wide");
    await sheet(frame).getByRole("button", { name: /^Show \d+ equal lines$/ }).first().click();
    await sheet(frame).getByRole("button", { name: "Swap sides" }).click();
    await frame.waitForFunction(() => document.querySelector(".cmp-card strong")?.textContent === "Workshop plan.md");
    await page.keyboard.press("Escape");
    await sheet(frame).waitFor({ state: "detached" });
    assert.equal(await frame.evaluate(() => document.activeElement?.getAttribute("aria-label")), "More for Workshop plan.md");
    assert.equal(readFileSync(join(ws, "Workshop plan.md"), "utf8"), newer);
    assert.equal(readFileSync(join(ws, "Workshop plan (copy).md"), "utf8"), older);
  });
  await check("a CSV in another folder is found by searching and compared by row", async () => {
    const pick = await start(frame, "Orders June.csv");
    await pick.getByRole("textbox").fill("orders");
    await pick.locator(".file-sub", { hasText: "Archive" }).waitFor();
    await page.keyboard.press("Enter");
    await sheet(frame).locator(".cmp-table").waitFor();
    assert.equal(await answer(frame), "4 rows differ");
    await snap(page, "compare-rows-light-wide");
    await page.keyboard.press("Escape");
  });
  await check("two picked files: pictures side by side with their pixel sizes; same bytes; line endings", async () => {
    const both = async (a, b) => {
      await row(frame, a).click({ modifiers: ["Control"] }); await row(frame, b).click({ modifiers: ["Control"] });
      await frame.getByRole("group", { name: "Picked items" }).getByRole("button", { name: "Compare", exact: true }).click();
      await sheet(frame).locator(".cmp-answer").waitFor();
    };
    const leave = async () => { await page.keyboard.press("Escape"); await sheet(frame).waitFor({ state: "detached" }); await frame.getByRole("button", { name: "Let go of picked items" }).click(); };
    await row(frame, "Sign draft.png").click({ modifiers: ["Control"] }); await row(frame, "Sign final.png").click({ modifiers: ["Control"] });
    await snap(page, "compare-picked-light-wide");
    await frame.getByRole("button", { name: "Let go of picked items" }).click();
    await both("Sign draft.png", "Sign final.png");
    await sheet(frame).getByText(/^960 × 600/).waitFor(); await sheet(frame).getByText(/^480 × 300/).waitFor();
    assert.equal(await answer(frame), "Not the same picture file");
    await snap(page, "compare-pictures-light-wide");
    await leave();
    await both("Recording.m4a", "Recording copy.m4a"); assert.equal(await answer(frame), "The same"); await snap(page, "compare-same-light-wide"); await leave();
    await both("Notes.txt", "Notes for Windows.txt"); assert.equal(await answer(frame), "Only the line endings differ"); await leave();
    await page.close();
  });

  for (const [theme, w, h] of [["dark", 1100, 760], ["light", 420, 760], ["dark", 420, 760]]) {
    await check(`looks right: ${theme}, ${w} px`, async () => {
      const v = await open({ theme, w, h }), size = w > 600 ? "wide" : "narrow";
      const pick = await start(v.frame, "Workshop plan.md");
      await pick.locator(".file-row").first().waitFor();
      if (w < 600) await snap(v.page, `compare-picker-${theme}-${size}`);
      await pick.locator(".file-row").first().click();
      await sheet(v.frame).locator(".cmp-text").waitFor();
      await v.page.keyboard.press("n");
      await snap(v.page, `compare-text-${theme}-${size}`);
      assert.equal(await v.frame.evaluate(() => document.querySelector('[aria-label="Compare two files"]').scrollTop), 0, "the heading stays in sight");
      assert.ok(await v.frame.evaluate(() => { const b = document.querySelector(".cmp-body"); return b.scrollWidth <= b.clientWidth; }), "the text does not scroll sideways");
      await v.page.keyboard.press("Escape");
      if (w < 600) await v.frame.getByRole("button", { name: "Back to files" }).click();
      const other = await start(v.frame, "Orders June.csv");
      await other.getByRole("textbox").fill("orders");
      await other.locator(".file-sub", { hasText: "Archive" }).waitFor();
      await v.page.keyboard.press("Enter");
      await sheet(v.frame).locator(".cmp-table").waitFor();
      await snap(v.page, `compare-rows-${theme}-${size}`);
      await v.page.close();
    });
  }

  await check("a long file: 40,000 lines with changes all over open in a moment", async () => {
    const lines = Array.from({ length: 40_000 }, (_, i) => `reading ${i} at the counter was ${i * 3}`);
    put("Readings.txt", lines.join("\n"), 3); put("Readings 2.txt", lines.map((l, i) => i % 40 === 9 ? `${l} (checked)` : l).join("\n"), 1);
    const v = await open();
    const pick = await start(v.frame, "Readings.txt");
    await pick.locator(".file-row").first().waitFor();
    const began = Date.now();
    await pick.locator(".file-row").first().click();
    await sheet(v.frame).locator(".cmp-text").waitFor();
    console.log(`       compared and drawn in ${Date.now() - began} ms`);
    assert.equal(await answer(v.frame), "1,000 places differ");
    await sheet(v.frame).getByRole("button", { name: /^Show more/ }).scrollIntoViewIfNeeded();
    await v.page.close();
  });
} finally { await t.close(); }
done(t.errors);
