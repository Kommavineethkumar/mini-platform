// Apple's compiled form of the Mini icon: `Assets.car` (the glass icon the Dock and Finder draw) and `mini.icns`,
// built from `assets/brand/Mini.icon` by Xcode's `actool`, plus `apple-build.json`, which records which version of
// the document they were built from. Only a Mac with Icon Composer can compile; a check only compares the hash.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const BRAND_DIR = "assets/brand";
export const APPLE_RECORD = `${BRAND_DIR}/apple-build.json`;
export const APPLE_CAR = `${BRAND_DIR}/Assets.car`;
export const APPLE_ICNS = `${BRAND_DIR}/mini.icns`;
const DOCUMENT = `${BRAND_DIR}/Mini.icon`;

const ICON_COMPOSER = "/Applications/Xcode.app/Contents/Applications/Icon Composer.app";

/** The command to run when Mini.icon has changed and Assets.car is behind it. */
export const REBUILD = "rebuild on a Mac with Icon Composer: node tools/app-icons/build.mjs --brand";

/** sha256 over every file in Mini.icon, in path order, each as its path and its bytes. Null when there is no document. */
export function sourceHash(root) {
  const base = join(root, DOCUMENT);
  if (!existsSync(base)) return null;
  const paths = readdirSync(base, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name).slice(base.length + 1).split("\\").join("/"))
    .sort();
  const hash = createHash("sha256");
  for (const path of paths) {
    hash.update(`${path}\0`);
    hash.update(readFileSync(join(base, path)));
    hash.update("\0");
  }
  return hash.digest("hex");
}

/** The hash `apple-build.json` holds, or null when the file is missing or unreadable. */
function recordedHash(root) {
  try {
    return JSON.parse(readFileSync(join(root, APPLE_RECORD), "utf8")).source ?? null;
  } catch {
    return null;
  }
}

/** One sentence when the compiled files are behind Mini.icon; nothing when there is no document or they match. */
export function appleProblems(root) {
  const current = sourceHash(root);
  if (current === null) return [];
  const recorded = recordedHash(root);
  if (recorded === current && existsSync(join(root, APPLE_CAR)) && existsSync(join(root, APPLE_ICNS))) return [];
  const why = recorded === null ? "has no record of the build" : "was built from an older Mini.icon";
  return [`${APPLE_RECORD}: ${why}; ${REBUILD}`];
}

/** Whether Icon Composer and `actool` are both here. */
export function appleToolsPresent() {
  if (process.platform !== "darwin" || !existsSync(ICON_COMPOSER)) return false;
  return spawnSync("xcrun", ["--find", "actool"], { encoding: "utf8" }).status === 0;
}

/**
 * Compiles Mini.icon into Assets.car and mini.icns and records the hash they came from. Returns a line for the
 * person running it, and throws when `actool` fails. Nothing is compiled when the record already matches, so a
 * second run changes nothing.
 */
export function compileApple(root) {
  if (sourceHash(root) === null) return "Apple files: there is no Mini.icon to compile.";
  if (!appleToolsPresent()) return "Apple files: Icon Composer and actool are not here, so Assets.car and mini.icns were left as they are.";
  if (appleProblems(root).length === 0) return "Apple files: Assets.car and mini.icns are already current.";

  const out = mkdtempSync(join(tmpdir(), "mini-actool-"));
  try {
    const result = spawnSync(
      "xcrun",
      [
        "actool", join(root, DOCUMENT),
        "--compile", out,
        "--platform", "macosx",
        "--target-device", "mac",
        "--minimum-deployment-target", "14.0",
        "--app-icon", "Mini",
        "--output-partial-info-plist", join(out, "partial.plist"),
        "--output-format", "human-readable-text",
        "--errors", "--warnings", "--notices",
      ],
      { encoding: "utf8" },
    );
    if (result.status !== 0 || !existsSync(join(out, "Assets.car")) || !existsSync(join(out, "Mini.icns"))) {
      throw new Error(`actool failed:\n${result.stdout}${result.stderr}`.trimEnd());
    }
    copyFileSync(join(out, "Assets.car"), join(root, APPLE_CAR));
    copyFileSync(join(out, "Mini.icns"), join(root, APPLE_ICNS));
    writeFileSync(join(root, APPLE_RECORD), `${JSON.stringify({ source: sourceHash(root) }, null, 2)}\n`);
    return "Apple files: Assets.car and mini.icns compiled from Mini.icon.";
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
}
