//! A second launch on a profile Mini already runs on: instead of failing on the profile lock, it asks the running
//! Mini to show its window (`POST /api/v1/background/open`, with the CLI token the host writes to `runtime.json`) and
//! ends. Anything unexpected (no `runtime.json`, a stale one, a refused connection, an error answer) leaves the
//! launch to go on as before, so a profile that really is free is never blocked here.

use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::path::Path;
use std::time::Duration;

const CONNECT_WAIT: Duration = Duration::from_millis(500);
const ANSWER_WAIT: Duration = Duration::from_secs(2);

/// Ask the Mini running on `profile` to show a window. `true` when it said yes (this launch should end).
pub fn ask_running_to_open(profile: &Path) -> bool {
    ask(profile, "POST", OPEN)
}

/// Whether a Mini runs on `profile` (its host answers with the token it wrote), without asking it for anything.
pub fn running(profile: &Path) -> bool {
    ask(profile, "GET", STATUS)
}

const OPEN: &str = "/api/v1/background/open";
const STATUS: &str = "/api/v1/background";

fn ask(profile: &Path, method: &str, path: &str) -> bool {
    let Ok(rt) = mini_host::read_runtime(profile) else {
        return false;
    };
    if rt.port == 0 || rt.cli_token.is_empty() {
        return false;
    }
    match send(rt.port, &request(method, path, rt.port, &rt.cli_token)) {
        Ok(true) => true,
        Ok(false) => {
            tracing::debug!(port = rt.port, path, "the running Mini refused the request");
            false
        }
        Err(e) => {
            tracing::debug!(port = rt.port, "no running Mini answered: {e}");
            false
        }
    }
}

fn send(port: u16, request: &str) -> std::io::Result<bool> {
    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    let mut stream = TcpStream::connect_timeout(&addr, CONNECT_WAIT)?;
    stream.set_read_timeout(Some(ANSWER_WAIT))?;
    stream.set_write_timeout(Some(ANSWER_WAIT))?;
    stream.write_all(request.as_bytes())?;
    // The status line is all that matters; `Connection: close` ends the answer.
    let mut head = [0u8; 64];
    let n = stream.read(&mut head)?;
    Ok(status_ok(&head[..n]))
}

/// A bodiless HTTP/1.1 request to the host on loopback `port`, with the CLI token.
fn request(method: &str, path: &str, port: u16, token: &str) -> String {
    format!("{method} {path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nAuthorization: Bearer {token}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
}

/// Whether an answer starts with a 2xx status line.
fn status_ok(head: &[u8]) -> bool {
    let Ok(text) = std::str::from_utf8(head.get(..12).unwrap_or(head)) else {
        return false;
    };
    let mut parts = text.split(' ');
    parts.next().is_some_and(|v| v.starts_with("HTTP/1."))
        && parts
            .next()
            .is_some_and(|code| code.len() == 3 && code.starts_with('2'))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::TcpListener;

    #[test]
    fn the_request_carries_the_cli_token_and_the_loopback_host() {
        let r = request("POST", OPEN, 7410, "tok");
        assert!(r.starts_with("POST /api/v1/background/open HTTP/1.1\r\n"));
        assert!(r.contains("\r\nHost: 127.0.0.1:7410\r\n"));
        assert!(r.contains("\r\nAuthorization: Bearer tok\r\n"));
        assert!(r.ends_with("\r\n\r\n"));
    }

    #[test]
    fn only_a_2xx_status_line_counts() {
        assert!(status_ok(b"HTTP/1.1 200 OK\r\n"));
        assert!(status_ok(b"HTTP/1.1 204 No Content\r\n"));
        assert!(!status_ok(b"HTTP/1.1 401 Unauthorized\r\n"));
        assert!(!status_ok(b"HTTP/1.1 403 Forbidden\r\n"));
        assert!(!status_ok(b"SSH-2.0-OpenSSH\r\n"));
        assert!(!status_ok(b""));
    }

    #[test]
    fn no_runtime_file_means_no_running_mini() {
        let dir =
            std::env::temp_dir().join(format!("mini-second-launch-none-{}", std::process::id()));
        let _ = std::fs::create_dir_all(&dir);
        assert!(!ask_running_to_open(&dir));
        let _ = std::fs::remove_dir_all(&dir);
    }

    fn profile_with(port: u16, name: &str) -> std::path::PathBuf {
        let dir =
            std::env::temp_dir().join(format!("mini-second-launch-{name}-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let body = format!(r#"{{"port":{port},"pid":1,"shellToken":"s","cliToken":"c"}}"#);
        std::fs::write(dir.join("runtime.json"), body).unwrap();
        dir
    }

    #[test]
    fn a_running_mini_that_says_yes_ends_the_launch() {
        let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let port = listener.local_addr().unwrap().port();
        let server = std::thread::spawn(move || {
            let (mut s, _) = listener.accept().unwrap();
            let mut buf = [0u8; 512];
            let n = s.read(&mut buf).unwrap();
            s.write_all(
                b"HTTP/1.1 200 OK\r\nContent-Length: 11\r\nConnection: close\r\n\r\n{\"ok\":true}",
            )
            .unwrap();
            String::from_utf8_lossy(&buf[..n]).into_owned()
        });
        let dir = profile_with(port, "yes");
        assert!(ask_running_to_open(&dir));
        let seen = server.join().unwrap();
        assert!(seen.starts_with("POST /api/v1/background/open "), "{seen}");
        assert!(seen.contains("Authorization: Bearer c\r\n"), "{seen}");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_refusal_or_a_stale_file_lets_the_launch_go_on() {
        let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let port = listener.local_addr().unwrap().port();
        let server = std::thread::spawn(move || {
            let (mut s, _) = listener.accept().unwrap();
            let mut buf = [0u8; 512];
            let _ = s.read(&mut buf);
            let _ = s.write_all(b"HTTP/1.1 401 Unauthorized\r\nContent-Length: 0\r\n\r\n");
        });
        let dir = profile_with(port, "refused");
        assert!(!running(&dir));
        server.join().unwrap();
        // Nothing listens on the port any more: a stale file.
        assert!(!ask_running_to_open(&dir));
        assert!(!running(&dir));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
