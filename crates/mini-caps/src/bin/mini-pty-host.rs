//! `mini-pty-host <folder>`: the detached terminal host (see `mini_caps::pty_host`). Started by Mini, it outlives it.
//! A shipped Mini starts itself as `mini pty-host <folder>` instead, so the one installed binary is all it needs.
fn main() {
    let Some(dir) = std::env::args_os().nth(1) else {
        eprintln!("usage: mini-pty-host <folder>");
        std::process::exit(2);
    };
    #[cfg(unix)]
    if let Err(e) = mini_caps::pty_host::run_detached(std::path::Path::new(&dir)) {
        eprintln!("mini-pty-host: {e}");
        std::process::exit(1);
    }
    #[cfg(not(unix))]
    {
        let _ = dir;
        eprintln!("mini-pty-host: not available on this platform");
        std::process::exit(1);
    }
}
