// Opt in per repository with git config --local mini.localSigningIdentity <certificate SHA-1>.
// Only a public fingerprint is stored. The private key stays in the user's Keychain.
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdtempSync, renameSync, rmSync, readFileSync, mkdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { homedir, release } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const identifier = "dev.mini.Mini.local.v2";
const helperId = "dev.mini.Mini.local.keychain";
const codesign = "/usr/bin/codesign";

export function localIdentity(root) {
  if (process.platform !== "darwin") return;
  const result = spawnSync("/usr/bin/git", ["config", "--local", "--get", "mini.localSigningIdentity"], { cwd: root, encoding: "utf8" });
  if (result.status === 1 || result.stderr?.includes("not in a git directory")) return;
  if (result.status !== 0) throw new Error(result.stderr || "Cannot read Mini local signing configuration");
  const hash = result.stdout.trim().toLowerCase();
  if (Number.parseInt(release(), 10) < 21) throw new Error("Mini local Keychain signing requires macOS 12 or later");
  if (!/^[a-f0-9]{40}$/.test(hash)) throw new Error("mini.localSigningIdentity must be a certificate SHA-1 fingerprint");
  return hash;
}

// Opting out must also invalidate a cached local build with an old or invalid certificate.
export function isLocalMini(bin) {
  if (process.platform !== "darwin" || !existsSync(bin)) return false;
  const info = spawnSync(codesign, ["-dv", "--verbose=4", bin], {
    encoding: "utf8", env: { ...process.env, LC_ALL: "C" },
  });
  if (info.status === 0) {
    const id = /^Identifier=(.+)$/m.exec(info.stderr);
    if (id) return id[1] === identifier;
  }
  if (info.status === 1 && info.stderr?.trimEnd().endsWith(": code object is not signed at all")) return false;
  throw info.error ?? new Error(info.stderr || "Cannot inspect cached Mini signature");
}

export function matchesIdentity(bin, hash, id = identifier) {
  const requirement = `identifier "${id}" and certificate leaf = H"${hash}"`;
  const info = spawnSync(codesign, ["-dv", "--verbose=4", "-r-", bin], { encoding: "utf8" });
  if (info.status !== 0 || !/^CodeDirectory .*\bruntime\b/m.test(info.stderr)) return false;
  if (!info.stdout.split("\n").includes(`designated => ${requirement}`)) return false;
  return spawnSync(codesign, ["--verify", "--strict", `-R=${requirement}`, bin]).status === 0;
}

// Register only in this GUI login. launchd starts the helper on a Mach service request.
// Its cache key excludes Cargo, Mini's UI, build timestamps and app versions.
export function ensureLocalKeychain(hash) {
  const source = fileURLToPath(new URL("./local-keychain.m", import.meta.url));
  const version = createHash("sha256").update(readFileSync(source)).digest("hex").slice(0, 20);
  const label = `${helperId}.${hash}`;
  const dir = join(homedir(), "Library/Application Support/Mini Local Build", hash, version);
  const bin = join(dir, "Mini Keychain");
  const plist = join(dir, "service.plist");
  const domain = `gui/${process.getuid()}`;
  const service = `${domain}/${label}`;
  const launchctl = "/bin/launchctl";
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (!matchesIdentity(bin, hash, helperId)) {
    const stage = mkdtempSync(join(dir, "build-"));
    try {
      const out = join(stage, "helper");
      execFileSync("/usr/bin/xcrun", ["clang", "-fobjc-arc", "-Os", "-mmacosx-version-min=12.0",
        `-DMINI_LEAF="${hash}"`, source, "-framework", "Foundation", "-framework", "Security", "-o", out]);
      execFileSync(codesign, ["--timestamp=none", "--force", "--options", "runtime", "--sign", hash, "--identifier", helperId, out], { stdio: "pipe" });
      if (!matchesIdentity(out, hash, helperId)) throw new Error("Mini Keychain signature did not verify");
      renameSync(out, bin);
    } finally {
      rmSync(stage, { recursive: true, force: true });
    }
  }
  const job = spawnSync(launchctl, ["print", service], { encoding: "utf8" });
  if (job.status === 0 && job.stdout.includes(`program = ${bin}\n`)) return;
  if (job.status === 0) execFileSync(launchctl, ["bootout", service]);
  const config = { Label: label, ProgramArguments: [bin], MachServices: { [label]: true }, ProcessType: "Interactive" };
  execFileSync("/usr/bin/plutil", ["-convert", "xml1", "-o", plist, "-"], { input: JSON.stringify(config) });
  execFileSync(launchctl, ["bootstrap", domain, plist]);
}

export function signLocalMini(bin, hash) {
  if (!hash) return false;
  if (matchesIdentity(bin, hash)) {
    ensureLocalKeychain(hash);
    return false;
  }
  // Cargo can hard-link its output. Never modify the compiler's copy or a running executable.
  const dir = mkdtempSync(join(dirname(bin), ".mini-sign-"));
  try {
    const staged = join(dir, "mini");
    copyFileSync(bin, staged);
    const entitlements = fileURLToPath(new URL("../packaging/macos/Mini.entitlements", import.meta.url));
    execFileSync(codesign, ["--force", "--timestamp=none", "--options", "runtime", "--entitlements", entitlements,
      "--sign", hash, "--identifier", identifier, staged], { stdio: "pipe" });
    if (!matchesIdentity(staged, hash)) throw new Error("Mini's local code signature failed verification");
    ensureLocalKeychain(hash);
    renameSync(staged, bin);
    return true;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// run-demo.sh also checks the cached binary when no sources have changed.
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const hash = localIdentity(process.cwd());
  const bin = resolve(process.argv[2]);
  if (hash ? !matchesIdentity(bin, hash) : isLocalMini(bin)) process.exitCode = 1;
  else if (hash) ensureLocalKeychain(hash);
}
