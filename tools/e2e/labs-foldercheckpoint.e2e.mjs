// End-to-end check of Files' lab "Keep a folder as it is now" (`labsFolderCheckpoint`) against the real Mini host: real worker, real
// folder on disk. `--binary <mini>` or MINI_E2E_BINARY; pictures go to MINI_SHOTS.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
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
  assert.ok(t.host.install, "labs-foldercheckpoint.e2e.mjs needs the real host: pass --binary <path> or MINI_E2E_BINARY");
  const ws = t.host.workspace, at = (p) => join(ws, "Spring fair", p);
  const put = (p, body) => { mkdirSync(join(at(p), ".."), { recursive: true }); writeFileSync(at(p), body); };
  /** Every file under the folder, byte for byte, but for what is never touched. */
  const all = (dir = join(ws, "Spring fair"), rel = "") => readdirSync(dir, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? all(join(dir, e.name), `${rel}${e.name}/`) : e.isFile() ? [[`${rel}${e.name}`, readFileSync(join(dir, e.name)).toString("base64")]] : []).sort((a, b) => a[0] < b[0] ? -1 : 1);
  const plan = "# Spring fair\n\n- Saturday 9:00 to 16:00\n- Stall 14, next to the bakery\n- Priya brings the price list\n- Tomas brings the banner\n\n## Costs\n\nStall 120\nBanner 80\nFlyers 45\n";
  const poster = png(480, 300, 0);
  const fill = () => {
    rmSync(join(ws, "Spring fair"), { recursive: true, force: true });
    put("Plan.md", plan);
    put("Price list.csv", "Item,Price\nLoaf,4.20\nBun,1.10\nTart,3.50\n");
    put("Artwork/Poster.png", poster);
    put("Artwork/Banner.png", png(600, 200, 20));
    put("Flyers/Flyer text.txt", "Fresh bread, Saturday from nine.\n");
    put("Flyers/Print shop.txt", "Ask for 200 copies by Thursday.\n");
    put(".env", "SHOP_KEY=example\n");
    symlinkSync("/tmp", at("Shared drive"));
  };
  /** What a clean-up or an agent might do. */
  const upset = () => {
    writeFileSync(at("Plan.md"), plan.replace("Stall 14", "Stall 9").replace("Banner 80\n", ""));
    writeFileSync(at("Artwork/Poster.png"), png(480, 300, 40));
    rmSync(at("Flyers"), { recursive: true });
    put("Notes from the agent.md", "I tidied this folder.\n");
    put("Old/Price list copy.csv", "Item,Price\nLoaf,4.00\n"); put("Old/Plan copy.md", "# Spring fair\n");
  };
  fill();
  mkdirSync(join(ws, "Suppliers")); writeFileSync(join(ws, "Suppliers/Contacts.txt"), "Mill: by phone\n");
  const open = async (opts = {}) => {
    const v = await t.open(APP, { w: 1100, h: 760, settings: { labsFolderCheckpoint: true }, ...opts });
    await v.frame.waitForSelector(".file-row", { timeout: 20000 });
    return v;
  };
  const row = (f, name) => f.locator(".file-list .file-row", { has: f.locator(".file-name", { hasText: new RegExp(`^${name}$`) }) });
  const enter = async (f) => { await row(f, "Spring fair").click(); await row(f, "Artwork").waitFor(); };
  const sheet = (f, name = "Spring fair") => f.getByRole("dialog", { name: `Keep or put back ${name}` });
  const show = async (f, name) => { await f.getByRole("button", { name: "More", exact: true }).click(); await f.getByRole("menuitem", { name: "Keep or put back this folder…" }).click(); await sheet(f, name).getByRole("button", { name: "Keep as it is now" }).waitFor(); };
  const since = (f) => sheet(f).getByRole("region", { name: "What changed since" });

  await check("switch off: the More menu is as before", async () => {
    const { page, frame } = await open({ settings: {} });
    await enter(frame);
    await frame.getByRole("button", { name: "More", exact: true }).click();
    await frame.getByRole("menuitem", { name: "Open Trash" }).waitFor();
    assert.equal(await frame.getByRole("menuitem", { name: /Keep or put back/ }).count(), 0);
    await page.close();
  });

  const { page, frame } = await open();
  const before = all();
  await check("keeps the folder with its pictures, by keyboard, and says what was left out", async () => {
    await enter(frame);
    await show(frame);
    await sheet(frame).getByText("Nothing kept yet").waitFor();
    await snap(page, "keep-empty-light-wide");
    await sheet(frame).getByRole("textbox", { name: /^Name/ }).fill("Before the clean-up");
    await page.keyboard.press("Enter");
    await sheet(frame).getByText(/^Kept “Spring fair” as it is now: 6 files, .* 2 items are not in it\.$/).waitFor();
    await since(frame).getByRole("heading", { name: "Nothing changed since then" }).waitFor();
    await since(frame).getByText("2 items were left out of this version").click();
    await since(frame).getByText("A link to another place").waitFor();
    await snap(page, "keep-kept-light-wide");
    assert.deepEqual(all(), before);
    const [id] = readdirSync(join(ws, ".mini-checkpoints")).filter((name) => name.startsWith("kf_"));
    assert.ok(readFileSync(join(ws, ".mini-checkpoints", id, "files/Artwork/Poster.png")).equals(poster));
    assert.ok(!existsSync(join(ws, ".mini-checkpoints", id, "files/.env")));
    await sheet(frame).getByRole("button", { name: "Keep as it is now" }).click();
    await sheet(frame).getByText("Nothing in “Spring fair” changed since “Before the clean-up” was kept, so it is already kept.").waitFor();
    await page.keyboard.press("Escape");
    await sheet(frame).waitFor({ state: "detached" });
  });

  await check("shows what changed, what is gone and what is new, with the difference in a text and a picture", async () => {
    await row(frame, "Plan.md").click();
    await frame.getByText("Stall 14, next to the bakery").first().waitFor();
    upset();
    await show(frame);
    await since(frame).getByRole("heading", { name: "2 files changed, 2 are gone and 2 are new since then" }).waitFor();
    await snap(page, "keep-changes-light-wide");
    await since(frame).getByRole("button", { name: "See difference in Plan.md" }).click();
    await since(frame).locator(".cmp-text").waitFor();
    assert.match(await since(frame).locator(".cmp-text").textContent(), /Stall 9/);
    await snap(page, "keep-difference-light-wide");
    await since(frame).getByRole("button", { name: "See difference in Poster.png" }).click();
    await since(frame).locator(".cmp-pics img").nth(1).waitFor();
    await snap(page, "keep-picture-light-wide");
    await since(frame).getByRole("button", { name: "Hide difference in Poster.png" }).click();
  });

  const upsetNow = all();
  await check("puts back all of it, new files to Trash, and one Undo takes it back byte for byte", async () => {
    await since(frame).getByRole("region", { name: "New" }).locator(".kept-head .mini-check").click();
    await sheet(frame).getByRole("button", { name: "Put back 4, move 2 to Trash" }).click();
    await sheet(frame).waitFor({ state: "detached" });
    assert.deepEqual(all(), before);
    assert.ok(existsSync(at(".env")) && existsSync(at("Shared drive")));
    // The open file shows what is on disk again.
    await frame.locator(".preview-content").getByText("Stall 14, next to the bakery").first().waitFor();
    await row(frame, "Flyers").waitFor();
    await snap(page, "keep-back-light-wide");
    await frame.locator(".file-list").focus();
    await page.keyboard.press("Control+z");
    await row(frame, "Old").waitFor();
    assert.deepEqual(all(), upsetNow);
    assert.ok(!existsSync(at("Flyers")));
  });

  await check("puts back only what is ticked; a file changed since the comparison is left and named", async () => {
    await show(frame);
    await since(frame).getByRole("button", { name: "See difference in Plan.md" }).waitFor();
    await since(frame).locator("li", { hasText: "Print shop.txt" }).locator(".mini-check").click();
    writeFileSync(at("Plan.md"), "Someone is writing here\n");
    await sheet(frame).getByRole("button", { name: "Put back 3 items" }).click();
    await sheet(frame).getByText("It changed since you compared").waitFor();
    assert.equal(readFileSync(at("Plan.md"), "utf8"), "Someone is writing here\n");
    assert.ok(existsSync(at("Flyers/Flyer text.txt")) && !existsSync(at("Flyers/Print shop.txt")) && existsSync(at("Notes from the agent.md")));
    assert.ok(readFileSync(at("Artwork/Poster.png")).equals(poster));
    // What was not put back is not ticked for the person a second time.
    await sheet(frame).getByRole("button", { name: "Put back", exact: true }).waitFor();
    await snap(page, "keep-left-light-wide");
    await page.keyboard.press("Escape");
  });

  await check("the workspace folder shows it among the others, and deleting asks", async () => {
    await frame.getByRole("button", { name: "Go to parent folder" }).click();
    await row(frame, "Suppliers").waitFor();
    assert.equal(await row(frame, "\\.mini-checkpoints").count(), 0);
    await show(frame, "the workspace folder");
    const mine = sheet(frame, "the workspace folder");
    await mine.getByText("Before the clean-up").waitFor();
    await mine.getByRole("button", { name: "Delete the kept version Before the clean-up" }).click();
    await frame.getByRole("dialog", { name: "Delete “Before the clean-up”?" }).waitFor();
    await snap(page, "keep-delete-light-wide");
    await frame.getByRole("button", { name: "Delete kept version", exact: true }).click();
    await mine.getByText("Nothing kept yet").waitFor();
    assert.deepEqual(readdirSync(join(ws, ".mini-checkpoints")), [".gitignore"]);
    assert.ok(existsSync(at("Plan.md")));
    await page.close();
  });

  for (const [theme, w, h] of [["dark", 1100, 760], ["light", 420, 760], ["dark", 420, 760]]) {
    await check(`looks right: ${theme}, ${w} px`, async () => {
      fill();
      const v = await open({ theme, w, h }), size = w > 600 ? "wide" : "narrow";
      await enter(v.frame);
      await show(v.frame);
      await sheet(v.frame).getByRole("textbox", { name: /^Name/ }).fill(`Before the clean-up ${theme} ${size}`);
      await sheet(v.frame).getByRole("button", { name: "Keep as it is now" }).click();
      await sheet(v.frame).getByText(/^Kept “Spring fair”|so it is already kept/).waitFor();
      await since(v.frame).getByRole("heading", { name: "Nothing changed since then" }).waitFor();
      await v.page.keyboard.press("Escape");
      upset();
      await show(v.frame);
      await since(v.frame).getByRole("button", { name: "See difference in Plan.md" }).waitFor();
      await snap(v.page, `keep-changes-${theme}-${size}`);
      await since(v.frame).getByRole("button", { name: "See difference in Plan.md" }).click();
      await since(v.frame).locator(".cmp-text").waitFor();
      await since(v.frame).locator(".cmp-text").scrollIntoViewIfNeeded();
      await snap(v.page, `keep-difference-${theme}-${size}`);
      assert.ok(await v.frame.evaluate(() => [...document.querySelectorAll(".mini-sheet *")].every((el) => el.closest(".sr-only") || el.closest(".cmp-body") || el.scrollWidth <= el.clientWidth + 1 || getComputedStyle(el).overflow !== "auto")), "nothing scrolls sideways");
      await v.page.close();
    });
  }

  await check("a large folder: 1,500 files and 60 MB are kept and put back in a moment", async () => {
    const big = join(ws, "Archive");
    mkdirSync(big);
    for (let i = 0; i < 1496; i++) { if (i % 50 === 0) mkdirSync(join(big, `Box ${i / 50}`)); writeFileSync(join(big, `Box ${Math.floor(i / 50)}`, `Letter ${i}.txt`), `letter ${i}\n`.repeat(40)); }
    for (let i = 0; i < 4; i++) writeFileSync(join(big, `Film ${i}.bin`), Buffer.alloc(15 * 1024 * 1024, i + 1));
    const v = await open();
    await row(v.frame, "Archive").click(); await row(v.frame, "Box 0").waitFor();
    await show(v.frame, "Archive");
    let began = Date.now();
    await sheet(v.frame, "Archive").getByRole("button", { name: "Keep as it is now" }).click();
    await sheet(v.frame, "Archive").getByText(/^Kept “Archive” as it is now: 1,500 files/).waitFor({ timeout: 60000 });
    console.log(`       kept in ${Date.now() - began} ms`);
    for (let i = 0; i < 20; i++) rmSync(join(big, `Box ${i}`), { recursive: true });
    renameSync(join(big, "Film 0.bin"), join(big, "Film zero.bin"));
    await v.page.keyboard.press("Escape");
    await show(v.frame, "Archive");
    const button = sheet(v.frame, "Archive").getByRole("button", { name: "Put back 1,001 items" });
    await button.waitFor();
    began = Date.now();
    await button.click();
    await sheet(v.frame, "Archive").waitFor({ state: "detached", timeout: 60000 });
    console.log(`       put back in ${Date.now() - began} ms`);
    assert.equal(statSync(join(big, "Film 0.bin")).size, 15 * 1024 * 1024);
    assert.equal(readdirSync(join(big, "Box 3")).length, 50);
    await v.page.close();
  });
} finally { await t.close(); }
done(t.errors);
