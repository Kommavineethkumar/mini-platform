//! The way out of a page nobody is looking at (`host.webview create {stayOut: {ownNetwork: true}}`): every connection the page
//! makes, for itself or for what it loads, goes through a small SOCKS5 server that lives as long as the page, on this computer
//! alone. It looks the name up, leaves out private addresses and connects to the very address it looked at, so a public name that
//! leads to the person's own network reaches nothing, and cannot change its mind between the look and the visit. It sees where a
//! page connects to, never what is said there: https stays between the page and the site.
//!
//! It takes the place of the engine's own way out, so it is not used where that way is a proxy ([`leads_out_directly`]): the proxy
//! then looks names up, and a page has to go on working there. Such a page is held by what its addresses say, as before.

use super::stay_out::{Refused, StayOut};
use futures_util::future::BoxFuture;
use std::io;
use std::net::{IpAddr, SocketAddr};
use std::sync::Arc;
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::task::{JoinHandle, JoinSet};
use tokio::time::timeout;

/// A page opens far fewer at once; past this it waits.
const MAX_CONNECTIONS: usize = 256;
const HELLO: Duration = Duration::from_secs(10);
const CONNECT: Duration = Duration::from_secs(10);
/// Addresses of one name that are tried.
const TRIED: usize = 6;

type Lookup = Arc<dyn Fn(String, u16) -> BoxFuture<'static, io::Result<Vec<SocketAddr>>> + Send + Sync>;
/// Told of a host the page was kept from.
pub type OnRefused = Arc<dyn Fn(&str, Refused) + Send + Sync>;

/// Closes with the page: dropping it ends the server and every connection through it.
pub struct GuardedWay {
    port: u16,
    task: JoinHandle<()>,
}

impl Drop for GuardedWay {
    fn drop(&mut self) {
        self.task.abort();
    }
}

struct Way {
    rule: StayOut,
    lookup: Lookup,
    never: fn(&IpAddr) -> bool,
    on_refused: OnRefused,
}

impl GuardedWay {
    pub async fn open(rule: StayOut, on_refused: OnRefused) -> io::Result<GuardedWay> {
        let lookup: Lookup = Arc::new(|host, port| Box::pin(async move { Ok(tokio::net::lookup_host((host.as_str(), port)).await?.collect()) }));
        Self::with(Way { rule, lookup, never: mini_caps::net::is_private_ip, on_refused }).await
    }

    async fn with(way: Way) -> io::Result<GuardedWay> {
        let listener = TcpListener::bind(("127.0.0.1", 0)).await?;
        let port = listener.local_addr()?.port();
        let way = Arc::new(way);
        let task = tokio::spawn(async move {
            // Owned here, so that they end with the server.
            let mut open = JoinSet::new();
            loop {
                while open.try_join_next().is_some() {}
                if open.len() >= MAX_CONNECTIONS {
                    open.join_next().await;
                }
                match listener.accept().await {
                    Ok((s, _)) => {
                        let way = way.clone();
                        open.spawn(async move {
                            let _ = way.serve(s).await;
                        });
                    }
                    // Out of file handles, most likely: give it a moment.
                    Err(_) => tokio::time::sleep(Duration::from_millis(50)).await,
                }
            }
        });
        Ok(GuardedWay { port, task })
    }

    pub fn port(&self) -> u16 {
        self.port
    }
}

/// The answers of RFC 1928 that are given here.
const DONE: u8 = 0;
const FAILED: u8 = 1;
const NOT_ALLOWED: u8 = 2;
const UNREACHABLE: u8 = 4;
const REFUSED: u8 = 5;
const NOT_THIS_COMMAND: u8 = 7;

async fn say(s: &mut TcpStream, code: u8) -> io::Result<()> {
    s.write_all(&[5, code, 0, 1, 0, 0, 0, 0, 0, 0]).await
}

/// Where the page wants to go: a name as it wrote it, or an address.
async fn asked(s: &mut TcpStream) -> io::Result<Option<(String, u16)>> {
    let bad = || io::Error::from(io::ErrorKind::InvalidData);
    let mut two = [0u8; 2];
    s.read_exact(&mut two).await?;
    if two[0] != 5 {
        return Err(bad());
    }
    let mut ways = vec![0u8; two[1] as usize];
    s.read_exact(&mut ways).await?;
    if !ways.contains(&0) {
        s.write_all(&[5, 0xff]).await?;
        return Err(bad());
    }
    s.write_all(&[5, 0]).await?;
    let mut head = [0u8; 4];
    s.read_exact(&mut head).await?;
    let host = match head[3] {
        1 => {
            let mut a = [0u8; 4];
            s.read_exact(&mut a).await?;
            IpAddr::from(a).to_string()
        }
        4 => {
            let mut a = [0u8; 16];
            s.read_exact(&mut a).await?;
            IpAddr::from(a).to_string()
        }
        3 => {
            let mut name = vec![0u8; s.read_u8().await? as usize];
            s.read_exact(&mut name).await?;
            String::from_utf8(name).map_err(|_| bad())?
        }
        _ => return Err(bad()),
    };
    let port = s.read_u16().await?;
    if head[1] != 1 {
        say(s, NOT_THIS_COMMAND).await?;
        return Ok(None);
    }
    Ok(Some((host, port)))
}

impl Way {
    async fn serve(&self, mut s: TcpStream) -> io::Result<()> {
        let _ = s.set_nodelay(true);
        let Some((host, port)) = timeout(HELLO, asked(&mut s)).await.map_err(|_| io::Error::from(io::ErrorKind::TimedOut))?? else { return Ok(()) };
        match self.reach(&host, port).await {
            Ok(mut out) => {
                let _ = out.set_nodelay(true);
                say(&mut s, DONE).await?;
                tokio::io::copy_bidirectional(&mut s, &mut out).await.map(|_| ())
            }
            Err(code) => say(&mut s, code).await,
        }
    }

    async fn reach(&self, host: &str, port: u16) -> Result<TcpStream, u8> {
        let no = |why| {
            (self.on_refused)(host, why);
            NOT_ALLOWED
        };
        if let Some(why) = self.rule.refuses_host(host) {
            return Err(no(why));
        }
        let found = match timeout(CONNECT, (self.lookup)(host.trim_end_matches('.').to_string(), port)).await {
            Ok(Ok(found)) if !found.is_empty() => found,
            _ => return Err(UNREACHABLE),
        };
        let may: Vec<SocketAddr> = found.into_iter().filter(|a| !(self.never)(&a.ip())).take(TRIED).collect();
        if may.is_empty() {
            return Err(no(Refused::OwnNetwork));
        }
        let mut last = FAILED;
        for at in may {
            match timeout(CONNECT, TcpStream::connect(at)).await {
                Ok(Ok(out)) => return Ok(out),
                Ok(Err(e)) => last = if e.kind() == io::ErrorKind::ConnectionRefused { REFUSED } else { UNREACHABLE },
                Err(_) => last = UNREACHABLE,
            }
        }
        Err(last)
    }
}

/// A proxy named in the environment, which Mini's own requests take.
pub fn proxy_in_env() -> bool {
    ["ALL_PROXY", "HTTPS_PROXY", "HTTP_PROXY"].iter().any(|name| [name.to_string(), name.to_lowercase()].iter().any(|n| std::env::var_os(n).is_some_and(|v| !v.is_empty())))
}

/// Whether a Chromium pack goes to the web without a proxy, as far as anyone can tell. When nobody can, the answer is no.
///
/// Linux: the pack is started without the desktop's settings and the environment's (`PASS_ENV`), so it takes none. macOS: what
/// the system says. Windows looks for a proxy by itself unless told not to, and only the network knows the answer.
pub async fn leads_out_directly() -> bool {
    if proxy_in_env() {
        return false;
    }
    #[cfg(target_os = "macos")]
    {
        let asked = tokio::process::Command::new("/usr/sbin/scutil").arg("--proxy").kill_on_drop(true).output();
        return matches!(timeout(Duration::from_secs(3), asked).await, Ok(Ok(out)) if out.status.success() && no_proxy_in_scutil(&String::from_utf8_lossy(&out.stdout)));
    }
    #[cfg(not(target_os = "macos"))]
    cfg!(target_os = "linux")
}

/// `scutil --proxy`: a dictionary whose `…Enable : 1` lines say what is on.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn no_proxy_in_scutil(said: &str) -> bool {
    said.contains("<dictionary>") && !said.lines().filter_map(|l| l.split_once(':')).any(|(k, v)| k.trim().ends_with("Enable") && v.trim() != "0")
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::sync::Mutex;

    type Told = Arc<Mutex<Vec<(String, Refused)>>>;

    /// 127.0.0.1 plays the public web here, 127.0.0.2 and everything else the person's own network.
    async fn way(names: &'static [(&'static str, &'static [&'static str])], rule: serde_json::Value) -> (GuardedWay, Told) {
        let told: Told = Arc::default();
        let tell = told.clone();
        let lookup: Lookup = Arc::new(move |host, port| {
            Box::pin(async move {
                let found = names.iter().find(|(n, _)| *n == host).map(|(_, a)| a.to_vec()).or_else(|| host.parse::<IpAddr>().is_ok().then(|| vec![Box::leak(host.clone().into_boxed_str()) as &str]));
                found.map(|a| a.iter().map(|ip| SocketAddr::new(ip.parse().unwrap(), port)).collect()).ok_or_else(|| io::ErrorKind::NotFound.into())
            })
        });
        let rule = StayOut::parse(&json!({ "stayOut": rule })).unwrap().unwrap();
        let w = GuardedWay::with(Way { rule, lookup, never: |ip| ip.to_string() != "127.0.0.1", on_refused: Arc::new(move |h, why| tell.lock().unwrap().push((h.to_string(), why))) }).await.unwrap();
        (w, told)
    }

    /// Ask for `host:port` as an engine does: by name. The answer's code, and the connection when there is one.
    async fn ask(w: &GuardedWay, host: &str, port: u16) -> (u8, TcpStream) {
        let mut s = TcpStream::connect(("127.0.0.1", w.port())).await.unwrap();
        s.write_all(&[5, 1, 0]).await.unwrap();
        let mut two = [0u8; 2];
        s.read_exact(&mut two).await.unwrap();
        assert_eq!(two, [5, 0]);
        let mut m = vec![5, 1, 0, 3, host.len() as u8];
        m.extend(host.as_bytes());
        m.extend(port.to_be_bytes());
        s.write_all(&m).await.unwrap();
        let mut a = [0u8; 10];
        s.read_exact(&mut a).await.unwrap();
        (a[1], s)
    }

    /// A server that says hello and counts who came.
    async fn server(ip: &str) -> (u16, Arc<Mutex<u32>>) {
        let l = TcpListener::bind((ip, 0)).await.unwrap();
        let (port, came) = (l.local_addr().unwrap().port(), Arc::new(Mutex::new(0)));
        let n = came.clone();
        tokio::spawn(async move {
            while let Ok((mut s, _)) = l.accept().await {
                *n.lock().unwrap() += 1;
                let _ = s.write_all(b"hello").await;
            }
        });
        (port, came)
    }

    #[tokio::test]
    async fn a_public_name_is_reached_and_what_is_said_goes_both_ways() {
        let (port, came) = server("127.0.0.1").await;
        let (w, told) = way(&[("shop.example", &["127.0.0.1"])], json!({ "ownNetwork": true })).await;
        let (code, mut s) = ask(&w, "shop.example", port).await;
        assert_eq!(code, DONE);
        let mut said = String::new();
        s.read_to_string(&mut said).await.unwrap();
        assert_eq!((said.as_str(), *came.lock().unwrap(), told.lock().unwrap().len()), ("hello", 1, 0));
    }

    #[tokio::test]
    async fn a_name_that_leads_to_the_own_network_reaches_nothing_there() {
        let (port, came) = server("127.0.0.2").await;
        let (w, told) = way(&[("sneaky.example", &["127.0.0.2"]), ("both.example", &["127.0.0.2", "127.0.0.1"])], json!({ "ownNetwork": true })).await;
        assert_eq!(ask(&w, "sneaky.example", port).await.0, NOT_ALLOWED);
        // One of its addresses is public: only that one is tried, and nobody is there.
        assert_eq!(ask(&w, "both.example", port).await.0, REFUSED);
        for host in ["localhost", "router", "192.168.1.1", "127.0.0.2"] {
            assert_eq!(ask(&w, host, port).await.0, NOT_ALLOWED, "{host}");
        }
        assert_eq!(*came.lock().unwrap(), 0);
        assert_eq!(told.lock().unwrap()[0], ("sneaky.example".to_string(), Refused::OwnNetwork));
    }

    #[tokio::test]
    async fn a_blocked_site_is_refused_for_what_a_page_loads_too_and_an_unknown_name_is_nobodys_fault() {
        let (port, came) = server("127.0.0.1").await;
        let (w, told) = way(&[("cdn.blocked.example", &["127.0.0.1"]), ("cdn.example", &["127.0.0.1"])], json!({ "ownNetwork": true, "sites": ["blocked.example"], "only": ["shop.example"], "httpsOnly": true })).await;
        assert_eq!(ask(&w, "cdn.blocked.example", port).await.0, NOT_ALLOWED);
        assert_eq!(ask(&w, "nobody.example", port).await.0, UNREACHABLE);
        assert_eq!(*told.lock().unwrap(), [("cdn.blocked.example".to_string(), Refused::Site)]);
        // `only` and `httpsOnly` are about the pages it goes to: a shop's pictures come from elsewhere.
        assert_eq!(ask(&w, "cdn.example", port).await.0, DONE);
        assert_eq!(*came.lock().unwrap(), 1);
    }

    #[tokio::test]
    async fn it_ends_with_the_page_and_takes_its_connections_along() {
        let (port, _) = server("127.0.0.1").await;
        let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let silent = l.local_addr().unwrap().port();
        let (w, _) = way(&[("shop.example", &["127.0.0.1"])], json!({ "ownNetwork": true })).await;
        let (_, mut s) = ask(&w, "shop.example", silent).await;
        let at = w.port();
        drop(w);
        let ended = timeout(Duration::from_secs(5), s.read(&mut [0u8; 1])).await.expect("the connection ended");
        assert!(matches!(ended, Ok(0) | Err(_)));
        assert!(TcpStream::connect(("127.0.0.1", at)).await.is_err());
        let _ = port;
    }

    #[test]
    fn what_a_mac_says_of_its_proxies() {
        assert!(no_proxy_in_scutil("<dictionary> {\n  ExceptionsList : <array> {\n    0 : *.local\n  }\n  FTPPassive : 1\n  HTTPEnable : 0\n  ProxyAutoConfigEnable : 0\n}\n"));
        assert!(no_proxy_in_scutil("<dictionary> {\n}\n"));
        for on in ["HTTPEnable", "HTTPSEnable", "SOCKSEnable", "ProxyAutoConfigEnable", "ProxyAutoDiscoveryEnable"] {
            assert!(!no_proxy_in_scutil(&format!("<dictionary> {{\n  FTPPassive : 1\n  {on} : 1\n}}\n")), "{on}");
        }
        assert!(!no_proxy_in_scutil("scutil: no"));
    }
}
