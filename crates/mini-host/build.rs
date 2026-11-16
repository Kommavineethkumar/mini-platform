// Rebuild when the embedded local catalog or shell build changes (include_dir does not track them).
fn main() {
    for (key, relative) in [("MINI_SHELL_DIST", "../../ui/shell/dist"), ("MINI_LOCAL_PACKAGES", "../../packages")] {
        println!("cargo:rerun-if-env-changed={key}");
        let path = std::env::var(key).unwrap_or_else(|_| format!("{}/{relative}", std::env::var("CARGO_MANIFEST_DIR").unwrap()));
        println!("cargo:rustc-env={key}={path}");
        println!("cargo:rerun-if-changed={path}");
        if key == "MINI_LOCAL_PACKAGES" {
            println!("cargo:rerun-if-changed={path}/catalog.json");
        }
    }
}
