//! Takes a saved secret out of everything an app gets back (`net.fetch` `attach`): the body, the headers, the addresses
//! and every error. A server that echoes a request echoes the secret in it, as it was sent or written another way, so the
//! usual ways of writing one are all looked for: as it is, percent-encoded, in base64, and escaped for JSON or HTML.
//!
//! It is a safety net under the person's yes to that server, not a proof: a server that wants to hand the secret on can
//! always write it in a way nobody looks for.
use base64::engine::general_purpose as b64;
use base64::Engine;

pub(crate) const HIDDEN: &str = "••••••";

/// Percent-encode everything outside letters, digits and `keep`.
pub(crate) fn percent(s: &str, keep: &[u8], upper: bool) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || keep.contains(&b) {
            out.push(b as char);
        } else if upper {
            out.push_str(&format!("%{b:02X}"));
        } else {
            out.push_str(&format!("%{b:02x}"));
        }
    }
    out
}

/// The characters RFC 3986 never needs encoded.
pub(crate) const UNRESERVED: &[u8] = b"-._~";

#[derive(Default)]
pub(crate) struct Veil {
    /// Longest first, so a form that holds another is taken whole.
    forms: Vec<Vec<u8>>,
}

impl Veil {
    /// Everything to look for: each of `secrets` as it is and as base64, and each of those in the ways text is escaped.
    pub(crate) fn over(secrets: &[&str]) -> Veil {
        let mut plain: Vec<String> = Vec::new();
        for s in secrets {
            for s in [*s, s.trim()] {
                plain.push(s.to_string());
                for engine in [&b64::STANDARD, &b64::STANDARD_NO_PAD, &b64::URL_SAFE, &b64::URL_SAFE_NO_PAD] {
                    plain.push(engine.encode(s));
                }
            }
        }
        let mut forms: Vec<Vec<u8>> = Vec::new();
        for p in &plain {
            let mut add = |s: String| forms.push(s.into_bytes());
            for upper in [true, false] {
                add(percent(p, UNRESERVED, upper));
                // What JavaScript's encodeURIComponent and encodeURI leave alone, and the form encoding (`+` for a space).
                add(percent(p, b"-._~!'()*", upper));
                add(percent(p, b"-._~!'()*;,/?:@&=+$#", upper));
                add(percent(p, b"-._* ", upper).replace(' ', "+"));
            }
            let json = serde_json::to_string(p).unwrap_or_default();
            let json = json.trim_start_matches('"').strip_suffix('"').unwrap_or(&json).to_string();
            add(json.replace('/', "\\/"));
            add(ascii_json(&json));
            add(ascii_json(&json).replace('/', "\\/"));
            add(json);
            let html = p.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;");
            add(html.replace('"', "&quot;").replace('\'', "&#39;"));
            add(html.replace('"', "&#34;").replace('\'', "&#39;"));
            add(html.replace('"', "&quot;").replace('\'', "&#x27;"));
            add(html);
            add(p.clone());
        }
        forms.retain(|f| !f.is_empty());
        forms.sort_by(|a, b| b.len().cmp(&a.len()).then_with(|| a.cmp(b)));
        forms.dedup();
        Veil { forms }
    }

    fn at(&self, bytes: &[u8]) -> Option<usize> {
        self.forms.iter().find(|f| bytes.starts_with(f)).map(Vec::len)
    }

    /// Which bytes a form can start with, so a large body is read once.
    fn starts(&self) -> [bool; 256] {
        let mut t = [false; 256];
        for f in &self.forms {
            t[f[0] as usize] = true;
        }
        t
    }

    pub(crate) fn found_in(&self, text: &str) -> bool {
        let (bytes, starts) = (text.as_bytes(), self.starts());
        (0..bytes.len()).any(|i| starts[bytes[i] as usize] && self.at(&bytes[i..]).is_some())
    }

    pub(crate) fn bytes(&self, input: Vec<u8>) -> Vec<u8> {
        if self.forms.is_empty() {
            return input;
        }
        let starts = self.starts();
        let mut out: Vec<u8> = Vec::with_capacity(input.len());
        let mut i = 0;
        while i < input.len() {
            match starts[input[i] as usize].then(|| self.at(&input[i..])).flatten() {
                Some(n) => {
                    out.extend_from_slice(HIDDEN.as_bytes());
                    i += n;
                }
                None => {
                    out.push(input[i]);
                    i += 1;
                }
            }
        }
        out
    }

    pub(crate) fn text(&self, s: &str) -> String {
        if self.forms.is_empty() {
            return s.to_string();
        }
        String::from_utf8_lossy(&self.bytes(s.as_bytes().to_vec())).into_owned()
    }

    /// A header's name: they arrive in lower case, so the secret in one does too.
    pub(crate) fn header_name(&self, name: &str) -> String {
        let hit = self.forms.iter().any(|f| std::str::from_utf8(f).is_ok_and(|f| name.contains(&f.to_ascii_lowercase())));
        if hit { HIDDEN.to_string() } else { name.to_string() }
    }
}

impl Drop for Veil {
    fn drop(&mut self) {
        for f in &mut self.forms {
            zeroize::Zeroize::zeroize(f);
        }
    }
}

/// JSON text with everything outside ASCII written as `\uXXXX`, as Python's and PHP's encoders do.
fn ascii_json(json: &str) -> String {
    let mut out = String::with_capacity(json.len());
    for c in json.chars() {
        if c.is_ascii() {
            out.push(c);
        } else {
            let mut units = [0u16; 2];
            for u in c.encode_utf16(&mut units) {
                out.push_str(&format!("\\u{u:04x}"));
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_usual_way_of_writing_a_secret_is_hidden() {
        let secret = "p&ss/\"w ö<rd>'+=";
        let v = Veil::over(&[secret, &format!("ada:{secret}")]);
        let std = b64::STANDARD.encode(secret);
        for form in [
            secret.to_string(),
            percent(secret, UNRESERVED, true),
            percent(secret, UNRESERVED, false),
            percent(secret, b"-._* ", true).replace(' ', "+"),
            serde_json::to_string(secret).unwrap().trim_matches('"').to_string(),
            "p&ss/\\\"w \\u00f6<rd>'+=".to_string(),
            "p&amp;ss/&quot;w ö&lt;rd&gt;&#39;+=".to_string(),
            std.trim_end_matches('=').to_string(),
            percent(&b64::STANDARD.encode(format!("ada:{secret}")), UNRESERVED, true),
        ] {
            let out = v.text(&format!("a {form} b"));
            assert!(out.starts_with(&format!("a {HIDDEN}")) && out.ends_with(" b") && !out.contains(&form), "{form}: {out}");
            assert!(v.found_in(&form));
        }
        assert_eq!(v.text("nothing here"), "nothing here");
        assert_eq!(Veil::default().bytes(vec![0, 255]), vec![0, 255]);
        assert_eq!(Veil::over(&[""]).text("empty"), "empty", "an empty secret hides nothing");
        assert_eq!(Veil::over(&["AbC"]).header_name("x-abc-1"), HIDDEN);
    }

    #[test]
    fn a_form_inside_another_is_taken_whole() {
        let v = Veil::over(&["key", "user:key"]);
        assert_eq!(v.text("user:key,key"), format!("{HIDDEN},{HIDDEN}"));
        assert_eq!(v.bytes(vec![0, b'k', b'e', b'y', 255]), [&[0u8][..], HIDDEN.as_bytes(), &[255]].concat());
    }
}
