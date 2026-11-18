# Distributing Mini

How people get Mini without friction when the release is **not notarized by Apple and not signed with a Windows certificate**, what they will see on each system, what it costs to remove the remaining friction, and how an organization runs its own Portal. How a release is built and signed is in [RELEASING.md](RELEASING.md). Facts about the operating systems were checked against the sources listed at the end, on 2026-11-07; those systems change, so re-check before relying on a detail.

## The short version

| System | Recommended route | What the person sees |
| --- | --- | --- |
| **macOS 13+** | `curl -fsSL https://github.com/OWNER/REPO/releases/latest/download/install.sh \| sh` | No Gatekeeper dialog. Mini opens; macOS asks for the microphone the first time Voice is used. |
| **Windows 10/11** | `irm https://github.com/OWNER/REPO/releases/latest/download/install.ps1 \| iex` (normal, not elevated, PowerShell) | No "Windows protected your PC" page. A Start menu entry, no administrator prompt. |
| **Linux x64** | the same `install.sh` line (or `sudo apt install ./mini_<v>-1_amd64.deb`) | Nothing blocks it. An entry in the application menu. |

`OWNER/REPO` is filled in for you in the copy of the script that is attached to each release, and the release notes show the exact line. **These one-liners need the release to be publicly downloadable.** While the repository is private, download the release files with `gh release download v0.2.0 --repo OWNER/REPO --dir mini-release` and run `MINI_RELEASE_BASE=./mini-release sh scripts/install.sh` (the Windows script takes `-ReleaseBase .\mini-release`).

What the scripts do, and do not do:

* They download `SHA256SUMS` and the one file for this computer from the release, check the SHA-256, and only then unpack. If a `SHA256SUMS.minisig` is attached and `minisign` is installed, `install.sh` checks that signature too (`MINI_REQUIRE_SIGNATURE=1` makes it mandatory). A checksum that lives next to the file only catches corruption; the signature (and the GitHub build attestation, `gh attestation verify <file> --repo OWNER/REPO`) is what catches a tampered release.
* They install for the current user, replace an older copy in one step (run them again to update), and remove cleanly (`--uninstall` / `-Uninstall`). Your data is never removed.
* They do **not** disable any operating-system protection, system-wide or otherwise. On macOS the only thing touched is the quarantine flag on Mini's *own* bundle, and only if it is there (a copy that came through a browser or AirDrop has it). Nobody should ever run `spctl --master-disable` for Mini; it is not needed and (see below) it no longer even does what old guides say.
* Reading a script before piping it into a shell is good practice: `curl -fsSL <url> -o install.sh`, read it, `sh install.sh`.

## macOS

**Why the one-liner avoids the dialog.** Gatekeeper judges an app the first time it is opened if the app carries the `com.apple.quarantine` flag. Browsers, AirDrop and Mail set it. `curl` does not: files it downloads are not quarantined, and that is the exemption malware abuses too ([Eclectic Light, 8 Dec 2025](https://eclecticlight.co/2025/12/08/who-decides-to-quarantine-files/)). So an app fetched by `install.sh` is simply opened, with no assessment. The script also clears the flag on Mini's bundle if it finds one, and ad-hoc signs the bundle if it has no signature at all. (Apple silicon refuses code without at least an ad-hoc signature; the linker adds one by default, [Eclectic Light, 22 Aug 2020](https://eclecticlight.co/2020/08/22/apple-silicon-macs-will-require-signed-code/). The release build is signed ad hoc, or with a self-signed identity, by `scripts/package-macos.sh`.) Where it installs: `/Applications` if you can write there and Mini is not already in `~/Applications`, else `~/Applications/Mini.app`; `--dir DIR` chooses.

**If someone downloads the DMG or zip in a browser** (macOS 15 Sequoia and macOS 26 Tahoe). The file is quarantined, the build is not notarized, so the first launch is blocked:

1. Double-click Mini. The dialog says Apple could not verify it is free of malware; its only choices are Done and Move to Trash. Choose **Done**.
2. Open **System Settings > Privacy & Security**, scroll to the Security section, and click **Open Anyway** next to the message about Mini. You may be asked for your password or Touch ID.
3. Click **Open** in the next dialog. Mini is now remembered as an exception and opens normally.

Control-click > Open, the old shortcut, was removed in Sequoia ([Macworld, 20 Sep 2024](https://www.macworld.com/article/2457844/what-to-do-when-you-cant-open-an-app-you-just-installed-in-macos-sequoia.html)); Apple's own page on the topic, dated 27 May 2026, describes only the Open Anyway route ([support.apple.com/102445](https://support.apple.com/en-us/102445)). I found no Apple statement of a different flow in macOS 26; secondary sites claim 26.5 is stricter, which I could not confirm. The terminal alternative, `xattr -dr com.apple.quarantine /Applications/Mini.app`, is what `install.sh` does for you and is safe for this one bundle. Guides that tell people to switch Gatekeeper off with `spctl --master-disable` are outdated for current macOS and are never the answer here.

**Homebrew.** `brew install OWNER/mini/mini` from your own tap, using a *formula* (`packaging/homebrew/`). Homebrew announced in 5.0.0 (12 Nov 2025) that it deprecates `--no-quarantine` and disables casks that fail Gatekeeper checks in its main cask repository from 1 September 2026; an admin called that final and pointed affected software to personal taps ([release notes](https://brew.sh/2025/11/12/homebrew-5.0.0/), [discussion](https://github.com/orgs/Homebrew/discussions/6334)). A formula downloads with curl, so it is not quarantined, and nothing in the announcement is about formulae in third-party taps. A *cask* in your own tap would still be quarantined, so it only makes sense once Mini is notarized. Untested here (no Mac).

**Microphone and other permissions across updates.** macOS remembers a granted permission against the app's *designated requirement*. An ad-hoc signature has none that survives a rebuild: its requirement is tied to that exact version of the code, so macOS cannot tell version 1.1 from version 1.0 ([Apple Developer Forums, DTS answer](https://developer.apple.com/forums/thread/795739); [TN3127](https://developer.apple.com/documentation/technotes/tn3127-inside-code-signing-requirements)). With ad-hoc releases people are asked again after every update, or keep a switch that looks on and does nothing. The free fix is a **self-signed code-signing certificate that you create once** (`tools/make-signing-identity.sh`) and use for every release: the requirement becomes "this identifier and this certificate", which stays the same. An open-source project that made this change reports identical requirements across rebuilds and an Accessibility grant that survived six update cycles ([shannoncoat 0.0.8 notes](https://git.bdeshi.space/bdeshi/shannoncoat/releases/tag/0.0.8)); I have not run it for Mini, so after the first such release check that `codesign -d -r- /Applications/Mini.app` prints the same `certificate leaf = H"..."` line for two releases. It buys stable permissions, **not** Gatekeeper trust and not notarization. Losing the `.p12` means making a new identity and one more round of prompts.

**Trade-offs, plainly.** The build is not notarized, so anyone who takes the browser route sees the dialog above; Apple offers no free way around that (notarization needs the paid Developer Program). Quarantine-free installs are normal for command-line installers (Homebrew formulae, `curl | sh` tools), but an enterprise Mac with MDM or a security product may still block unnotarized code; there is nothing a script should do about that.

## Windows

**Why the one-liner avoids SmartScreen.** "Windows protected your PC" is SmartScreen reacting to the *Mark of the Web*, a `Zone.Identifier` stream that browsers and mail clients put on downloads. Command-line and scripted downloaders (`curl.exe`, `bitsadmin`, .NET and PowerShell web calls) do not apply it, by design ([Eric Lawrence, Downloads and the Mark-of-the-Web](https://textslashplain.com/2016/04/04/downloads-and-the-mark-of-the-web)). `install.ps1` downloads with `Invoke-WebRequest`, checks the SHA-256, unpacks `Mini-<v>-windows-x64-portable.zip` into `%LOCALAPPDATA%\Programs\Mini`, adds a Start menu shortcut, your user PATH (not the machine's) and an uninstall entry under HKCU (Settings > Apps > Mini), and installs Microsoft's WebView2 Runtime if the PC lacks it, after checking that Microsoft signed that installer. It never asks for administrator rights. `-Version 0.2.0`, `-Uninstall`, `-NoPath`, `-NoShortcut` are available; because a piped script cannot take arguments, use `& ([scriptblock]::Create((irm <url>))) -Version 0.2.0`.

**If someone downloads `setup.exe` in a browser.** The file has the Mark of the Web and no publisher, so SmartScreen shows "Windows protected your PC": choose **More info**, then **Run anyway**. Signing with an ordinary certificate would not remove this at once either: Microsoft's own table says EV certificates stopped giving instant SmartScreen trust in 2024 ([Microsoft Learn, code signing options, updated 29 Aug 2026](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/code-signing-options)). The installer is per-user (no administrator), silent with `/S`.

**Smart App Control is different, and no script should touch it.** Some Windows 11 PCs run Smart App Control, which can refuse unsigned programs that Microsoft's cloud does not know, *without* needing the Mark of the Web ([Eric Lawrence, April 2026](https://textslashplain.com/2026/04/28/smart-app-control/)); since an April 2026 change in 25H2 it can be switched off and on again without reinstalling Windows. If it blocks Mini, the person must decide whether to turn it off (Windows Security > App & browser control); the real fixes are signing (below). I have not seen this on a real PC; treat it as the main Windows risk.

**Scoop and winget.** `scoop install mini/mini` from your own bucket (`packaging/scoop/`) uses Scoop's downloader, which I expect not to set the Mark of the Web (same reasoning as above; not run). `winget install YourName.Mini` needs a pull request to `microsoft/winget-pkgs` (`packaging/winget/`); I read no rule there that demands a signed installer, but the submission is virus-scanned and an unsigned, unknown executable can trip a false positive. winget downloads the installer *with* the Mark of the Web (visible in [winget-cli #6232](https://github.com/microsoft/winget-cli/issues/6232)), so an unsigned `setup.exe` may still meet SmartScreen that way. Nothing here has been submitted.

**The portable zip** (`Mini-<v>-windows-x64-portable.zip`) runs from any folder and keeps its data beside it; downloaded in a browser it carries the Mark of the Web, so unblock it first (Properties > Unblock) or use `install.ps1`.

## Linux

Nothing in Linux distributions blocks an unsigned `.deb`, tarball or AppImage: there is no quarantine flag and no reputation service. `install.sh` installs `~/.local/bin/mini`, a `.desktop` entry (with the full path to `mini`, since menus often do not have `~/.local/bin` on their PATH) and the icons, for the current user; the `.deb` (`sudo apt install ./mini_<v>-1_amd64.deb`) installs for everyone and pulls in WebKitGTK; the AppImage needs `chmod +x` and FUSE 2 on newer distributions. The checksum and the build attestation are the only verification; do not claim more. **Flathub** is the route to a sandboxed, auto-updating install, and it does not require a free-software licence but does require redistributable content, a build from source in its CI and a decision about the sandbox (the Terminal app and `host.fs` want the real filesystem); app id `dev.mini.Mini` is already used by the metainfo ([Flathub requirements](https://docs.flathub.org/docs/for-app-authors/requirements)). Do not start before that sandbox decision.

## Removing the friction later, cheapest first

| Step | Cost | What it removes | Catch |
| --- | --- | --- | --- |
| Self-signed identity (`tools/make-signing-identity.sh`) | free | macOS asking for permissions again after each update | no Gatekeeper trust, no notarization |
| [SignPath Foundation](https://signpath.org/terms) free signing | free | Windows "unknown publisher" (OV-level certificate; SignPath holds the key; SmartScreen reputation is still earned over time) | project must use an OSI-approved licence with no commercial dual licensing, be open source, built by CI from the repository, and show a code-signing policy page. **Mini is `UNLICENSED` today, so it does not qualify**, and the project must be public |
| [Azure Artifact Signing](https://learn.microsoft.com/en-us/azure/artifact-signing/quickstart) (was Trusted Signing) | about USD 9.99 a month (5,000 signatures, one certificate profile) or 99.99 for 100,000 and ten profiles; generally available since January 2026 ([DevClass, 14 Jan 2026](https://devclass.com/2026/01/14/code-signing-windows-apps-may-be-easier-and-more-secure-with-new-azure-artifact-service/)) | signs from CI, no token; real publisher name | **individuals only in the USA and Canada**; organizations in the USA, Canada, EU, UK and, per the quickstart, Australia, New Zealand, Japan, South Korea, Singapore, Switzerland, Norway and Israel; identity validation takes 1 to 20 business days; not EV; not usable for the Store. `package-windows.ps1` already supports it |
| [Microsoft Store](https://blogs.windows.com/windowsdeveloper/2025/09/10/free-developer-registration-for-individual-developers-on-microsoft-store/) | registration free for individuals (since 10 Sep 2025) and companies (since 7 May 2026, [announcement](https://blogs.windows.com/windowsdeveloper/2026/05/07/publish-to-microsoft-store-as-a-company-now-with-free-registration-and-faster-onboarding/)) | for an **MSIX** package Microsoft signs it free and users see no SmartScreen warning | Mini would need an MSIX package, which is not built. A plain EXE/MSI submission is *not* re-signed: you must bring a certificate from a trusted CA |
| [Apple Developer Program](https://developer.apple.com/programs/) | USD 99 a year | everything on macOS: Developer ID, notarization, the double-click open, the main Homebrew cask repository | an account tied to a person or company; `package-macos.sh` and `release.yml` are ready, add the secrets in RELEASING.md |
| Paid Windows certificate | about USD 150 to 300 a year (OV) | publisher name | keys are on hardware tokens or cloud HSMs; reputation still builds |

My suggestion: ship with the scripts now; make the self-signed identity before the second release; sign Windows through Azure Artifact Signing if the owner is in a supported place, or the Store route (MSIX) if not; take the Apple Developer Program when macOS users who download in a browser matter.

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

**macOS.** Installed with `install.sh`, Mini just opens. macOS asks for the microphone the first time you use Voice, and for the camera or microphone when a web page in the Browser asks. Allow it once; with a self-signed release identity it is not asked again after updates, with an ad-hoc build it is. Everything Mini keeps is in `~/Library/Application Support/Mini`. A browser-downloaded build needs Open Anyway (above).

**Windows.** `install.ps1` and the `setup.exe` installer are per-user and ask for no administrator rights; both install to `%LOCALAPPDATA%\Programs\Mini` and add a Start menu entry (do not mix them: `install.ps1` refuses to replace a copy that `setup.exe` installed). Silent install of the installer: `Mini-<v>-windows-x64-setup.exe /S` (add `/DESKTOP` for the shortcut, `/D=C:\path` for another folder; `/D=` must be last). Uninstall from Settings > Apps; your data is left in place. *Known issue:* until change request RL1 lands, the data folder is `.local\share\mini` under your user folder, not `%APPDATA%`.

**Linux.** After `install.sh` or `apt install ./mini_<v>-1_amd64.deb`, Mini is in the application menu. From the tarball, `./install.sh` installs into `~/.local` (or `--prefix /usr/local` with sudo). The AppImage needs `chmod +x` and, on older systems, FUSE 2 (`libfuse2`). Data is in `~/.local/share/mini`. If the window does not open and the message mentions a display, use `mini serve` and open the address it prints. On Ubuntu 24.04 the optional Chromium engine pack needs an AppArmor profile for its sandbox (BROWSER_ENGINES section 8); the built-in WebKitGTK engine does not.

**Everywhere.** `MINI_HOME=/some/folder` moves all data. `mini` is also the command line: on macOS it is `/Applications/Mini.app/Contents/MacOS/mini` (or under `~/Applications`), on Windows `%LOCALAPPDATA%\Programs\Mini\mini.exe` (on your PATH after `install.ps1`), on Linux `~/.local/bin/mini` or `/usr/bin/mini`. To let an external agent use Mini:

```sh
claude mcp add mini -- /Applications/Mini.app/Contents/MacOS/mini mcp --name "Claude Code"
```

Mini asks you to approve the agent once (EXTERNAL_AGENTS.md).

## Package managers

Templates for a Homebrew tap formula, a Scoop bucket manifest and the three winget manifests are in `packaging/` (`homebrew/`, `scoop/`, `winget/`, each with a README that says how to publish it). `packaging/render.sh --repo OWNER/REPO --version 0.2.0 --sums dist/SHA256SUMS` fills them in for a release. Status: syntax-checked only; none has run under its package manager.

## What was and was not tested

Tested here (Linux): `scripts/install.sh` install, reinstall, upgrade, checksum refusal, uninstall, http download and URL building, the signature check with a stand-in `minisign`, and the macOS code path with stand-ins for `uname`, `ditto`, `xattr` and `codesign` (`tools/test-install.sh`, under bash and dash); `scripts/install.ps1` everything that does not need Windows, under PowerShell 7 on Linux (`tools/test-install.ps1`: download, checksum, unpack, replace, idempotence, uninstall, URL logic, valid generated `uninstall.ps1`). **Not tested anywhere:** `install.sh` on a real Mac (real `ditto`, `xattr`, `codesign`, Gatekeeper), `install.ps1` on real Windows (registry PATH, Settings > Apps entry, shortcut, WebView2, Windows PowerShell 5.1), the self-signed signing step on a GitHub macOS runner, the Homebrew, Scoop and winget manifests under their tools, and everything about Smart App Control. `release.yml` runs the two installers against the freshly built files on the macOS and Windows runners (marked `continue-on-error` until they have been seen passing once).

## Sources (read on 2026-11-07)

* Gatekeeper, Open Anyway, Control-click removal: [Apple Support 102445](https://support.apple.com/en-us/102445) (page dated 27 May 2026); [Macworld, 20 Sep 2024](https://www.macworld.com/article/2457844/what-to-do-when-you-cant-open-an-app-you-just-installed-in-macos-sequoia.html).
* Quarantine and curl: [Eclectic Light, 8 Dec 2025](https://eclecticlight.co/2025/12/08/who-decides-to-quarantine-files/). Apple silicon needs a signature: [Eclectic Light, 22 Aug 2020](https://eclecticlight.co/2020/08/22/apple-silicon-macs-will-require-signed-code/).
* Permissions and designated requirements: [Apple Developer Forums thread 795739](https://developer.apple.com/forums/thread/795739), [TN3127](https://developer.apple.com/documentation/technotes/tn3127-inside-code-signing-requirements).
* Homebrew: [5.0.0, 12 Nov 2025](https://brew.sh/2025/11/12/homebrew-5.0.0/); [discussion 6334](https://github.com/orgs/Homebrew/discussions/6334) (decision final 19 Jan 2026); [Acceptable Casks](https://docs.brew.sh/Acceptable-Casks).
* Mark of the Web and Smart App Control: [Eric Lawrence, 2016, updated 2024](https://textslashplain.com/2016/04/04/downloads-and-the-mark-of-the-web), [April 2026](https://textslashplain.com/2026/04/28/smart-app-control/); [winget-cli #6232](https://github.com/microsoft/winget-cli/issues/6232); winget rules: [Microsoft Learn, submit your manifest](https://learn.microsoft.com/en-us/windows/package-manager/package/repository) and [policies](https://learn.microsoft.com/en-us/windows/package-manager/package/windows-package-manager-policies).
* Signing options and the Store: [Microsoft Learn, code signing options](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/code-signing-options) (29 Aug 2026); [Artifact Signing quickstart](https://learn.microsoft.com/en-us/azure/artifact-signing/quickstart); [DevClass, 14 Jan 2026](https://devclass.com/2026/01/14/code-signing-windows-apps-may-be-easier-and-more-secure-with-new-azure-artifact-service/); [Windows Developer Blog, 10 Sep 2025](https://blogs.windows.com/windowsdeveloper/2025/09/10/free-developer-registration-for-individual-developers-on-microsoft-store/) and [7 May 2026](https://blogs.windows.com/windowsdeveloper/2026/05/07/publish-to-microsoft-store-as-a-company-now-with-free-registration-and-faster-onboarding/); [SignPath Foundation terms](https://signpath.org/terms) (undated).
* Flathub: [requirements](https://docs.flathub.org/docs/for-app-authors/requirements).

## Run your own Portal

An organization's catalog, members, policies, templates and audit log live on a **Portal**. `mini portal` is the whole server: one process, SQLite and a blob folder under `--data`. Anyone with the Mini app connects through Settings > Accounts > Connect a portal.

Things that hold for every way of running it:

* **Plain HTTP only.** Put a TLS reverse proxy in front (Caddy, nginx, Traefik) and give the portal its public address with `--public-url` (`MINI_PORTAL_PUBLIC_URL`), or invite links point at the wrong place.
* **The first account becomes the operator.** Start the portal open, register that account (Mini: Connect a portal > Create an account), create the organization, then set `MINI_PORTAL_CLOSED=1` and restart. From then on nobody can sign up or create organizations; people join by invitation.
* **Back up the data folder** (`portal.db` and `blobs/`). Stop the portal, or use SQLite's online backup, before copying a live database.
* `GET /portal/v1/health` answers 200 when it is up. Logs go to stderr and to `portal.log` in the log folder (Linux `~/.local/state/mini/logs/`, set `MINI_LOG_DIR` to move it; seven daily files, 50 MB at most); `MINI_LOG=debug` for more (`RUST_LOG` also works). See [dev/LOGS.md](dev/LOGS.md).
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

### Mail with other organizations (federation)

People and bots in different organizations can exchange mail and direct messages, on one portal or across portals (docs/design/company-and-federation.md § 3, the API in [PORTAL_API.md](PORTAL_API.md) § Federation). It is off until the operator turns it on, and then each organization still exchanges nothing until an owner or admin allows the portals and organizations it trusts (Portal app > Organisation > Mail outside the organisation).

* **Between the organizations of this portal:** start it with `--federation` (`MINI_PORTAL_FEDERATION=1`). Nothing else is needed: these messages never leave the process.
* **With other portals:** also give the portal a stable public HTTPS name with `--public-url https://portal.example.com` (no path), served by your TLS proxy at the root, so that `https://portal.example.com/.well-known/mini-portal` and `https://portal.example.com/fed/v1/inbox` reach the portal. The host in that URL is the portal's name in every address other portals hold (`user:<id>@portal.example.com`): changing it later changes those addresses, as moving an email domain would, and a Quick Tunnel's changing hostname is not suitable. Other portals reach yours over HTTPS only and fetch its public key from the well-known document.
* **The signing key** is made on first start in the data folder (`federation-keys.json`, readable by the portal's user only). Back it up with the database. `mini portal federation-key --rotate --data DIR` starts a new key and keeps the old one published, so signatures made before the rotation still verify; `--revoke <id>` stops publishing a key that may have leaked (peers refuse it within the hour). Restart the portal afterwards.
* **Outgoing requests** go only to public addresses: the portal refuses a peer that resolves to a loopback, private or link-local address (cloud metadata included), follows no redirects and uses no proxy. Let it make outbound HTTPS connections. Behind your own proxy, set `MINI_PORTAL_TRUST_PROXY=1` so the inbox's per-caller limit sees each peer's address rather than the proxy's. `--federation-insecure-local` lifts these limits for tests on one machine; the portal refuses it unless `--listen` is a loopback address. Never use it on a reachable server.
* Undeliverable mail is retried for 5 days (1 minute, doubling to 1 hour); after that, or when the other side refuses it, the sender sees "Not delivered" in the conversation. The inbox is rate limited per portal and per sender; `MINI_PORTAL_RATE_LIMIT=off` turns that off with the other limits.
