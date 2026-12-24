//! Changing files in a folder a closed command also writes to. A path is walked one folder at a time and never through a
//! link, so a command that swaps a folder for a link to somewhere else moves nothing there.
use std::ffi::{CString, OsStr};
use std::io;
use std::os::fd::{AsRawFd, FromRawFd, OwnedFd};
use std::os::unix::ffi::OsStrExt;
use std::path::{Component, Path};

pub(super) struct Dir(OwnedFd);

fn c(name: &OsStr) -> io::Result<CString> {
    CString::new(name.as_bytes()).map_err(|_| io::ErrorKind::InvalidInput.into())
}
fn ok(r: libc::c_int) -> io::Result<libc::c_int> {
    if r < 0 { Err(io::Error::last_os_error()) } else { Ok(r) }
}

impl Dir {
    /// `path` is one Mini chose and only Mini can rename.
    pub fn open(path: &Path) -> io::Result<Dir> {
        let p = c(path.as_os_str())?;
        // SAFETY: a valid C string; the descriptor is fresh and owned here.
        unsafe { Ok(Dir(OwnedFd::from_raw_fd(ok(libc::open(p.as_ptr(), libc::O_RDONLY | libc::O_DIRECTORY | libc::O_CLOEXEC))?))) }
    }

    fn child(&self, name: &OsStr, make: bool) -> io::Result<Dir> {
        let n = c(name)?;
        // SAFETY: as above, relative to an open folder.
        unsafe {
            if make {
                libc::mkdirat(self.0.as_raw_fd(), n.as_ptr(), 0o755);
            }
            Ok(Dir(OwnedFd::from_raw_fd(ok(libc::openat(self.0.as_raw_fd(), n.as_ptr(), libc::O_RDONLY | libc::O_DIRECTORY | libc::O_NOFOLLOW | libc::O_CLOEXEC))?)))
        }
    }

    /// The folder `rel` lies in, and its last name. Fails when a folder on the way is a link.
    pub fn parent_of<'a>(&self, rel: &'a Path, make: bool) -> io::Result<(Dir, &'a OsStr)> {
        let mut names = rel.components().map(|c| match c { Component::Normal(n) => Ok(n), _ => Err(io::Error::from(io::ErrorKind::InvalidInput)) }).collect::<io::Result<Vec<_>>>()?;
        let last = names.pop().ok_or(io::ErrorKind::InvalidInput)?;
        let mut at = Dir(self.0.try_clone()?);
        for n in names {
            at = at.child(n, make)?;
        }
        Ok((at, last))
    }

    pub fn is_link(&self, name: &OsStr) -> bool {
        let Ok(n) = c(name) else { return false };
        // SAFETY: a zeroed stat is a valid buffer.
        unsafe {
            let mut st: libc::stat = std::mem::zeroed();
            libc::fstatat(self.0.as_raw_fd(), n.as_ptr(), &mut st, libc::AT_SYMLINK_NOFOLLOW) == 0 && st.st_mode & libc::S_IFMT == libc::S_IFLNK
        }
    }

    pub fn exists(&self, name: &OsStr) -> bool {
        let Ok(n) = c(name) else { return false };
        // SAFETY: as in `is_link`.
        unsafe {
            let mut st: libc::stat = std::mem::zeroed();
            libc::fstatat(self.0.as_raw_fd(), n.as_ptr(), &mut st, libc::AT_SYMLINK_NOFOLLOW) == 0
        }
    }

    pub fn rename(&self, name: &OsStr, to: &Dir, new: &OsStr) -> io::Result<()> {
        let (a, b) = (c(name)?, c(new)?);
        // SAFETY: valid strings and open folders.
        ok(unsafe { libc::renameat(self.0.as_raw_fd(), a.as_ptr(), to.0.as_raw_fd(), b.as_ptr()) }).map(drop)
    }

    pub fn unlink(&self, name: &OsStr) -> io::Result<()> {
        let n = c(name)?;
        // SAFETY: as above.
        ok(unsafe { libc::unlinkat(self.0.as_raw_fd(), n.as_ptr(), 0) }).map(drop)
    }

    pub fn link_to(&self, target: &Path, name: &OsStr) -> io::Result<()> {
        let (t, n) = (c(target.as_os_str())?, c(name)?);
        // SAFETY: as above.
        ok(unsafe { libc::symlinkat(t.as_ptr(), self.0.as_raw_fd(), n.as_ptr()) }).map(drop)
    }

    /// A new file (never an existing one, never through a link).
    pub fn create(&self, name: &OsStr, mode: u32) -> io::Result<std::fs::File> {
        let n = c(name)?;
        let flags = libc::O_WRONLY | libc::O_CREAT | libc::O_EXCL | libc::O_NOFOLLOW | libc::O_CLOEXEC;
        // SAFETY: as above; the descriptor is fresh and owned by the file made from it.
        unsafe {
            let f = std::fs::File::from(OwnedFd::from_raw_fd(ok(libc::openat(self.0.as_raw_fd(), n.as_ptr(), flags, mode as libc::c_uint))?));
            libc::fchmod(f.as_raw_fd(), mode as libc::mode_t);
            Ok(f)
        }
    }

    pub fn read(&self, name: &OsStr) -> io::Result<std::fs::File> {
        let n = c(name)?;
        // SAFETY: as above.
        unsafe { Ok(std::fs::File::from(OwnedFd::from_raw_fd(ok(libc::openat(self.0.as_raw_fd(), n.as_ptr(), libc::O_RDONLY | libc::O_NOFOLLOW | libc::O_NONBLOCK | libc::O_CLOEXEC))?))) }
    }
}
