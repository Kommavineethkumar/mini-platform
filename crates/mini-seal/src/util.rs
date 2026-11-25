//! Small helpers: OS randomness, base64, atomic private file writes, time.

use crate::error::{Result, SealError};
use base64::Engine;
use std::io::Write;
use std::path::Path;
use zeroize::Zeroizing;

/// `N` random bytes from the operating system. Fails (never falls back) if the OS generator does.
pub(crate) fn random<const N: usize>() -> Result<Zeroizing<[u8; N]>> {
    use rand::{rngs::OsRng, TryRngCore};
    let mut b = Zeroizing::new([0u8; N]);
    OsRng
        .try_fill_bytes(&mut b[..])
        .map_err(|_| SealError::Crypto("the system random number generator failed"))?;
    Ok(b)
}

pub(crate) fn b64(b: &[u8]) -> String {
    base64::engine::general_purpose::STANDARD.encode(b)
}

pub(crate) fn b64_append(b: &[u8], out: &mut String) {
    base64::engine::general_purpose::STANDARD.encode_string(b, out);
}

pub(crate) fn unb64(s: &str) -> Option<Vec<u8>> {
    base64::engine::general_purpose::STANDARD.decode(s).ok()
}

pub(crate) fn hex(b: &[u8]) -> String {
    const H: &[u8; 16] = b"0123456789abcdef";
    let mut s = String::with_capacity(b.len() * 2);
    for x in b {
        s.push(H[(x >> 4) as usize] as char);
        s.push(H[(x & 15) as usize] as char);
    }
    s
}

pub(crate) fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// Write `data` to `path` through a private (0600) temporary file in the same directory, fsync, then
/// either replace the target (`replace`) or fail with `AlreadyExists` if it is there (hard link, which
/// cannot clobber; an exclusive in-place create where hard links do not exist). The parent directory is created 0700 on Unix.
pub(crate) fn write_private(path: &Path, data: &[u8], replace: bool) -> std::io::Result<()> {
    let dir = path
        .parent()
        .filter(|d| !d.as_os_str().is_empty())
        .unwrap_or(Path::new("."));
    if !dir.exists() {
        std::fs::create_dir_all(dir)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = std::fs::set_permissions(dir, std::fs::Permissions::from_mode(0o700));
        }
    }
    let mut nonce = [0u8; 6];
    use rand::{rngs::OsRng, TryRngCore};
    let _ = OsRng.try_fill_bytes(&mut nonce);
    let tmp = dir.join(format!(
        ".{}.{}.tmp",
        path.file_name().and_then(|n| n.to_str()).unwrap_or("file"),
        hex(&nonce)
    ));
    let res = (|| {
        let mut opts = std::fs::OpenOptions::new();
        opts.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            opts.mode(0o600);
        }
        let mut f = opts.open(&tmp)?;
        f.write_all(data)?;
        f.sync_all()?;
        drop(f);
        if replace {
            std::fs::rename(&tmp, path)?;
        } else {
            match std::fs::hard_link(&tmp, path) {
                Ok(()) => std::fs::remove_file(&tmp)?,
                Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => return Err(e),
                Err(_) => {
                    // A file system without hard links (FAT, some network shares): create the target
                    // exclusively and write it in place. Still never clobbers; not atomic.
                    let mut o = std::fs::OpenOptions::new();
                    o.write(true).create_new(true);
                    #[cfg(unix)]
                    {
                        use std::os::unix::fs::OpenOptionsExt;
                        o.mode(0o600);
                    }
                    let mut f = o.open(path)?;
                    f.write_all(data)?;
                    f.sync_all()?;
                    std::fs::remove_file(&tmp)?;
                }
            }
        }
        #[cfg(unix)]
        if let Ok(d) = std::fs::File::open(dir) {
            let _ = d.sync_all();
        }
        Ok(())
    })();
    if res.is_err() {
        let _ = std::fs::remove_file(&tmp);
    }
    res
}

/// `YYYY-MM-DD` (UTC) from unix milliseconds. Civil-from-days after Howard Hinnant's algorithm.
pub(crate) fn utc_date(ms: u64) -> String {
    let z = (ms / 86_400_000) as i64 + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = if m <= 2 { y + 1 } else { y };
    format!("{y:04}-{m:02}-{d:02}")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dates() {
        assert_eq!(utc_date(0), "1970-01-01");
        assert_eq!(utc_date(951_782_400_000), "2000-02-29");
        assert_eq!(utc_date(1_762_560_000_000), "2025-11-08");
    }

    #[test]
    fn write_private_no_clobber_and_replace() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("sub").join("f");
        write_private(&p, b"one", false).unwrap();
        assert_eq!(
            write_private(&p, b"two", false).unwrap_err().kind(),
            std::io::ErrorKind::AlreadyExists
        );
        assert_eq!(std::fs::read(&p).unwrap(), b"one");
        write_private(&p, b"three", true).unwrap();
        assert_eq!(std::fs::read(&p).unwrap(), b"three");
        // no temp files left behind
        assert_eq!(std::fs::read_dir(p.parent().unwrap()).unwrap().count(), 1);
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(
                std::fs::metadata(&p).unwrap().permissions().mode() & 0o777,
                0o600
            );
            assert_eq!(
                std::fs::metadata(p.parent().unwrap())
                    .unwrap()
                    .permissions()
                    .mode()
                    & 0o777,
                0o700
            );
        }
    }
}
