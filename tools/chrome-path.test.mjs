import { strict as assert } from "node:assert";
import { test } from "node:test";
import { chromePath, SYSTEM_CHROME } from "./chrome-path.mjs";

// A made-up disk: `dirs` maps a folder to its entries, `files` is the set of paths that exist.
function disk(dirs, files) {
  return {
    list: (dir) => { if (!(dir in dirs)) throw new Error(`ENOENT ${dir}`); return dirs[dir]; },
    exists: (path) => files.includes(path),
  };
}
const HOME = "/Users/someone";
const CFT = "Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing";
const ENGINES = `${HOME}/Library/Application Support/Mini/engines/dev.mini.engine.chromium`;
const PUPPETEER = `${HOME}/.cache/puppeteer/chrome`;
const PLAYWRIGHT = `${HOME}/Library/Caches/ms-playwright`;
const mac = (extra) => ({ env: {}, platform: "darwin", home: HOME, ...extra });

test("CHROME wins over everything, on any platform", () => {
  const d = disk({ [PUPPETEER]: ["mac_arm-150.0.7871.24"] }, [`${PUPPETEER}/mac_arm-150.0.7871.24/chrome-mac-arm64/${CFT}`]);
  assert.equal(chromePath(mac({ env: { CHROME: "/opt/my-chrome" }, ...d })), "/opt/my-chrome");
  assert.equal(chromePath({ env: { CHROME: "/opt/my-chrome" }, platform: "linux", home: HOME, ...d }), "/opt/my-chrome");
});

test("an empty CHROME is no choice", () => {
  assert.equal(chromePath(mac({ env: { CHROME: "" }, ...disk({}, []) })), SYSTEM_CHROME.darwin);
});

test("with nothing else on the disk, the installed Chrome", () => {
  assert.equal(chromePath(mac(disk({}, []))), SYSTEM_CHROME.darwin);
  assert.equal(chromePath({ env: {}, platform: "linux", home: HOME, ...disk({}, []) }), SYSTEM_CHROME.linux);
});

test("on macOS a Chrome for Testing from the Puppeteer cache is preferred to the installed Chrome", () => {
  const exe = `${PUPPETEER}/mac_arm-150.0.7871.24/chrome-mac-arm64/${CFT}`;
  assert.equal(chromePath(mac(disk({ [PUPPETEER]: ["mac_arm-150.0.7871.24"] }, [exe]))), exe);
});

test("the newest version in a folder is taken, compared as numbers, and a folder without the binary is passed over", () => {
  const exe = (v) => `${PUPPETEER}/mac_arm-${v}/chrome-mac-arm64/${CFT}`;
  const d = disk({ [PUPPETEER]: ["mac_arm-99.0.1.2", "mac_arm-150.0.7871.24", "mac_arm-151.0.1.1", ".DS_Store"] }, [exe("99.0.1.2"), exe("150.0.7871.24")]);
  assert.equal(chromePath(mac(d)), exe("150.0.7871.24"));
});

test("an Intel build is found too", () => {
  const exe = `${PUPPETEER}/mac-150.0.7871.24/chrome-mac-x64/${CFT}`;
  assert.equal(chromePath(mac(disk({ [PUPPETEER]: ["mac-150.0.7871.24"] }, [exe]))), exe);
});

test("the copy Mini's own Chromium engine downloaded comes first, then Puppeteer's, then Playwright's", () => {
  const engine = `${ENGINES}/151.0.1.1/chrome-mac-arm64/${CFT}`;
  const puppeteer = `${PUPPETEER}/mac_arm-152.0.1.1/chrome-mac-arm64/${CFT}`;
  const playwright = `${PLAYWRIGHT}/chromium-1210/chrome-mac-arm64/${CFT}`;
  const dirs = { [ENGINES]: ["151.0.1.1"], [PUPPETEER]: ["mac_arm-152.0.1.1"], [PLAYWRIGHT]: ["chromium-1210", "ffmpeg-1011"] };
  assert.equal(chromePath(mac(disk(dirs, [engine, puppeteer, playwright]))), engine);
  assert.equal(chromePath(mac(disk(dirs, [puppeteer, playwright]))), puppeteer);
  assert.equal(chromePath(mac(disk(dirs, [playwright]))), playwright);
});

test("Linux keeps the installed Chrome even when a Chrome for Testing is cached", () => {
  const d = disk({ [PUPPETEER]: ["linux-150.0.7871.24"] }, [`${PUPPETEER}/linux-150.0.7871.24/chrome-linux64/chrome`]);
  assert.equal(chromePath({ env: {}, platform: "linux", home: HOME, ...d }), SYSTEM_CHROME.linux);
});
