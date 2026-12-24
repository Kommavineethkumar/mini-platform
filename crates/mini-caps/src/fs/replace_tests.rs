use super::*;
use std::cell::Cell;

/// A disk with room for `left` more bytes: it takes what fits and then says that it is full.
fn full_after(left: usize) -> impl Fn(&mut File, &[u8]) -> Result<()> {
    let left = Cell::new(left);
    move |file, data| {
        let fits = data.len().min(left.get());
        left.set(left.get() - fits);
        file.write_all(&data[..fits])?;
        if fits < data.len() {
            return Err(ErrorKind::StorageFull.into());
        }
        Ok(())
    }
}

fn names(dir: &Path) -> Vec<String> {
    let mut names: Vec<String> = std::fs::read_dir(dir)
        .unwrap()
        .map(|e| e.unwrap().file_name().into_string().unwrap())
        .collect();
    names.sort();
    names
}

const OLD: &[u8] = b"what the person had";

#[test]
fn wherever_the_disk_fills_the_file_keeps_what_it_had() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("a.txt");
    // Longer, as long and shorter than the old text: only the first two could ever need room.
    for new in [
        b"new words, more of them than before".as_slice(),
        b"as many letters now",
        b"few",
    ] {
        for left in 0..new.len() {
            std::fs::write(&path, OLD).unwrap();
            let put = full_after(left);
            let e = replace_with(&path, new, &put).unwrap_err();
            assert_eq!(e.kind(), ErrorKind::StorageFull);
            assert_eq!(std::fs::read(&path).unwrap(), OLD, "swap, {left}");

            let put = full_after(left);
            write_in_place(open_whole(&path).unwrap(), new, &put).unwrap_err();
            assert_eq!(std::fs::read(&path).unwrap(), OLD, "in place, {left}");

            let put = full_after(left);
            append_with(&path, new, &put).unwrap_err();
            assert_eq!(std::fs::read(&path).unwrap(), OLD, "append, {left}");

            let put = full_after(left);
            create_with(&dir.path().join("b.txt"), new, &put).unwrap_err();
            assert_eq!(names(dir.path()), ["a.txt"], "{left}");
        }
        let put = full_after(new.len());
        replace_with(&path, new, &put).unwrap();
        assert_eq!(std::fs::read(&path).unwrap(), new);
        std::fs::write(&path, OLD).unwrap();
        write_in_place(open_whole(&path).unwrap(), new, PUT).unwrap();
        assert_eq!(std::fs::read(&path).unwrap(), new);
        assert_eq!(names(dir.path()), ["a.txt"]);
    }
}

#[test]
fn a_name_that_is_taken_is_not_removed_by_a_refused_create() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("a.txt");
    std::fs::write(&path, OLD).unwrap();
    let e = create(&path, b"new").unwrap_err();
    assert_eq!(e.kind(), ErrorKind::AlreadyExists);
    assert_eq!(std::fs::read(&path).unwrap(), OLD);
}

#[test]
fn a_name_as_long_as_names_can_be_is_replaced() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("n".repeat(255));
    save(&path, OLD).unwrap();
    save(&path, b"").unwrap();
    assert_eq!(std::fs::read(&path).unwrap(), b"");
    assert_eq!(names(dir.path()).len(), 1);
}

#[test]
fn a_reader_sees_the_old_words_or_the_new_never_some_of_both() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("a.txt");
    let (one, two) = (vec![b'1'; 300_000], vec![b'2'; 200_000]);
    std::fs::write(&path, &one).unwrap();
    std::thread::scope(|s| {
        let writer = s.spawn(|| {
            for _ in 0..40 {
                replace(&path, &two).unwrap();
                replace(&path, &one).unwrap();
            }
        });
        while !writer.is_finished() {
            let seen = std::fs::read(&path).unwrap();
            assert!(seen == one || seen == two, "{} bytes", seen.len());
        }
    });
}

#[cfg(unix)]
mod unix {
    use super::*;
    use std::os::unix::fs::{symlink, MetadataExt, PermissionsExt};

    #[test]
    fn who_may_read_it_and_whose_it_is_stay() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("a.sh");
        for mode in [0o600, 0o644, 0o755, 0o666] {
            std::fs::write(&path, OLD).unwrap();
            std::fs::set_permissions(&path, std::fs::Permissions::from_mode(mode)).unwrap();
            // Only the system administrator may give a file away: elsewhere it is the owner's either way.
            let _ = std::os::unix::fs::chown(&path, Some(1234), Some(4321));
            let was = std::fs::metadata(&path).unwrap();
            replace(&path, b"new").unwrap();
            let is = std::fs::metadata(&path).unwrap();
            assert_eq!(is.mode() & 0o7777, mode);
            assert_eq!((is.uid(), is.gid()), (was.uid(), was.gid()));
            assert_ne!(is.ino(), was.ino(), "swapped, not written over");
        }
    }

    #[test]
    fn a_link_stays_a_link_and_its_file_gets_the_words() {
        let dir = tempfile::tempdir().unwrap();
        let (file, link) = (dir.path().join("real.txt"), dir.path().join("link.txt"));
        std::fs::write(&file, OLD).unwrap();
        symlink("real.txt", &link).unwrap();
        save(&link, b"new").unwrap();
        assert_eq!(std::fs::read_link(&link).unwrap(), Path::new("real.txt"));
        assert_eq!(std::fs::read(&file).unwrap(), b"new");
        // A link put in the place of a file after its path was checked leads nowhere.
        replace(&link, b"elsewhere").unwrap_err();
        append(&link, b"elsewhere").unwrap_err();
        create(&link, b"elsewhere").unwrap_err();
        assert_eq!(std::fs::read(&file).unwrap(), b"new");
    }

    #[test]
    fn both_names_of_one_file_get_the_words() {
        let dir = tempfile::tempdir().unwrap();
        let (one, two) = (dir.path().join("one"), dir.path().join("two"));
        std::fs::write(&one, OLD).unwrap();
        std::fs::hard_link(&one, &two).unwrap();
        for new in [b"longer than what was there before".as_slice(), b"short"] {
            replace(&one, new).unwrap();
            assert_eq!(std::fs::read(&two).unwrap(), new);
        }
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn what_a_person_attached_to_the_file_stays() {
        use std::os::fd::AsRawFd;
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("a.txt");
        std::fs::write(&path, OLD).unwrap();
        let (name, tag) = (c"user.mini.tag", b"red");
        let file = open_whole(&path).unwrap();
        // SAFETY: the name ends in a NUL and the value is valid for its length.
        let set = unsafe {
            libc::fsetxattr(
                file.as_raw_fd(),
                name.as_ptr(),
                tag.as_ptr().cast(),
                tag.len(),
                0,
            )
        };
        if set != 0 {
            eprintln!("skipped: this disk keeps no attributes");
            return;
        }
        replace(&path, b"new").unwrap();
        let file = open_whole(&path).unwrap();
        // SAFETY: `buf` is null with `len` 0, or valid for `len` bytes.
        let kept = read_attribute(|buf, len| unsafe {
            libc::fgetxattr(file.as_raw_fd(), name.as_ptr(), buf.cast(), len)
        });
        assert_eq!(kept.unwrap(), tag);
    }
}
