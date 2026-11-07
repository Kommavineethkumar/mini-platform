# winget

Three files, the three-file layout `winget-pkgs` expects (schema 1.12.0): `Mini.Mini.yaml` (version),
`Mini.Mini.locale.en-US.yaml` and `Mini.Mini.installer.yaml`. The installer is the per-user NSIS setup
(`Mini-<v>-windows-x64-setup.exe`, `/S` for silent, no administrator prompt). The prefix `Mini` in the identifier is a
placeholder for your publisher name; `packaging/render.sh --publisher YourName` sets it.

## Publish

1. After a release: `packaging/render.sh --repo OWNER/REPO --version 0.2.0 --sums dist/SHA256SUMS --publisher YourName`.
   It writes `packaging/out/winget/manifests/<l>/YourName/Mini/0.2.0/` with the hash filled in.
2. Check it on Windows: `winget validate <folder>`, then `winget install --manifest <folder>` (in a clean VM or the Windows
   Sandbox: `Tools\SandboxTest.ps1` from the winget-pkgs repository).
3. Submit: fork `microsoft/winget-pkgs`, put the folder under `manifests/`, open a pull request. Or let
   `wingetcreate new <installer url>` and `wingetcreate submit` do 1 to 3. For later versions
   `wingetcreate update YourName.Mini --version 0.2.1 --urls <new setup.exe url> --submit`.
4. Users run `winget install YourName.Mini`.

What the review looks at (Microsoft Learn, "Submit your manifest to the repository" and the Windows Package Manager
policies): an HTTPS `InstallerUrl` that is the publisher's own release location (GitHub Releases qualifies), a matching
`InstallerSha256`, silent install and a clean uninstall for administrators and non-administrators, and an antivirus scan
of the installer. The pages I read do not require a code-signing certificate, so an unsigned installer is not refused on
that ground, but an unsigned, unknown executable is more likely to trip a false positive in the scan; if it does, submit
the file to Microsoft Defender's false-positive form and resubmit. I have not submitted anything.

Honest limit: winget applies the Mark of the Web to the installer it downloads (a winget-cli bug report shows it writing
the flag), so an unsigned `setup.exe` run by winget may still meet SmartScreen. Unverified here; the people who install
with `install.ps1` or Scoop do not have that flag at all.
