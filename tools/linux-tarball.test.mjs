import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";

test("tarball launcher resolves Mini without a login shell and passes mini:// links", { skip: process.platform === "win32" }, async (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "mini-launcher-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const tree = join(root, "archive");
  const entry = "share/applications/mini.desktop";
  mkdirSync(join(tree, "share/applications"), { recursive: true });
  mkdirSync(join(tree, "bin"));
  copyFileSync("packaging/linux/mini.desktop", join(tree, entry));
  copyFileSync("packaging/linux/install.sh", join(tree, "install.sh"));
  writeFileSync(join(tree, "bin/mini"), '#!/bin/sh\nprintf "%s" "$1" > "$MINI_LOG"\n');
  const log = join(root, "link");
  const env = { HOME: root, PATH: "/usr/bin:/bin", MINI_LOG: log, XDG_CONFIG_HOME: join(root, "config") };
  for (const prefix of [".local", "custom folder", "50% off"]) {
    const dir = resolve(root, prefix);
    const args = prefix === ".local" ? [] : ["--prefix", prefix];
    const run = (...extra) => execFileSync("sh", [join(tree, "install.sh"), ...args, ...extra], { cwd: root, env });
    run();
    const desktop = join(dir, entry);
    const lines = readFileSync(desktop, "utf8").split("\n");
    const exe = join(dir, "bin/mini");
    const arg = exe.includes(" ") ? '"' + exe.replaceAll("%", "%%") + '"' : exe;
    assert.ok(lines.includes("TryExec=" + exe), lines.join("\n"));
    assert.ok(lines.includes("Exec=" + arg + " %u"), lines.join("\n"));
    if (process.platform === "linux" && existsSync("/usr/bin/gio") && !exe.includes("%")) {
      const link = "mini://open/example";
      rmSync(log, { force: true });
      execFileSync("gio", ["launch", desktop, link], { env, timeout: 5000 });
      // gio can return before the new process writes its argument.
      for (let i = 0; i < 100; i++) {
        if (existsSync(log) && readFileSync(log, "utf8") === link) break;
        await new Promise((done) => setTimeout(done, 25));
      }
      assert.equal(readFileSync(log, "utf8"), link);
    }
    run("--uninstall");
    assert.ok(!existsSync(desktop));
    assert.ok(!existsSync(exe));
  }
});

test("Linux release rejects an unusable binary and AppRun works without ldconfig", { skip: process.platform === "win32" }, (t) => {
  const root = mkdtempSync(join(tmpdir(), "mini-package-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const script = (name, body) => writeFileSync(join(root, name), "#!/bin/sh\n" + body + "\n", { mode: 0o755 });
  mkdirSync(join(root, "release"));
  script("uname", 'if [ "$1" = -m ]; then echo x86_64; else echo Linux; fi');
  script("cargo", "echo mini@1.0.0");
  script("bundle", 'cp -R "$3" "$APPDIR_COPY"; touch "$4"');
  const env = {
    HOME: root,
    PATH: root + ":/usr/bin:/bin",
    CARGO_TARGET_DIR: root,
    MINI_APPIMAGETOOL: join(root, "bundle"),
    APPDIR_COPY: join(root, "copy"),
  };
  const pack = () => execFileSync("bash", ["scripts/package-linux.sh", "--skip-build", "--no-deb", "--no-tarball", "--out", join(root, "out")], { env, stdio: "pipe" });
  script("release/mini", "exit 127");
  assert.throws(pack, /cannot run .* --version/);
  script("release/mini", 'case "$1" in --version) echo "mini 1.0.0";; pty-host) exit 0;; *) echo "$2";; esac');
  pack();
  script("ldconfig", "exit 1");
  const result = execFileSync(join(env.APPDIR_COPY, "AppRun"), ["--profile", "work profile"], { env, encoding: "utf8" });
  assert.equal(result.trim(), "work profile");
});
