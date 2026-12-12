import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { localIdentity, matchesIdentity, signLocalMini } from "./local-sign.mjs";

test("local signing is opt-in and rejects names or ad-hoc signing", { skip: process.platform !== "darwin" }, (t) => {
  const dir = mkdtempSync(join(tmpdir(), "mini-sign-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const git = (...args) => execFileSync("/usr/bin/git", args, { cwd: dir });
  git("init", "-q");
  assert.equal(localIdentity(dir), undefined);
  const bin = join(dir, "mini");
  writeFileSync(bin, "untouched");
  assert.equal(signLocalMini(bin, localIdentity(dir)), false);
  for (const value of ["-", "Mini Release", "A".repeat(39)]) {
    git("config", "--local", "mini.localSigningIdentity", value);
    assert.throws(() => localIdentity(dir), /fingerprint/);
  }
  git("config", "--local", "mini.localSigningIdentity", "A".repeat(40));
  assert.equal(localIdentity(dir), "a".repeat(40));
  assert.equal(matchesIdentity(bin, localIdentity(dir)), false);
  assert.throws(() => signLocalMini(bin, localIdentity(dir)));
  assert.equal(readFileSync(bin, "utf8"), "untouched");
});

test("cached Mini must lose its local identity after opt-out", () => {
  // Exercise the launcher check in isolation without a real signing key, git config or helper.
  const script = new URL("./local-sign.mjs", import.meta.url);
  const check = (status, stderr) => spawnSync(process.execPath, ["--input-type=module", "-e", `
    import child from "node:child_process";
    import { syncBuiltinESMExports } from "node:module";
    Object.defineProperty(process, "platform", { value: "darwin" });
    child.execFileSync = () => { throw new Error("unexpected helper or signing operation"); };
    child.spawnSync = (command, args) => {
      if (command === "/usr/bin/git" && args.includes("--get")) return { status: 1 };
      if (command === "/usr/bin/codesign" && args[0] === "-dv") return ${JSON.stringify({ status, stderr })};
      throw new Error("unexpected command " + command);
    };
    syncBuiltinESMExports();
    await import(${JSON.stringify(script.href)});
  `, fileURLToPath(script), process.execPath], { encoding: "utf8" });

  const stale = check(0, "Identifier=dev.mini.Mini.local.v2\n");
  assert.equal(stale.stderr, "");
  assert.equal(stale.status, 1);
  assert.equal(check(0, "Identifier=dev.mini.Mini\n").status, 0);
  assert.equal(check(1, "mini: code object is not signed at all").status, 0);
  assert.match(check(0, "").stderr, /Cannot inspect cached Mini signature/);
  assert.match(check(1, "cannot inspect executable").stderr, /cannot inspect executable/);
});

// Opt in on a configured development Mac. Never use the user's Mini profile or its real accounts.
test("a second signed build can read the first build's item through Mini Keychain", {
  skip: process.platform !== "darwin" || process.env.MINI_TEST_LOCAL_KEYCHAIN !== "1",
}, (t) => {
  const hash = localIdentity(process.cwd());
  assert.ok(hash);
  const dir = mkdtempSync(join(tmpdir(), "mini-xpc-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const source = join(dir, "probe.c");
  writeFileSync(source, String.raw`
    #include "keychain_client.c"
    int main(void) {
      const char *service = "dev.mini.Mini.local.keychain.${hash}";
      const char *peer = "identifier \"dev.mini.Mini.local.keychain\" and certificate leaf = H\"${hash}\"";
      const char *account = "mini-probe-${randomUUID()}";
      uint8_t data[] = { 5, 0, 7, 12 }, out[32];
      size_t n = sizeof(out);
      if (BUILD == 1)
        return mini_seal_request(service, peer, "create", account, data, sizeof(data), NULL, NULL) != 0;
      OSStatus status = mini_seal_request(service, peer, "read", account, NULL, 0, out, &n);
      if (BUILD == 0) return status != errSecNotAvailable;
      OSStatus removed = mini_seal_request(service, peer, "delete", account, NULL, 0, NULL, NULL);
      return status || removed || n != sizeof(data) || memcmp(data, out, n);
    }`);
  const builds = [0, 1, 2].map((i) => {
    const bin = join(dir, `probe-${i}`);
    execFileSync("/usr/bin/xcrun", ["clang", "-fblocks", "-Icrates/mini-seal/src/osstore", `-DBUILD=${i}`,
      source, "-framework", "Security", "-framework", "CoreFoundation", "-o", bin]);
    if (i) assert.equal(signLocalMini(bin, hash), true);
    return bin;
  });
  assert.equal(signLocalMini(builds[1], hash), false);
  const run = (index) => execFileSync(builds[index], [], { timeout: 10000 });
  run(1);
  try { run(0); } finally { run(2); }
});
