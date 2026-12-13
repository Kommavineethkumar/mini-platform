"""Offline tests for the Linux probes and server packaging boundaries."""
from pathlib import Path
import hashlib
import json
import runpy
import shutil
import subprocess
import tarfile
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
check = runpy.run_path(str(ROOT / "packaging/linux/mini-check"))["check"]


class Desktop(unittest.TestCase):
    def test_missing_session_services_are_optional(self):
        rows = check({"DISPLAY": ":1"}, lambda args: b"(false,)" if args[0] == "gdbus" else b"")
        self.assertEqual([r["status"] for r in rows], ["ok"] * 3 + ["warning"] * 3)

    def test_stale_wayland_socket(self):
        rows = check({"WAYLAND_DISPLAY": "private-socket"}, lambda args: None if "gtk_init_check" in args[-1] else b"(true,)")
        self.assertEqual([r["name"] for r in rows if r["status"] == "error"], ["GTK display"])
        self.assertNotIn("private-socket", str(rows))

    def test_headless_and_missing_dependencies(self):
        rows = check({}, lambda args: None)
        self.assertEqual([r["name"] for r in rows if r["status"] == "error"], ["GTK 3", "WebKitGTK 4.1"])
        rows = check({}, lambda args: None if "gtk_init_check" in args[-1] else b"")
        self.assertIn("headless", rows[2]["advice"])

    def test_explicit_backend_wins(self):
        probes = []
        env = dict(DISPLAY=":0", WAYLAND_DISPLAY="w", MINI_LINUX_DISPLAY="x11")
        check(env, lambda args: probes.append(args[-1]) or b"")
        self.assertIn("GDK_BACKEND", probes[2])
        probes.clear()
        check(dict(env, GDK_BACKEND="wayland"), lambda args: probes.append(args[-1]) or b"")
        self.assertNotIn("GDK_BACKEND", probes[2])


class Packaging(unittest.TestCase):
    def test_isolation_and_library_gate(self):
        with tempfile.TemporaryDirectory(prefix="mini check ") as tmp:
            root = Path(tmp)
            for path in ["scripts/package-common.sh", "scripts/package-linux-headless.sh",
                         "LICENSE", "NOTICE", "THIRD_PARTY_NOTICES.md"]:
                (root / path).parent.mkdir(parents=True, exist_ok=True)
                shutil.copy(ROOT / path, root / path)
            shutil.copytree(ROOT / "packaging/systemd", root / "packaging/systemd")
            for path in ["ui/shell/dist/index.html", "packages/.local/stub.minipkg", "target/release/mini"]:
                (root / path).parent.mkdir(parents=True, exist_ok=True)
                (root / path).write_text("fixture")
            def tool(name, body):
                path = root / name
                path.write_text("#!/bin/sh\nset -eu\n" + body + "\n")
                path.chmod(0o755)
            tool("uname", 'if [ "$1" = -m ]; then echo x86_64; else echo Linux; fi')
            tool("cargo", """if [ "$1" = pkgid ]; then echo mini@1.0; exit; fi
case " $* " in *" --no-default-features "*) ;; *) exit 3;; esac
while [ "$1" != --target-dir ]; do shift; done
mkdir -p "$2/release"
cp ./fake-mini "$2/release/mini" """)
            tool("fake-mini", 'case "$1" in --version) echo "mini 1.0";; pty-host) exit 0;; *) exit 2;; esac')
            tool("ldd", 'echo "$LIBS"')
            # macOS tar lacks GNU reproducibility flags. Drop those only in the fixture.
            tool("tar", 'while [ "$1" != -C ]; do shift; done; exec /usr/bin/tar "$@"')
            def pack(libs):
                return subprocess.run(["bash", "scripts/package-linux-headless.sh", "--skip-ui"], cwd=root,
                                      env=dict(HOME=tmp, PATH=tmp + ":/usr/bin:/bin", LIBS=libs),
                                      capture_output=True, text=True, timeout=20)
            catalog = root / "packages/.local/catalog.json"
            catalog.write_text(json.dumps([dict(packageId="stub", sha256="stale")]))
            self.assertIn("missing or stale", pack("libc.so.6").stderr)
            catalog.write_text(json.dumps([dict(packageId="stub", sha256=hashlib.sha256(b"fixture").hexdigest())]))
            for lib in ["libwebkit2gtk-4.1.so.0", "libgtk-3.so.0", "libfoo => not found"]:
                self.assertIn("graphical dependencies", pack(lib).stderr)
            self.assertFalse((root / "dist/headless/SHA256SUMS").exists())
            result = pack("libc.so.6")
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertEqual((root / "target/release/mini").read_text(), "fixture")
            archive = next((root / "dist/headless").glob("*.tar.gz"))
            self.assertIn(archive.name, (root / "dist/headless/SHA256SUMS").read_text())
            with tarfile.open(archive) as bundle:
                for name in ["bin/mini", "systemd/mini-host.service", "systemd/mini-portal.service",
                             "LICENSE", "NOTICE", "THIRD_PARTY_NOTICES.md"]:
                    self.assertIn("mini-headless-1.0-linux-x64/" + name, bundle.getnames())


if __name__ == "__main__":
    unittest.main()
