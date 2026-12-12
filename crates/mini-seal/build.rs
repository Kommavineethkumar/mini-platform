use std::{env, path::PathBuf, process::Command};

fn main() {
    println!("cargo:rerun-if-changed=src/osstore/keychain_client.c");
    if env::var("CARGO_CFG_TARGET_OS").as_deref() != Ok("macos") {
        return;
    }
    println!("cargo:rerun-if-env-changed=MACOSX_DEPLOYMENT_TARGET");
    let out = PathBuf::from(env::var_os("OUT_DIR").unwrap());
    let (arch, minimum) = match env::var("CARGO_CFG_TARGET_ARCH").unwrap().as_str() {
        "aarch64" => ("arm64", "11.0"),
        "x86_64" => ("x86_64", "10.12"),
        other => panic!("unsupported macOS architecture {other}"),
    };
    let minimum = env::var("MACOSX_DEPLOYMENT_TARGET").unwrap_or_else(|_| minimum.into());
    let object = out.join("keychain_client.o");
    let mut clang = Command::new("/usr/bin/xcrun");
    clang
        .args(["--sdk", "macosx", "clang", "-arch", arch, "-O2", "-fblocks"])
        .arg(format!("-mmacosx-version-min={minimum}"))
        .args(["-c", "src/osstore/keychain_client.c", "-o"])
        .arg(&object);
    assert!(
        clang.status().unwrap().success(),
        "compiling Keychain XPC client"
    );
    let mut ar = Command::new("/usr/bin/xcrun");
    ar.args(["ar", "crs"])
        .arg(out.join("libmini_keychain_client.a"))
        .arg(object);
    assert!(
        ar.status().unwrap().success(),
        "archiving Keychain XPC client"
    );
    println!("cargo:rustc-link-search=native={}", out.display());
    println!("cargo:rustc-link-lib=static=mini_keychain_client");

    // Clang lowers __builtin_available to __isPlatformVersionAtLeast on older
    // deployment targets. Rust links without Clang's default runtime libraries.
    let runtime = Command::new("/usr/bin/xcrun")
        .args([
            "--sdk",
            "macosx",
            "clang",
            "-print-file-name=libclang_rt.osx.a",
        ])
        .output()
        .expect("locating the macOS Clang runtime");
    let path = PathBuf::from(String::from_utf8(runtime.stdout).unwrap().trim());
    assert!(
        runtime.status.success() && path.is_file(),
        "missing macOS Clang runtime: {path:?}"
    );
    println!(
        "cargo:rustc-link-search=native={}",
        path.parent().unwrap().display()
    );
    println!("cargo:rustc-link-lib=static:-bundle=clang_rt.osx");
}
