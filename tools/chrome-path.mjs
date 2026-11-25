// Which browser the tools and end-to-end scripts drive.
//
//   import { chromePath } from "./chrome-path.mjs";      chromium.launch({ executablePath: chromePath() })
//   node tools/chrome-path.mjs                           prints the path (tools/gate.sh uses this for the e2e steps)
//
// The order: `CHROME=<path>` when set; on macOS a Chrome for Testing already on the disk; then the installed Chrome.
//
// Why Chrome for Testing comes before the installed Chrome on macOS. On a company-managed Mac the installed Google
// Chrome reads the managed `com.google.Chrome` policy, which can force-install security extensions (seen: CrowdStrike
// Falcon and ManageEngine Browser Security Plus). In a headless launch with a fresh profile the Falcon extension's
// native connector cannot reach its agent and is restarted about once a second, and about thirty seconds after launch
// the browser receives SIGTERM from outside (Chrome logs "Handling shutdown for signal 15" and exits 0). That is what
// cut long screenshot and audit runs short with "Target page, context or browser has been closed". It happens with no
// Playwright involved, with any page, inside and outside a command sandbox. Chrome for Testing has its own bundle id,
// reads no managed policy and loads no forced extension, and stays up. Nothing here downloads a browser: when no Chrome
// for Testing is on the disk the installed Chrome is used, as before.
import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const SYSTEM_CHROME = {
  darwin: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  linux: "/usr/bin/google-chrome",
};

const CFT_BINARY = "Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing";
const MAC_BUILDS = ["chrome-mac-arm64", "chrome-mac-x64"];

/** The places a Chrome for Testing may already be, in order of preference. `name` says which entries of the folder are versions. */
const cftRoots = (home) => [
  // The copy Mini's own Chromium engine downloads.
  { dir: join(home, "Library/Application Support/Mini/engines/dev.mini.engine.chromium"), name: /^(\d+(?:\.\d+)*)$/ },
  { dir: join(home, ".cache/puppeteer/chrome"), name: /^mac(?:_arm)?-(\d+(?:\.\d+)*)$/ },
  { dir: join(home, "Library/Caches/ms-playwright"), name: /^chromium-(\d+)$/ },
];

/** Dotted versions, newest first, compared part by part as numbers. */
const newestFirst = (a, b) => {
  const x = a.split(".").map(Number), y = b.split(".").map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) { const d = (y[i] ?? 0) - (x[i] ?? 0); if (d) return d; }
  return 0;
};

function chromeForTesting(home, exists, list) {
  for (const { dir, name } of cftRoots(home)) {
    let entries;
    try { entries = list(dir); } catch { continue; }
    const versions = entries.map((entry) => ({ entry, version: name.exec(entry)?.[1] })).filter((e) => e.version).sort((a, b) => newestFirst(a.version, b.version));
    for (const { entry } of versions) {
      for (const build of MAC_BUILDS) { const exe = join(dir, entry, build, CFT_BINARY); if (exists(exe)) return exe; }
    }
  }
  return null;
}

/** The browser to launch. Every part of the machine it reads can be handed in, which is how the test drives it. */
export function chromePath({ env = process.env, platform = process.platform, home = homedir(), exists = existsSync, list = readdirSync } = {}) {
  if (env.CHROME) return env.CHROME;
  if (platform !== "darwin") return SYSTEM_CHROME.linux;
  return chromeForTesting(home, exists, list) ?? SYSTEM_CHROME.darwin;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) console.log(chromePath());
