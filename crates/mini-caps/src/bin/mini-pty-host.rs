//! `mini-pty-host <folder>`: the detached terminal host (see `mini_caps::pty_host`). Started by Mini, it outlives it.
fn main() {
    let Some(dir) = std::env::args_os().nth(1) else {
        eprintln!("usage: mini-pty-host <folder>");
        std::process::exit(2);
    };
    #[cfg(unix)]
    {
        // Its own session: a closed terminal or a signal sent to Mini's process group does not reach it.
        unsafe {
            libc::setsid();
            libc::signal(libc::SIGPIPE, libc::SIG_IGN);
            libc::signal(libc::SIGHUP, libc::SIG_IGN);
        }
        if let Err(e) = mini_caps::pty_host::run(std::path::Path::new(&dir), mini_caps::pty_host::HostOptions::default()) {
            eprintln!("mini-pty-host: {e}");
            std::process::exit(1);
        }
    }
    #[cfg(not(unix))]
    {
        let _ = dir;
        eprintln!("mini-pty-host: not available on this platform");
        std::process::exit(1);
    }
}
