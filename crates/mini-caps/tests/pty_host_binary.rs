//! Cargo builds a package's binaries only when one of its integration tests exists, and the unit tests in
//! `src/tests/pty_host.rs` start `mini-pty-host` from beside the test executable. This test is that integration test: its
//! existence makes `cargo test` build the helper, whichever way the suite is run and on a fresh target folder too.

#[test]
fn the_pty_host_helper_is_built_for_the_unit_tests() {
    let bin = std::path::Path::new(env!("CARGO_BIN_EXE_mini-pty-host"));
    assert!(bin.is_file(), "cargo builds the helper before this test runs: {}", bin.display());
}
