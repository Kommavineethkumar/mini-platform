// Guards the wiring of the macOS glass icon: the Info.plist names it, the packaging script copies it, and the
// committed Assets.car really holds an icon of that name. Nothing here compiles an icon; build.test.mjs covers that.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { APPLE_CAR, APPLE_ICNS, appleProblems } from "./apple.mjs";
import { REPO } from "./build.mjs";

const read = (path) => readFileSync(join(REPO, path), "utf8");
/** Every occurrence of `<key>name</key><string>value</string>` as the list of values. */
const plistStrings = (text, key) => [...text.replace(/<!--[\s\S]*?-->/g, "").matchAll(new RegExp(`<key>${key}</key>\\s*<string>([^<]*)</string>`, "g"))].map((m) => m[1]);

test("the plist names the glass icon and keeps the flat icon file as the fallback", () => {
  const plist = read("packaging/macos/Info.plist.in");
  assert.deepEqual(plistStrings(plist, "CFBundleIconName"), ["Mini"]);
  assert.deepEqual(plistStrings(plist, "CFBundleIconFile"), ["Mini"]);
});

test("a key that is only commented out does not count as wired", () => {
  assert.deepEqual(plistStrings("<!-- <key>CFBundleIconName</key><string>Mini</string> -->", "CFBundleIconName"), []);
});

test("packaging copies Assets.car and Mini.icns into the bundle's Resources", () => {
  const script = read("scripts/package-macos.sh");
  const copies = (from, to) => new RegExp(`^\\s*cp\\s+"\\$ROOT/${from}"\\s+"\\$app/Contents/Resources/${to}"`, "m").test(script);
  assert.ok(copies("assets/brand/Assets.car", "Assets.car"), "package-macos.sh must copy assets/brand/Assets.car to Contents/Resources/Assets.car");
  assert.ok(copies("assets/brand/mini.icns", "Mini.icns"), "package-macos.sh must copy assets/brand/mini.icns to Contents/Resources/Mini.icns");
});

test("the committed Assets.car and mini.icns exist and match the current Mini.icon", () => {
  for (const file of [APPLE_CAR, APPLE_ICNS]) {
    assert.ok(existsSync(join(REPO, file)), `${file} is missing`);
    assert.ok(readFileSync(join(REPO, file)).length > 0, `${file} is empty`);
  }
  assert.deepEqual(appleProblems(REPO), []);
});

const assetutil = process.platform === "darwin" && spawnSync("xcrun", ["--find", "assetutil"], { encoding: "utf8" }).status === 0;
test("the committed Assets.car holds an icon named Mini (needs xcrun assetutil)", { skip: assetutil ? false : "xcrun assetutil is not on this machine" }, () => {
  const run = spawnSync("xcrun", ["assetutil", "--info", join(REPO, APPLE_CAR)], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  assert.equal(run.status, 0, run.stderr);
  const entries = JSON.parse(run.stdout);
  assert.ok(entries.some((entry) => entry.Name === "Mini"), "no entry named Mini in Assets.car");
});
