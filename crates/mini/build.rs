//! Windows only: give `mini.exe` its icon, version information and an application manifest.
//!
//! The decision is made on the *target* (`CARGO_CFG_TARGET_OS`), not the host, so a cross build from Linux or macOS
//! (`--target x86_64-pc-windows-gnu`) gets the same resources as a native MSVC build. For that reason `embed-resource`
//! is a plain build-dependency: `[target.'cfg(windows)'.build-dependencies]` is evaluated for the host and would
//! leave a cross build without it. Template change tracking applies to every target.
//!
//! The icon is `assets/brand/mini.ico` (see assets/brand/build_icons.py, which renders it from the mark's layers). The version comes from Cargo, so
//! `mini --version`, the Windows "Details" tab and the installer all show the same number.

use std::path::{Path, PathBuf};

fn rerun_tree(dir: &Path) {
    println!("cargo:rerun-if-changed={}", dir.display());
    let Ok(entries) = std::fs::read_dir(dir) else { return };
    for entry in entries.flatten() {
        let p = entry.path();
        if p.is_dir() {
            rerun_tree(&p);
        } else {
            println!("cargo:rerun-if-changed={}", p.display());
        }
    }
}

fn main() {
    println!("cargo:rerun-if-changed=build.rs");
    let manifest_dir = PathBuf::from(std::env::var("CARGO_MANIFEST_DIR").unwrap());
    println!("cargo:rerun-if-changed={}", manifest_dir.join("../../assets/brand/mini.ico").display());
    rerun_tree(&manifest_dir.join("../../tools/templates"));
    // The built-in guides (`mini skills get`) are embedded the same way as the templates.
    rerun_tree(&manifest_dir.join("guides"));
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() != Ok("windows") {
        return;
    }
    let out_dir = PathBuf::from(std::env::var("OUT_DIR").unwrap());
    let ico = manifest_dir.join("../../assets/brand/mini.ico").canonicalize().expect("assets/brand/mini.ico is missing");
    let version = std::env::var("CARGO_PKG_VERSION").unwrap();
    let mut parts = version.split(|c: char| !c.is_ascii_digit()).filter(|s| !s.is_empty()).map(|s| s.parse::<u16>().unwrap_or(0));
    let (major, minor, patch) = (parts.next().unwrap_or(0), parts.next().unwrap_or(0), parts.next().unwrap_or(0));

    // Forward slashes: windres and rc both accept them and neither needs escaping.
    let ico = ico.to_string_lossy().replace('\\', "/");
    let ico = ico.strip_prefix("//?/").unwrap_or(&ico).to_string();

    let manifest = out_dir.join("mini.manifest");
    std::fs::write(&manifest, MANIFEST).unwrap();
    let manifest = manifest.to_string_lossy().replace('\\', "/");
    let manifest = manifest.strip_prefix("//?/").unwrap_or(&manifest).to_string();

    let rc = format!(
        r#"#define VS_VERSION_INFO 1
1 ICON "{ico}"
1 24 "{manifest}"
VS_VERSION_INFO VERSIONINFO
 FILEVERSION {major},{minor},{patch},0
 PRODUCTVERSION {major},{minor},{patch},0
 FILEFLAGSMASK 0x3fL
 FILEFLAGS 0x0L
 FILEOS 0x40004L
 FILETYPE 0x1L
 FILESUBTYPE 0x0L
BEGIN
  BLOCK "StringFileInfo"
  BEGIN
    BLOCK "040904b0"
    BEGIN
      VALUE "CompanyName", "Mini"
      VALUE "FileDescription", "Mini"
      VALUE "FileVersion", "{version}"
      VALUE "InternalName", "mini"
      VALUE "LegalCopyright", "Copyright (c) Mini contributors"
      VALUE "OriginalFilename", "mini.exe"
      VALUE "ProductName", "Mini"
      VALUE "ProductVersion", "{version}"
    END
  END
  BLOCK "VarFileInfo"
  BEGIN
    VALUE "Translation", 0x409, 1200
  END
END
"#
    );
    let rc_path = out_dir.join("mini.rc");
    std::fs::write(&rc_path, rc).unwrap();
    embed_resource::compile(&rc_path, embed_resource::NONE).manifest_required().unwrap();
}

/// asInvoker (no UAC prompt, no file virtualisation), Windows 10/11 and long paths.
///
/// * Common Controls 6: without this line a message box or a folder dialog is drawn in the Windows 95 style.
/// * DPI awareness from the first instruction: the window library (tao) also sets it, but only when the event loop starts,
///   and Windows stretches (blurs) what was shown before that. tao's own call then fails with "access denied", which it
///   ignores. Systems before 1703 read `PerMonitor`, and before 1607 `dpiAware`.
/// * UTF-8 as the process code page, so C code that opens a file by an 8-bit name finds one called "Zoë.txt". Read by
///   Windows 10 1903 and later.
const MANIFEST: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<assembly xmlns="urn:schemas-microsoft-com:asm.v1" manifestVersion="1.0">
  <dependency>
    <dependentAssembly>
      <assemblyIdentity type="win32" name="Microsoft.Windows.Common-Controls" version="6.0.0.0" processorArchitecture="*" publicKeyToken="6595b64144ccf1df" language="*"/>
    </dependentAssembly>
  </dependency>
  <trustInfo xmlns="urn:schemas-microsoft-com:asm.v3">
    <security><requestedPrivileges><requestedExecutionLevel level="asInvoker" uiAccess="false"/></requestedPrivileges></security>
  </trustInfo>
  <compatibility xmlns="urn:schemas-microsoft-com:compatibility.v1">
    <application>
      <supportedOS Id="{8e0f7a12-bfb3-4fe8-b9a5-48fd50a15a9a}"/>
    </application>
  </compatibility>
  <application xmlns="urn:schemas-microsoft-com:asm.v3">
    <windowsSettings xmlns:ws1="http://schemas.microsoft.com/SMI/2005/WindowsSettings" xmlns:ws2="http://schemas.microsoft.com/SMI/2016/WindowsSettings" xmlns:ws3="http://schemas.microsoft.com/SMI/2019/WindowsSettings">
      <ws1:dpiAware>true/pm</ws1:dpiAware>
      <ws2:dpiAwareness>PerMonitorV2, PerMonitor</ws2:dpiAwareness>
      <ws2:longPathAware>true</ws2:longPathAware>
      <ws3:activeCodePage>UTF-8</ws3:activeCodePage>
    </windowsSettings>
  </application>
</assembly>
"#;
