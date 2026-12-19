# First public beta: what only the owner can do

The release pipeline (`.github/workflows/release.yml`) already builds, signs where it has the secrets, checksums and drafts
every release, and the app already verifies and installs signed updates. What is left is accounts, keys and decisions that
code cannot make. This page puts them in order. The details of each step are in [`../RELEASING.md`](../RELEASING.md).

Every step is optional in the sense that the workflow still runs without it. Skipping a step only costs you what it says.

## 1. Must do before anyone else installs Mini

| # | Do this | Why | Without it |
| --- | --- | --- | --- |
| 1 | Make the signing key for checksums: `minisign -G -W -p mini.pub -s mini.key`. Save `mini.key` to the `MINISIGN_SECRET_KEY` Actions secret and the base64 line of `mini.pub` to the `MINISIGN_PUBKEY` Actions variable. Keep a protected backup of `mini.key`. | The installers and the in-app updater both check this signature. | The app refuses to download updates, and `install.sh` cannot verify downloads. |
| 2 | Create the public downloads repository and set the `MINI_RELEASE_REPO` variable (and optionally the `MINI_RELEASE_TOKEN` secret). | Public binaries from a private source repository. | Drafts stay in the private repository, visible only to people who can read it. |
| 3 | Publish `mini.pub` on a second channel you control (the download site, your profile), and put its SHA-256 in [`../DISTRIBUTION.md`](../DISTRIBUTION.md). | Lets people check the key itself. | People have to trust the same place that hosts the files. |
| 4 | Run the **release** workflow by hand on a branch (a rehearsal), then follow the checklist in `RELEASING.md`: fresh-account first launch on each system, and install over the previous build. | Nobody has yet watched *Install and restart* bring Mini back in a real window (see "Not verified" in `RELEASING.md`). | You find out from your users. |
| 5 | Push the tag `v<version>` (it must match `Cargo.toml`) and publish the draft as a **prerelease**. | The first release. The README says it may not be published yet. | Nothing to install. |

## 2. Do next, in this order of impact

| # | Do this | Removes |
| --- | --- | --- |
| 6 | Apple Developer Program (US\$99 a year): add the `MACOS_CERTIFICATE`, `MACOS_CERTIFICATE_PASSWORD`, `MACOS_SIGN_IDENTITY` and `MACOS_NOTARY_*` secrets. | The Gatekeeper "unidentified developer" warning. Until then the build is ad hoc signed. |
| 7 | Windows code signing: `WINDOWS_PFX_BASE64` and `WINDOWS_PFX_PASSWORD`, or Azure Trusted Signing (`AZURE_*` secrets and `AZ_SIGN_*` variables). | The SmartScreen "unknown publisher" warning. |
| 8 | Decide the binary size budget: shrink the binary, or raise `DEFAULTS.budget` in `tools/binary-budget.mjs`, then remove `continue-on-error` from the "Binary size budget" step. | A size check that cannot fail a release (see `RELEASING.md`). |
| 9 | Run `tools/make-signing-identity.sh` if you stay on self-signed macOS builds. | The microphone and permission prompts coming back after every update (PL-58). |
| 10 | Have a lawyer read [`../LICENSING.md`](../LICENSING.md), especially its owner checklist. | The licence risk before a public release. |

## 3. Known gaps to say out loud in the release notes

* Linux is built on Ubuntu 24.04 (glibc 2.39, WebKitGTK 4.1). Ubuntu 22.04 and Debian 12 are not supported. The AppImage does
  not bundle WebKitGTK. There is no Flatpak, no apt repository and no arm64 build.
* Install and restart is built for macOS and Linux only. Windows and system packages update by installing the new package.
* The Chromium engine has no extensions and no DRM yet (PL-12).

Update this page when a step is done, and move finished rows to `RELEASING.md` rather than leaving two copies.
