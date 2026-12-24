//! A second launch on a profile Mini already runs on: instead of failing on the profile lock, it asks the running
//! Mini to show its window (`POST /api/v1/background/open`, with the CLI token the host writes to `runtime.json`) and
//! ends. A launch the operating system made for a clicked `mini://` link hands the link over the same way
//! (`POST /api/v1/links/open`); the running Mini's shell decides what it opens. Anything unexpected (no `runtime.json`, a stale one, a refused connection, an error answer) leaves the
//! launch to go on as before, so a profile that really is free is never blocked here.

use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::path::Path;
use std::time::Duration;

const CONNECT_WAIT: Duration = Duration::from_millis(500);
const ANSWER_WAIT: Duration = Duration::from_secs(2);

/// Ask the Mini running on `profile` to show a window. `true` when it said yes (this launch should end).
pub fn ask_running_to_open(profile: &Path) -> bool {
    ask(profile, "POST", OPEN, &body(None, activation_token(|k| std::env::var(k).ok()).as_deref()))
}

/// The token the desktop gave this launch for the click that made it (Linux). The running Mini needs it to come to the
/// front: on Wayland its window otherwise stays behind.
fn activation_token(get: impl Fn(&str) -> Option<String>) -> Option<String> {
    if !mini_host::os::Os::current().is_linux() {
        return None;
    }
    mini_host::linux_desktop::ACTIVATION_VARS.iter().filter_map(|k| get(k)).find(|t| mini_host::linux_desktop::activation_ok(t))
}

/// What is sent along: the clicked link, the token, or nothing at all.
fn body(link: Option<&str>, token: Option<&str>) -> String {
    let mut v = serde_json::Map::new();
    if let Some(link) = link {
        v.insert("url".into(), link.into());
    }
    if let Some(token) = token {
        v.insert("activationToken".into(), token.into());
    }
    if v.is_empty() {
        return String::new();
    }
    serde_json::Value::Object(v).to_string()
}

/// Give the Mini running on `profile` a clicked link (which also shows its window). `true` when it took it. A
/// running Mini that refuses the link (it is not a `mini:` address it carries) is still asked to show its window, so
/// the click does not start a second Mini that then fails on the profile lock.
pub fn ask_running_to_open_link(profile: &Path, link: &str) -> bool {
    // A place in Mini itself (`mini://settings/about`): the same allow-list as for a link macOS hands over.
    if let Some(route) = crate::deeplink::parse(link) {
        if let Some(view) = route.view_open() {
            ask(profile, "POST", VIEW, &view.to_string());
        }
        return ask_running_to_open(profile);
    }
    let body = body(Some(link), activation_token(|k| std::env::var(k).ok()).as_deref());
    ask(profile, "POST", LINK, &body) || ask_running_to_open(profile)
}

/// The link among the process arguments: the first argument, when it is a `mini:` address (`Exec=mini %u`,
/// `"mini.exe" "%1"`). Nothing after it is read as a link, and a link is never looked for behind an option.
pub fn link_argument(args: impl IntoIterator<Item = String>) -> Option<String> {
    args.into_iter().nth(1).filter(|a| mini_host::links::is_link_argument(a))
}

/// Whether a Mini runs on `profile` (its host answers with the token it wrote), without asking it for anything.
pub fn running(profile: &Path) -> bool {
    ask(profile, "GET", STATUS, "")
}

const OPEN: &str = "/api/v1/background/open";
const STATUS: &str = "/api/v1/background";
const LINK: &str = "/api/v1/links/open";
const VIEW: &str = "/api/v1/views/open";

fn ask(profile: &Path, method: &str, path: &str, body: &str) -> bool {
    let Ok(rt) = mini_host::read_runtime(profile) else {
        return false;
    };
    if rt.port == 0 || rt.cli_token.is_empty() {
        return false;
    }
    match send(rt.port, &request(method, path, rt.port, &rt.cli_token, body)) {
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

/// An HTTP/1.1 request to the host on loopback `port`, with the CLI token; `body` is JSON, or empty for none.
fn request(method: &str, path: &str, port: u16, token: &str, body: &str) -> String {
    let kind = if body.is_empty() { "" } else { "Content-Type: application/json\r\n" };
    format!(
        "{method} {path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nAuthorization: Bearer {token}\r\n{kind}Content-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    )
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
        let r = request("POST", OPEN, 7410, "tok", "");
        assert!(r.starts_with("POST /api/v1/background/open HTTP/1.1\r\n"));
        assert!(r.contains("\r\nHost: 127.0.0.1:7410\r\n"));
        assert!(r.contains("\r\nAuthorization: Bearer tok\r\n"));
        assert!(r.contains("\r\nContent-Length: 0\r\n"));
        assert!(!r.contains("Content-Type"));
        assert!(r.ends_with("\r\n\r\n"));
    }

    #[test]
    fn the_token_of_the_click_travels_with_the_request() {
        assert_eq!(body(None, None), "");
        assert_eq!(body(None, Some("t1")), r#"{"activationToken":"t1"}"#);
        let both: serde_json::Value = serde_json::from_str(&body(Some("mini://open"), Some("t1"))).unwrap();
        assert_eq!(both, serde_json::json!({ "url": "mini://open", "activationToken": "t1" }));
        #[cfg(target_os = "linux")]
        {
            let env = |pairs: &'static [(&'static str, &'static str)]| move |k: &str| pairs.iter().find(|(n, _)| *n == k).map(|(_, v)| v.to_string());
            assert_eq!(activation_token(env(&[("DESKTOP_STARTUP_ID", "x11_TIME1"), ("XDG_ACTIVATION_TOKEN", "w1")])).as_deref(), Some("w1"));
            assert_eq!(activation_token(env(&[("DESKTOP_STARTUP_ID", "x11_TIME1")])).as_deref(), Some("x11_TIME1"));
            assert_eq!(activation_token(env(&[("XDG_ACTIVATION_TOKEN", "a b")])), None);
        }
    }

    #[test]
    fn a_link_travels_as_a_json_body_of_the_right_length() {
        let body = r#"{"url":"mini://open?app=dev.mini.canvas&view=main"}"#;
        let r = request("POST", LINK, 7410, "tok", body);
        assert!(r.starts_with("POST /api/v1/links/open HTTP/1.1\r\n"));
        assert!(r.contains("\r\nContent-Type: application/json\r\n"));
        assert!(r.contains(&format!("\r\nContent-Length: {}\r\n", body.len())));
        assert!(r.ends_with(&format!("\r\n\r\n{body}")));
    }

    #[test]
    fn only_a_first_argument_that_is_a_mini_address_is_a_link() {
        let args = |a: &[&str]| a.iter().map(|s| s.to_string()).collect::<Vec<_>>();
        let link = "mini://open?app=dev.mini.canvas&view=main";
        assert_eq!(link_argument(args(&["mini", link])).as_deref(), Some(link));
        assert_eq!(link_argument(args(&["mini", link, "--background"])).as_deref(), Some(link));
        assert_eq!(link_argument(args(&["mini"])), None);
        assert_eq!(link_argument(args(&["mini", "--background"])), None);
        assert_eq!(link_argument(args(&["mini", "open", link])), None, "the `open` command is not a clicked link");
        assert_eq!(link_argument(args(&["mini", "--profile", link])), None, "an option's value is not a link");
        assert_eq!(link_argument(args(&[link])), None, "the program's own name is not an argument");
    }

    #[test]
    fn a_running_mini_is_given_the_link_and_a_refused_link_still_shows_it() {
        let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let port = listener.local_addr().unwrap().port();
        let server = std::thread::spawn(move || {
            let mut seen = Vec::new();
            for answer in ["HTTP/1.1 400 Bad Request\r\nContent-Length: 0\r\nConnection: close\r\n\r\n", "HTTP/1.1 200 OK\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"] {
                let (mut s, _) = listener.accept().unwrap();
                let mut buf = [0u8; 1024];
                let n = s.read(&mut buf).unwrap();
                s.write_all(answer.as_bytes()).unwrap();
                seen.push(String::from_utf8_lossy(&buf[..n]).into_owned());
            }
            seen
        });
        let dir = profile_with(port, "link");
        assert!(ask_running_to_open_link(&dir, "mini://open?app=dev.mini.canvas&view=main"));
        let seen = server.join().unwrap();
        assert!(seen[0].starts_with("POST /api/v1/links/open "), "{}", seen[0]);
        assert!(seen[0].ends_with(r#"{"url":"mini://open?app=dev.mini.canvas&view=main"}"#), "{}", seen[0]);
        assert!(seen[1].starts_with("POST /api/v1/background/open "), "{}", seen[1]);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_link_to_a_place_in_mini_opens_it_in_the_running_one() {
        let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let port = listener.local_addr().unwrap().port();
        let server = std::thread::spawn(move || {
            let mut seen = Vec::new();
            for _ in 0..2 {
                let (mut s, _) = listener.accept().unwrap();
                let mut buf = [0u8; 1024];
                let n = s.read(&mut buf).unwrap();
                s.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").unwrap();
                seen.push(String::from_utf8_lossy(&buf[..n]).into_owned());
            }
            seen
        });
        let dir = profile_with(port, "place");
        assert!(ask_running_to_open_link(&dir, "mini://settings/about"));
        let seen = server.join().unwrap();
        assert!(seen[0].starts_with("POST /api/v1/views/open "), "{}", seen[0]);
        assert!(seen[0].contains(r#""viewId":"settings""#) && seen[0].contains(r#""section":"about""#), "{}", seen[0]);
        assert!(seen[1].starts_with("POST /api/v1/background/open "), "{}", seen[1]);
        let _ = std::fs::remove_dir_all(&dir);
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
