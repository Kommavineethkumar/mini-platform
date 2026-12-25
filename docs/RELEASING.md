# Releasing Mini

The official direct beta uses a self-signed, unnotarized macOS app and unsigned Windows executables. The maintainer signs the checksum manifest with Minisign for all direct downloads. Local development builds are free and need no Apple account, platform signing credentials or release key. For beta availability, version-specific downloads and the public verification key, see the [Mini download page](https://mini-platform-downloads.web.app/).

## What a release contains

| OS | Files | Made by | Signed with |
| --- | --- | --- | --- |
| macOS 13+ | `Mini-<v>-macos-universal.dmg` (arm64 + x86_64), `Mini-<v>-macos-universal.zip` (the same `Mini Platform.app`) | `scripts/package-macos.sh` | Self-signed for the direct beta, without an Apple account. A local build defaults to ad hoc signing. Developer ID and notarization are optional. |
| Windows 10/11 x64 | `Mini-<v>-windows-x64-setup.exe` (per-user installer), `Mini-<v>-windows-x64-portable.zip` | `scripts/package-windows.ps1` (CI), `scripts/package-windows.sh` (cross build) | **unsigned** when there are no secrets; Authenticode (Azure Artifact Signing or a certificate) if they exist |
| Linux x64 | `mini_<v>-1_amd64.deb`, `Mini-<v>-linux-x64.tar.gz`, `Mini-<v>-linux-x64.AppImage` | `scripts/package-linux.sh` | SHA-256 checksums, with a Minisign signature for a separate download repository |
| all | `install.sh`, `install.ps1` (command-line installers configured for the download repository), `SHA256SUMS` (+ `SHA256SUMS.minisig` if a minisign key is set), `mini-<v>.cdx.json` (SBOM), GitHub build attestations when enabled | `.github/workflows/release.yml` | |

Everything is one binary, `mini`, plus an icon and a launcher around it. The UI, SDK and apps are embedded in it, so `pnpm build` always runs before `cargo build`.

## Versioning

* **Semantic versioning**, `MAJOR.MINOR.PATCH`, with pre-releases as `0.2.0-rc.1`. Before 1.0 a minor bump may change behaviour; say so in the notes.
* Choose a prerelease host version above the highest `minHost` required by the apps (`grep -h '"minHost"' apps/*/manifest.json | sort -u`). The current floor is `0.1.0`. Under SemVer, `0.1.0-beta.1` sorts below that floor, so this release uses `0.1.1-beta.1`.
* **One source of truth:** `[workspace.package] version` in the root `Cargo.toml`. The `mini` crate takes it, `mini --version` prints `mini <version>` (`env!("CARGO_PKG_VERSION")` in `crates/mini/src/main.rs`), and everything else is derived from it: the macOS `Info.plist` (`CFBundleShortVersionString`), the Windows version resource and installer (`crates/mini/build.rs`, `mini.nsi`), the `.deb`, the file names. The packaging scripts read it with `cargo pkgid -p mini` and stop if the built binary says something different.
* **The tag is `v<version>`.** `release.yml` fails when the tag and the Cargo version disagree.
* The macOS build number (`CFBundleVersion`) is the workflow run number (`MINI_BUILD_NUMBER`).
* App versions (`manifest.json` raised by `apps/<app>/changes/`, see [MERGING](dev/MERGING.md); `node tools/app-version.mjs` lists them) and the contract version are separate numbers with their own rules (APPS.md, CONTRACT.md). A Mini release does not renumber the apps.
* Check the exact app-package checksum in the trusted distribution channel before starting a pilot. If pilots could already install different bytes under the same app version, use a newer eligible app version. Library only offers strictly newer versions; a clean install or a forced package update does not prove an existing install can get the fix. From the previous install, check the Library offer, choose the normal update, and verify the installed checksum before running the pilot feature. For a first-party app, use its first-party distribution source; a Portal mirror does not deliver the update.

## Choose where the draft goes

By default a version tag produces a draft in the source repository. Publishing a release there gives access to people who can read that repository. For public binaries from private source, use a separate public repository with an initialized default branch. Its Releases tab can serve as the first download page, including for betas.

In the **source** repository's Actions settings, configure these values for the separate destination.

| Setting | Value |
| --- | --- |
| Variable `MINI_RELEASE_REPO` | The download repository as `owner/repository`. Use this same destination for package-manager manifests. |
| Secret `MINI_RELEASE_TOKEN` | Optional for automatic cross-repository drafts. Use a fine-grained token scoped to the destination with **Contents** read and write. Without it, the signed candidate is retained for manual publication. |
| Secret `MINISIGN_SECRET_KEY` and variable `MINISIGN_PUBKEY` | The release signing key and matching public key described below. Publish the public key through a separately controlled support or project channel so recipients can authenticate it. |

The private source repository holds the desktop code, workflow and Actions secrets. The public downloads repository holds the standalone site source, Firebase Hosting configuration and public `mini.pub`. Its tag source archives contain the files from that repository. [Download site source](https://github.com/Kommavineethkumar/mini-releases)

Keep the downloads repository’s default branch suitable for public distribution. Keep private commit messages out of public release notes. On GitHub Free, budget private build minutes separately from public download hosting.

## Release checklist

1. Select a commit whose build workflow passed and whose pinned Chromium is recent (`pnpm check:chromium`; people have until the day it names to install the next release). Set the workspace version and refresh Cargo.lock. Use `v<version>` for the tag.
2. Rehearse with **Actions → release → Run workflow** on the branch. The run builds each platform, assembles the checksums and release notes, and retains them together in the private candidate artifact. The separate `windows-store-package` artifact holds either a private rehearsal MSIX or a candidate built with the reserved Partner Center identity. See [Windows Store packaging](../packaging/windows/STORE.md).
3. Test a normal browser download and first launch on a fresh account. On macOS, open the universal DMG, drag the app into Applications and launch from Finder. Record the first-open prompt for the actual signing mode. If the OS blocks installation or launch, stop and record the release tag, OS version and warning. On a managed machine, ask IT for an approved deployment. On Windows, install as a standard user, launch from Start and exercise WebView2. On Ubuntu 24.04 x64, install the local Debian package through apt and launch from the applications menu.
4. Create a note in the previous build, install the candidate over it, and reopen that note. On Mac, also check microphone access after the upgrade. Uninstall on each system and check the documented data-retention behavior.
5. Push the version tag for the selected commit. Open the resulting draft in the chosen repository. For the official direct beta, require the signed checksum manifest. Authenticate it with the independently confirmed project public key, verify the asset hashes against it, and compare the package versions to the tag.
6. Add a user-facing change summary, any new permissions, supported systems, and a working support contact. Check that the download buttons match the attached files. Mark test versions as prereleases. Review the actual packages, license notices, SBOM and draft text before publishing.
7. After publication, use a signed-out browser to open the version-specific release and download each primary installer. Link to this specific version for a beta. GitHub's latest stable release shortcut excludes prereleases.
8. Render package-manager manifests from the published checksums with `packaging/render.sh --repo owner/download-repository --version <version> --sums dist/SHA256SUMS`. Test each package manager on its target OS before announcing that channel.

### Build with local machines

To keep a beta within a zero hosted-build budget, build each supported target from the same source revision on local machines. Set `VITE_MINI_RELEASE_REPO` before building the shell. Run the workspace typecheck and tests, scoped Rust checks, license checks and the platform installation checks above. Inspect the packaged binaries for local build paths. Keep the version, source revision and tested package hashes with the release record.

Assemble the approved downloads using the same steps as the release workflow. Include the notices and dependency SBOM, sign the combined checksum list, and verify the signature with the public key from the download site. For this route, the private source tag `source/v<version>` records the revision without starting a hosted build. The public prerelease uses `v<version>` in the downloads repository.

### Publish a reviewed candidate with your own GitHub login

Download the `mini-candidate-<version>` artifact from the private run for the intended commit. Extract it into a fresh folder. Verify the signature on `dist/SHA256SUMS` with the trusted project public key, then verify every listed hash from inside `dist/`. The notes belong beside `dist/`. Review them and the smoke-test results before creating a draft in the downloads repository.

```sh
gh release create v0.1.1-beta.1 dist/* --draft --prerelease \
  --repo Kommavineethkumar/mini-releases --target main \
  --title "Mini 0.1.1 beta 1" --notes-file RELEASE_NOTES.md
```

Use the candidate's actual tag and title. For a stable release, omit `--prerelease`. After publishing, use the hosted verification page to check the user path from download to signature and filename-specific hash. A failed check or missing signature blocks the official beta.

### Release with scripts/release-local.sh

`scripts/release-local.sh` does the local-machine route above, one command per step. It reads the version from the workspace at the commit (`--commit`, default `HEAD`), builds from `git archive` of that commit so local edits never get in, and refuses a tag that already exists.

```sh
scripts/release-local.sh check                       # tools, keys, tag free, notices current. Changes nothing.
scripts/release-local.sh build-mac                   # universal DMG and zip, self-signed in a temporary keychain
# Build Linux and Windows from ~/.mini-release/<version>/src on those systems, then:
scripts/release-local.sh build-linux   --linux-dir   /path/to/linux/files
scripts/release-local.sh build-windows --windows-dir /path/to/windows/files
scripts/release-local.sh assemble                    # SBOM, installers, notices, SHA256SUMS, minisign, notes, install test
scripts/release-local.sh draft                       # a draft in the downloads repository; nothing is public
scripts/release-local.sh publish                     # asks you to type the tag; pushes source/<tag>, publishes, checks the download
```

Before a release: bump the workspace version, add the release to `packaging/linux/dev.mini.Mini.metainfo.xml`, run `cargo update -p mini --offline` and `node tools/third-party-notices.mjs`, commit, and push the commit. The keys live in `~/.local/share/mini-release-keys` (`mini.key`, `mini.pub`, `macos/Mini-signing.p12` and `macos/password`; override with `MINI_KEYS_DIR`). The public key must match the repository variable `MINISIGN_PUBKEY`. `--dry-run` prints the `draft` and `publish` commands without running them.

The script installs the macOS package on the build Mac with the signature required. It does not install the Linux or Windows packages. Test those on their own systems (checklist items 3 and 4) before you run `publish`.

## Local builds

```sh
scripts/package-macos.sh                          # arm64, ad hoc signed, on a Mac
scripts/package-macos.sh --arch universal
scripts/package-windows.ps1                       # on Windows (MSVC); needs NSIS for the installer
scripts/package-windows.sh                        # cross build with mingw from Linux or macOS
scripts/package-linux.sh                          # needs cargo-deb
```

`tools/test-install.sh` tests the one-line installers and the package-manager templates offline (no network, no real release); it runs `tools/test-install.ps1` too when PowerShell 7 is installed. `tools/make-signing-identity.sh` makes the free self-signed macOS identity (see "Signing" below).

The shell packagers accept `--skip-ui` and `--skip-build` to reuse earlier work. The PowerShell equivalents are `-SkipUi` and `-SkipBuild`. By default they write the packages and `SHA256SUMS` to `dist/`.

The icon is the Mini mark, a flower drawn as layers in `assets/brand/mini/`. Two steps turn the layers into every file a release needs. `node tools/app-icons/build.mjs --brand` writes the brand SVGs and the Icon Composer document (`assets/brand/Mini.icon`), and on a Mac with Icon Composer it also compiles `Assets.car` (the glass icon the Dock draws) and `mini.icns`. Then `python3 assets/brand/build_icons.py` (needs Pillow, and `rsvg-convert` or Google Chrome) renders every size, the `.ico`, the Linux hicolor set, the 1024 px store image, the tray templates, the raw RGBA the window embeds and `assets/brand/contact-sheet.png`, which is the thing to look at after changing the mark. Linux has its own drawings (`assets/brand/linux/mini-*.svg`: clear space round the tile, and eyes on whole pixels at the small sizes) and its own `contact-sheet.png` beside them; `build_icons.py --linux` renders only those. The outputs are committed so that a release build needs none of these tools, and `pnpm icons:check` fails when the Apple files are older than the layers.

The mingw cross build links `WebView2Loader.dll` dynamically, so the DLL ships next to `mini.exe`; the MSVC build used by the workflow links it in.

## Signing and notarization

The Mac code-signing identity identifies the app to macOS. The Minisign key authenticates the release manifest on every platform. Keep both private keys and their backups under maintainer control. A local rehearsal may use a disposable key, but an official direct beta must verify against the public key already distributed to users.

### macOS signing without an Apple account

The direct beta uses the same self-signed identity and bundle ID (`dev.mini.Mini`) across builds. Compare `codesign -d -r- "/Applications/Mini Platform.app"` for the old and new app. A matching designated requirement lets macOS recognize the updated code. TCC, the macOS privacy system, also considers the permission and device policy. Test microphone or camera access on upgrade before reporting that a grant survived. Gatekeeper may block a browser download of this unnotarized app. [Apple’s guide to code-signing requirements](https://developer.apple.com/documentation/technotes/tn3127-inside-code-signing-requirements)

1. For an existing release identity, restore its protected certificate and private key. For initial setup only, `tools/make-signing-identity.sh` creates the identity and exports a password-protected `.p12`. Reuse it for later releases. For a local signed build set `MINI_SIGN_KIND=self-signed` and `MINI_SIGN_IDENTITY="Mini Release Signing"` with the identity available to the signing keychain.
2. For hosted builds, configure `MACOS_SELFSIGNED_P12_BASE64` and `MACOS_SELFSIGNED_P12_PASSWORD` in the source repository. Set `MACOS_SELFSIGNED_IDENTITY` if the identity name differs. The macOS job imports the certificate and private key into a temporary runner keychain, looks up the named identity with `security find-identity -p codesigning`, and passes its hash and keychain path to the packager. The packager calls `codesign` with that identity and `--keychain`. This path needs no administrator privileges or changes to system certificate trust. Check the designated requirement in the job log against the release baseline. Missing credentials select ad hoc signing, which is suitable for a local test. Hold an official beta if its signature differs from the expected identity.

### macOS: Developer ID, hardened runtime, notarization

1. If the project adopts Developer ID distribution, use an authorized Apple Developer Program account.

2. In the developer portal create a **Developer ID Application** certificate (a signing request from Keychain Access). Download it, export the certificate with its private key from Keychain Access as `.p12`, with a strong password.
3. Create an **App Store Connect API key** with access to notarization. Download the `.p8` once, and note the key ID and the issuer ID.
4. Add the secrets:

   | Secret | Value |
   | --- | --- |
   | `MACOS_CERTIFICATE` | `base64 -i certificate.p12` |
   | `MACOS_CERTIFICATE_PASSWORD` | the `.p12` password |
   | `MACOS_SIGN_IDENTITY` | `Developer ID Application: Your Name (TEAMID)` (see `security find-identity -v -p codesigning`) |
   | `MACOS_NOTARY_KEY` | the full text of `AuthKey_XXXX.p8` |
   | `MACOS_NOTARY_KEY_ID` | the key ID |
   | `MACOS_NOTARY_ISSUER` | the issuer ID (a UUID) |

   Set all six or none. If you move to the self-signed identity (or back to ad hoc), delete every leftover Developer ID and notary secret completely: a half-set group fails the release even when a complete self-signed pair is also set. A release with some of them missing fails in the first minute (`scripts/macos-signing-preflight.sh`) instead of shipping an unnotarized build. After stapling, the script runs `spctl --assess` on the app and stops the build if Gatekeeper rejects it.

5. Locally, the script takes the same values from the environment (`MINI_SIGN_IDENTITY`, `MINI_NOTARY_KEY_FILE`, `MINI_NOTARY_KEY_ID`, `MINI_NOTARY_ISSUER`; or `MINI_NOTARY_PROFILE` from `xcrun notarytool store-credentials`; or an Apple ID with an app-specific password). Without `MINI_SIGN_IDENTITY` it signs **ad hoc** and skips notarization.

What the script does: build (or `lipo` two builds into a universal binary), assemble `Mini Platform.app` (`packaging/macos/Info.plist.in`, the icon), `codesign --options runtime --timestamp --entitlements packaging/macos/Mini.entitlements`, zip, `xcrun notarytool submit --wait` (fails with Apple's log unless the result is *Accepted*), `xcrun stapler staple`, build the DMG (background, Applications link), sign it, notarize it, staple it.

The entitlements are deliberately few: microphone (Voice, web pages that ask), camera (only so pages in the Browser can ask; Mini never starts it), and the two network entitlements, which only matter if Mini is ever sandboxed. There is **no** JIT or unsigned-memory entitlement: WKWebView renders in Apple's own process and QuickJS is an interpreter. `Info.plist` carries `NSMicrophoneUsageDescription` (CHANGE_REQUESTS V5) and `NSCameraUsageDescription`; without them macOS ends the process the first time a page touches the device.

Common notarization failures: a binary without the hardened runtime or a secure timestamp, a `get-task-allow` entitlement (a debug build), an expired or revoked certificate. `xcrun notarytool log <submission-id> --key ...` names the file and the reason.

### Windows direct downloads and the Microsoft Store

The direct beta ships an unsigned per-user NSIS installer and portable ZIP. The signed checksum manifest authenticates those files. Windows can still report an unknown publisher or block launch. If a verified download is blocked, report the warning to the maintainer or use the organization’s approved deployment channel.

If the publisher later enables Authenticode, the PowerShell packager supports Azure Artifact Signing (`AZ_SIGN_ENDPOINT`, `AZ_SIGN_ACCOUNT` and `AZ_SIGN_PROFILE` with the workflow’s Azure credentials) or a code-signing certificate (`WINDOWS_PFX_BASE64` and `WINDOWS_PFX_PASSWORD`). With signing configured, it signs the executable, uninstaller and installer, timestamps them, and verifies the result with SignTool. SmartScreen can still apply reputation and device policy. Set each group completely or not at all: the release workflow's `scripts/windows-signing-preflight.sh` step fails a run that has only part of the Azure settings or only one of the certificate pair, before the build starts, so a release meant to be signed cannot ship unsigned by accident.

For Store distribution, `scripts/package-windows.ps1 -StoreRehearsal` builds an unsigned MSIX using a synthetic identity and the Windows SDK. Keep it private. For submission, an authorized publisher must reserve the product in Partner Center, supply its exact identity fields and a higher Store version, then build with `-Store`. Submit that candidate for certification through Partner Center. Microsoft signs accepted Store packages. Share the published listing with users. [Mini Store packaging and test instructions](../packaging/windows/STORE.md) · [Microsoft’s MSIX signing guide](https://learn.microsoft.com/en-us/windows/msix/package/signing-package-overview)

### Linux

The Linux direct beta uses the same Minisign-signed checksum manifest as the Mac and Windows downloads. Compare the hash of the exact Debian package, tarball or AppImage to that manifest. A future apt repository would need its own signed release metadata.

### Signing the checksum manifest with Minisign

The official beta uses the established release key. For initial key setup only, `minisign -G -W -p mini.pub -s mini.key` generates a public key and an unencrypted private key suitable for unattended signing. Keep the private key in restricted storage with a protected backup. For hosted signing, put its contents in the source repository secret `MINISIGN_SECRET_KEY` and the base64 public key line in the variable `MINISIGN_PUBKEY`. Confirm that they correspond to the published key before drafting a release. For key rotation, authenticate the new key through an independently controlled maintainer channel.

For a direct download, get the versioned package, `SHA256SUMS` and `SHA256SUMS.minisig` from the same release. Save `mini.pub` from the [verification page](https://mini-platform-downloads.web.app/#verify) and confirm its full SHA-256 fingerprint through a separately managed maintainer channel. Run `minisign -Vm SHA256SUMS -p mini.pub`, then compare the package’s full SHA-256 digest to the entry for its exact filename. Apply the same steps to a downloaded installer script before running it. The Unix installer supports `MINI_REQUIRE_SIGNATURE=1` to require successful manifest verification.

### Checksums, SBOM, attestations

`release.yml` computes `SHA256SUMS` over every file in the release (after all signing, and including `install.sh` and `install.ps1`, so the sums match what people download), generates a CycloneDX SBOM from `Cargo.lock` and `pnpm-lock.yaml` with Syft, and can attest artifacts using GitHub build provenance. The workflow enables attestations for public source repositories. For private source, enable `MINI_ATTEST_PRIVATE=true` only when the repository supports attestations. Public notes for a separate download repository omit private provenance links.

## Check the size the homepage states

The homepage's Numbers section states the binary size and its limit. `node tools/site-web/scripts/check.mjs` ties that figure to the dated record it cites (`docs/performance/2026-12-11/size-budget.json`) and to the budget in `tools/binary-budget.mjs`. Before a release, build the release binary and run `node tools/site-web/scripts/check.mjs --binary target/release/mini`: it fails when the binary is over the stated limit or differs from the stated size by more than 5%. Update the Numbers section and its record together from a fresh `node tools/binary-budget.mjs --json` run. `node tools/site-web/scripts/check.mjs` also checks the status copy: the hero must say the release is a beta and not notarized or code-signed, and the macOS and Windows cards must name the warning a person will see. When the installers become signed, change that copy and `tools/site-web/scripts/status-claims.mjs` together.

`pnpm test:tools` (the CI "Tool tests" step) runs this check on the committed page, so the page cannot drift from the record or from the catalog versions. It cannot see a new release build, so the `--binary` run above stays a manual release step until the figure below is settled. The homepage figure (31,218,944 bytes, over the limit by 5,004,544) comes from a macOS arm64 build of a working tree with other uncommitted edits (base b7a45bdd2), and the page says so. Re-measure it from a clean commit with `node tools/binary-budget.mjs --json`, update the Numbers section and `docs/performance/2026-12-11/size-budget.json` together (record the commit), and drop the page's uncommitted-changes caveat.

## Check the homepage layout

`node tools/site-web/scripts/nav-layout.mjs` opens the homepage in Chrome at 390, 390x667 (a short phone), 641, 768, 900, 901 and 1280 px wide and checks what a visitor meets: no sideways scroll, the Menu button only below 901 px, and in the open Menu (with a group expanded) every link and button inside the screen, the panel ending inside the window, and the last button reachable. Pass other sizes as `WxH` arguments. It needs a Chrome (`CHROME=<path>`, see `tools/chrome-path.mjs`), so it is not in `pnpm test:tools`; run it after changing `site.css` or `site.js`. The rules it applies are unit-tested in `tools/site-web/scripts/site-nav.test.mjs`.

The page has no light mode and none is planned: `index.html` declares `<meta name="color-scheme" content="dark">` and `site.css` has no `prefers-color-scheme` rule, so there is no light layout to check (`palette.test.mjs` fails if one appears). Colours the visitor can change are the Surprise me and Mini themes palettes, which are always dark.

The release workflow's Linux job reports the binary against the size budget (`tools/binary-budget.mjs`, written to the job summary), but the step is `continue-on-error`, so it is not yet a gate: it is not run with `--strict` and cannot fail a release, because release builds measured over the 26,214,400-byte limit on 2026-12-05 and the gate would fail every release. Making it a gate means first either shrinking the binary or raising `DEFAULTS.budget` (a decision for the maintainers), then deleting `continue-on-error` from the "Binary size budget" step in `.github/workflows/release.yml` and adding `--strict`.

## Before publishing the direct beta

Confirm the release destination, support contact, signed manifest and independently distributed public key. Record the Mac identity and Windows signing status for this exact candidate. Review package notices against LICENSE and NOTICE (Apache-2.0), and exercise any package manager you plan to announce.

## Update strategy (notice, verified download, and Install and restart on macOS and Linux; restart not yet verified in a window)

**What exists.** Mini looks for a newer version itself (`crates/mini-host/src/app_update.rs`): at most once a day, from the release repository baked in at build time (`MINI_RELEASE_REPO`, the same one About links to; a build without it never makes a request), and on demand from Mini ▸ Check for Updates… and Settings, About. It tells the person (toast, native notification, About row) and links to the release page. Setting `updates.app.check` turns the daily check off. The check itself downloads and installs nothing; the two steps below do, each only when the person asks. The signed feed further down is still a proposal.

**Verified download (built, `crates/mini-host/src/app_update_stage.rs`).** After the notice, Settings, About offers *Download update* (only when the build has a release page and key; status field `canDownload`; the row shows each stage and the `app.update.stage` event refreshes it) (`POST /api/v1/app-update/download`). The host builds the address itself (`https://github.com/{repo}/releases/download/v{version}/…`), fetches `SHA256SUMS` and `SHA256SUMS.minisig`, and accepts the list only if the minisign signature (both `Ed` and the default prehashed `ED`) verifies against the public key compiled into the build, and its signed trusted comment (`Mini v<version>`, written by the signing step) names this release, so an older signed list served at this tag's address is refused. It then downloads the file for this computer (`Mini-{version}-macos-universal.zip`, `-windows-x64-setup.exe`, `-linux-x64.AppImage`), keeps it only if its SHA-256 is the listed one, and records the stage `available`, `downloading`, `ready` or `failed` (status field `stage`, event `app.update.stage`). The download replaces nothing; installing is the separate step below. A build without a compiled-in key (or with the variable set but empty) refuses to download and says so. Debug builds can preview each stage with `GX_SHOW=update-available[:downloading|ready|failed]`. This uses the signed `SHA256SUMS` the release already publishes instead of the separate feed below; the feed stays the design for rollout control and a minimum version.

**What the owner must do to switch it on.** Build the release binaries with `MINI_MINISIGN_PUBKEY` set to the base64 line of `mini.pub` (the same value as the repository variable `MINISIGN_PUBKEY`; `release.yml` sets it from that variable for the whole build and `scripts/release-local.sh` exports the key it signs with). Without it the download refuses. **Install and restart (built for macOS and Linux; `crates/mini-host/src/app_update_install.rs`, `app_update_swap.rs`, and the restart in `crates/mini-desktop/src/app.rs`).** Once the download is `ready`, Settings, About offers *Install and restart* (`POST /api/v1/app-update/install`). Nothing installs by itself: the person presses the button each time. The host trusts none of the earlier checks. It verifies the kept `SHA256SUMS` against the compiled-in key again, hashes the held file again, refuses a version that is not newer than the running one, unpacks only into a private folder beside the installed program (`.mini-update`; an archive entry that leaves that folder, and any symlink, is refused), tries the new program first (on Linux it must run and print the version the signed list named; on macOS the bundle's code signature and identifier are checked with `codesign`), and only then replaces the installed program in one atomic step, keeping the old copy beside it. The window then leaves a command that starts the new Mini once this process has ended, and quits the normal way. The new version is on probation: the shell's first status request confirms it, and a second start with no confirmation in between puts the old program back and starts that instead.

* **What is replaced:** a Mac app bundle in a folder the person can write, the Linux binary `scripts/install.sh` puts in `~/.local/bin`, and a Linux AppImage.
* **What is never replaced:** every Windows install (the setup program and the `install.ps1` copy), a Debian or other system package (root owns it), a copy in a read-only folder, a Mac app that macOS runs from a translocated copy, and a Mini running without its window. For these nothing is attempted. About shows a sentence that says what to do instead (run the Windows installer, install the new `.deb`, move the app to Applications first) and offers no download that would be of no use. Updating these means installing the new package over the old one, as before; the macOS DMG, the Windows installer (same install folder, per-user) and the `.deb` all support that and keep data.
* **Not verified:** the restart of a real window. The swap, the rollback and everything up to the command that starts the new program are tested in temporary folders, and the host endpoint has its own tests. The desktop side was written without being compiled on the machine it was written on (no GTK or WebKitGTK there), and no one has yet pressed *Install and restart* in a real window on macOS or Linux and watched Mini come back. Do that on a clean machine for each of the three layouts before relying on it; if the new Mini does not come back, opening Mini again starts it, or puts the previous one back when the new one never started.
* The Windows installer and macOS bundle still need their platform signing identities before an unattended swap is acceptable; there is none today, on any system.

The rest of this section is the earlier proposal for a signed feed, kept for rollout control and a minimum version.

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

**Client behaviour.** Check at start and once a day, quietly, and not at all when the person turned it off in Settings or an organization policy pins the version. Say "Mini 0.3.1 is available" with the notes link and a button. Version 1 only *downloads and opens* the verified file (the DMG, or the installer which runs per-user with no prompt); applying in place (swap `Mini Platform.app` on quit through a small helper, `AppImageUpdate` for the AppImage) can follow. Linux packages from an apt repository or Flathub update through the system, and Mini only says an update exists.

**Pieces to build:** a `release.yml` step that writes and signs the feed from the finished files; `mini update check` and a host endpoint that return the verified feed; the Settings row and the toast in the shell; a Portal route to serve a mirrored feed. Roughly a week, most of it the macOS and Windows apply steps, which are optional for the first version.

## Rehearsal results and remaining checks

* **macOS.** The native rehearsal signed with the identity directly in a temporary keychain, produced the universal DMG and ZIP, verified both hashes, and passed strict signature checks for both architectures. The designated requirement matched the release baseline. The installed binary ran, and the installer and legacy bundle upgrade were exercised in temporary Applications folders. A fresh browser download and TCC grants across a version change still need a clean-machine check.
* **Windows.** The native x64 build produced the unsigned NSIS setup, portable ZIP and synthetic-identity MSIX. MakeAppx packed and unpacked the MSIX. The rehearsal verified all three hashes and checked the extracted executable hash, CLI version, help and license notices for each payload. Clean desktop install, Start and WebView2 launch, upgrade and uninstall still need an end-user rehearsal. Store deployment, execution alias registration, Partner Center submission and certification are separate outstanding checks.
* **Linux.** The x64 rehearsal verified hashes for the Debian package, tarball and AppImage, checked the packaged CLI version, and exercised installation and removal under a temporary prefix.
* **Hosted release.** The download site and its public verification key are live. The hosted release workflow was not dispatched for this rehearsal. Runner key import, CI signing, candidate assembly and draft creation still need a hosted run.

* The Linux files are built on ubuntu-24.04, so the binary needs glibc 2.39 and WebKitGTK 2.42 or newer (`dpkg-deb --info` shows `libc6 (>= 2.39)`); Ubuntu 22.04 and Debian 12 are not supported. Building on ubuntu-22.04 would widen that, if the WebKitGTK it ships is new enough for what the window uses (untried).
* The AppImage does not bundle WebKitGTK, so it needs the host's WebKitGTK 4.1. Bundling it works (Tauri does it) but needs patching WebKit's helper-process paths and adds about 100 MB.
* No published Microsoft Store listing, no Flatpak, no apt repository, no unattended updates (a person presses Install and restart, on macOS and Linux only; see Update strategy), no Linux arm64 build, no macOS 26 light/dark/tinted icon variants (Icon Composer `.icon` file).
