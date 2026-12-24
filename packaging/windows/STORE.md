# Rehearse the Windows Store package

On a Windows machine that can run x64 executables, use the repository's normal release build tools and the Windows 10 or 11 SDK. The packager finds MakeAppx.exe on PATH or in the installed SDK's x64 bin directory. From the repository root, run:

```powershell
.\scripts\package-windows.ps1 -StoreRehearsal -Out dist\store-rehearsal
```

Use `-SkipBuild` after building the x64 MSVC release, or `-Exe C:\build\mini.exe` with a matching desktop build. The rehearsal uses a synthetic local identity, ignores signing credentials, and outputs `Mini-<app-version>-windows-x64-store-rehearsal.msix` and `SHA256SUMS`. It requires no developer account. Keep rehearsal artifacts private.

The tile and taskbar pictures are in `store-assets/`, one for each display scale, drawn by `make_store_assets.py`. MakePri.exe (in the SDK, beside MakeAppx.exe) lists them in `resources.pri`. When it is missing the packager warns and the package carries only the 100 % pictures, which look blurred on most laptops.

MakeAppx validates the manifest during packing and unpacks the result. The script compares every staged file's SHA-256 to its unpacked copy, then runs the unpacked CLI and checks its version against Cargo. This tests the binary and payload before deployment. Start activation, CLI alias registration, Store policy review and updates require separate tests.

## Prepare an unsigned Store candidate

An authorized publisher needs a reserved app name and its **Product identity** page in Partner Center. Microsoft documents free individual registration through its new onboarding flow. Confirm eligibility and a zero fee for the applicable account and market before proceeding. Microsoft signs accepted Store MSIX packages. Local packaging needs neither a signing service nor a certificate. [Account eligibility](https://learn.microsoft.com/en-us/windows/apps/publish/whats-new-individual-developer) · [Store signing](https://learn.microsoft.com/en-us/windows/msix/package/signing-package-overview)

| Environment variable | Value |
| --- | --- |
| `MINI_STORE_IDENTITY` | Product identity → Package/Identity/Name |
| `MINI_STORE_PUBLISHER` | Package/Identity/Publisher, including the entire distinguished name |
| `MINI_STORE_PUBLISHER_DISPLAY_NAME` | Package/Properties/PublisherDisplayName |
| `MINI_STORE_DISPLAY_NAME` | The exact reserved app display name |
| `MINI_STORE_VERSION` | A higher Store version for each update, in the form major.minor.build.0 |

Set all five in the packaging process. The major component must be 1–65535, minor and build 0–65535, and revision 0. Choose and record a monotonically increasing Store version independently of Cargo's SemVer, including beta tags. The executable and filename retain the Cargo version. [Product identity fields](https://learn.microsoft.com/en-us/windows/apps/publish/view-app-identity-details) · [Store version rules](https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/app-package-requirements)

```powershell
.\scripts\package-windows.ps1 -Store -SkipBuild -Out dist\store-candidate
```

Use the resulting `Mini-<app-version>-windows-x64-store.msix` for authorized manual review in Partner Center. Distribute the eventual Store listing to users. Keep the unsigned candidate separate from direct downloads. For certification, explain the requested `runFullTrust` capability (Mini's Win32 desktop, terminal and CLI), disclose the WebView2 prerequisite, and supply the actual listing, privacy information and test instructions. [Microsoft Store readiness checklist](https://learn.microsoft.com/en-us/windows/apps/publish/store-readiness-checklist)

## What to test on Windows

- **Visual C++ runtime.** The Store manifest requests Microsoft's desktop VCLibs framework for the MSVC runtime DLLs. Verify framework acquisition on a clean Store-enabled machine. The unpacked CLI, portable zip and NSIS executable need a compatible x64 Visual C++ runtime on the host. [Desktop framework dependencies](https://learn.microsoft.com/windows/msix/desktop/desktop-to-uwp-prepare)
- **Store desktop and CLI.** The manifest targets x64 Windows Desktop 10.0.17763.0 and later. Start launches the packaged executable. Its console execution alias is `mini.exe`. On a disposable machine with an appropriately trusted build, check `Get-Command mini.exe -All` and the Windows app execution alias settings for collisions, then run `mini.exe --version`, `mini.exe --help` and exercise `mini.exe mcp` with a client. Open a window and verify WebView2 navigation, profile writes, update, and uninstall through Settings. Leave the unsigned submission candidate intact.
- **WebView2.** The MSVC release links the loader statically. For a MinGW desktop binary, pass `-Target x86_64-pc-windows-gnu` and place its x64 WebView2Loader.dll beside mini.exe. The GUI separately requires the Evergreen Runtime. The Store package and portable zip rely on the machine's runtime. The NSIS installer can install Evergreen if missing. The direct packager's `-NoWebView2` skips bundling the bootstrapper and still allows the installer to download it at install time. [WebView2 distribution](https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/distribution)
- **Portable zip.** Unzip to a writable directory. Run `.\Mini\mini.exe --version` and open the portable launcher to exercise its adjacent data folder. The Store build omits this launcher and uses the normal user profile. Its installation directory is read-only.
- **Direct installer.** On a fresh disposable standard-user desktop, run the per-user setup, launch from Start, exercise WebView2 and CLI, and uninstall through Settings. Check the Start shortcut, uninstall entry and program files were removed. Repeat installation over an older version to check profile preservation. NSIS installation changes HKCU and can install the runtime, even when directed to a temp folder.
- **Shared Windows machine.** Use SDK pack/unpack, NSIS compilation, archive extraction and CLI checks in temporary folders. Leave package deployment, certificate stores, installed applications and Windows protection settings alone.

## Release workflow

The Windows job reads the five `MINI_STORE_*` repository variables listed above. Its first invocation produces the portable ZIP and NSIS setup. Its second packages the same compiled x64 executable:

```powershell
scripts\package-windows.ps1
if ($env:MINI_STORE_IDENTITY) { scripts\package-windows.ps1 -SkipBuild -Store }
else { scripts\package-windows.ps1 -SkipBuild -StoreRehearsal }
```

Retrieve the unsigned MSIX from the private workflow artifact **windows-store-package**. The draft release collects artifacts named `release-*`, keeping the MSIX out of the direct downloads. [Release workflow](../../.github/workflows/release.yml)
