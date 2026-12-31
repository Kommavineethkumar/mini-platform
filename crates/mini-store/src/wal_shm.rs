//! Lock-free SQLite WAL-index (`-shm`) header probe for zero-syscall external-commit detection.
//!
//! SQLite stores two identical 48-byte (`[u32; 12]`) copies of the WAL-index header at bytes `0..96`
//! of `<db>-shm`. Any commit or checkpoint by any connection (this process or another process) updates
//! `iChange`, `mxFrame`, `aSalt`, and checksums inside that header.
//!
//! By read-only `mmap`-ing the first 96 bytes of `<db>-shm` on Unix and validating `hdr1 == hdr2` with
//! atomic loads and an `Acquire` fence (SQLite's own `walIndexTryHdr` protocol), `Store::kv_cache_fresh`
//! verifies external-commit coherence in ~15 ns without acquiring `Store::conn` or executing
//! `PRAGMA data_version` — and without bypassing the cache while a writer holds `Store::conn`.
//!
//! Whenever the mapped header differs from the last `PRAGMA data_version`-verified header (or if `-shm`
//! is not mapped/initialized), the caller falls back to `PRAGMA data_version` and only caches the new
//! header if it did not change across the `PRAGMA` check, preserving exact linearizable coherence.
//!
//! A file opened here is not closed before the database is. SQLite's locks belong to the process: closing any descriptor of
//! the file lets go of all of them, and then another program that opens the database takes it for unused and empties the index
//! under this one, with the saves in it (<https://www.sqlite.org/howtocorrupt.html>, 2.2).

#[cfg(unix)]
mod unix_impl {
    use std::fs::File;
    use std::os::fd::AsRawFd;
    use std::os::unix::fs::MetadataExt;
    use std::path::{Path, PathBuf};
    use std::sync::atomic::{fence, AtomicBool, AtomicPtr, AtomicU32, AtomicU64, Ordering};
    use std::sync::Mutex;

    const WALINDEX_HDR_U32S: usize = 12; // 48 bytes per copy
    const WALINDEX_MAP_BYTES: usize = 96; // 2 copies (hdr1 + hdr2)
    const WALINDEX_VERSION: u32 = 3_007_000;

    pub(crate) struct WalShmProbe {
        shm_path: PathBuf,
        map_ptr: AtomicPtr<u8>,
        /// Retired mappings kept alive until `Drop` so concurrent lock-free readers never see unmapped pages.
        retired: Mutex<Vec<usize>>,
        /// The `-shm` files opened so far, the one in use last. See the note on closing above.
        files: Mutex<Vec<File>>,
        /// Serializes `mmap` setup and seqlock header publication.
        update_lock: Mutex<()>,
        /// Seqlock protecting `verified` + `valid` (odd = write in progress).
        seq: AtomicU64,
        valid: AtomicBool,
        verified: [AtomicU32; WALINDEX_HDR_U32S],
    }

    // SAFETY: `map_ptr` points to a read-only `PROT_READ | MAP_SHARED` mapping whose lifetime
    // extends until `Drop`, accessed only through `AtomicU32` loads.
    unsafe impl Send for WalShmProbe {}
    unsafe impl Sync for WalShmProbe {}

    impl Drop for WalShmProbe {
        fn drop(&mut self) {
            let ptr = *self.map_ptr.get_mut();
            if !ptr.is_null() {
                unsafe {
                    libc::munmap(ptr.cast::<libc::c_void>(), WALINDEX_MAP_BYTES);
                }
            }
            if let Ok(retired) = self.retired.get_mut() {
                for addr in retired.drain(..) {
                    unsafe {
                        libc::munmap(addr as *mut libc::c_void, WALINDEX_MAP_BYTES);
                    }
                }
            }
        }
    }

    impl WalShmProbe {
        pub(crate) fn new(db_path: &Path) -> Self {
            let mut shm_os = db_path.as_os_str().to_os_string();
            shm_os.push("-shm");
            let probe = Self {
                shm_path: PathBuf::from(shm_os),
                map_ptr: AtomicPtr::new(std::ptr::null_mut()),
                retired: Mutex::new(Vec::new()),
                files: Mutex::new(Vec::new()),
                update_lock: Mutex::new(()),
                seq: AtomicU64::new(0),
                valid: AtomicBool::new(false),
                verified: std::array::from_fn(|_| AtomicU32::new(0)),
            };
            let _ = probe.try_map();
            probe
        }

        fn try_map(&self) -> *mut u8 {
            let existing = self.map_ptr.load(Ordering::Acquire);
            if !existing.is_null() {
                return existing;
            }
            let _guard = self.update_lock.lock().unwrap_or_else(|p| p.into_inner());
            let again = self.map_ptr.load(Ordering::Acquire);
            if !again.is_null() {
                return again;
            }
            let ptr = self.mmap_shm();
            if !ptr.is_null() {
                self.map_ptr.store(ptr, Ordering::Release);
            }
            ptr
        }

        fn mmap_shm(&self) -> *mut u8 {
            let mut files = self.files.lock().unwrap_or_else(|p| p.into_inner());
            let same = |f: &File| {
                let (Ok(open), Ok(there)) = (f.metadata(), std::fs::metadata(&self.shm_path)) else { return false };
                (open.dev(), open.ino()) == (there.dev(), there.ino())
            };
            if !files.last().is_some_and(same) {
                let Ok(file) = File::open(&self.shm_path) else { return std::ptr::null_mut() };
                files.push(file);
            }
            let Some(file) = files.last() else { return std::ptr::null_mut() };
            if !file.metadata().is_ok_and(|m| m.len() >= WALINDEX_MAP_BYTES as u64) {
                return std::ptr::null_mut();
            }
            // SAFETY: a new read-only mapping of an open file that is at least this long.
            let mapped = unsafe { libc::mmap(std::ptr::null_mut(), WALINDEX_MAP_BYTES, libc::PROT_READ, libc::MAP_SHARED, file.as_raw_fd(), 0) };
            if mapped == libc::MAP_FAILED {
                std::ptr::null_mut()
            } else {
                mapped.cast::<u8>()
            }
        }

        /// Snapshot a consistent 48-byte WAL-index header using SQLite's double-copy barrier protocol.
        #[inline]
        pub(crate) fn read_hdr(&self) -> Option<[u32; WALINDEX_HDR_U32S]> {
            let ptr = self.map_ptr.load(Ordering::Acquire);
            let ptr = if ptr.is_null() {
                let mapped = self.try_map();
                if mapped.is_null() {
                    return None;
                }
                mapped
            } else {
                ptr
            };
            // SAFETY: `ptr` is page-aligned (`mmap`), valid for >= 96 bytes (`fstat` checked),
            // and never unmapped while `&self` is alive. Reading via `AtomicU32` avoids data-race UB
            // against concurrent SQLite writers modifying `-shm`.
            // SQLite writes hdr1, barrier, hdr2; reading hdr2, Acquire fence, hdr1 guarantees any
            // matching pair is a complete, tear-free snapshot.
            let words = ptr.cast::<AtomicU32>();
            let mut h2 = [0u32; WALINDEX_HDR_U32S];
            let mut h1 = [0u32; WALINDEX_HDR_U32S];
            for (i, dst) in h2.iter_mut().enumerate() {
                *dst = unsafe { (*words.add(WALINDEX_HDR_U32S + i)).load(Ordering::Relaxed) };
            }
            fence(Ordering::Acquire);
            for (i, dst) in h1.iter_mut().enumerate() {
                *dst = unsafe { (*words.add(i)).load(Ordering::Relaxed) };
            }
            if h1 != h2 {
                return None;
            }
            // Validate WAL-index version (3007000) and `isInit == 1` (first byte of word 3).
            if h1[0] != WALINDEX_VERSION || h1[3].to_ne_bytes()[0] != 1 {
                return None;
            }
            Some(h1)
        }

        /// Fast lock-free check: true iff `-shm` currently matches the last `PRAGMA data_version`-verified header.
        #[inline]
        pub(crate) fn matches_verified(&self, current: &[u32; WALINDEX_HDR_U32S]) -> bool {
            let s1 = self.seq.load(Ordering::Acquire);
            if (s1 & 1) != 0 || !self.valid.load(Ordering::Relaxed) {
                return false;
            }
            for (i, &word) in current.iter().enumerate() {
                if self.verified[i].load(Ordering::Relaxed) != word {
                    return false;
                }
            }
            fence(Ordering::Acquire);
            self.seq.load(Ordering::Relaxed) == s1
        }

        /// Publish a header that was observed identical before and after a `PRAGMA data_version` check.
        pub(crate) fn store_verified(&self, hdr: &[u32; WALINDEX_HDR_U32S]) {
            let _guard = self.update_lock.lock().unwrap_or_else(|p| p.into_inner());
            let s = self.seq.load(Ordering::Relaxed);
            self.seq.store(s.wrapping_add(1), Ordering::Release);
            for (i, &word) in hdr.iter().enumerate() {
                self.verified[i].store(word, Ordering::Relaxed);
            }
            self.valid.store(true, Ordering::Release);
            self.seq.store(s.wrapping_add(2), Ordering::Release);
        }

        /// Invalidate cached header and remap `-shm` (called after `VACUUM` or `TRUNCATE` checkpoint).
        pub(crate) fn invalidate_and_remap(&self) {
            let _guard = self.update_lock.lock().unwrap_or_else(|p| p.into_inner());
            let s = self.seq.load(Ordering::Relaxed);
            self.seq.store(s.wrapping_add(1), Ordering::Release);
            self.valid.store(false, Ordering::Release);
            self.seq.store(s.wrapping_add(2), Ordering::Release);
            let old = self.map_ptr.swap(std::ptr::null_mut(), Ordering::AcqRel);
            if !old.is_null() {
                if let Ok(mut retired) = self.retired.lock() {
                    retired.push(old as usize);
                }
            }
            let fresh = self.mmap_shm();
            if !fresh.is_null() {
                self.map_ptr.store(fresh, Ordering::Release);
            }
        }
    }
}

#[cfg(not(unix))]
mod fallback_impl {
    use std::path::Path;

    pub(crate) struct WalShmProbe;

    impl WalShmProbe {
        pub(crate) fn new(_db_path: &Path) -> Self {
            Self
        }
        #[inline]
        pub(crate) fn read_hdr(&self) -> Option<[u32; 12]> {
            None
        }
        #[inline]
        pub(crate) fn matches_verified(&self, _current: &[u32; 12]) -> bool {
            false
        }
        pub(crate) fn store_verified(&self, _hdr: &[u32; 12]) {}
        pub(crate) fn invalidate_and_remap(&self) {}
    }
}

#[cfg(unix)]
pub(crate) use unix_impl::WalShmProbe;
#[cfg(not(unix))]
pub(crate) use fallback_impl::WalShmProbe;
