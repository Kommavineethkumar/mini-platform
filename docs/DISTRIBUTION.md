# Distributing Mini

How people get Mini, what it needs, what they will see the first time they start it, and how an organization runs its own Portal. How a release is built and signed is in [RELEASING.md](RELEASING.md).

## How people get Mini

| Channel | Status | Notes |
| --- | --- | --- |
| **Direct download** (GitHub Releases, later the website) | ready once a release is published | `.dmg`, `-setup.exe`, `.deb`, `.tar.gz`, `.AppImage`, `.zip`; `SHA256SUMS` next to them |
| **Homebrew cask** | template below | start with your own tap (`brew tap <you>/mini`), then ask for `homebrew/cask` once there are signed, notarized releases and some users |
| **winget** | template below | submit with `wingetcreate`; needs a signed installer to pass SmartScreen validation comfortably |
| **Flathub** | later | app id `dev.mini.Mini` is already used by the metainfo; see below |
| apt repository, Chocolatey, Scoop | not planned | the `.deb` installs with `apt install ./mini_<v>-1_amd64.deb` |

Homebrew cask (`Casks/mini.rb`, untested until a release exists; fill in the real URL and hash):

```ruby
cask "mini" do
  version "0.2.0"
  sha256 "<sha256 of Mini-0.2.0-macos-universal.dmg>"

  url "https://github.com/<owner>/<repo>/releases/download/v#{version}/Mini-#{version}-macos-universal.dmg"
  name "Mini"
  desc "Workspaces, a browser, an agent, a terminal, an editor and notes"
  homepage "https://mini.invalid"

  depends_on macos: ">= :ventura"

  app "Mini.app"
  binary "#{appdir}/Mini.app/Contents/MacOS/mini"   # `mini`, `mini mcp`, `mini portal` on the PATH

  zap trash: "~/Library/Application Support/Mini"
end
```

winget (installer manifest; `wingetcreate new <installer url>` writes the three files for you):

```yaml
PackageIdentifier: Mini.Mini
PackageVersion: 0.2.0
InstallerType: nullsoft          # NSIS
Scope: user
InstallerSwitches:
  Silent: /S
  SilentWithProgress: /S
Installers:
  - Architecture: x64
    InstallerUrl: https://github.com/<owner>/<repo>/releases/download/v0.2.0/Mini-0.2.0-windows-x64-setup.exe
    InstallerSha256: <sha256>
ManifestType: installer
ManifestVersion: 1.6.0
```

Flathub, later: GNOME runtime (it carries WebKitGTK 4.1), `--share=network --share=ipc --socket=wayland --socket=fallback-x11 --device=dri`, and a decision about the sandbox, because the Terminal app and `host.fs` want the real filesystem and processes (`flatpak-spawn --host`, or broad `--filesystem` permissions, which Flathub reviewers question). Do not start until that is decided. The `.desktop` file, metainfo and icons in `packaging/linux/` and `assets/brand/linux/` are already in the layout Flathub expects.

## System requirements

| | Minimum |
| --- | --- |
| **macOS** | 13 Ventura or newer, Apple silicon or Intel (the download is universal). The window is WKWebView, part of macOS. |
| **Windows** | Windows 10 version 1809 (build 17763) or newer, or Windows 11, 64-bit. The window needs the **Microsoft Edge WebView2 Runtime**: Windows 11 and updated Windows 10 have it, and the installer adds it when it is missing (the portable zip tells you). |
| **Linux** | x86-64 with **WebKitGTK 4.1** and **GTK 3**, and a glibc at least as new as the build machine's: the release is built on Ubuntu 24.04, so it needs Ubuntu 24.04 or newer, Debian 13 or newer, Fedora 40 or newer, or the equivalent (the `.deb` says so in its `Depends`). Older distributions need a build from source. X11 or Wayland. The `.deb` pulls the libraries in; the tarball and AppImage need them installed (`sudo apt install libwebkit2gtk-4.1-0 libgtk-3-0`). |
| Memory and disk | Mini aims at an idle host of about 40 MB of RAM and a binary under 25 MB; web pages are the real cost. Allow 300 MB of disk for the app and your data. |
| Network | Only to places you set up: a Portal, model providers, the sites you browse. Mini serves itself on `127.0.0.1` and does not listen on other interfaces. |

No display, or a server: `mini serve` runs the same host without a window, and `mini portal` runs a Portal. Those are the headless build (`scripts/build.sh --headless`), which has no WebKit dependency.

## First run

**macOS.** A notarized release opens with a double-click. A build that is only ad hoc signed (a local `scripts/package-macos.sh` with no identity, or a CI run without secrets) is stopped by Gatekeeper on other Macs: Control-click Mini and choose Open, or run `xattr -dr com.apple.quarantine /Applications/Mini.app`. macOS asks for the microphone the first time you use Voice, and for the camera or microphone when a web page in the Browser asks. Everything Mini keeps is in `~/Library/Application Support/Mini`.

**Windows.** The installer is per-user and asks for no administrator rights; it installs to `%LOCALAPPDATA%\Programs\Mini`, adds a Start menu entry and, if you tick it, a desktop shortcut. A download that is not signed, or is signed but new, can show "Windows protected your PC": choose **More info**, then **Run anyway**. Silent install: `Mini-<v>-windows-x64-setup.exe /S` (add `/DESKTOP` for the shortcut, `/D=C:\path` for another folder; `/D=` must be last). Uninstall from Settings > Apps; your data is left in place. The portable zip needs no installation: unzip, run `Mini (portable).cmd`, and all data stays in the `data` folder beside it. *Known issue:* until change request RL1 lands, the data folder is `.local\share\mini` under your user folder, not `%APPDATA%`.

**Linux.** After `apt install ./mini_<v>-1_amd64.deb`, Mini is in the application menu. From the tarball, `./install.sh` installs into `~/.local` (or `--prefix /usr/local` with sudo). The AppImage needs `chmod +x` and, on older systems, FUSE 2 (`libfuse2`). Data is in `~/.local/share/mini`. If the window does not open and the message mentions a display, use `mini serve` and open the address it prints. On Ubuntu 24.04 the optional Chromium engine pack needs an AppArmor profile for its sandbox (BROWSER_ENGINES § 8); the built-in WebKitGTK engine does not.

**Everywhere.** `MINI_HOME=/some/folder` moves all data. `mini` is also the command line: on macOS it is `/Applications/Mini.app/Contents/MacOS/mini`, on Windows `%LOCALAPPDATA%\Programs\Mini\mini.exe`, on Linux `/usr/bin/mini`. To let an external agent use Mini:

```sh
claude mcp add mini -- /Applications/Mini.app/Contents/MacOS/mini mcp --name "Claude Code"
```

Mini asks you to approve the agent once (EXTERNAL_AGENTS.md).

## Run your own Portal

An organization's catalog, members, policies, templates and audit log live on a **Portal**. `mini portal` is the whole server: one process, SQLite and a blob folder under `--data`. Anyone with the Mini app connects through Settings > Accounts > Connect a portal.

Things that hold for every way of running it:

* **Plain HTTP only.** Put a TLS reverse proxy in front (Caddy, nginx, Traefik) and give the portal its public address with `--public-url` (`MINI_PORTAL_PUBLIC_URL`), or invite links point at the wrong place.
* **The first account becomes the operator.** Start the portal open, register that account (Mini: Connect a portal > Create an account), create the organization, then set `MINI_PORTAL_CLOSED=1` and restart. From then on nobody can sign up or create organizations; people join by invitation.
* **Back up the data folder** (`portal.db` and `blobs/`). Stop the portal, or use SQLite's online backup, before copying a live database.
* `GET /portal/v1/health` answers 200 when it is up. Logs go to stderr; `RUST_LOG=debug` for more.
* Upgrade by replacing the binary or the image and restarting. Back up first, and run the same Mini version on the portal and the clients unless the release notes say otherwise.

### As a systemd service

Use a headless build of the same version as your clients (`scripts/build.sh --headless` gives `target/release/mini`; it needs no WebKit).

```sh
sudo install -m 755 target/release/mini /usr/local/bin/mini
sudo install -m 644 packaging/systemd/mini-portal.service /etc/systemd/system/
sudo install -m 600 packaging/systemd/mini-portal.env.example /etc/mini-portal.env   # edit it
sudo systemctl daemon-reload
sudo systemctl enable --now mini-portal
journalctl -u mini-portal -f
```

The unit runs as a throw-away user (`DynamicUser`), keeps its data in `/var/lib/mini-portal`, listens on `127.0.0.1:7420` by default and is sandboxed (no home folders, private `/tmp`, no new privileges). Caddy in front of it:

```
portal.example.com {
    reverse_proxy 127.0.0.1:7420
}
```

### As a Docker image

```sh
docker build -f packaging/docker/Dockerfile -t mini-portal .        # from the repository root
docker run -d --name mini-portal --restart unless-stopped \
  -p 127.0.0.1:7420:7420 -v mini-portal:/data \
  -e MINI_PORTAL_PUBLIC_URL=https://portal.example.com \
  mini-portal
docker logs -f mini-portal
```

The image is a slim Debian with the headless `mini` binary, running as an unprivileged user, with `/data` as its volume, `tini` as PID 1 and a health check on `/portal/v1/health`. Extra arguments go to `mini portal` (`docker run … mini-portal --seed-demo` starts a demo portal and prints the demo passwords once). To skip the long in-container build when you already have a Linux headless binary, see the header of the Dockerfile (`--target runtime --build-arg BIN_SOURCE=prebuilt`).

Environment: `MINI_PORTAL_PUBLIC_URL`, `MINI_PORTAL_CLOSED=1`. Everything else is a `mini portal` flag (`--data`, `--listen`, `--public-url`, `--seed-demo`).
