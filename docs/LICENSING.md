# Licensing

This page is the licence audit of Mini's shipped dependencies, what each licence asks of Mini and how Mini meets it, and what the owner still has to do. It is engineering work, **not legal advice**: have a lawyer look at it before the first public release, especially the owner checklist at the end.

Decisions taken (2026-11-08): Mini itself is **Apache-2.0** (`LICENSE`, `NOTICE`). The repository and the releases stay **private for now**.

How it is enforced: `node tools/third-party-notices.mjs --check` and `cargo deny check` (configured by `deny.toml`) run in `.github/workflows/build.yml` on every change and in `release.yml` before anything is built. They fail on a disallowed, unparsable or missing licence, or when `THIRD_PARTY_NOTICES.md` / `third-party-licenses.json` no longer match `Cargo.lock` and `pnpm-lock.yaml`. After a dependency change run `node tools/third-party-notices.mjs` and commit the two files.

## 1. What was audited

"Ships" means: linked into the `mini` binary (normal dependencies only; no dev-dependencies, build scripts or proc-macros) for `x86_64-unknown-linux-gnu`, `aarch64-apple-darwin` and `x86_64-pc-windows-msvc` (what `release.yml` builds, default features), plus the production dependencies pnpm resolves for `ui/shell`, `ui/kit`, `sdk/*` and every app in `apps/*`, plus bundled native code that no manifest declares.

383 components ship: 344 Rust crates (the tray and background-Mini crates are in), 37 JavaScript packages, 3 native (SQLite, the WebView2 loader, the Lucide icon glyphs), plus the two bundled fonts. Build-time-only crates are not judged. Where a component offers a choice ("MIT OR Apache-2.0") Mini relies on the allowed side that asks least; the table is by that licence.

| Licence relied on | Rust | JS | Native | Total |
| --- | ---: | ---: | ---: | ---: |
| MIT | 305 | 37 | 0 | 342 |
| Unicode-3.0 (the `icu_*` family and similar) | 15 | 0 | 0 | 15 |
| Apache-2.0 | 4 | 0 | 0 | 4 |
| Unlicense (`ksni`; `aho-corasick` and `memchr` offer Unlicense OR MIT and are now relied on as Unlicense, the side that asks least) | 3 | 0 | 0 | 3 |
| BSD-3-Clause | 1 | 0 | 1 | 2 |
| BSD-3-Clause AND MIT | 2 | 0 | 0 | 2 |
| MIT AND Unicode-3.0 | 2 | 0 | 0 | 2 |
| ISC | 2 | 0 | 0 | 2 |
| Zlib | 2 | 0 | 0 | 2 |
| 0BSD, BSD-2-Clause, BSL-1.0, CC0-1.0 (one each) | 4 | 0 | 0 | 4 |
| Apache-2.0 AND ISC (`ring`), Apache-2.0 AND MIT (`dpi`) | 2 | 0 | 0 | 2 |
| CDLA-Permissive-2.0 (`webpki-roots`) | 1 | 0 | 0 | 1 |
| MPL-2.0 (`option-ext`) | 1 | 0 | 0 | 1 |
| Public domain (SQLite) | 0 | 0 | 1 | 1 |
| ISC AND MIT (Lucide icon glyphs) | 0 | 0 | 1 | 1 |

No GPL, LGPL, AGPL, SSPL, BUSL or unknown licence is in the shipped set. The JavaScript side is 33 MIT packages: Preact, `@preact/signals`, xterm.js and the CodeMirror 6 / Lezer family. One library is vendored in the repository: `apps/reader/vendor/pdfjs` holds `pdfjs-dist` 4.5.136 (`Apache-2.0`), which `tools/third-party-notices.mjs` audits and reproduces in the notices files; the scan finds no other third-party licence headers and no font or audio files, and `assets/automation/page-agent.js` is Mini's own.

### Problem packages and the fix

1. **`webpki-roots` 1.0.11: CDLA-Permissive-2.0.** A permissive data licence (Mozilla's CA list, used by rustls), attribution only, but not on the requested allow-list. Handled as a one-crate exception (`exceptions` in `deny.toml`, `POLICY.exceptions` in the tool); its text is in the notices. Owner decision: keep the exception (recommended), or switch rustls to the operating system's trust store, which removes the crate.
2. **`option-ext` 0.2.0: MPL-2.0.** File-level copyleft. Mini ships it unmodified, so the duties are: keep its notice and tell recipients where its source is (MPL-2.0 section 3.2). `THIRD_PARTY_NOTICES.md` has a section with the crates.io source link. Mini's own files stay Apache-2.0 (MPL section 3.3 allows a larger work under other terms). If anyone modifies `option-ext`, the modified files must be published under MPL-2.0.
3. **15 crates publish no licence file** although their metadata says MIT: rquickjs-core, include_dir, dlopen2, block2, objc2 and its `objc2-*` siblings, dispatch2, webview2-com, webview2-com-sys. The tool writes the standard MIT wording with the authors from their `Cargo.toml` and says so in its output. Real fix: ask upstream to ship the file; before a public release compare the generated lines with each repository's LICENSE.
4. **Bundled native code with no package of its own.** SQLite (public domain, via `rusqlite` `bundled`) is reproduced with its blessing. The Windows build links Microsoft's WebView2 loader static library (via `webview2-com-sys`; Microsoft's SDK licence is BSD-style) and the crate carries no copy of that licence, so the tool holds the standard BSD-3-Clause form with Microsoft's copyright. **Verify it against `LICENSE.txt` in the `Microsoft.Web.WebView2` NuGet package that `webview2-com-sys` vendors** (checklist). QuickJS (under `rquickjs-sys`), `fiat-crypto` and the BoringSSL-derived code (under `ring`) have their licence files picked up from inside the crates.
5. **`ring`** is a mixture (ISC, Apache-2.0 for BoringSSL-derived code, MIT/Apache for a copied `once_cell`); all of its licence files are reproduced.
6. **`cargo-deny` was not run.** Building it needed more disk than this machine had free, so the licence rules were exercised with the Node tool, which implements the same allow-list, exceptions and refused families for Rust and JavaScript (tested by deliberately removing licences from the list). `deny.toml` is **untested**: run `cargo deny check` once and fix any syntax or version difference before trusting the CI step. The advisories check needs the RustSec database from GitHub and has not run either.
7. **Not covered:** the mingw cross-build (`scripts/package-windows.sh`, `x86_64-pc-windows-gnu`) links `WebView2Loader.dll` dynamically and differs slightly in crates; `release.yml` ships the MSVC build. Add the triple to `TARGETS` in the tool and `[graph] targets` in `deny.toml` if you ever ship it.
8. **Interface icons: Lucide (ISC) with some glyphs from Feather (MIT).** `ui/kit/src/icons.ts` is generated by `tools/icons/generate.mjs` from `lucide-static`, a dev dependency of `ui/kit` only, so the path data (not the package) is what ships. Lucide is ISC, copyright Lucide Icons and Contributors; the glyphs it derives from Feather are MIT, copyright Cole Bemis. Both ask that the copyright and permission notice stay with copies, so `tools/icons/LICENSE-Lucide.txt` and `tools/icons/LICENSE-Feather.txt` hold the texts and `tools/third-party-notices.mjs` reproduces them in `THIRD_PARTY_NOTICES.md` (entry "Lucide icons" in `NATIVE`). When `lucide-static` is upgraded, rerun the generator and compare the upstream `LICENSE` with those two files. Glyphs Lucide has no match for (`lay1` to `lay4`) are Mini's own, drawn on the same 24 grid in `tools/icons/hand.json`.

### Things in the packages that are not Rust or JavaScript dependencies

* **Linux:** WebKitGTK 4.1, GTK 3, libsoup 3, libdbus, glib and friends are linked **dynamically from the operating system** (LGPL-2.1-or-later and others). The `.deb` only depends on them; the tarball and AppImage use the copies on the user's computer. Dynamic linking of unmodified system libraries puts no obligation on Mini beyond not preventing their replacement. **If they were ever bundled** (for example an AppImage carrying WebKitGTK for old distributions), Mini would be distributing LGPL software: it would have to ship their licence texts and notices, offer the corresponding source for each shipped version, keep them as separate shared libraries the user can replace (never static), and not forbid reverse engineering for debugging such replacements. WebKit's tree also holds BSD and other licences, so budget a notices bundle of its own.
* **Windows:** the WebView2 runtime is installed by Microsoft's Evergreen bootstrapper, which the NSIS installer embeds unmodified (redistributed under Microsoft's WebView2 terms; re-read them if you change how it is shipped). The runtime itself is not in Mini's files; a fixed-version runtime inside Mini would make Mini a redistributor of Chromium and Edge notices.
* **macOS:** WKWebView is part of the system; nothing is copied.
* **AppImage:** every AppImage embeds the AppImage project's runtime, statically linked. I could not confirm its licences from its public page (expect MIT for the runtime plus squashfs and FUSE code, with LGPL-2.1 for libfuse). Link its source in the release notes and read its `LICENSE` and `BUILD.md` before the first AppImage release. Unverified.
* **NSIS installer:** the stub is NSIS code (zlib/libpng-style licence, LZMA public domain); keep it unmodified.
* **Docker image:** the Debian base brings its own packages and copyright files; the image adds `LICENSE`, `NOTICE` and `THIRD_PARTY_NOTICES.md` under `/usr/share/doc/mini/`.
* **Chrome for Testing (the Chromium engine pack).** Mini does **not** ship it. The `dev.mini.engine.chromium` app downloads it from Google when the user asks, checks the SHA-256 from the manifest and unpacks it into the profile. Mini never hosts or redistributes it, which matters because Google's terms do not let others redistribute Chrome (`docs/research/BROWSER_ENGINES.md` § 8.1). It is Google software under Google's terms, built from Chromium and many third-party components; those notices come with the download and are listed by the browser at `chrome://credits`. **Where Mini shows them today: nowhere.** Proposal: the Chromium engine app's download confirmation says "This downloads Chrome for Testing from Google. It is Google software under Google's terms; its open-source notices open at chrome://credits in this engine", and About → Licences (below) has an "Engine packs" section with the same text, the pack's version and a link that opens `chrome://credits` in the pack. Treat any future engine pack the same way (CEF packs are BSD with a notices file that must travel with them). Do not claim a licence for H.264 or AAC: CfT's codecs are covered by Google's personal-use notice, which Mini cannot pass on.

## 2. Obligations by licence family and how Mini meets them

| Family | What it asks of someone who ships the binary | How Mini meets it |
| --- | --- | --- |
| MIT, ISC, BSD-2/3, Unicode-3.0 | Keep the copyright notice and licence text with copies; BSD-3 and the Microsoft text forbid using the authors' names to endorse Mini. | `THIRD_PARTY_NOTICES.md`: one text per wording, every package with its copyright line, in every archive and installer. |
| Zlib, BSL-1.0, 0BSD, CC0, Unlicense, public domain | Almost nothing for binaries. The Unlicense is permissive and public-domain-style, OSI-approved and compatible with Apache-2.0 (owner decision D33, 2026-11-08); today only `ksni` relies on it (the Linux tray backend of `tray-icon`). | Listed anyway. |
| Apache-2.0 (3 crates; others where MIT was chosen) | Give recipients the licence, keep NOTICE text, mark modified files. | Licence in the notices; the tool includes any NOTICE file it finds (none today); Mini modifies no third-party code. |
| MPL-2.0 (1 crate) | Keep MPL files under MPL; tell binary recipients where the source is. | Source link in the notices; unmodified. |
| CDLA-Permissive-2.0 | Include the agreement text when sharing the data. | Text in the notices. |
| LGPL system libraries | See "Linux" above. | Dynamic, not bundled. |

Where the files are delivered (wired in `scripts/package-*.sh` and `packaging/**`, checked in CI):

* Linux tarball: `LICENSE`, `NOTICE`, `THIRD_PARTY_NOTICES.md` at the top and in `share/doc/mini/` (which `install.sh` installs). AppImage: `usr/share/doc/mini/`. `.deb`: `/usr/share/doc/mini/`.
* macOS: `Mini.app/Contents/Resources/` (inside the bundle, so the signature covers them); the zip and DMG contain the app. Homebrew installs the app.
* Windows: portable zip and install folder (`LICENSE.txt`, `NOTICE.txt`, `THIRD_PARTY_NOTICES.md`; the uninstaller removes them).
* Docker: `/usr/share/doc/mini/`. The GitHub release also carries the three files as plain assets.

**A change in a file I may not edit.** `cargo deb` takes its file list from `[package.metadata.deb] assets` in `crates/mini/Cargo.toml`. Until these lines are added there, `package-linux.sh` adds the files to the finished `.deb` itself (and does nothing once they are present):

```toml
["../../LICENSE", "usr/share/doc/mini/", "644"],
["../../NOTICE", "usr/share/doc/mini/", "644"],
["../../THIRD_PARTY_NOTICES.md", "usr/share/doc/mini/", "644"],
```

Also propose `license.workspace = true` in each `crates/*/Cargo.toml` (they declare no licence; only `[workspace.package]` says `Apache-2.0`).

### About → Licences (for the shell lane; not done here)

Proposed place: **Settings › About › Licences**, below the version line. Content: (1) "Mini is open software under the Apache License 2.0" with the `LICENSE` and `NOTICE` texts; (2) "Third-party software": a searchable list (name, version, licence) from `third-party-licenses.json`, each row opening its texts (the `texts` map) and copyright lines, the MPL component marked with its source link; (3) "Engine packs": the Chrome for Testing paragraph above; (4) "System components": the WebKit and WebView2 note (the JSON has a `notBundled` section for it). Data: embed `third-party-licenses.json`, `LICENSE` and `NOTICE` in the binary (`include_str!` beside the shell assets in `crates/mini-host/src/assets.rs`) and serve them from the host, so the screen works in the desktop window and in `mini serve`; add `mini --licenses` to print the notices. Needs a row in `docs/CHANGE_REQUESTS.md` for the host and shell lanes.

## 3. What Mini's own licence changes

Chosen: **Apache-2.0.** Every dependency in the shipped set is permissive except one file-level copyleft crate, so each option below is technically possible; only AGPL adds friction.

| Option | What it means for Mini | Fit with the dependency set |
| --- | --- | --- |
| Proprietary / all rights reserved | Source stays closed; users get an EULA you write. All notices above are still owed. | Fine (no strong copyleft in the set). Needs a real EULA and `LicenseRef-proprietary` metadata. Not eligible for free open-source signing. |
| MIT | Shortest; attribution only; no patent grant. | Fine. |
| **Apache-2.0** (chosen) | Permissive plus an explicit patent grant (it ends for a licensee who sues over the software's patents), LICENSE and NOTICE handling, no trademark grant (section 6), contributions come in under the same terms (section 5). | Fine. Compatible with GPLv3/AGPLv3 downstream, not GPLv2-only. |
| MPL-2.0 | Changes to Mini's own files must be shared when Mini is distributed; combinable with proprietary code at file level. | Fine; `option-ext` already is MPL. |
| AGPL-3.0 | Anyone running a modified Mini as a network service (Mini has a Portal server) must offer its source to the users; a deterrent to companies and a dual-licence lever. | Everything shipped can be combined into an AGPL work; Mini could not later take GPLv2-only code. |

What Apache-2.0 asks of Mini's own releases: ship `LICENSE` and `NOTICE` (done), keep copyright notices in source, keep contributor patent grants working (the DCO text below). SPDX headers in source files are optional.

**Free code signing.** The SignPath Foundation offers free Windows signing to open-source projects. Its terms ([signpath.org/terms](https://signpath.org/terms), read 2026-11-08, the page shows no revision date) require an OSI-approved licence "without commercial dual-licensing for all components", an actively maintained project already released in the form to be signed, a "Code signing policy" page on the home and download pages, binaries "built from source code in a verifiable way" (CI from the repository; build scripts count as source and are reviewed), manual approval of every release, multi-factor authentication for team members, and the certificate names "SignPath Foundation" as publisher. Apache-2.0 meets the licence condition and the GitHub Actions build suits the rest. **The repository is private for now, so SignPath is not available yet**: the project has to be public to apply, and SignPath decides without appeal. Until then the Windows build is unsigned or uses the options in `docs/RELEASING.md` (Azure Artifact Signing, your own certificate). Going public is the only step needed to apply; remember it publishes the history.

## 4. Brand assets and fonts

* `assets/brand/**` (icons, tray and store images, the layers in `assets/brand/mini/`, `build_icons.py`) is the Mini mark, drawn for Mini as layered SVG. Apache-2.0 covers copying these brand files. For the separate interface icons, see the Lucide and Feather notices above. **Apache-2.0 grants no trademark rights** (section 6). Recommended: a short `TRADEMARKS.md` (the name and logo may say that a build is Mini; modified builds use another name and logo) and a line in the README. Check that "Mini" is clear to use as a product name; it is a generic word.
* Confirm no icon was traced from a third-party set. A comment in `ui/shell/src/frame/sidebar/rows.tsx` calls the moon icon "SF Symbols' moon"; the path is a hand-written stroke, but as I understand Apple's terms SF Symbols artwork may only be used in apps for Apple platforms, so reword the comment or redraw it if it was derived from the symbol (the shell lane owns that file).
* **Fonts: none are bundled.** The CSS lists system fonts (`-apple-system`, SF Pro, Segoe UI, Inter, Cascadia Mono, Menlo, Consolas) only as a fallback stack. Do not bundle Apple's SF fonts. If a font is ever bundled use an SIL OFL 1.1 font (Inter, JetBrains Mono), ship its licence file and add it to the tool's `NATIVE` list. `build_icons.py` uses DejaVu only to label `contact-sheet.png`, a repository file that is not shipped.

## 5. Contributor licensing: DCO now, CLA only if you need to relicense

With Apache-2.0, "inbound = outbound" is in the licence: a contribution intentionally submitted to the project is licensed under Apache-2.0, patent grant included (section 5). A contributor agreement is therefore not needed to ship under Apache-2.0. A **DCO** records that the contributor had the right to submit the change; a **CLA** is worth its friction only if the owner wants to relicense later without asking every contributor (to a proprietary or dual licence), or to hold copyright rather than a licence. Recommendation: DCO now; decide before the first outside contribution, because a CLA is easier to start with than to add.

Proposed text for `CONTRIBUTING.md` (that file is not edited from this lane):

> ## Licence of contributions
>
> Mini is licensed under the Apache License 2.0 (see `LICENSE` and `NOTICE`). By contributing you agree that your contribution is licensed under the same terms (Apache-2.0, section 5), including its patent licence.
>
> We use the [Developer Certificate of Origin](https://developercertificate.org/) (DCO), version 1.1. It says, in short, that you wrote the change or have the right to submit it under the project's licence. Show that you agree by signing off every commit:
>
> ```sh
> git commit -s -m "Fix the sidebar fold animation"
> ```
>
> That adds `Signed-off-by: Your Name <you@example.com>` (your real name and an address you can be reached at). A pull request with unsigned commits cannot be merged; fix it with `git rebase --signoff main` and push again. Do not contribute code copied from elsewhere unless its licence is compatible with Apache-2.0 (MIT, BSD, ISC and Apache-2.0 are; GPL and AGPL are not), and say where it came from in the pull request. A new dependency needs a licence on the allow-list in `deny.toml`; CI tells you.

Enforce it with a DCO check on pull requests (the DCO GitHub app or a small workflow that looks for `Signed-off-by` on each commit). To settle with a lawyer: much of the current history was written with AI assistance (the commit authors are "Claude" and "Mini integrator"). The law on copyright in AI-assisted code is unsettled; agree a written provenance policy (a person who reviews and takes responsibility signs off) before the repository goes public.

## 6. Checklist for the owner

1. [ ] Read this page with a lawyer. Confirm the holder named in `NOTICE` ("The Mini authors" is a placeholder; use a legal entity or your name if that is the plan) and that you may license all existing code (employer, contributors, AI-assisted parts).
2. [ ] Verify the WebView2 loader text (`NATIVE` in `tools/third-party-notices.mjs`) against the `Microsoft.Web.WebView2` package; check the 15 generated MIT notices against their repositories.
3. [ ] Run `cargo deny check` once locally, fix `deny.toml` if needed, and decide on the `webpki-roots` exception.
4. [ ] Add the three `.deb` asset lines and `license.workspace = true` to the crates; ask the host and shell lanes for the About → Licences screen and the Chromium download notice (section 2).
5. [ ] Update metadata that still says proprietary: `packaging/linux/dev.mini.Mini.metainfo.xml` (`LicenseRef-proprietary` to `Apache-2.0`, plus a `metadata_license`), `packaging/homebrew/mini.rb` (`license :cannot_represent`), `packaging/scoop/mini.json`, the winget locale file, a Debian `copyright` file, the README, and the places in `docs/RELEASING.md` and `docs/DISTRIBUTION.md` that say Mini is `UNLICENSED`.
6. [ ] Add `TRADEMARKS.md` and the CONTRIBUTING.md text above; turn on a DCO check; decide DCO versus CLA before the first outside contribution.
7. [ ] Check the AppImage runtime's licences and link its source in the release notes; keep the AppImage thin (no bundled WebKitGTK).
8. [ ] For free Windows signing: make the repository public, add a "Code signing policy" page, enable two-factor authentication for the maintainers, then apply at signpath.org (re-read the terms that day).
9. [ ] Every release: `node tools/third-party-notices.mjs --check` and `cargo deny check` green; review any new licence the tool reports; never hand-edit the two generated files.
