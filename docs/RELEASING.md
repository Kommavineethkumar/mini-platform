# Releasing Mini

How a version of Mini gets from `main` to people's computers: what is built, how it is versioned, what to do on release day, how signing and notarization are set up, and a proposal for updates. How people *get* Mini (the one-line installers, Homebrew, Scoop, winget, running a Portal) and what they see on each system is in [DISTRIBUTION.md](DISTRIBUTION.md).

## What a release contains

| OS | Files | Made by | Signed with |
| --- | --- | --- | --- |
| macOS 13+ | `Mini-<v>-macos-universal.dmg` (arm64 + x86_64), `Mini-<v>-macos-universal.zip` (the same `Mini.app`) | `scripts/package-macos.sh` | **ad hoc** when there are no secrets; a **self-signed identity** if `MACOS_SELFSIGNED_P12_*` exist (stable permissions, still not trusted by Gatekeeper); **Developer ID**, hardened runtime, notarized and stapled if the Apple secrets exist |
| Windows 10/11 x64 | `Mini-<v>-windows-x64-setup.exe` (per-user installer), `Mini-<v>-windows-x64-portable.zip` | `scripts/package-windows.ps1` (CI), `scripts/package-windows.sh` (cross build) | **unsigned** when there are no secrets; Authenticode (Azure Artifact Signing or a certificate) if they exist |
| Linux x64 | `mini_<v>-1_amd64.deb`, `Mini-<v>-linux-x64.tar.gz`, `Mini-<v>-linux-x64.AppImage` | `scripts/package-linux.sh` | none (checksums and build attestations) |
| all | `install.sh`, `install.ps1` (the one-line installers, with this repository filled in), `SHA256SUMS` (+ `SHA256SUMS.minisig` if a minisign key is set), `mini-<v>.cdx.json` (SBOM), GitHub build attestations | `.github/workflows/release.yml` | |

Everything is one binary, `mini`, plus an icon and a launcher around it. The UI, SDK and apps are embedded in it, so `pnpm build` always runs before `cargo build`.

## Versioning

* **Semantic versioning**, `MAJOR.MINOR.PATCH`, with pre-releases as `0.2.0-rc.1`. Before 1.0 a minor bump may change behaviour; say so in the notes.
* **One source of truth:** `[workspace.package] version` in the root `Cargo.toml`. The `mini` crate takes it, `mini --version` prints `mini <version>` (`env!("CARGO_PKG_VERSION")` in `crates/mini/src/main.rs`), and everything else is derived from it: the macOS `Info.plist` (`CFBundleShortVersionString`), the Windows version resource and installer (`crates/mini/build.rs`, `mini.nsi`), the `.deb`, the file names. The packaging scripts read it with `cargo pkgid -p mini` and stop if the built binary says something different.
* **The tag is `v<version>`.** `release.yml` fails when the tag and the Cargo version disagree.
* The macOS build number (`CFBundleVersion`) is the workflow run number (`MINI_BUILD_NUMBER`).
* App versions (`manifest.json`) and the contract version are separate numbers with their own rules (APPS.md, CONTRACT.md). A Mini release does not renumber the apps.

## Release checklist

1. `main` is green: the `build` workflow passed on the commit you will tag (Rust tests, window unit tests, Xvfb desktop check).
2. Bump `version` in the root `Cargo.toml`; `cargo build -p mini` refreshes `Cargo.lock`. Commit as `release: 0.2.0`.
3. Write down anything people must know (new permissions, a changed data folder, a removed setting). The release notes list the commits since the last tag automatically (`scripts/package-notes.sh`); add the human summary when you edit the draft.
4. Rehearse if signing changed since last time: Actions > release > Run workflow. It builds and packages everything and keeps the files as workflow artifacts; it creates no release.
5. `git tag v0.2.0 && git push origin v0.2.0`. The workflow builds on macos-14, windows-2022 and ubuntu-24.04, packages, signs where secrets exist, and drafts a release. Expect 30 to 60 minutes; notarization is the slow part.
6. Open the draft release and check, on real machines:
   * macOS: open the DMG, drag to Applications, start Mini on a Mac that has never seen it. A notarized build opens without a dialog and `spctl --assess --type execute -vv /Applications/Mini.app` says `accepted source=Notarized Developer ID`; an ad hoc or self-signed build shows the "could not verify" dialog and needs System Settings > Privacy & Security > Open Anyway (that is expected; the installer script is the route that avoids it). `codesign -d -r- /Applications/Mini.app` shows the designated requirement; with the self-signed identity it names the same certificate in every release.
   * Windows: run the installer (signed: SmartScreen shows your publisher name; unsigned: More info > Run anyway), start from the Start menu, uninstall from Settings > Apps, check the data folder is still there. Run the portable zip from a folder with a space in its path.
   * Linux: `sudo apt install ./mini_*.deb` on Ubuntu 24.04, start from the application menu; run the AppImage on a second distribution.
   * `sha256sum -c SHA256SUMS --ignore-missing`.
7. Edit the notes, then **Publish**. The draft is never published automatically.
8. Publishing makes the release assets public, so now try the installers on a clean user account or VM: `curl -fsSL https://github.com/OWNER/REPO/releases/download/v0.2.0/install.sh | sh` on a Mac that has never seen Mini (no Gatekeeper dialog, Mini opens, the microphone prompt appears once; run it again and nothing changes) and on Linux, and `irm https://github.com/OWNER/REPO/releases/download/v0.2.0/install.ps1 | iex` on Windows. The "Try scripts/install.sh / install.ps1" steps in the workflow already ran the same scripts against the built files; if one of them failed (they are `continue-on-error`), read its log first.
9. Update the package managers: `packaging/render.sh --repo OWNER/REPO --version 0.2.0 --sums dist/SHA256SUMS`, then copy the formula to your tap, the manifest to your bucket and open the winget pull request (each folder under `packaging/` has a README). With a Scoop `checkver` the bucket can update itself.
10. Bump `main` to the next development version only when you start breaking things; there is no `-dev` suffix convention yet.

Yanking a release: delete the GitHub release and tag, and publish a patch. Package managers need their own removal request.

## Local builds

```sh
scripts/package-macos.sh                          # arm64, ad hoc signed, on a Mac
scripts/package-macos.sh --arch universal
scripts/package-windows.ps1                       # on Windows (MSVC); needs NSIS for the installer
scripts/package-windows.sh                        # cross build with mingw from Linux or macOS
scripts/package-linux.sh                          # needs cargo-deb
```

`tools/test-install.sh` tests the one-line installers and the package-manager templates offline (no network, no real release); it runs `tools/test-install.ps1` too when PowerShell 7 is installed. `tools/make-signing-identity.sh` makes the free self-signed macOS identity (see "Signing" below).

Each script has `--help`, accepts `--skip-ui` / `--skip-build` to reuse earlier work, and writes to `dist/` (git-ignored) together with a `SHA256SUMS` file. Without signing credentials they still work and say plainly that the result is unsigned or ad hoc signed.

The icon is drawn in code: `python3 assets/brand/build_icons.py` (needs `rsvg-convert` and Pillow) regenerates every size, the `.icns`, the `.ico`, the Linux hicolor set, the 1024 px store image, the tray templates, the raw RGBA the window embeds and `assets/brand/contact-sheet.png`, which is the thing to look at after changing the mark. The outputs are committed so that a release build needs neither tool.

The mingw cross build links `WebView2Loader.dll` dynamically, so the DLL ships next to `mini.exe`; the MSVC build used by the workflow links it in.

## Signing and notarization

**None of it is required.** A release with no secrets at all builds, packages and drafts normally: macOS is ad hoc signed, Windows is unsigned, Linux has nothing to sign, and the one-line installers are what let people avoid the operating-system warnings (DISTRIBUTION.md explains how and where that stops working). Every step below is optional and independent; `release.yml` notices which secrets exist and prints a notice for each one that is missing. All secrets live in the repository's **Settings > Secrets and variables > Actions**. None is ever printed, and the macOS keychain and API key are deleted at the end of the job.

### macOS without an Apple account: a stable self-signed identity

What it gives: macOS keeps the microphone (and camera, screen recording, accessibility) permission across updates, because every release has the same designated requirement. What it does not give: Gatekeeper trust or notarization; a download from a browser is still blocked until the person uses Open Anyway.

1. On any computer with `openssl`: `tools/make-signing-identity.sh --upload OWNER/REPO` (or without `--upload` and follow what it prints). It writes `mini-signing/Mini-signing.p12`, prints the password once, and stores the secrets `MACOS_SELFSIGNED_P12_BASE64` and `MACOS_SELFSIGNED_P12_PASSWORD`. Keep the `.p12` somewhere safe (never in git); if you lose it, make a new one and expect one more round of prompts.
2. Optional repository variable `MACOS_SELFSIGNED_IDENTITY` if you used `--name` with something other than "Mini Release Signing".
3. Tag a release. The macOS job imports the identity into a temporary keychain, marks it trusted for code signing on the throw-away runner (`sudo security add-trusted-cert`), finds its SHA-1 and passes it to `scripts/package-macos.sh` with `MINI_SIGN_KIND=self-signed` (no Apple timestamp, no notarization). The log prints the designated requirement; the same `certificate leaf = H"..."` must appear in every release.

**Untested on a real runner.** The trust step is the likeliest to need a change: if the job says "no identity" or "CSSMERR_TP_NOT_TRUSTED", look at the output of `security find-identity -p codesigning` in the log; the fallbacks are to sign by name instead of hash, or to add the certificate to the login keychain with `security add-trusted-cert -r trustRoot -p codeSign`. Without these secrets, or if you delete them, the next release falls back to ad hoc signing and nothing else changes.

### macOS: Developer ID, hardened runtime, notarization

Needs the paid **Apple Developer Program**; skip this section until you have it.

1. Join the **Apple Developer Program** (USD 99 a year; an organization needs a D-U-N-S number).
2. In the developer portal create a **Developer ID Application** certificate (a signing request from Keychain Access). Download it, export the certificate with its private key from Keychain Access as `.p12`, with a strong password.
3. Create an **App Store Connect API key** (Users and Access > Integrations > Team keys, role *Developer* is enough for notarization). Download the `.p8` once, and note the key ID and the issuer ID.
4. Add the secrets:

   | Secret | Value |
   | --- | --- |
   | `MACOS_CERTIFICATE` | `base64 -i certificate.p12` |
   | `MACOS_CERTIFICATE_PASSWORD` | the `.p12` password |
   | `MACOS_SIGN_IDENTITY` | `Developer ID Application: Your Name (TEAMID)` (see `security find-identity -v -p codesigning`) |
   | `MACOS_NOTARY_KEY` | the full text of `AuthKey_XXXX.p8` |
   | `MACOS_NOTARY_KEY_ID` | the key ID |
   | `MACOS_NOTARY_ISSUER` | the issuer ID (a UUID) |

5. Locally, the script takes the same values from the environment (`MINI_SIGN_IDENTITY`, `MINI_NOTARY_KEY_FILE`, `MINI_NOTARY_KEY_ID`, `MINI_NOTARY_ISSUER`; or `MINI_NOTARY_PROFILE` from `xcrun notarytool store-credentials`; or an Apple ID with an app-specific password). Without `MINI_SIGN_IDENTITY` it signs **ad hoc** and skips notarization.

What the script does: build (or `lipo` two builds into a universal binary), assemble `Mini.app` (`packaging/macos/Info.plist.in`, the icon), `codesign --options runtime --timestamp --entitlements packaging/macos/Mini.entitlements`, zip, `xcrun notarytool submit --wait` (fails with Apple's log unless the result is *Accepted*), `xcrun stapler staple`, build the DMG (background, Applications link), sign it, notarize it, staple it.

The entitlements are deliberately few: microphone (Voice, Voice Island, web pages that ask), camera (only so pages in the Browser can ask; Mini never starts it), and the two network entitlements, which only matter if Mini is ever sandboxed. There is **no** JIT or unsigned-memory entitlement: WKWebView renders in Apple's own process and QuickJS is an interpreter. `Info.plist` carries `NSMicrophoneUsageDescription` (CHANGE_REQUESTS V5) and `NSCameraUsageDescription`; without them macOS ends the process the first time a page touches the device.

Common notarization failures: a binary without the hardened runtime or a secure timestamp, a `get-task-allow` entitlement (a debug build), an expired or revoked certificate. `xcrun notarytool log <submission-id> --key ...` names the file and the reason.

### Windows: Authenticode

An unsigned installer works but triggers SmartScreen's "Windows protected your PC" for every download until it earns reputation. Two ways to sign; the first is recommended (BROWSER_ENGINES § 8 already assumes it):

* **Azure Artifact Signing** (formerly Trusted Signing; generally available since January 2026; USD 9.99 a month for 5,000 signatures; no hardware token, works from CI; **individuals only in the USA and Canada**, organizations in the USA, Canada, EU, UK and a few other countries, see DISTRIBUTION.md). Create the account and a certificate profile in Azure, complete identity validation (check the current eligibility rules for your country and organization type; they have changed before), create a service principal with the *Artifact Signing Certificate Profile Signer* role. Set repository **variables** `AZ_SIGN_ENDPOINT`, `AZ_SIGN_ACCOUNT`, `AZ_SIGN_PROFILE` and secrets `AZURE_TENANT_ID`, `AZURE_CLIENT_ID`, `AZURE_CLIENT_SECRET`. The workflow step that fetches Microsoft's signing dll from NuGet is **untested**: check the package name against Microsoft's documentation the first time.
* **A code-signing certificate** from a CA, as a password-protected `.pfx`: secrets `WINDOWS_PFX_BASE64` (`base64 -w0 cert.pfx`) and `WINDOWS_PFX_PASSWORD`. Since 2023 CAs issue these keys on hardware tokens or in cloud HSMs, so a plain `.pfx` is only possible with a provider that exports one; otherwise use their cloud-signing client and set `MINI_WINDOWS_SIGN_CMD` in `package-windows.sh`.

`package-windows.ps1` signs `mini.exe` before it goes in either package, the uninstaller (makensis calls the signing script through `!uninstfinalize`), and the finished installer, each with a SHA-256 digest and an RFC 3161 timestamp, then runs `signtool verify /pa`. Keep **one publisher identity** for Mini and for the engine packs, so SmartScreen reputation accumulates in one place. Microsoft Store distribution would remove SmartScreen prompts entirely and registration is free for individuals and companies now; it needs an MSIX (Microsoft signs it), which is not built yet. A free alternative for open-source projects is SignPath Foundation, but it needs an OSI-approved licence and Mini is `UNLICENSED`. Without any of this, users get the one-line installer (no Mark of the Web, so no SmartScreen page) or "More info > Run anyway"; Windows 11's Smart App Control can still block an unsigned program, which only signing fixes.

### Linux

There is no platform signing. People verify `SHA256SUMS` and the GitHub build attestation (`gh attestation verify`). When an apt repository exists, sign its `Release` file with a dedicated GPG key; until then do not promise more than checksums.

### A signature on the checksums (minisign, optional)

A checksum file next to the downloads only catches corruption; a signature made with a key that is not on GitHub's servers catches a tampered release. Once: `minisign -G -W -p mini.pub -s mini.key` (install minisign with `brew install minisign` or `apt install minisign`). Put the contents of `mini.key` in the secret `MINISIGN_SECRET_KEY` and the public key (the second line of `mini.pub`, the base64 text) in the repository **variable** `MINISIGN_PUBKEY`. The workflow then writes `SHA256SUMS.minisig`, and `install.sh` (with the key compiled into the copy attached to the release) verifies it whenever the user has `minisign` installed, and refuses on a bad signature. `MINI_REQUIRE_SIGNATURE=1` makes a missing check fatal. The key is not encrypted (`-W`) so CI can use it unattended; keep a backup and rotate it by releasing a new `install.sh` with the new public key. Untested end to end.

### Checksums, SBOM, attestations

`release.yml` computes `SHA256SUMS` over every file in the release (after all signing, and including `install.sh` and `install.ps1`, so the sums match what people download), generates a CycloneDX SBOM from `Cargo.lock` and `pnpm-lock.yaml` with Anchore's `sbom-action`, and attaches a SLSA build provenance attestation (`actions/attest-build-provenance`) to every file.

## What you have to provide

Nothing, for a first release. Everything below is optional and each item removes one kind of friction (DISTRIBUTION.md has the costs):

* To make the one-line installers work for the public: a public repository (or another public place for the release files, set as `MINI_RELEASE_BASE`).
* Stable macOS permissions: run `tools/make-signing-identity.sh` once (free).
* No Gatekeeper dialog in a browser download: the Apple Developer Program, the Developer ID certificate, an App Store Connect API key.
* No SmartScreen page for a browser download: Azure Artifact Signing (individuals in the USA or Canada; organizations in more countries), a Windows code-signing certificate, or an MSIX in the Microsoft Store.
* A publisher name and a domain (`mini.invalid` and `packaging@mini.invalid` appear as placeholders in `crates/mini/Cargo.toml`, the Debian package and the metainfo).
* A licence decision: the workspace is `UNLICENSED`, and the Debian package, the metainfo (`LicenseRef-proprietary`) and the installer carry no licence text yet. An OSI-approved licence is also what SignPath Foundation's free signing and a free-software listing would need.
* A repository for the Homebrew tap and one for the Scoop bucket, if you want them.

## Update strategy (proposal, not built)

Mini has no auto-update. People update by installing the new package over the old one; the macOS DMG, the Windows installer (same install folder, per-user) and the `.deb` all support that and keep data. That is acceptable for early releases. When it is not, this is the smallest design that is safe.

**A signed update feed.** One small static JSON file per channel, served over HTTPS from anywhere (GitHub Pages, a CDN bucket, or a Portal for an organization's own mirror), plus a detached signature:

```json
{
  "channel": "stable",
  "version": "0.3.1",
  "published": "2026-12-01T10:00:00Z",
  "minimumVersion": "0.2.0",
  "rollout": 1.0,
  "notes": "https://mini.example/releases/0.3.1",
  "assets": {
    "macos-universal": { "url": "https://…/Mini-0.3.1-macos-universal.dmg", "sha256": "…", "size": 41234567 },
    "windows-x64":     { "url": "https://…/Mini-0.3.1-windows-x64-setup.exe", "sha256": "…", "size": 12345678 },
    "linux-x64":       { "url": "https://…/Mini-0.3.1-linux-x64.AppImage", "sha256": "…", "size": 52345678 }
  }
}
```

* `stable.json.sig` is an **ed25519** signature over the exact bytes of `stable.json`, made with an update key that is kept offline and is **not** a platform signing certificate. Packages (`.minipkg`) are **not** signed with it or with any other key yet: today a package is checked by its SHA-256 (against the catalogue entry) and trusted by *where it came from* (the bundled catalogue is first party; `dev.mini.*` ids install only from it), never by the publisher the manifest declares. Ed25519 package signatures and a signed first-party catalogue arrive with the CDN design (DIST1 to DIST3 in [design/app-distribution.md](design/app-distribution.md)); this feed would then share its root. The public key is compiled into the binary; ship two (current and next) so the key can be rotated without stranding old installs. TLS protects the transport; the signature protects against a compromised host.
* The client refuses a feed whose `version` is not greater than the running one (no downgrade), whose signature fails, or whose asset hash does not match the downloaded file. After the download it also checks the platform signature (the Developer ID team ID on macOS, the Authenticode publisher on Windows) before it does anything with the file.
* `rollout` (0 to 1) is compared with a stable per-install number so a bad build can be held back at 10% and then raised; `minimumVersion` lets you tell very old installs to update before they talk to a newer Portal.

**Client behaviour.** Check at start and once a day, quietly, and not at all when the person turned it off in Settings or an organization policy pins the version. Say "Mini 0.3.1 is available" with the notes link and a button. Version 1 only *downloads and opens* the verified file (the DMG, or the installer which runs per-user with no prompt); applying in place (swap `Mini.app` on quit through a small helper, `AppImageUpdate` for the AppImage) can follow. Linux packages from an apt repository or Flathub update through the system, and Mini only says an update exists.

**Pieces to build:** a `release.yml` step that writes and signs the feed from the finished files; `mini update check` and a host endpoint that return the verified feed; the Settings row and the toast in the shell; a Portal route to serve a mirrored feed. Roughly a week, most of it the macOS and Windows apply steps, which are optional for the first version.

## Known gaps

* `crates/mini-host` computes the default profile folder from `$HOME`, which Windows does not set, so on Windows the data lands in `.local\share\mini` under the current directory (the installer starts Mini from your user folder, so it is `%USERPROFILE%\.local\share\mini`, but that is an accident). Change request RL1 asks for `%APPDATA%\Mini`. Fix it before the first Windows release; the uninstaller already leaves data alone.
* `scripts/install.sh` has run on Linux (and on a simulated macOS with stand-in tools) and `scripts/install.ps1` under PowerShell 7 on Linux, both through `tools/test-install.sh`; neither has run on a real Mac or Windows PC (see DISTRIBUTION.md, "What was and was not tested"). The self-signed identity step in `release.yml` and the Homebrew, Scoop and winget manifests have never run.
* Nothing in `scripts/package-macos.sh`, `scripts/package-windows.ps1`, the NSIS installer or `release.yml` has run on a real macOS or Windows machine or GitHub runner. They were written against the tools' documented behaviour, linted (shellcheck, actionlint), and the pieces that can run on Linux were run. Expect to fix small things on the first rehearsal run.
* The Linux files are built on ubuntu-24.04, so the binary needs glibc 2.39 and WebKitGTK 2.42 or newer (`dpkg-deb --info` shows `libc6 (>= 2.39)`); Ubuntu 22.04 and Debian 12 are not supported. Building on ubuntu-22.04 would widen that, if the WebKitGTK it ships is new enough for what the window uses (untried).
* The AppImage does not bundle WebKitGTK, so it needs the host's WebKitGTK 4.1. Bundling it works (Tauri does it) but needs patching WebKit's helper-process paths and adds about 100 MB.
* No MSIX/Microsoft Store package, no Flatpak, no apt repository, no automatic updates, no Linux arm64 build, no macOS 26 light/dark/tinted icon variants (Icon Composer `.icon` file).
