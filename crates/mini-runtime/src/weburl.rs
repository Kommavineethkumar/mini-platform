//! `URL` for workers (`prelude.js`): the WHATWG reading and writing of an address, as a page has it, from the `url` crate.

use url::{quirks, Url};

/// href, origin, protocol, username, password, host, hostname, port, pathname, search, hash: the order `PARTS` has in the prelude.
fn parts(u: &Url) -> Vec<String> {
    vec![
        quirks::href(u).into(),
        quirks::origin(u),
        quirks::protocol(u).into(),
        quirks::username(u).into(),
        quirks::password(u).into(),
        quirks::host(u).into(),
        quirks::hostname(u).into(),
        quirks::port(u).into(),
        quirks::pathname(u).into(),
        quirks::search(u).into(),
        quirks::hash(u).into(),
    ]
}

pub fn parse(text: &str, base: Option<&str>) -> Option<Vec<String>> {
    let base = match base {
        Some(b) => Some(Url::parse(b).ok()?),
        None => None,
    };
    Url::options().base_url(base.as_ref()).parse(text).ok().map(|u| parts(&u))
}

/// The address with one part changed, or None when that part cannot be set to this.
pub fn set(href: &str, part: &str, value: &str) -> Option<Vec<String>> {
    let mut u = Url::parse(href).ok()?;
    match part {
        "href" => quirks::set_href(&mut u, value).ok()?,
        "protocol" => quirks::set_protocol(&mut u, value).ok()?,
        "username" => quirks::set_username(&mut u, value).ok()?,
        "password" => quirks::set_password(&mut u, value).ok()?,
        "host" => quirks::set_host(&mut u, value).ok()?,
        "hostname" => quirks::set_hostname(&mut u, value).ok()?,
        "port" => quirks::set_port(&mut u, value).ok()?,
        "pathname" => quirks::set_pathname(&mut u, value),
        "search" => quirks::set_search(&mut u, value),
        "hash" => quirks::set_hash(&mut u, value),
        _ => return None,
    }
    Some(parts(&u))
}
