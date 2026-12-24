//! How the bundled packages are embedded without repeating what they share. Used by build.rs (cutting) and tests.
//!
//! Many apps carry the same built files (the SDK's and kit's chunks, a stylesheet several pages load), and the packer
//! compresses equal files to equal bytes. So each `.minipkg` is cut at the edges of its files' compressed data, every
//! different piece is stored once, and a package is a list of pieces. Joining them gives back the package byte for
//! byte, so its SHA-256 stays the one in the catalog.

use std::collections::HashMap;

/// Shorter files are left in the bytes around them: a piece costs eight bytes in the table.
const MIN_PIECE: usize = 64;

/// Where each file's compressed data lies in a zip, in order and not overlapping. `None` when `zip` is not a plain zip
/// (zip64, a comment, damaged): the caller then keeps it whole.
fn data_ranges(zip: &[u8]) -> Option<Vec<(usize, usize)>> {
    let u16_at = |at: usize| Some(u16::from_le_bytes(zip.get(at..at + 2)?.try_into().ok()?) as usize);
    let u32_at = |at: usize| Some(u32::from_le_bytes(zip.get(at..at + 4)?.try_into().ok()?) as usize);
    let end = zip.len().checked_sub(22)?;
    if zip.get(end..end + 4)? != b"PK\x05\x06" {
        return None;
    }
    let mut at = u32_at(end + 16)?;
    let mut ranges = Vec::new();
    for _ in 0..u16_at(end + 10)? {
        if zip.get(at..at + 4)? != b"PK\x01\x02" {
            return None;
        }
        let (len, local) = (u32_at(at + 20)?, u32_at(at + 42)?);
        let start = local + 30 + u16_at(local + 26)? + u16_at(local + 28)?;
        ranges.push((start, start.checked_add(len).filter(|e| *e <= end)?));
        at += 46 + u16_at(at + 28)? + u16_at(at + 30)? + u16_at(at + 32)?;
    }
    ranges.sort_unstable();
    ranges.windows(2).all(|w| w[0].1 <= w[1].0).then_some(ranges)
}

/// Every different piece once, back to back, and where each is.
#[derive(Default)]
pub struct Pieces {
    pub data: Vec<u8>,
    seen: HashMap<Vec<u8>, (u32, u32)>,
}

impl Pieces {
    fn piece(&mut self, bytes: &[u8], out: &mut Vec<(u32, u32)>) {
        if bytes.is_empty() {
            return;
        }
        let place = *self.seen.entry(bytes.to_vec()).or_insert_with(|| {
            let start = u32::try_from(self.data.len()).expect("the bundled packages are under 4 GB");
            self.data.extend_from_slice(bytes);
            (start, u32::try_from(bytes.len()).expect("a piece is under 4 GB"))
        });
        out.push(place);
    }

    /// Adds a package and returns its pieces as `(start, length)` in `data`, in order.
    pub fn add(&mut self, package: &[u8]) -> Vec<(u32, u32)> {
        let mut out = Vec::new();
        let mut done = 0;
        for (start, end) in data_ranges(package).unwrap_or_default() {
            if end - start >= MIN_PIECE {
                self.piece(&package[done..start], &mut out);
                self.piece(&package[start..end], &mut out);
                done = end;
            }
        }
        self.piece(&package[done..], &mut out);
        assert!(join(&self.data, &out) == package, "a cut package does not join back to itself");
        out
    }
}

/// The package the pieces make.
pub fn join(data: &[u8], pieces: &[(u32, u32)]) -> Vec<u8> {
    let mut out = Vec::with_capacity(pieces.iter().map(|p| p.1 as usize).sum());
    for &(start, len) in pieces {
        out.extend_from_slice(&data[start as usize..(start + len) as usize]);
    }
    out
}
