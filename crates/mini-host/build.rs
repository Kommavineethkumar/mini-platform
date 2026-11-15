// Rebuild when the embedded local catalog or shell build changes (include_dir does not track them).
fn main() {
    println!("cargo:rerun-if-changed=../../packages");
    println!("cargo:rerun-if-changed=../../packages/catalog.json");
    println!("cargo:rerun-if-changed=../../ui/shell/dist");
}
