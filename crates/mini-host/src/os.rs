//! The operating system Mini runs on, as a value.
//!
//! Product code asks `Os::current()` and branches on the answer, so every branch compiles and is tested on every
//! machine. Keep `#[cfg]` for code that cannot compile elsewhere (an API of one system, a crate of one system).
//! Functions that depend on the system take an `Os` argument and leave `Os::current()` to the caller, so a test can
//! pass each system in turn.

/// Mini ships for these three. Any other system counts as Linux: it is a Unix with the same folders and tools.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Os {
    Mac,
    Windows,
    Linux,
}

impl Os {
    pub const ALL: [Os; 3] = [Os::Mac, Os::Windows, Os::Linux];

    /// The system this binary was built for.
    pub const fn current() -> Os {
        if cfg!(target_os = "macos") {
            Os::Mac
        } else if cfg!(windows) {
            Os::Windows
        } else {
            Os::Linux
        }
    }

    pub const fn is_mac(self) -> bool {
        matches!(self, Os::Mac)
    }

    pub const fn is_windows(self) -> bool {
        matches!(self, Os::Windows)
    }

    pub const fn is_linux(self) -> bool {
        matches!(self, Os::Linux)
    }

    /// The name as `std::env::consts::OS` spells it: `macos`, `windows`, `linux`. For logs and wire values.
    pub const fn id(self) -> &'static str {
        match self {
            Os::Mac => "macos",
            Os::Windows => "windows",
            Os::Linux => "linux",
        }
    }

    /// The name as people read it.
    pub const fn label(self) -> &'static str {
        match self {
            Os::Mac => "macOS",
            Os::Windows => "Windows",
            Os::Linux => "Linux",
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn current_matches_the_build_target() {
        let os = Os::current();
        #[cfg(target_os = "macos")]
        assert_eq!(os, Os::Mac);
        #[cfg(windows)]
        assert_eq!(os, Os::Windows);
        #[cfg(target_os = "linux")]
        assert_eq!(os, Os::Linux);
        // On the three systems Mini ships for, the id is the standard library's.
        if cfg!(any(target_os = "macos", windows, target_os = "linux")) {
            assert_eq!(os.id(), std::env::consts::OS);
        }
        // Usable where a constant is needed.
        const HERE: Os = Os::current();
        assert_eq!(HERE, os);
    }

    #[test]
    fn exactly_one_predicate_holds_and_names_are_distinct() {
        for os in Os::ALL {
            assert_eq!([os.is_mac(), os.is_windows(), os.is_linux()].iter().filter(|b| **b).count(), 1, "{os:?}");
        }
        assert_eq!(Os::ALL.map(Os::id), ["macos", "windows", "linux"]);
        assert_eq!(Os::ALL.map(Os::label), ["macOS", "Windows", "Linux"]);
        assert!(Os::Mac.is_mac() && Os::Windows.is_windows() && Os::Linux.is_linux());
    }
}
