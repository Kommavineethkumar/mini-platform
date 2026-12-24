import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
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
    const arg = exe.includes(" ") ? `"${exe.replaceAll("%", "%%")}"` : exe;
    assert.ok(lines.includes(`TryExec=${exe}`), lines.join("\n"));
    assert.ok(lines.includes(`Exec=${arg} %u`), lines.join("\n"));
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

/** A made-up unpacked tarball, and a way to run its install.sh as a chosen person on a chosen distribution. */
function unpacked(t, osRelease = "ID=ubuntu\nID_LIKE=debian\n") {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "mini-install-words-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const [tree, home, tools] = ["archive", "home", "tools"].map((d) => join(root, d));
  for (const dir of [join(tree, "share/applications"), join(tree, "bin"), home, tools]) mkdirSync(dir, { recursive: true });
  copyFileSync("packaging/linux/mini.desktop", join(tree, "share/applications/mini.desktop"));
  copyFileSync("packaging/linux/install.sh", join(tree, "install.sh"));
  const program = (path, body) => writeFileSync(path, `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  program(join(tree, "bin/mini"), "exit 0");
  program(join(tools, "ldconfig"), 'echo "libwebkit2gtk-4.1.so.0 libgtk-3.so.0"');
  writeFileSync(join(root, "os-release"), osRelease);
  const run = (args = [], env = {}) =>
    execFileSync("sh", [join(tree, "install.sh"), ...args], {
      encoding: "utf8",
      env: { HOME: home, PATH: `${tools}:/usr/bin:/bin`, SHELL: "/bin/bash", MINI_OS_RELEASE: join(root, "os-release"), ...env },
    });
  return { root, tree, home, tools, program, run };
}

test("install.sh says where Mini is, how to open it and how to remove it", { skip: process.platform !== "linux" }, (t) => {
  const { home, run } = unpacked(t);
  const first = run();
  assert.match(first, /^Mini is installed in ~\/\.local\.\n/);
  assert.match(first, /type: ~\/\.local\/bin\/mini\n/);
  assert.match(first, /\n {2}echo 'export PATH="\$HOME\/\.local\/bin:\$PATH"' >> ~\/\.bashrc\n/);
  assert.doesNotMatch(first, /WebKitGTK/, "nothing is missing");
  assert.match(first, /not in the menu yet, log out and in once/);
  assert.doesNotMatch(run(), /log out/, "the desktop already watches the folder");
  assert.match(run([], { SHELL: "/usr/bin/zsh" }), /^Mini was updated in ~\/\.local\. If it is open, [\s\S]*>> ~\/\.zshrc\n/);
  assert.match(run([], { SHELL: "/usr/bin/fish" }), /\n {2}fish_add_path "\$HOME\/\.local\/bin"\n/);
  const onPath = run([], { PATH: `${home}/.local/bin:/usr/bin:/bin` });
  assert.match(onPath, /or type: mini\n/);
  assert.doesNotMatch(onPath, /run this once/);
  mkdirSync(join(home, ".config/autostart"), { recursive: true });
  writeFileSync(join(home, ".config/autostart/mini.desktop"), "[Desktop Entry]\nX-Mini-Login=1\n");
  assert.match(run(["--uninstall"]), /^Mini was removed from ~\/\.local\.\nYour notes, tabs and settings are still in ~\/\.local\/share\/mini\./);
  assert.ok(!existsSync(join(home, ".config/autostart/mini.desktop")));
  assert.match(run(["--uninstall"]), /^Mini is not installed in ~\/\.local\. There was nothing to remove\./);
});

test("install.sh names the missing libraries as this distribution does", { skip: process.platform !== "linux" }, (t) => {
  for (const [osRelease, command] of [
    ["ID=linuxmint\nID_LIKE=\"ubuntu debian\"\n", "sudo apt install libwebkit2gtk-4.1-0 libgtk-3-0"],
    ["ID=fedora\n", "sudo dnf install webkit2gtk4.1 gtk3"],
    ["ID=endeavouros\nID_LIKE=arch\n", "sudo pacman -S --needed webkit2gtk-4.1 gtk3"],
    ['ID="opensuse-tumbleweed"\nID_LIKE="opensuse suse"\n', "sudo zypper install libwebkit2gtk-4_1-0 libgtk-3-0"],
    ["ID=nixos\n", "Install both from your distribution's package manager"],
  ]) {
    const { tree, tools, program, run } = unpacked(t, osRelease);
    program(join(tools, "ldconfig"), 'echo "libc.so.6"');
    program(join(tree, "bin/mini"), "exit 127");
    const said = run();
    assert.ok(said.includes(`\n  ${command}`), said);
  }
});

test("sudo without a folder installs for everyone, and menus are told once the files are there", { skip: process.platform !== "linux" }, (t) => {
  const { root, home, tools, program, run } = unpacked(t);
  const log = join(root, "refreshed");
  program(join(tools, "id"), 'echo "${FAKE_ID:-1000}"');
  program(join(tools, "kbuildsycoca6"), `test -e "${home}/.local/share/applications/mini.desktop" && echo kde >> "${log}"`);
  run();
  assert.equal(readFileSync(log, "utf8"), "kde\n");
  // --help stops before anything is written, so the folder sudo would use is read from the script's own function.
  const script = readFileSync("packaging/linux/install.sh", "utf8");
  const fn = /^default_prefix\(\) \{[\s\S]*?^\}/m.exec(script)[0];
  const prefix = (env) => execFileSync("sh", ["-c", `${fn}\ndefault_prefix`], { encoding: "utf8", env: { PATH: `${tools}:/usr/bin:/bin`, HOME: home, ...env } }).trim();
  assert.equal(prefix({ FAKE_ID: "0", SUDO_USER: "ann" }), "/usr/local");
  assert.equal(prefix({ FAKE_ID: "0" }), join(home, ".local"), "a root login, as in a container");
  assert.equal(prefix({ FAKE_ID: "1000" }), join(home, ".local"));
});

test("both Linux installers share the lines a person reads", () => {
  const shared = (path) => /^# ---- what a person reads on Linux[\s\S]*^# ---- end of the shared lines ----$/m.exec(readFileSync(path, "utf8"))[0];
  assert.equal(shared("scripts/install.sh"), shared("packaging/linux/install.sh"));
});

test("Linux release rejects an unusable binary and AppRun works without ldconfig", { skip: process.platform === "win32" }, (t) => {
  const root = mkdtempSync(join(tmpdir(), "mini-package-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const script = (name, body) => writeFileSync(join(root, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  mkdirSync(join(root, "release"));
  script("uname", 'if [ "$1" = -m ]; then echo x86_64; else echo Linux; fi');
  script("cargo", "echo mini@1.0.0");
  script("bundle", 'cp -R "$3" "$APPDIR_COPY"; touch "$4"');
  const env = {
    HOME: root,
    PATH: `${root}:/usr/bin:/bin`,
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
  for (const file of ["man/man1/mini.1", "bash-completion/completions/mini", "zsh/site-functions/_mini", "fish/vendor_completions.d/mini.fish"]) {
    assert.ok(existsSync(join(env.APPDIR_COPY, "usr/share", file)), file);
  }

  // A computer without WebKitGTK: a sentence and the command, in a window when there is no terminal to read it in.
  const appRun = join(env.APPDIR_COPY, "AppRun");
  writeFileSync(appRun, readFileSync(appRun, "utf8").replace('LD_TRACE_LOADED_OBJECTS=1 "$HERE/usr/bin/mini"', "echo '\tlibwebkit2gtk-4.1.so.0 => not found'"));
  script("zenity", `printf '%s' "$*" > "${join(root, "shown")}"`);
  const failed = spawnSync(appRun, [], { env, encoding: "utf8" });
  assert.equal(failed.status, 127);
  assert.match(failed.stderr, /^Mini needs WebKitGTK 4\.1 and GTK 3[\s\S]*sudo apt install libwebkit2gtk-4\.1-0/);
  assert.match(readFileSync(join(root, "shown"), "utf8"), /--error --title=Mini [\s\S]*sudo dnf install webkit2gtk4\.1 gtk3/);
});
