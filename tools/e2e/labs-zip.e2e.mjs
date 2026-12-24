// End-to-end check of Files' lab "Look inside a zip" (`labsZip`) against the real Mini host: real worker, real folder on disk.
// `--binary <mini>` or MINI_E2E_BINARY; pictures go to MINI_SHOTS. Needs the `zip` command to make the zip it opens.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { check, done, setup, snap } from "./lib.mjs";

const t = await setup();
const APP = "dev.mini.files";
try {
  assert.ok(t.host.install, "labs-zip.e2e.mjs needs the real host: pass --binary <path> or MINI_E2E_BINARY");
  const ws = t.host.workspace, has = (p) => existsSync(join(ws, p));
  mkdirSync(join(ws, "Trip/Maps"), { recursive: true });
  writeFileSync(join(ws, "Trip/Plan.md"), "# Lisbon\n\nTake tram 28.\n");
  writeFileSync(join(ws, "Trip/Maps/Alfama.txt"), "Up the hill.\n");
  execFileSync("zip", ["-qr", "Trip.zip", "Trip"], { cwd: ws });
  rmSync(join(ws, "Trip"), { recursive: true });
  const open = async (settings = { labsZip: true }) => {
    const v = await t.open(APP, { w: 1100, h: 760, settings });
    await v.frame.locator(".file-row", { hasText: "Trip.zip" }).click();
    return v;
  };
  const inside = (f) => f.getByRole("tree", { name: "What is in this zip" });

  await check("switch off: a zip is an unreadable file as before", async () => {
    const { page, frame } = await open({});
    await frame.getByText("Binary or unreadable file").first().waitFor();
    assert.equal(await inside(frame).count(), 0);
    await page.close();
  });
  await check("shows a file of the zip, unpacks it all, and one Undo takes it back", async () => {
    const { page, frame } = await open();
    await inside(frame).getByRole("treeitem", { name: /Plan\.md/ }).click();
    await frame.getByRole("heading", { name: "Lisbon" }).waitFor();
    assert.ok(!has("Trip"));
    await frame.getByRole("button", { name: "Back to the zip" }).click();
    await frame.getByRole("button", { name: "Unpack", exact: true }).click();
    await frame.getByText("Unpacked 2 files into “Trip”").first().waitFor();
    await snap(page, "zip-unpacked");
    assert.equal(readFileSync(join(ws, "Trip/Maps/Alfama.txt"), "utf8"), "Up the hill.\n");
    await frame.getByRole("button", { name: "Undo" }).click();
    await frame.getByText("Undone. What was unpacked is in Trash.").waitFor();
    assert.ok(!has("Trip"));
    await page.close();
  });
  await check("knows what is here already and adds only the rest", async () => {
    mkdirSync(join(ws, "Trip"));
    writeFileSync(join(ws, "Trip/Plan.md"), "# Lisbon\n\nTake tram 28.\n");
    const { page, frame } = await open();
    await frame.getByText("1 of these 2 files is already in “Trip”, unchanged").waitFor();
    await frame.getByRole("button", { name: "Unpack 1 new" }).click();
    await frame.getByText("Unpacked 1 file into “Trip”").first().waitFor();
    assert.ok(has("Trip/Maps/Alfama.txt") && !has("Trip 2"));
    await page.close();
  });
} finally { await t.close(); }
done(t.errors);
