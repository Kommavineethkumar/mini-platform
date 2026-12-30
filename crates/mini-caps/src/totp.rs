//! RFC 6238 one-time passwords. Secrets are never included in errors.
use mini_contract::{MiniError, MiniResult};
use serde::Serialize;
use sha2::{Digest, Sha256, Sha512};
use zeroize::Zeroizing;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TotpCode {
    pub code: String,
    pub digits: u32,
    pub period: u64,
    pub seconds_remaining: u64,
}

#[derive(Clone, Copy)]
enum Algorithm {
    Sha1,
    Sha256,
    Sha512,
}

fn decode_base32(input: &str) -> MiniResult<Zeroizing<Vec<u8>>> {
    let mut out = Zeroizing::new(Vec::new());
    let (mut bits, mut acc) = (0u32, 0u32);
    for c in input.bytes() {
        let v = match c.to_ascii_uppercase() {
            b'A'..=b'Z' => c.to_ascii_uppercase() - b'A',
            b'2'..=b'7' => c - b'2' + 26,
            b' ' | b'-' | b'=' => continue,
            _ => return Err(MiniError::invalid("invalid TOTP secret")),
        };
        acc = (acc << 5) | u32::from(v);
        bits += 5;
        if bits >= 8 {
            bits -= 8;
            out.push((acc >> bits) as u8);
            acc &= (1 << bits) - 1;
        }
    }
    // What is left over in the last letter fills no byte. Services draw their keys letter by letter, so it need not be zero.
    if out.is_empty() || bits >= 5 {
        return Err(MiniError::invalid("invalid TOTP secret"));
    }
    Ok(out)
}

fn percent_decode(s: &str) -> MiniResult<String> {
    let mut bytes = Vec::new();
    let mut it = s.bytes();
    while let Some(c) = it.next() {
        if c == b'%' {
            let a = it.next().and_then(|c| (c as char).to_digit(16));
            let b = it.next().and_then(|c| (c as char).to_digit(16));
            bytes.push(
                (a.zip(b)
                    .map(|(a, b)| a * 16 + b)
                    .ok_or_else(|| MiniError::invalid("invalid TOTP URI"))?) as u8,
            );
        } else {
            bytes.push(if c == b'+' { b' ' } else { c });
        }
    }
    String::from_utf8(bytes).map_err(|_| MiniError::invalid("invalid TOTP URI"))
}

/// Generate a code for a Base32 secret or an otpauth TOTP URI at a Unix timestamp.
pub fn generate(secret: &str, timestamp: u64) -> MiniResult<TotpCode> {
    let (mut digits, mut period, mut algorithm) = (6u32, 30u64, Algorithm::Sha1);
    let mut uri_secret = Zeroizing::new(String::new());
    let raw = if secret.to_ascii_lowercase().starts_with("otpauth://") {
        let rest = secret.get(10..).unwrap_or("");
        let (path, query) = rest
            .split_once('?')
            .ok_or_else(|| MiniError::invalid("invalid TOTP URI"))?;
        if !path.to_ascii_lowercase().starts_with("totp/") {
            return Err(MiniError::invalid("invalid TOTP URI"));
        }
        let mut seen = std::collections::HashSet::new();
        for pair in query.split('&') {
            let (key, value) = pair.split_once('=').unwrap_or((pair, ""));
            let key = percent_decode(key)?.to_ascii_lowercase();
            if matches!(key.as_str(), "secret" | "digits" | "period" | "algorithm")
                && !seen.insert(key.clone())
            {
                return Err(MiniError::invalid("duplicate TOTP parameter"));
            }
            let value = Zeroizing::new(percent_decode(value)?);
            match key.as_str() {
                "secret" => *uri_secret = value.to_string(),
                "digits" => {
                    digits = value
                        .parse()
                        .map_err(|_| MiniError::invalid("invalid TOTP digits"))?
                }
                "period" => {
                    period = value
                        .parse()
                        .map_err(|_| MiniError::invalid("invalid TOTP period"))?
                }
                "algorithm" => {
                    algorithm = match value.to_ascii_uppercase().as_str() {
                        "SHA1" => Algorithm::Sha1,
                        "SHA256" => Algorithm::Sha256,
                        "SHA512" => Algorithm::Sha512,
                        _ => return Err(MiniError::invalid("invalid TOTP algorithm")),
                    }
                }
                _ => {}
            }
        }
        uri_secret.as_str()
    } else {
        secret
    };
    if !matches!(digits, 6 | 8) || period == 0 {
        return Err(MiniError::invalid("invalid TOTP digits or period"));
    }
    let key = decode_base32(raw)?;
    let mac = hmac(algorithm, &key, &(timestamp / period).to_be_bytes());
    let offset = (mac[mac.len() - 1] & 15) as usize;
    let n = u32::from_be_bytes(
        mac[offset..offset + 4]
            .try_into()
            .expect("HMAC is long enough"),
    ) & 0x7fff_ffff;
    Ok(TotpCode {
        code: format!("{:0width$}", n % 10u32.pow(digits), width = digits as usize),
        digits,
        period,
        seconds_remaining: period - timestamp % period,
    })
}

fn digest(algorithm: Algorithm, data: &[u8]) -> Vec<u8> {
    match algorithm {
        Algorithm::Sha1 => sha1(data).to_vec(),
        Algorithm::Sha256 => Sha256::digest(data).to_vec(),
        Algorithm::Sha512 => Sha512::digest(data).to_vec(),
    }
}
fn hmac(algorithm: Algorithm, key: &[u8], message: &[u8]) -> Zeroizing<Vec<u8>> {
    let block = if matches!(algorithm, Algorithm::Sha512) {
        128
    } else {
        64
    };
    let mut k = Zeroizing::new(if key.len() > block {
        digest(algorithm, key)
    } else {
        key.to_vec()
    });
    k.resize(block, 0);
    let mut inner = Zeroizing::new(k.iter().map(|x| x ^ 0x36).collect::<Vec<_>>());
    inner.extend_from_slice(message);
    let inner_hash = Zeroizing::new(digest(algorithm, &inner));
    let mut outer = Zeroizing::new(k.iter().map(|x| x ^ 0x5c).collect::<Vec<_>>());
    outer.extend_from_slice(&inner_hash);
    Zeroizing::new(digest(algorithm, &outer))
}

// RFC 3174 SHA-1, used only for interoperability with existing TOTP secrets.
fn sha1(data: &[u8]) -> [u8; 20] {
    let mut msg = Zeroizing::new(data.to_vec());
    let bit_len = (msg.len() as u64).wrapping_mul(8);
    msg.push(0x80);
    while msg.len() % 64 != 56 {
        msg.push(0);
    }
    msg.extend_from_slice(&bit_len.to_be_bytes());
    let mut h = [
        0x67452301u32,
        0xefcdab89,
        0x98badcfe,
        0x10325476,
        0xc3d2e1f0,
    ];
    for chunk in msg.as_chunks::<64>().0 {
        let mut w = [0u32; 80];
        for (i, word) in chunk.as_chunks::<4>().0.iter().enumerate() {
            w[i] = u32::from_be_bytes(*word);
        }
        for i in 16..80 {
            w[i] = (w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16]).rotate_left(1);
        }
        let [mut a, mut b, mut c, mut d, mut e] = h;
        for (i, word) in w.iter().enumerate() {
            let (f, k) = match i {
                0..=19 => ((b & c) | (!b & d), 0x5a827999),
                20..=39 => (b ^ c ^ d, 0x6ed9eba1),
                40..=59 => ((b & c) | (b & d) | (c & d), 0x8f1bbcdc),
                _ => (b ^ c ^ d, 0xca62c1d6),
            };
            let t = a
                .rotate_left(5)
                .wrapping_add(f)
                .wrapping_add(e)
                .wrapping_add(k)
                .wrapping_add(*word);
            e = d;
            d = c;
            c = b.rotate_left(30);
            b = a;
            a = t;
        }
        for (x, y) in h.iter_mut().zip([a, b, c, d, e]) {
            *x = x.wrapping_add(y);
        }
        use zeroize::Zeroize;
        w.zeroize();
    }
    let mut out = [0u8; 20];
    for (chunk, word) in out.as_chunks_mut::<4>().0.iter_mut().zip(h) {
        chunk.copy_from_slice(&word.to_be_bytes());
    }
    out
}
