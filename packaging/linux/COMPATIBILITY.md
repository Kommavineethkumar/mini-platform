# Mini on Linux

## Desktop checks

Run `packaging/linux/mini-check` in the affected graphical session with Python 3.
It says in words whether the window can open and what to install when it cannot. Use
`--json` for a machine-readable report. It loads GTK 3 and WebKitGTK 4.1 in
isolated processes and asks GTK to open the current display. It never reads the
Mini profile. The result excludes environment values and child output.

Exit 1 means a required probe failed. Optional D-Bus services without a running
owner produce warnings. A service can activate on demand. An active portal
does not guarantee a particular interface or permission. Exit 2 indicates an
unsupported system or invalid arguments. This check does not launch Mini,
read its saved fallback choice, or test accelerated rendering.

## Headless archive

On Linux with the normal headless build prerequisites, Python 3, GNU tar and
ldd, run `scripts/package-linux-headless.sh`. Use `--skip-ui` only after building
the UI and app packages. The script validates the catalog hashes, checks the
binary and PTY helper, and rejects missing or graphical dependencies. It
writes a tarball and SHA256SUMS under `dist/headless/`. The isolated Cargo
output under `target/mini-headless/` trades extra build space for preserving
the desktop executable. Set MINI_HEADLESS_OUT to change the output directory.

Extract into a new directory. Verify the checksum before use. The archive
includes bin/mini and example systemd files. Review the account, data,
passphrase and executable paths before installation. See
[server deployment](../../docs/DISTRIBUTION.md). Building an archive does
not install a service or publish a release. Use a runtime compatible with
the build machine's glibc. ARM64 needs its own native validation.

## Verification and ownership

Run `python3 tools/test-linux-compatibility.py -v` for offline fixtures.
The Linux compatibility workflow checks GTK under Xvfb and headless Weston.
Manual dispatch also builds the server archive and checks Portal health.
Full desktop rendering, media playback, IME, suspend, scaling, tray recovery
and shortcuts still need testing on real GNOME and KDE sessions.

Keep the host extraction, browser resource tests and release publication
independent. Before changing shared APIs, agree on the interface with their
owners. Introduce capability reporting additively, distinguishing unavailable,
unknown and denied states. Migrate one backend at a time behind the existing
desktop API, starting with a small service. Keep the old path until the
replacement passes the same platform tests. Avoid a simultaneous rewrite of
window startup, webviews and the host.
