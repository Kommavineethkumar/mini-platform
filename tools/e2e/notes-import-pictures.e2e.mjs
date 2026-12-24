// Pictures that come along when notes are imported (Notes, "Pictures in notes" on), against the real built packages and host: a
// ZIP with real PNGs is chosen in the window, Files keeps them on disk, the notes show them where they stood, and the way back.
// Run with node 22.18 or newer (it reads ui/bring's TypeScript). `--binary <mini>` is needed.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { crc32, deflateSync } from "node:zlib";
import { zipFile } from "../../ui/bring/src/zip.ts";
import { check, done, setup, snap } from "./lib.mjs";

const APP = "dev.mini.notes", on = { labsPictures: true };

/** A drawn landscape as a PNG file: sky, sun and hills in the colours given. */
function landscape(w, h, sky, hill, seed) {
  const row = w * 3 + 1, raw = Buffer.alloc(row * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const far = h * .62 + Math.sin(x / w * 5 + seed) * h * .09, near = h * .78 + Math.sin(x / w * 8 + seed * 2) * h * .06;
    const sun = Math.hypot(x - w * .72, y - h * .3) < h * .1, t = y / h;
    const c = y > near ? hill.map((v) => v * .7) : y > far ? hill : sun ? [255, 244, 214] : sky.map((v) => v + (255 - v) * t * .8);
    for (let i = 0; i < 3; i++) raw[y * row + 1 + x * 3 + i] = Math.min(255, Math.round(c[i]));
  }
  const chunk = (type, data) => { const body = Buffer.concat([Buffer.from(type), data]), out = Buffer.alloc(body.length + 8); out.writeUInt32BE(data.length); body.copy(out, 4); out.writeUInt32BE(crc32(body), body.length + 4); return out; };
  const head = Buffer.alloc(13); head.writeUInt32BE(w); head.writeUInt32BE(h, 4); head.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}
const harbour = landscape(1200, 700, [92, 150, 205], [58, 110, 96], 1), tower = landscape(900, 900, [214, 138, 96], [92, 72, 104], 3), door = landscape(700, 500, [120, 170, 160], [150, 120, 80], 5);
const VAULT = Buffer.from(zipFile([
  ["Trip/.obsidian/app.json", "{}"],
  ["Trip/Lisbon.md", "# Four days in Lisbon\n\nWe took the ferry across at six, with the whole city behind us.\n\n![[harbour.png]]\n\nThe next morning we climbed up before the heat.\n\n![[tower.png|300]]\n![[old map.svg]]\n\nThen lunch. See [[Packing]].\n"],
  ["Trip/Packing.md", "# Packing\n\n- [ ] Hat\n- [ ] Ferry tickets ![](files/harbour.png)\n\n![](files/lost.png)\n"],
  ["Trip/files/harbour.png", harbour], ["Trip/tower.png", tower], ["Trip/old map.svg", "<svg xmlns='http://www.w3.org/2000/svg'/>"], ["Trip/files/unused.png", door],
]));
const hash = createHash("md5").update(door).digest("hex");
const ENEX = `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE en-export SYSTEM "http://xml.evernote.com/pub/evernote-export4.dtd">\n<en-export>\n<note><title>Front door</title><created>20250102T030405Z</created><content><![CDATA[<?xml version="1.0"?><en-note><div>The colour we liked</div><div><en-media type="image/png" hash="${hash}"/></div><div>Ask for a sample.</div></en-note>]]></content><resource><data encoding="base64">\n${door.toString("base64").match(/.{1,76}/g).join("\n")}\n</data><mime>image/png</mime></resource></note>\n</en-export>`;

const t = await setup();
const act = async (action, input) => {
  const r = await fetch(`${t.host.url}/api/v1/actions/invoke`, { method: "POST", headers: { Authorization: `Bearer ${t.host.shellToken}`, "content-type": "application/json" }, body: JSON.stringify({ action, input }) });
  const body = await r.json();
  assert.equal(body.status, "ok", JSON.stringify(body));
  return body.output;
};
const notes = async () => { const { files } = await act("notes.export.all.v1", {}); return files.map((f) => f.content.replace(/^---\n[\s\S]*?\n---\n\n/, "")); };
const folder = () => { const at = join(t.host.workspace, "Pictures"); return existsSync(at) ? readdirSync(at).sort() : []; };
const openImport = async (frame) => { await frame.getByRole("button", { name: "Import notes…" }).first().click(); await frame.getByRole("dialog", { name: "Import notes" }).waitFor(); };
const give = (frame, name, buffer) => frame.locator('[role="dialog"] input[type="file"]').first().setInputFiles({ name, mimeType: "application/octet-stream", buffer });
/** The window as it stands, without its opening motion. */
const still = async (page, name) => { await page.waitForTimeout(350); await snap(page, name); };

try {
  assert.ok(t.host.install, "notes-import-pictures.e2e.mjs needs the real host: pass --binary <path> or MINI_E2E_BINARY");
  await t.host.install("dev.mini.files"); await t.host.install(APP);

  await check("off: the pictures stay behind, and one quiet line says how to bring them", async () => {
    const { page, frame } = await t.open(APP, { w: 1100, h: 760 });
    await openImport(frame); await give(frame, "Trip.zip", VAULT);
    await frame.getByText("To bring the pictures too, turn on").waitFor();
    await frame.getByRole("button", { name: "Add 2 notes", exact: true }).waitFor();
    await still(page, "importpictures-off"); await page.close();
    assert.deepEqual(folder(), []);
  });

  await check("the preview says what comes and what stays, light and dark, wide and narrow, before anything is kept", async () => {
    for (const [theme, w, h] of [["light", 1100, 760], ["dark", 1100, 760], ["light", 360, 740], ["dark", 360, 740]]) {
      const { page, frame } = await t.open(APP, { settings: on, theme, w, h });
      await openImport(frame); await give(frame, "Trip.zip", VAULT);
      await frame.getByText(/2 pictures come along \(.*B\)\. They are kept in your Pictures folder\./).waitFor();
      await frame.getByText("2 pictures do not come along: 1 is of a kind notes can't show and 1 is not in these files. The text says where they were.").waitFor();
      await frame.getByText("1 picture that no note shows is left out.").waitFor();
      const button = await frame.getByRole("button", { name: "Add 2 notes and 2 pictures" }).boundingBox();
      assert.ok(button.x >= 0 && button.x + button.width <= w && button.y + button.height <= h, JSON.stringify(button));
      await still(page, `importpictures-preview-${theme}-${w}`); await page.close();
    }
    assert.deepEqual(folder(), []);
  });

  const { page, frame } = await t.open(APP, { settings: on, w: 1100, h: 860 });
  await check("Stop inside the first note adds none of it, says so, and gives the keyboard back", async () => {
    // Slowed on its way to Files, so that there is time to press.
    await page.route("**/api/**", async (route) => { if ((route.request().postData() ?? "").includes("picture.keep")) await new Promise((r) => setTimeout(r, 1500)); await route.continue(); });
    await openImport(frame); await give(frame, "Trip.zip", VAULT);
    await frame.getByRole("button", { name: "Add 2 notes and 2 pictures" }).click();
    await frame.getByRole("button", { name: "Stop", exact: true }).waitFor();
    await still(page, "importpictures-adding");
    await frame.getByRole("button", { name: "Stop", exact: true }).click();
    await frame.getByText("Stopped. No notes were added. 1 picture is in your Pictures folder already, and is not kept twice when you try again.").waitFor();
    await page.unrouteAll();
    await still(page, "importpictures-stopped");
    assert.deepEqual([folder(), (await notes()).length], [["harbour.png"], 0]);
    assert.equal(await frame.evaluate(() => document.activeElement?.textContent), "Add 2 notes and 2 pictures");
    await frame.getByRole("button", { name: "Cancel" }).click();
  });

  await check("a second try keeps no picture twice, and shows them where they stood", async () => {
    await openImport(frame); await give(frame, "Trip.zip", VAULT);
    await frame.getByRole("button", { name: /^Add \d notes? and \d pictures?$/ }).click();
    await frame.getByRole("dialog").waitFor({ state: "detached" });
    assert.deepEqual(folder(), ["harbour.png", "tower.png"]);
    assert.ok(readFileSync(join(t.host.workspace, "Pictures/tower.png")).equals(tower));
    const all = await notes();
    assert.equal(all.length, 2);
    assert.ok(all.some((n) => n.includes("behind us.\n\n![harbour](Pictures/harbour.png)\n\nThe next") && n.includes("![tower](Pictures/tower.png)\n(Picture: old map.svg)\n\nThen lunch. See [[Packing]].")), all.join("\n===\n"));
    assert.ok(all.some((n) => n.includes("- [ ] Ferry tickets ![harbour](Pictures/harbour.png)\n\n(Picture: lost.png)")), all.join("\n===\n"));
    await frame.locator(".list .item").filter({ hasText: "Four days in Lisbon" }).click();
    await frame.locator('[aria-label="Editor mode"]').getByText("Preview").click();
    await frame.locator(".md-pics img").nth(1).waitFor();
    await still(page, "importpictures-note-light-1100");
  });

  await check("the note reads well in dark and narrow too", async () => {
    const id = (await act("notes.list.v1", {})).notes.find((n) => n.title === "Lisbon");
    const n = await t.open(APP, { params: { noteId: id.id }, settings: on, theme: "dark", w: 360, h: 740 });
    await n.frame.locator('[aria-label="Editor mode"]').getByText("Preview").click();
    await n.frame.locator(".md-pics img").first().waitFor();
    await still(n.page, "importpictures-note-dark-360"); await n.page.close();
  });

  await check("Evernote: the picture stands between the words it stood between", async () => {
    await frame.locator('.editor .bar [aria-label="More"]').click();
    const row = frame.getByRole("menuitem", { name: /^Import notes…/ });
    if (!await row.count()) await frame.getByRole("menuitem", { name: "More…" }).click();
    await row.click();
    await give(frame, "House.enex", Buffer.from(ENEX));
    await frame.getByRole("button", { name: "Add 1 note and 1 picture" }).click();
    await frame.getByRole("dialog").waitFor({ state: "detached" });
    assert.ok((await notes()).some((n) => n.includes("The colour we liked\n![Front door](Pictures/Front%20door.png)\nAsk for a sample.")));
    assert.ok(readFileSync(join(t.host.workspace, "Pictures/Front door.png")).equals(door));
  });

  await check("taken back from the window, the notes go to Trash and the pictures stay", async () => {
    await frame.locator('.editor .bar [aria-label="More"]').click();
    const row = frame.getByRole("menuitem", { name: /^Import notes…/ });
    if (!await row.count()) await frame.getByRole("menuitem", { name: "More…" }).click();
    await row.click();
    await frame.getByRole("button", { name: "Take it back" }).click();
    await page.getByText("1 note moved to Trash. The picture stays in your Pictures folder.").first().waitFor();
    assert.equal((await notes()).length, 2);
    assert.deepEqual(folder(), ["Front door.png", "harbour.png", "tower.png"]);
  });
  await page.close();
} finally { await t.close(); }
done(t.errors);
