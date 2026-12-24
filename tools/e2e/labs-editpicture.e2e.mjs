// End-to-end check of Files' lab "Crop and resize a picture" (`labsPictureEdit`) against the real Mini host: real worker, real
// pictures on disk, drawn and written by a real browser. `--binary <mini>` or MINI_E2E_BINARY; pictures go to MINI_SHOTS.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { check, done, setup, snap } from "./lib.mjs";

const t = await setup();
const APP = "dev.mini.files";

/** Paint a harbour at dusk and write it as a real picture. The four corners are plainly red, green, blue and yellow when `corners`. */
const painter = await t.browser.newPage();
const paint = async (w, h, { type = "image/jpeg", quality = .92, corners = false, logo = false } = {}) => Buffer.from(await painter.evaluate(async ({ w, h, type, quality, corners, logo }) => {
  const c = document.createElement("canvas"); c.width = w; c.height = h;
  const x = c.getContext("2d"), u = Math.min(w, h) / 1000;
  let seed = 7; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  if (logo) {
    x.lineWidth = 60 * u; x.strokeStyle = "#1d5b66"; x.beginPath(); x.arc(w / 2, h / 2, 330 * u, 0, 7); x.stroke();
    x.fillStyle = "#e0793a"; x.beginPath(); x.moveTo(w / 2, h / 2 - 230 * u); x.lineTo(w / 2 + 170 * u, h / 2 + 90 * u); x.lineTo(w / 2, h / 2 + 90 * u); x.fill();
    x.fillStyle = "#1d5b66"; x.fillRect(w / 2 - 210 * u, h / 2 + 130 * u, 420 * u, 50 * u);
  } else {
    const sky = x.createLinearGradient(0, 0, 0, h * .56); sky.addColorStop(0, "#2b4a78"); sky.addColorStop(.55, "#c98a7b"); sky.addColorStop(1, "#f6c98a");
    x.fillStyle = sky; x.fillRect(0, 0, w, h * .56);
    x.fillStyle = "#fff0c9"; x.beginPath(); x.arc(w * .68, h * .44, 46 * u, 0, 7); x.fill();
    const hills = (y, tall, colour, steps) => { x.fillStyle = colour; x.beginPath(); x.moveTo(0, h * .56); for (let i = 0; i <= steps; i++) x.lineTo((w * i) / steps, h * y - Math.abs(Math.sin(i * 1.3) + Math.sin(i * .47)) * tall * u); x.lineTo(w, h * .56); x.fill(); };
    hills(.52, 70, "#6d6f8f", 40); hills(.55, 34, "#3f4c66", 60);
    const sea = x.createLinearGradient(0, h * .56, 0, h); sea.addColorStop(0, "#d99c7c"); sea.addColorStop(.25, "#5f6f8d"); sea.addColorStop(1, "#1c2f4a");
    x.fillStyle = sea; x.fillRect(0, h * .56, w, h);
    for (let i = 0; i < 900; i++) { const y = h * (.565 + .43 * rnd() ** 1.4), near = (y / h - .56) / .44; x.fillStyle = `rgba(255,${200 + rnd() * 50 | 0},170,${.05 + rnd() * .22})`; x.fillRect(w * (.68 + (rnd() - .5) * (.3 + near)), y, (8 + 90 * near) * u * rnd(), (1 + 4 * near) * u); }
    for (let i = 0; i < 17; i++) { const bw = (34 + rnd() * 26) * u, bh = (50 + rnd() * 60) * u, bx = w * .02 + i * 40 * u; x.fillStyle = ["#d8cbb5", "#c56f52", "#e7dfce", "#7d93a5", "#caa15e"][i % 5]; x.fillRect(bx, h * .56 - bh, bw, bh); x.fillStyle = "#51342c"; x.fillRect(bx, h * .56 - bh - 9 * u, bw, 10 * u); x.fillStyle = "#ffe3a1"; for (let k = 0; k < 4; k++) x.fillRect(bx + (6 + (k % 2) * 15) * u, h * .56 - bh + (12 + (k >> 1) * 22) * u, 8 * u, 11 * u); }
    const boat = (bx, by, s, hull) => { x.fillStyle = hull; x.beginPath(); x.moveTo(bx - 90 * s, by); x.lineTo(bx + 100 * s, by); x.lineTo(bx + 70 * s, by + 34 * s); x.lineTo(bx - 70 * s, by + 34 * s); x.fill(); x.fillStyle = "#f4efe4"; x.beginPath(); x.moveTo(bx, by - 190 * s); x.lineTo(bx + 82 * s, by - 16 * s); x.lineTo(bx, by - 16 * s); x.fill(); x.fillStyle = "#d9cdb9"; x.beginPath(); x.moveTo(bx - 8 * s, by - 170 * s); x.lineTo(bx - 60 * s, by - 16 * s); x.lineTo(bx - 8 * s, by - 16 * s); x.fill(); x.fillStyle = "#3a2a22"; x.fillRect(bx - 5 * s, by - 196 * s, 5 * s, 198 * s); };
    boat(w * .44, h * .74, 1.5 * u, "#a63d2f"); boat(w * .82, h * .66, .8 * u, "#274b57"); boat(w * .2, h * .67, .6 * u, "#d9a441");
    const d = x.getImageData(0, 0, w, h); for (let i = 0; i < d.data.length; i += 4) { const n = (rnd() - .5) * 9; d.data[i] += n; d.data[i + 1] += n; d.data[i + 2] += n; } x.putImageData(d, 0, 0);
  }
  if (corners) [["#d00000", 0, 0], ["#00a000", 1, 0], ["#0000d0", 0, 1], ["#e0d000", 1, 1]].forEach(([f, a, b]) => { x.fillStyle = f; x.fillRect(a * w * .75, b * h * .75, w * .25, h * .25); });
  const blob = await new Promise((r) => c.toBlob(r, type, quality)), bytes = new Uint8Array(await blob.arrayBuffer());
  let s = ""; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s);
}, { w, h, type, quality, corners, logo }), "base64");
/** The camera's own details, put into a JPEG: which way up it was held, and where it was. */
const camera = (jpeg, { turn = 1, place = false } = {}) => {
  const entries = [[0x0112, 3, 1, turn << 16]], b = Buffer.alloc(place ? 148 : 26);
  if (place) entries.push([0x8825, 4, 1, 38]);
  b.write("MM"); b.writeUInt16BE(42, 2); b.writeUInt32BE(8, 4); b.writeUInt16BE(entries.length, 8);
  entries.forEach(([tag, type, n, v], i) => { const o = 10 + i * 12; b.writeUInt16BE(tag, o); b.writeUInt16BE(type, o + 2); b.writeUInt32BE(n, o + 4); b.writeUInt32BE(v >>> 0, o + 8); });
  if (place) {
    b.writeUInt16BE(4, 38);
    [[1, 2, 2, 0x4e000000], [2, 5, 3, 96], [3, 2, 2, 0x57000000], [4, 5, 3, 120]].forEach(([tag, type, n, v], i) => { const o = 40 + i * 12; b.writeUInt16BE(tag, o); b.writeUInt16BE(type, o + 2); b.writeUInt32BE(n, o + 4); b.writeUInt32BE(v, o + 8); });
    [41, 1, 8, 1, 30, 1, 8, 1, 36, 1, 40, 1].forEach((v, i) => { b.writeUInt32BE(v, 96 + i * 4); });
  }
  const head = Buffer.alloc(4); head.writeUInt16BE(0xffe1); head.writeUInt16BE(b.length + 8, 2);
  return Buffer.concat([jpeg.subarray(0, 2), head, Buffer.from("Exif\0\0"), b, jpeg.subarray(2)]);
};
/** Size and corner colours of a picture as a browser draws it. */
const look = (bytes) => painter.evaluate(async (b64) => {
  const i = new Image(); i.src = `data:;base64,${b64}`; await i.decode();
  const c = document.createElement("canvas"); c.width = i.naturalWidth; c.height = i.naturalHeight; const x = c.getContext("2d"); x.drawImage(i, 0, 0);
  const at = (px, py) => { const [r, g, b, a] = x.getImageData(px * (c.width - 1) | 0, py * (c.height - 1) | 0, 1, 1).data; return a < 9 ? "clear" : r > 200 && g > 200 && b > 200 ? "white" : r > 170 && g > 160 ? "yellow" : r > 150 ? "red" : g > 110 ? "green" : b > 150 ? "blue" : `${r},${g},${b}`; };
  return { w: c.width, h: c.height, corners: [at(.06, .06), at(.94, .06), at(.06, .94), at(.94, .94)] };
}, bytes.toString("base64"));

try {
  assert.ok(t.host.install, "labs-editpicture.e2e.mjs needs the real host: pass --binary <path> or MINI_E2E_BINARY");
  const ws = t.host.workspace;
  const put = (p, body) => { mkdirSync(join(ws, p, ".."), { recursive: true }); writeFileSync(join(ws, p), body); };
  const disk = (p) => readFileSync(join(ws, p));
  const harbour = camera(await paint(4032, 3024), { place: true });
  put("Harbour at dusk.jpg", harbour);
  put("Studio logo.png", await paint(900, 900, { type: "image/png", logo: true }));
  put("Menu board.webp", await paint(1200, 800, { type: "image/webp" }));
  put("Signs/Corner sign.jpg", await paint(1200, 800, { corners: true, quality: .95 }));
  for (let turn = 1; turn <= 8; turn++) put(`Turned/Held ${turn}.jpg`, camera(await paint(600, 400, { corners: true, quality: .95 }), { turn }));
  put("Price list.md", "# Prices\n\nSail, 1 hour: 40\n");
  put("Icon.svg", '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><circle cx="20" cy="20" r="18"/></svg>');
  put("Broken.jpg", Buffer.from("not a picture at all"));
  const frame1 = [0x2c, 0, 0, 0, 0, 2, 0, 2, 0, 0, 2, 3, 0x44, 0x02, 0x05, 0];
  put("Waving.gif", Buffer.from([...Buffer.from("GIF89a"), 2, 0, 2, 0, 0x80, 0, 0, 200, 40, 30, 255, 255, 255, 0x21, 0xf9, 4, 0, 10, 0, 0, 0, ...frame1, 0x21, 0xf9, 4, 0, 10, 0, 0, 0, ...frame1, 0x3b]));
  await painter.bringToFront();

  const open = async (opts = {}) => {
    const v = await t.open(APP, { w: 1100, h: 760, settings: { labsPictureEdit: true, labsPreviews: true }, ...opts });
    await v.frame.waitForSelector(".file-row", { timeout: 20000 });
    return v;
  };
  const row = (f, name) => f.locator(".file-list .file-row", { has: f.locator(".file-name", { hasText: new RegExp(`^${name.replace(/[().]/g, "\\$&")}$`) }) });
  const dialog = (f) => f.getByRole("dialog", { name: "Edit picture" });
  const weighed = (f) => f.waitForFunction(() => { const r = document.querySelector(".pe-result"); return r && !r.hasAttribute("data-waiting"); }, undefined, { timeout: 20000 });
  const facts = (f) => dialog(f).locator(".pe-facts").textContent();
  const viaMenu = async (f, name) => {
    await row(f, name).click();
    await f.getByRole("button", { name: `More for ${name}` }).click();
    await f.getByRole("menuitem", { name: "Edit picture…" }).click();
    await dialog(f).locator(".pe-crop").waitFor({ timeout: 20000 });
    await weighed(f);
  };
  const saved = async (f, name) => { await dialog(f).getByRole("button", { name: "Save a copy", exact: true }).click(); await dialog(f).waitFor({ state: "detached", timeout: 20000 }); await f.waitForFunction((n) => document.querySelector(".preview-title h2")?.textContent === n, name); };

  await check("switch off: nothing new in the preview or the menu", async () => {
    const { page, frame } = await open({ settings: { labsPreviews: true } });
    await row(frame, "Harbour at dusk.jpg").click();
    await frame.locator(".pv-stage img").waitFor();
    assert.equal(await frame.getByText("Edit picture…").count(), 0);
    await frame.getByRole("button", { name: "More for Harbour at dusk.jpg" }).click();
    await frame.getByRole("menuitem", { name: "Rename file" }).waitFor();
    assert.equal(await frame.getByRole("menuitem", { name: "Edit picture…" }).count(), 0);
    await page.close();
  });

  const { page, frame } = await open();
  await check("a 12 million pixel photo opens from its preview; the crop has the keyboard; the place is spoken of", async () => {
    await row(frame, "Harbour at dusk.jpg").click();
    await frame.locator(".pv-stage img").waitFor();
    await snap(page, "editpicture-preview-light-wide");
    const began = Date.now();
    await frame.getByRole("button", { name: "Edit picture…" }).click();
    await dialog(frame).locator(".pe-crop").waitFor({ timeout: 20000 });
    console.log(`       open in ${Date.now() - began} ms, ${(harbour.length / 1048576).toFixed(1)} MB`);
    await weighed(frame);
    console.log(`       weighed in ${Date.now() - began} ms: ${await dialog(frame).locator(".pe-weight").textContent()}`);
    assert.ok(await frame.evaluate(() => document.activeElement.classList.contains("pe-crop")));
    await dialog(frame).getByText("The copy leaves out where it was taken.").waitFor();
    await snap(page, "editpicture-open-light-wide");
  });
  await check("dragging moves a side and the whole crop, with thirds while it lasts; Escape lets go; Undo takes one drag at a time", async () => {
    const crop = dialog(frame).locator(".pe-crop"), box = await crop.boundingBox();
    await page.mouse.move(box.x + box.width - 1, box.y + box.height - 1);
    await page.mouse.down(); await page.mouse.move(box.x + box.width * .7, box.y + box.height * .8, { steps: 6 });
    await snap(page, "editpicture-drag-light-wide");
    assert.equal(await crop.getAttribute("data-active"), "");
    await page.mouse.up();
    const cut = await crop.getAttribute("aria-label");
    const small = await crop.boundingBox();
    await page.mouse.move(small.x + small.width / 2, small.y + small.height / 2);
    await page.mouse.down(); await page.mouse.move(small.x + small.width / 2 + 60, small.y + small.height / 2 + 40, { steps: 4 });
    const there = await crop.boundingBox();
    assert.ok(Math.abs(there.x - small.x - 60) < 2 && Math.abs(there.y - small.y - 40) < 2, JSON.stringify([small, there]));
    await page.keyboard.press("Escape");
    assert.ok(Math.abs((await crop.boundingBox()).x - small.x) < 1, "Escape puts the crop back");
    assert.equal(await dialog(frame).count(), 1);
    await page.mouse.up();
    assert.equal(await crop.getAttribute("aria-label"), cut);
    await page.keyboard.press("Control+z");
    assert.equal(await crop.getAttribute("aria-label"), "Crop, 4,032 by 3,024");
    await page.keyboard.press("Control+Shift+z");
    assert.equal(await crop.getAttribute("aria-label"), cut);
    await page.keyboard.press("Control+z");
  });
  await check("a shape and the web size; the copy lands beside the picture, chosen, with no camera details", async () => {
    await dialog(frame).getByRole("radio", { name: "Square" }).click();
    assert.equal(await dialog(frame).locator(".pe-crop").getAttribute("aria-label"), "Crop, 3,024 by 3,024");
    await dialog(frame).getByRole("radio", { name: "16:9", exact: true }).click();
    await dialog(frame).locator(".mini-radio", { hasText: "For the web, 1600 px" }).click();
    await weighed(frame);
    assert.match(await facts(frame), /^1,600 × 900 · JPEG · Harbour at dusk edited\.jpg$/);
    await snap(page, "editpicture-web-light-wide");
    const said = await dialog(frame).locator(".pe-weight strong").textContent();
    assert.doesNotMatch(said, /about/);
    await saved(frame, "Harbour at dusk edited.jpg");
    const copy = disk("Harbour at dusk edited.jpg"), seen = await look(copy);
    assert.deepEqual([seen.w, seen.h], [1600, 900]);
    assert.ok(copy.length < harbour.length / 3);
    assert.equal(said, `${(copy.length / 1024).toFixed(1)} KB`, "what was said is what was written");
    assert.equal(copy.includes("Exif"), false);
    assert.ok(disk("Harbour at dusk.jpg").equals(harbour), "the picture itself is untouched");
    await page.getByText(/Saved Harbour at dusk edited\.jpg, [\d.]+ KB/).waitFor();
    await frame.locator(".pv-stage img").waitFor();
    await snap(page, "editpicture-saved-light-wide");
  });
  await check("Undo moves the copy to Trash; a name in use gets a number", async () => {
    await viaMenu(frame, "Harbour at dusk edited.jpg");
    assert.match(await facts(frame), /Harbour at dusk edited 2\.jpg$/);
    await dialog(frame).locator(".mini-radio", { hasText: "Small, 800 px" }).click();
    await saved(frame, "Harbour at dusk edited 2.jpg");
    assert.deepEqual([(await look(disk("Harbour at dusk edited 2.jpg"))).w], [800]);
    await frame.locator(".file-list").focus();
    await page.waitForTimeout(400); // the closing editor is still on its way out
    await page.keyboard.press("Control+z");
    await row(frame, "Harbour at dusk edited 2.jpg").waitFor({ state: "detached" });
    assert.equal(existsSync(join(ws, "Harbour at dusk edited 2.jpg")), false);
    assert.equal(existsSync(join(ws, "Harbour at dusk edited.jpg")), true);
  });
  await check("the size said for a large copy is close to what is written; formats as the browser really writes them", async () => {
    const formats = { jpeg: "JPEG", webp: "WebP", png: "PNG" };
    await viaMenu(frame, "Harbour at dusk.jpg");
    for (const [kind, word] of Object.entries(formats)) {
      await dialog(frame).getByRole("radio", { name: word, exact: true }).click();
      await weighed(frame);
      const words = await dialog(frame).locator(".pe-weight strong").textContent();
      assert.match(words, /^about [\d.]+ [KM]B$/);
      if (kind === "png") { await snap(page, "editpicture-png-light-wide"); await dialog(frame).getByText("Files can save up to 10 MB at a time. Make it smaller first.").waitFor(); }
      const real = await painter.evaluate(async ({ b64, kind }) => { const i = new Image(); i.src = `data:image/jpeg;base64,${b64}`; await i.decode(); const c = document.createElement("canvas"); c.width = i.naturalWidth; c.height = i.naturalHeight; c.getContext("2d").drawImage(i, 0, 0); return (await new Promise((r) => c.toBlob(r, `image/${kind}`, .8))).size; }, { b64: harbour.toString("base64"), kind });
      const guess = Number.parseFloat(words.slice(6)) * (words.endsWith("MB") ? 1048576 : 1024);
      console.log(`       ${word}: said ${words}, really ${(real / 1048576).toFixed(1)} MB`);
      assert.ok(Math.abs(guess / real - 1) < .25, `${word}: ${guess} against ${real}`);
    }
    await dialog(frame).getByRole("button", { name: "Save a copy", exact: true }).click();
    await dialog(frame).getByText(/^Nothing was saved\. The copy would be [\d.]+ MB/).waitFor({ timeout: 30000 });
    await snap(page, "editpicture-toolarge-light-wide");
    await dialog(frame).getByRole("radio", { name: "JPEG", exact: true }).click();
    const began = Date.now();
    await saved(frame, "Harbour at dusk edited 2.jpg");
    console.log(`       full size saved in ${Date.now() - began} ms`);
    const seen = await look(disk("Harbour at dusk edited 2.jpg"));
    assert.deepEqual([seen.w, seen.h], [4032, 3024]);
  });
  await check("leaving with changes asks once, in place; Escape goes back to editing; nothing is written", async () => {
    const before = readdirSync(ws).length;
    await viaMenu(frame, "Studio logo.png");
    await page.keyboard.press("Shift+ArrowLeft"); await page.keyboard.press("ArrowRight");
    await page.keyboard.press("Escape");
    await dialog(frame).getByText(/^Leave without saving a copy/).waitFor();
    await snap(page, "editpicture-leave-light-wide");
    await page.keyboard.press("Escape");
    await dialog(frame).getByRole("button", { name: "Save a copy", exact: true }).waitFor();
    await dialog(frame).getByRole("radio", { name: "JPEG", exact: true }).click();
    await dialog(frame).getByText("See-through parts turn white, because JPEG can't keep them.").waitFor();
    await weighed(frame);
    await snap(page, "editpicture-clear-light-wide");
    await saved(frame, "Studio logo edited.jpg");
    assert.equal((await look(disk("Studio logo edited.jpg"))).corners[0], "white");
    await viaMenu(frame, "Studio logo.png");
    await page.keyboard.press("Escape");
    await dialog(frame).waitFor({ state: "detached" });
    assert.equal(await frame.evaluate(() => document.activeElement?.getAttribute("aria-label")), "More for Studio logo.png");
    assert.equal(readdirSync(ws).length, before + 1);
  });
  await check("an icon is shown large enough to cut, and saved at its own size", async () => {
    put("Tab icon.png", await paint(24, 24, { type: "image/png", logo: true }));
    await row(frame, "Tab icon.png").waitFor();
    await viaMenu(frame, "Tab icon.png");
    assert.ok((await dialog(frame).locator(".pe-crop").boundingBox()).width > 200);
    await page.keyboard.press("Shift+ArrowLeft"); await page.keyboard.press("Shift+ArrowUp");
    await snap(page, "editpicture-icon-light-wide");
    await saved(frame, "Tab icon edited.png");
    const seen = await look(disk("Tab icon edited.png"));
    assert.deepEqual([seen.w, seen.h, seen.corners[0]], [23, 23, "clear"]);
  });
  await check("all by keyboard: typed numbers, arrows, Tab to the button", async () => {
    await viaMenu(frame, "Menu board.webp");
    await dialog(frame).getByRole("button", { name: "Type the numbers" }).press("Enter");
    await dialog(frame).getByLabel("Crop width").fill("600");
    await dialog(frame).getByLabel("Crop height").fill("400");
    await dialog(frame).getByLabel("From the left").fill("200");
    await dialog(frame).locator(".pe-crop").focus();
    await page.keyboard.press("ArrowDown"); await page.keyboard.press("ArrowDown");
    assert.equal(await dialog(frame).getByLabel("From the top").inputValue(), "24");
    await dialog(frame).getByLabel("Width", { exact: true }).fill("300");
    assert.equal(await dialog(frame).getByLabel("Height", { exact: true }).inputValue(), "200");
    await weighed(frame);
    await snap(page, "editpicture-numbers-light-wide");
    await dialog(frame).getByRole("button", { name: "Save a copy", exact: true }).press("Enter");
    await dialog(frame).waitFor({ state: "detached" });
    const bytes = disk("Menu board edited.webp"), seen = await look(bytes);
    assert.deepEqual([seen.w, seen.h, bytes.subarray(8, 12).toString()], [300, 200, "WEBP"]);
  });
  await check("a photo held any of eight ways is saved the way it is seen; turns and flips too", async () => {
    const v = await open({ params: { folder: "Turned" } });
    for (let turn = 1; turn <= 8; turn++) {
      const name = `Held ${turn}.jpg`, was = await look(disk(`Turned/${name}`));
      await viaMenu(v.frame, name);
      await saved(v.frame, `Held ${turn} edited.jpg`);
      const now = await look(disk(`Turned/Held ${turn} edited.jpg`));
      assert.deepEqual(now, was, name);
      if (turn >= 5) assert.deepEqual([now.w, now.h], [400, 600]);
    }
    await viaMenu(v.frame, "Held 1.jpg"); // red green / blue yellow
    await dialog(v.frame).getByRole("button", { name: "Turn right" }).click();
    await dialog(v.frame).getByRole("button", { name: "Flip" }).click();
    await saved(v.frame, "Held 1 edited 2.jpg");
    assert.deepEqual(await look(disk("Turned/Held 1 edited 2.jpg")), { w: 400, h: 600, corners: ["red", "blue", "green", "yellow"] });
    await v.page.close();
  });
  await check("what can't be edited says so: SVG not offered, a broken file, a moving GIF", async () => {
    await row(frame, "Icon.svg").click();
    await frame.getByRole("button", { name: "More for Icon.svg" }).click();
    await frame.getByRole("menuitem", { name: "Rename file" }).waitFor();
    assert.equal(await frame.getByText("Edit picture…").count(), 0);
    await page.keyboard.press("Escape");
    await row(frame, "Broken.jpg").click();
    await frame.getByRole("button", { name: "Edit picture…" }).click();
    await dialog(frame).getByText("The file may be damaged, or in a format Mini can't draw.", { exact: true }).waitFor();
    await snap(page, "editpicture-broken-light-wide");
    await dialog(frame).getByRole("button", { name: "Close" }).last().click();
    await viaMenu(frame, "Waving.gif");
    await dialog(frame).getByText("This picture moves. The copy keeps only its first picture.").waitFor();
    await page.keyboard.press("Escape");
    await page.close();
  });
  await check("a photo over 10 MB can be made smaller, though Files can't show it; previews switched off", async () => {
    const big = Buffer.concat([harbour, Buffer.alloc(12 * 1024 * 1024 - harbour.length)]);
    put("Wide shot.jpg", big);
    const v = await open({ settings: { labsPictureEdit: true } });
    await row(v.frame, "Wide shot.jpg").click();
    await v.frame.getByRole("button", { name: "Edit picture…" }).waitFor();
    await snap(v.page, "editpicture-nopreview-light-wide");
    await v.frame.getByRole("button", { name: "Edit picture…" }).click();
    await dialog(v.frame).locator(".pe-crop").waitFor({ timeout: 20000 });
    await dialog(v.frame).locator(".mini-radio", { hasText: "For the web, 1600 px" }).click();
    await weighed(v.frame);
    await saved(v.frame, "Wide shot edited.jpg");
    assert.equal((await look(disk("Wide shot edited.jpg"))).w, 1600);
    await v.page.close();
  });
  for (const [theme, w, h] of [["dark", 1100, 760], ["light", 380, 760], ["dark", 380, 760], ["light", 760, 560]]) {
    await check(`looks right: ${theme}, ${w} px`, async () => {
      const v = await open({ theme, w, h }), size = `${theme}-${w}`;
      await viaMenu(v.frame, "Harbour at dusk.jpg");
      await dialog(v.frame).getByRole("radio", { name: "4:3" }).click();
      const crop = dialog(v.frame).locator(".pe-crop");
      for (let i = 0; i < 14; i++) await crop.press("Shift+ArrowLeft");
      for (let i = 0; i < 6; i++) await crop.press("ArrowRight");
      await dialog(v.frame).locator(".mini-radio", { hasText: "For the web, 1600 px" }).click();
      await crop.press("ArrowDown");
      await weighed(v.frame);
      await snap(v.page, `editpicture-${size}`);
      assert.ok(await v.frame.evaluate(() => { const d = document.querySelector(".pe-dialog"); return d.scrollWidth <= d.clientWidth && [...d.querySelectorAll(".pe-panel, .pe-bar, .df")].every((e) => e.scrollWidth <= e.clientWidth); }), "nothing runs over sideways");
      await v.page.close();
    });
  }
} finally { await t.close(); }
done(t.errors);
