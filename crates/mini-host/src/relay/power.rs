//! An owned hold on the system's idle sleep; never changes power-management preferences.
//!
//! | System | How | Released |
//! | --- | --- | --- |
//! | macOS | `caffeinate -i`, watching Mini's process | when the guard drops or Mini ends |
//! | Windows | a power request (`PowerRequestSystemRequired`) | when the guard drops or Mini ends |
//! | Linux | the desktop portal's `Inhibit` (GNOME, KDE) and logind's idle inhibitor (`systemd-inhibit`) | when the guard drops or Mini ends |
//!
//! Each stops only the sleep that comes from nobody using the computer: the screen may still turn off, and a person
//! who picks Sleep or closes the lid still gets it.

pub(super) use os::KeepAwake;

/// Whether this system has a way to stay awake. Whether it agrees is known only when [`KeepAwake::acquire`] asks.
pub(super) const SUPPORTED: bool = cfg!(any(target_os = "macos", windows, target_os = "linux"));

/// Said after "Could not keep this computer awake:".
pub(super) const REFUSED: &str = "the system did not accept the request.";

#[cfg(target_os = "macos")]
mod os {
    use std::process::{Child, Command, Stdio};

    pub struct KeepAwake(pub(super) Child);

    impl KeepAwake {
        pub fn acquire() -> anyhow::Result<Self> {
            let child = Command::new("/usr/bin/caffeinate")
                .args(["-i", "-w", &std::process::id().to_string()])
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn()?;
            Ok(Self(child))
        }

        pub fn is_active(&mut self) -> bool {
            matches!(self.0.try_wait(), Ok(None))
        }
    }

    impl Drop for KeepAwake {
        fn drop(&mut self) {
            let _ = self.0.kill();
            let _ = self.0.wait();
        }
    }
}

#[cfg(windows)]
mod os {
    use windows::core::{w, PWSTR};
    use windows::Win32::Foundation::{CloseHandle, HANDLE};
    use windows::Win32::System::Power::{PowerClearRequest, PowerCreateRequest, PowerRequestSystemRequired, PowerSetRequest};
    use windows::Win32::System::SystemServices::POWER_REQUEST_CONTEXT_VERSION;
    use windows::Win32::System::Threading::{POWER_REQUEST_CONTEXT_SIMPLE_STRING, REASON_CONTEXT, REASON_CONTEXT_0};

    pub struct KeepAwake(HANDLE);

    // SAFETY: a power request is a process-wide kernel handle; any thread may clear and close it.
    unsafe impl Send for KeepAwake {}

    impl KeepAwake {
        pub fn acquire() -> anyhow::Result<Self> {
            let why = w!("Mini's Relay is running");
            let context = REASON_CONTEXT {
                Version: POWER_REQUEST_CONTEXT_VERSION,
                Flags: POWER_REQUEST_CONTEXT_SIMPLE_STRING,
                Reason: REASON_CONTEXT_0 { SimpleReasonString: PWSTR(why.as_ptr() as *mut u16) },
            };
            // SAFETY: `context` and its static string outlive the call, which copies them.
            let request = Self(unsafe { PowerCreateRequest(&context) }?);
            // SAFETY: the handle was just made and is owned by `request`, which closes it if this fails.
            unsafe { PowerSetRequest(request.0, PowerRequestSystemRequired) }?;
            Ok(request)
        }

        /// A request that was set stays set until it is cleared.
        pub fn is_active(&mut self) -> bool {
            true
        }
    }

    impl Drop for KeepAwake {
        fn drop(&mut self) {
            // SAFETY: the handle is owned by this guard and closed once.
            unsafe {
                let _ = PowerClearRequest(self.0, PowerRequestSystemRequired);
                let _ = CloseHandle(self.0);
            }
        }
    }
}

#[cfg(target_os = "linux")]
mod os {
    use std::collections::HashMap;
    use std::process::{Child, Command, Stdio};
    use std::sync::atomic::{AtomicU8, Ordering};
    use std::sync::mpsc::{channel, Sender};
    use std::sync::Arc;
    use zbus::zvariant::{OwnedObjectPath, Value};

    const ASKING: u8 = 0;
    const HELD: u8 = 1;
    const REFUSED: u8 = 2;
    /// The portal's flag for "do not suspend". Not "idle" (8), which would also keep the screen on.
    const SUSPEND: u32 = 4;
    const WHY: &str = "Mini's Relay is running";

    /// A desktop session suspends by itself through its own power settings, which ask the portal's inhibitors; a server
    /// without a desktop suspends through logind. Either hold is enough, so both are asked for.
    pub struct KeepAwake {
        logind: Option<Child>,
        portal: Portal,
    }

    impl KeepAwake {
        pub fn acquire() -> anyhow::Result<Self> {
            Self::with(
                "systemd-inhibit",
                std::env::var("DBUS_SESSION_BUS_ADDRESS").ok(),
            )
        }

        pub(super) fn with(inhibit: &str, bus: Option<String>) -> anyhow::Result<Self> {
            let logind = logind(inhibit);
            anyhow::ensure!(
                logind.is_some() || bus.is_some(),
                "neither logind nor a desktop session is here to ask"
            );
            Ok(Self {
                logind,
                portal: Portal::ask(bus),
            })
        }

        /// The portal answers on its own thread, so a hold it has not answered yet counts until it says no.
        pub fn is_active(&mut self) -> bool {
            let logind = self
                .logind
                .as_mut()
                .is_some_and(|c| matches!(c.try_wait(), Ok(None)));
            logind || self.portal.state.load(Ordering::Acquire) != REFUSED
        }

        #[cfg(test)]
        pub(super) fn portal_state(&self) -> u8 {
            self.portal.state.load(Ordering::Acquire)
        }
    }

    impl Drop for KeepAwake {
        fn drop(&mut self) {
            if let Some(child) = &mut self.logind {
                // Its input closes first, so `cat` ends and takes the inhibitor with it even if the kill is lost.
                drop(child.stdin.take());
                let _ = child.kill();
                let _ = child.wait();
            }
        }
    }

    /// `systemd-inhibit` holds the lock for as long as its command runs. `cat` runs until its input closes, which happens
    /// when this guard drops and also when Mini is killed.
    fn logind(program: &str) -> Option<Child> {
        Command::new(program)
            .args(["--what=idle", "--who=Mini", "--mode=block"])
            .arg(format!("--why={WHY}"))
            .arg("cat")
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .ok()
    }

    struct Portal {
        state: Arc<AtomicU8>,
        /// Dropping it ends the thread, and the portal releases the hold when the thread's connection closes.
        _hold: Option<Sender<()>>,
    }

    impl Portal {
        fn ask(bus: Option<String>) -> Self {
            let state = Arc::new(AtomicU8::new(ASKING));
            let (hold, released) = channel::<()>();
            let answer = state.clone();
            let started = bus.map(|bus| {
                std::thread::Builder::new().name("mini-keep-awake".into()).spawn(move || match inhibit(&bus) {
                    Ok(_connection) => {
                        answer.store(HELD, Ordering::Release);
                        let _ = released.recv();
                    }
                    Err(e) => {
                        tracing::debug!(error = %e, "the desktop portal did not hold the computer awake");
                        answer.store(REFUSED, Ordering::Release);
                    }
                })
            });
            if !matches!(started, Some(Ok(_))) {
                state.store(REFUSED, Ordering::Release);
            }
            Self {
                state,
                _hold: Some(hold),
            }
        }
    }

    fn inhibit(bus: &str) -> zbus::Result<zbus::blocking::Connection> {
        let connection = zbus::blocking::connection::Builder::address(bus)?
            .method_timeout(std::time::Duration::from_secs(10))
            .build()?;
        let options: HashMap<&str, Value<'_>> = HashMap::from([("reason", Value::from(WHY))]);
        let _request: OwnedObjectPath = connection
            .call_method(
                Some("org.freedesktop.portal.Desktop"),
                "/org/freedesktop/portal/desktop",
                Some("org.freedesktop.portal.Inhibit"),
                "Inhibit",
                &("", SUSPEND, options),
            )?
            .body()
            .deserialize()?;
        Ok(connection)
    }

    #[cfg(test)]
    pub(super) const PORTAL_HELD: u8 = HELD;
}

#[cfg(not(any(target_os = "macos", windows, target_os = "linux")))]
mod os {
    pub struct KeepAwake;
    impl KeepAwake {
        pub fn acquire() -> anyhow::Result<Self> {
            anyhow::bail!("this system has no way to stay awake that Mini knows")
        }
        pub fn is_active(&mut self) -> bool {
            false
        }
    }
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    use super::*;

    #[test]
    fn owned_assertion_is_reaped_on_drop() {
        let mut guard = KeepAwake::acquire().unwrap();
        let pid = guard.0.id();
        assert!(guard.is_active());
        drop(guard);
        // No process is left to hold an assertion after the guard is released.
        assert_eq!(unsafe { libc::kill(pid as i32, 0) }, -1);
    }
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;

    #[test]
    fn a_power_request_is_accepted_and_released() {
        let mut guard = KeepAwake::acquire().unwrap();
        assert!(guard.is_active());
        drop(guard);
        KeepAwake::acquire().unwrap();
    }
}

#[cfg(all(test, target_os = "linux"))]
mod tests {
    use super::os::{KeepAwake, PORTAL_HELD};
    use std::io::{BufRead, BufReader};
    use std::process::{Child, Command, Stdio};
    use std::sync::{Arc, Mutex};
    use std::time::{Duration, Instant};

    fn until(what: &str, mut done: impl FnMut() -> bool) {
        let end = Instant::now() + Duration::from_secs(10);
        while !done() {
            assert!(Instant::now() < end, "timed out waiting for {what}");
            std::thread::sleep(Duration::from_millis(10));
        }
    }

    /// A private bus, so the test never touches the person's session. `None` where `dbus-daemon` is not installed.
    struct Bus(Child, String);
    impl Bus {
        fn start() -> Option<Self> {
            let mut child = Command::new("dbus-daemon")
                .args(["--session", "--nofork", "--print-address=1"])
                .stdout(Stdio::piped())
                .stderr(Stdio::null())
                .spawn()
                .ok()?;
            let mut address = String::new();
            BufReader::new(child.stdout.take()?)
                .read_line(&mut address)
                .ok()?;
            Some(Self(child, address.trim().to_string()))
        }
    }
    impl Drop for Bus {
        fn drop(&mut self) {
            let _ = self.0.kill();
            let _ = self.0.wait();
        }
    }

    type Asked = Arc<Mutex<Vec<(String, u32)>>>;
    struct FakePortal(Asked);
    #[zbus::interface(name = "org.freedesktop.portal.Inhibit")]
    impl FakePortal {
        fn inhibit(
            &self,
            #[zbus(header)] header: zbus::message::Header<'_>,
            _window: String,
            flags: u32,
            _options: std::collections::HashMap<String, zbus::zvariant::OwnedValue>,
        ) -> zbus::zvariant::OwnedObjectPath {
            self.0
                .lock()
                .unwrap()
                .push((header.sender().unwrap().to_string(), flags));
            zbus::zvariant::ObjectPath::from_static_str_unchecked("/request/1").into()
        }
    }

    #[test]
    fn the_portal_holds_suspend_and_the_hold_ends_with_the_guard() {
        let Some(bus) = Bus::start() else { return };
        let asked = Asked::default();
        let portal = zbus::blocking::connection::Builder::address(bus.1.as_str())
            .unwrap()
            .name("org.freedesktop.portal.Desktop")
            .unwrap()
            .serve_at("/org/freedesktop/portal/desktop", FakePortal(asked.clone()))
            .unwrap()
            .build()
            .unwrap();
        let mut guard =
            KeepAwake::with("/nonexistent/systemd-inhibit", Some(bus.1.clone())).unwrap();
        until("the portal's answer", || {
            guard.portal_state() == PORTAL_HELD
        });
        assert!(guard.is_active());
        let (client, flags) = asked.lock().unwrap()[0].clone();
        assert_eq!(flags, 4, "suspend only: the screen may still turn off");
        let names = zbus::blocking::fdo::DBusProxy::new(&portal).unwrap();
        let connected = || {
            names
                .name_has_owner(client.as_str().try_into().unwrap())
                .unwrap()
        };
        assert!(connected());
        drop(guard);
        until("the connection to close", || !connected());
    }

    #[test]
    fn a_session_without_a_portal_is_reported_as_not_held() {
        let Some(bus) = Bus::start() else { return };
        let mut guard =
            KeepAwake::with("/nonexistent/systemd-inhibit", Some(bus.1.clone())).unwrap();
        until("the refusal", || !guard.is_active());
    }

    #[test]
    fn nobody_to_ask_is_an_error() {
        assert!(KeepAwake::with("/nonexistent/systemd-inhibit", None).is_err());
    }

    /// Stands in for `systemd-inhibit`: runs the command it is given and leaves its process id behind.
    #[test]
    fn the_logind_hold_lasts_as_long_as_the_guard() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().unwrap();
        let (fake, pid) = (dir.path().join("inhibit"), dir.path().join("pid"));
        std::fs::write(&fake, format!("#!/bin/sh\necho $$ > {}\nwhile [ \"${{1#--}}\" != \"$1\" ]; do shift; done\nexec \"$@\"\n", pid.display())).unwrap();
        std::fs::set_permissions(&fake, std::fs::Permissions::from_mode(0o755)).unwrap();
        let mut guard = KeepAwake::with(fake.to_str().unwrap(), None).unwrap();
        until("the helper", || {
            std::fs::read_to_string(&pid).is_ok_and(|s| s.ends_with('\n'))
        });
        assert!(guard.is_active());
        let pid: i32 = std::fs::read_to_string(&pid)
            .unwrap()
            .trim()
            .parse()
            .unwrap();
        drop(guard);
        assert_eq!(
            unsafe { libc::kill(pid, 0) },
            -1,
            "no helper is left holding the computer awake"
        );
    }
}
