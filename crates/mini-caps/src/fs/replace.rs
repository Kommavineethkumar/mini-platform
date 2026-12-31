//! Writing a person's file so that a write that fails leaves it as it was.
//!
//! A file that is there is never emptied first. Its new content goes to a hidden file beside it, is flushed to the disk
//! and then takes the old one's name in one step, so a full disk, a pulled plug or a killed host leaves the old content
//! or the new, whole. What says who may read the file goes with it: permissions, owner, extended attributes.
//!
//! Some files cannot be swapped: one with a second name (a hard link), one in a folder Mini may not add to, one that is
//! a mount of its own, one that another Windows program holds open. Those are written in place, new room first, and put
//! back when that fails ([`write_in_place`]). Only a crash in the middle of that can still damage them.
use std::fs::{File, Metadata, OpenOptions};
use std::io::{ErrorKind, Read, Result, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};

/// How bytes reach a file: `write_all`, or a disk that fills up in a test.
type Put<'a> = &'a dyn Fn(&mut File, &[u8]) -> Result<()>;

const PUT: Put<'static> = &|file, data| file.write_all(data);

const TEMP_START: &str = ".mini-save-";
const TEMP_END: &str = ".tmp";

/// Whether `name` is one of the hidden files a write goes through. Watchers leave them out: nothing arrived.
pub(super) fn is_temp(name: &str) -> bool {
    name.starts_with(TEMP_START) && name.ends_with(TEMP_END)
}

/// Write `data` as the whole content of `path`, following links: a file there is replaced as [`replace`] does, and a new
/// one is removed again when it could not be written.
pub fn save(path: &Path, data: &[u8]) -> Result<()> {
    match path.canonicalize() {
        Ok(real) => replace(&real, data),
        Err(e) if e.kind() == ErrorKind::NotFound => create(path, data),
        Err(e) => Err(e),
    }
}

/// Give the file at `path` new content. `path` is resolved: a link put in its place is refused, not followed. A file that
/// may not be written is refused, though its folder would allow the swap.
pub(super) fn replace(path: &Path, data: &[u8]) -> Result<()> {
    replace_with(path, data, PUT)
}

/// Write a new file; a name that is taken, a link too, is refused. Half a file is not left behind.
pub(super) fn create(path: &Path, data: &[u8]) -> Result<()> {
    create_with(path, data, PUT)
}

/// Add `data` to the end of the file at `path`, or nothing.
pub(super) fn append(path: &Path, data: &[u8]) -> Result<()> {
    append_with(path, data, PUT)
}

/// Give the file or folder at `from` the name `to`, only if nothing has it: looking first and renaming then would replace what
/// took the name in between. A disk that cannot do it in one step gets the plain rename.
pub(super) fn rename_new(from: &Path, to: &Path) -> Result<()> {
    #[cfg(any(target_os = "linux", target_os = "macos"))]
    {
        use std::os::unix::ffi::OsStrExt;
        let name = |p: &Path| std::ffi::CString::new(p.as_os_str().as_bytes());
        let (old, new) = (name(from)?, name(to)?);
        // SAFETY: both names end in a NUL and outlive the call.
        #[cfg(target_os = "linux")]
        let done = unsafe { libc::syscall(libc::SYS_renameat2, libc::AT_FDCWD, old.as_ptr(), libc::AT_FDCWD, new.as_ptr(), libc::RENAME_NOREPLACE) };
        // SAFETY: as above.
        #[cfg(target_os = "macos")]
        let done = unsafe { libc::renamex_np(old.as_ptr(), new.as_ptr(), libc::RENAME_EXCL) };
        if done == 0 {
            return Ok(());
        }
        let error = std::io::Error::last_os_error();
        if !matches!(error.raw_os_error(), Some(libc::EINVAL | libc::ENOSYS | libc::ENOTSUP)) {
            return Err(error);
        }
    }
    std::fs::rename(from, to)
}

fn create_with(path: &Path, data: &[u8], put: Put) -> Result<()> {
    let mut file = OpenOptions::new().write(true).create_new(true).open(path)?;
    put(&mut file, data).inspect_err(|_| {
        let _ = std::fs::remove_file(path);
    })
}

fn append_with(path: &Path, data: &[u8], put: Put) -> Result<()> {
    let mut file = open(path, OpenOptions::new().append(true))?;
    let len = file.metadata()?.len();
    put(&mut file, data).inspect_err(|_| {
        // Opened again: on Windows a file opened to append cannot be cut.
        let _ = open(path, OpenOptions::new().write(true)).and_then(|f| f.set_len(len));
    })
}

fn replace_with(path: &Path, data: &[u8], put: Put) -> Result<()> {
    let old = open_whole(path)?;
    let was = old.metadata()?;
    if !was.is_file() {
        return Err(ErrorKind::InvalidInput.into());
    }
    if has_other_names(&was) {
        return write_in_place(old, data, put);
    }
    // Anything but a full disk only says that this file cannot be swapped.
    let swappable = Temp::beside(path).and_then(|(temp, file)| {
        keep_what_it_was(&old, &was, &file)?;
        Ok((temp, file))
    });
    let (temp, mut file) = match swappable {
        Ok(ready) => ready,
        Err(e) if no_room(&e) => return Err(e),
        Err(_) => return write_in_place(old, data, put),
    };
    put(&mut file, data)?;
    flush(&file)?;
    keep_its_date(&was, &file);
    // Windows swaps no file that this program still holds.
    drop((old, file));
    match temp.take_the_name_of(path) {
        Err(e) if !no_room(&e) => write_in_place(open_whole(path)?, data, put),
        done => done,
    }
}

/// Write `data` over what `file` holds. What is longer than before is added first, since only that needs new room; then
/// the start is written over. If either fails, the file gets back what it held.
fn write_in_place(mut file: File, data: &[u8], put: Put) -> Result<()> {
    let len = file.metadata()?.len();
    let (start, more) = data.split_at(data.len().min(usize::try_from(len).unwrap_or(usize::MAX)));
    let mut before = vec![0; start.len()];
    file.seek(SeekFrom::Start(0))?;
    file.read_exact(&mut before)?;
    let mut write = || {
        file.seek(SeekFrom::Start(len))?;
        put(&mut file, more)?;
        flush(&file)?;
        file.seek(SeekFrom::Start(0))?;
        put(&mut file, start)?;
        flush(&file)?;
        file.set_len(data.len() as u64)
    };
    write().inspect_err(|_| {
        let _ = file.set_len(len);
        let _ = file.seek(SeekFrom::Start(0));
        let _ = file.write_all(&before);
        let _ = flush(&file);
    })
}

/// The hidden file a write goes through; gone when dropped, unless it took the other's name.
struct Temp {
    path: PathBuf,
    done: bool,
}

impl Temp {
    fn beside(path: &Path) -> Result<(Temp, File)> {
        // Not made from the file's own name: that may be as long as a name can be.
        let name = format!("{TEMP_START}{:016x}{TEMP_END}", rand::random::<u64>());
        let temp = path.with_file_name(name);
        let mut options = OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        let file = options.open(&temp)?;
        Ok((
            Temp {
                path: temp,
                done: false,
            },
            file,
        ))
    }

    #[cfg(not(windows))]
    fn take_the_name_of(mut self, path: &Path) -> Result<()> {
        std::fs::rename(&self.path, path)?;
        self.done = true;
        Ok(())
    }

    /// `ReplaceFileW` keeps what a plain rename would lose here: the file's own access list, its attributes, its creation
    /// date and its other streams (where it was downloaded from).
    #[cfg(windows)]
    fn take_the_name_of(mut self, path: &Path) -> Result<()> {
        use std::os::windows::ffi::OsStrExt;
        #[link(name = "kernel32")]
        unsafe extern "system" {
            fn ReplaceFileW(
                replaced: *const u16,
                replacement: *const u16,
                backup: *const u16,
                flags: u32,
                exclude: *mut std::ffi::c_void,
                reserved: *mut std::ffi::c_void,
            ) -> i32;
        }
        let wide = |p: &Path| -> Vec<u16> { p.as_os_str().encode_wide().chain([0]).collect() };
        let (to, from) = (wide(path), wide(&self.path));
        // SAFETY: both names end in a NUL and outlive the call; the other pointers may be null.
        let swapped = unsafe {
            ReplaceFileW(
                to.as_ptr(),
                from.as_ptr(),
                std::ptr::null(),
                0,
                std::ptr::null_mut(),
                std::ptr::null_mut(),
            )
        };
        if swapped == 0 {
            let error = std::io::Error::last_os_error();
            if path.exists() {
                return Err(error);
            }
            // It can fail with the old file already gone. The new content is then the only one: it is never removed.
            self.done = true;
            std::fs::rename(&self.path, path)?;
        }
        self.done = true;
        Ok(())
    }
}

impl Drop for Temp {
    fn drop(&mut self) {
        if !self.done {
            let _ = std::fs::remove_file(&self.path);
        }
    }
}

/// Open a file that is there, itself and not what a link in its place leads to.
fn open(path: &Path, options: &mut OpenOptions) -> Result<File> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.custom_flags(libc::O_NOFOLLOW);
    }
    options.open(path)
}

fn open_whole(path: &Path) -> Result<File> {
    open(path, OpenOptions::new().read(true).write(true))
}

/// To the disk, so that a file system that finds out late says so now. Some (network folders) cannot be asked.
fn flush(file: &File) -> Result<()> {
    match file.sync_all() {
        Err(e) if matches!(e.kind(), ErrorKind::Unsupported | ErrorKind::InvalidInput) => Ok(()),
        #[cfg(unix)]
        Err(e) if e.raw_os_error() == Some(libc::ENOTTY) => Ok(()),
        flushed => flushed,
    }
}

fn no_room(e: &std::io::Error) -> bool {
    matches!(
        e.kind(),
        ErrorKind::StorageFull | ErrorKind::QuotaExceeded | ErrorKind::FileTooLarge
    )
}

#[cfg(unix)]
fn has_other_names(file: &Metadata) -> bool {
    std::os::unix::fs::MetadataExt::nlink(file) > 1
}
/// `ReplaceFileW` parts a file from its other names, and std cannot count them yet: rare enough here.
#[cfg(not(unix))]
fn has_other_names(_: &Metadata) -> bool {
    false
}

/// Give `new` the owner, permissions and extended attributes of `old`. An error means that it cannot have them all.
#[cfg(unix)]
fn keep_what_it_was(old: &File, was: &Metadata, new: &File) -> Result<()> {
    use std::os::unix::fs::{fchown, MetadataExt, PermissionsExt};
    let is = new.metadata()?;
    let other = |was: u32, is: u32| (was != is).then_some(was);
    let (uid, gid) = (other(was.uid(), is.uid()), other(was.gid(), is.gid()));
    if uid.is_some() || gid.is_some() {
        fchown(new, uid, gid)?;
    }
    #[cfg(target_os = "linux")]
    drop_access_list(new);
    // Not the set-user and set-group bits: writing into a file clears those too.
    new.set_permissions(std::fs::Permissions::from_mode(was.mode() & 0o777))?;
    keep_attributes(old, new)
}
/// Windows keeps them in the swap itself.
#[cfg(not(unix))]
fn keep_what_it_was(_: &File, _: &Metadata, _: &File) -> Result<()> {
    Ok(())
}

/// The access list a new file gets from its folder, which the old one may not have had. Most have none.
#[cfg(target_os = "linux")]
fn drop_access_list(new: &File) {
    use std::os::fd::AsRawFd;
    // SAFETY: the descriptor is open and the name ends in a NUL.
    unsafe { libc::fremovexattr(new.as_raw_fd(), c"system.posix_acl_access".as_ptr()) };
}

/// Extended attributes: a person's own, and the access list. The system's (`security.`) are set by the system.
#[cfg(target_os = "linux")]
fn keep_attributes(old: &File, new: &File) -> Result<()> {
    use std::os::fd::AsRawFd;
    let (old, new) = (old.as_raw_fd(), new.as_raw_fd());
    let none = |e: &std::io::Error| e.raw_os_error() == Some(libc::ENOTSUP);
    let names = match read_attribute(|buf, len| {
        // SAFETY: `buf` is null with `len` 0, or valid for `len` bytes.
        unsafe { libc::flistxattr(old, buf.cast(), len) }
    }) {
        Err(e) if none(&e) => return Ok(()),
        names => names?,
    };
    for name in names.split_inclusive(|b| *b == 0) {
        if !name.starts_with(b"user.") && !name.starts_with(b"system.posix_acl_") {
            continue;
        }
        let name = name.as_ptr().cast::<libc::c_char>();
        // SAFETY: the kernel ends every name in a NUL; `buf` as above.
        let value =
            read_attribute(|buf, len| unsafe { libc::fgetxattr(old, name, buf.cast(), len) })?;
        // SAFETY: `name` as above; `value` is valid for its length.
        if unsafe { libc::fsetxattr(new, name, value.as_ptr().cast(), value.len(), 0) } != 0 {
            return Err(std::io::Error::last_os_error());
        }
    }
    Ok(())
}

/// Ask how long it is, then for it.
#[cfg(target_os = "linux")]
fn read_attribute(read: impl Fn(*mut u8, usize) -> isize) -> Result<Vec<u8>> {
    let checked = |n: isize| usize::try_from(n).map_err(|_| std::io::Error::last_os_error());
    let len = checked(read(std::ptr::null_mut(), 0))?;
    let mut buf = vec![0; len];
    if len > 0 {
        let got = checked(read(buf.as_mut_ptr(), len))?;
        buf.truncate(got);
    }
    Ok(buf)
}

/// Finder's tags and comments, and the access list.
#[cfg(target_os = "macos")]
fn keep_attributes(old: &File, new: &File) -> Result<()> {
    use std::os::fd::AsRawFd;
    let what = libc::COPYFILE_ACL | libc::COPYFILE_XATTR;
    // SAFETY: both descriptors are open; a null state is allowed.
    let done =
        unsafe { libc::fcopyfile(old.as_raw_fd(), new.as_raw_fd(), std::ptr::null_mut(), what) };
    match std::io::Error::last_os_error() {
        e if done < 0 && e.raw_os_error() != Some(libc::ENOTSUP) => Err(e),
        _ => Ok(()),
    }
}
#[cfg(all(unix, not(any(target_os = "linux", target_os = "macos"))))]
fn keep_attributes(_: &File, _: &File) -> Result<()> {
    Ok(())
}

/// The day the file was made, which Finder shows and sorts by.
#[cfg(target_os = "macos")]
fn keep_its_date(was: &Metadata, new: &File) {
    use std::os::macos::fs::FileTimesExt;
    if let Ok(made) = was.created() {
        let _ = new.set_times(std::fs::FileTimes::new().set_created(made));
    }
}
#[cfg(not(target_os = "macos"))]
fn keep_its_date(_: &Metadata, _: &File) {}

#[cfg(test)]
#[path = "replace_tests.rs"]
mod tests;
