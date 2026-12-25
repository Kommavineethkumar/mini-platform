//! Where the computer's power comes from, for work nobody is waiting for (`host.webview/conditions`, CONTRACT § 3.1): a page checked
//! in the background can wait while the battery is being saved. `None` when the system does not say; that never holds work back.

use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Power {
    Plugged,
    Battery,
    /// Low Power Mode, battery saver or the power-saver profile is on, plugged in or not.
    Saving,
}

impl Power {
    pub fn as_str(self) -> &'static str {
        match self {
            Power::Plugged => "plugged",
            Power::Battery => "battery",
            Power::Saving => "saving",
        }
    }
}

/// Asked at most this often: it starts a program on macOS and reads files on Linux.
const FRESH: Duration = Duration::from_secs(60);

/// When it was asked, and the answer.
type Held = Option<(Instant, Option<Power>)>;

/// The answer of the last minute. Blocking (a few milliseconds) when it is older.
pub fn now() -> Option<Power> {
    static CACHE: OnceLock<Mutex<Held>> = OnceLock::new();
    let mut held = CACHE
        .get_or_init(Mutex::default)
        .lock()
        .unwrap_or_else(|e| e.into_inner());
    if let Some((at, power)) = *held {
        if at.elapsed() < FRESH {
            return power;
        }
    }
    let power = read();
    *held = Some((Instant::now(), power));
    power
}

#[cfg(target_os = "linux")]
fn read() -> Option<Power> {
    read_sysfs(std::path::Path::new("/sys"))
}

/// Linux: the platform profile, then what each supply says. A computer without a battery and without a mains entry says nothing.
#[cfg(any(target_os = "linux", test))]
fn read_sysfs(sys: &std::path::Path) -> Option<Power> {
    let text = |p: std::path::PathBuf| {
        std::fs::read_to_string(p)
            .map(|s| s.trim().to_ascii_lowercase())
            .unwrap_or_default()
    };
    if text(sys.join("firmware/acpi/platform_profile")) == "low-power" {
        return Some(Power::Saving);
    }
    let (mut mains, mut battery) = (None, None);
    for supply in std::fs::read_dir(sys.join("class/power_supply"))
        .ok()?
        .flatten()
    {
        let dir = supply.path();
        // `scope` is "device" for the battery of a mouse or a keyboard, which says nothing about the computer.
        match text(dir.join("type")).as_str() {
            "mains" | "usb" => {
                mains = Some(mains.unwrap_or(false) || text(dir.join("online")) == "1")
            }
            "battery" if text(dir.join("scope")) != "device" => {
                battery =
                    Some(battery.unwrap_or(false) || text(dir.join("status")) == "discharging")
            }
            _ => {}
        }
    }
    match (mains, battery) {
        (_, Some(true)) => Some(Power::Battery),
        (_, Some(false)) | (Some(true), None) => Some(Power::Plugged),
        _ => None,
    }
}

#[cfg(target_os = "macos")]
fn read() -> Option<Power> {
    let ask = |args: &[&str]| {
        std::process::Command::new("/usr/bin/pmset")
            .args(args)
            .stdin(std::process::Stdio::null())
            .output()
            .ok()
            .map(|o| String::from_utf8_lossy(&o.stdout).into_owned())
    };
    parse_pmset(&ask(&["-g", "batt"])?, &ask(&["-g"]).unwrap_or_default())
}

/// macOS: the first line of `pmset -g batt` ("Now drawing from 'Battery Power'") and `lowpowermode` in `pmset -g`.
#[cfg(any(target_os = "macos", test))]
fn parse_pmset(batt: &str, settings: &str) -> Option<Power> {
    let saving = settings.lines().any(|l| {
        let mut words = l.split_ascii_whitespace();
        words.next() == Some("lowpowermode") && words.next() == Some("1")
    });
    if saving {
        return Some(Power::Saving);
    }
    let first = batt.lines().next()?;
    if first.contains("Battery Power") {
        Some(Power::Battery)
    } else if first.contains("AC Power") {
        Some(Power::Plugged)
    } else {
        None
    }
}

/// Windows' `SYSTEM_POWER_STATUS`.
#[cfg(target_os = "windows")]
#[repr(C)]
#[derive(Default)]
struct SystemPowerStatus {
    ac_line: u8,
    battery_flag: u8,
    battery_percent: u8,
    saver: u8,
    battery_seconds: u32,
    battery_full_seconds: u32,
}

#[cfg(target_os = "windows")]
fn read() -> Option<Power> {
    #[link(name = "kernel32")]
    extern "system" {
        fn GetSystemPowerStatus(status: *mut SystemPowerStatus) -> i32;
    }
    let mut now = SystemPowerStatus::default();
    // SAFETY: the call fills the struct it is given, which has the layout Windows documents for it.
    (unsafe { GetSystemPowerStatus(&mut now) } != 0)
        .then(|| windows_power(now.ac_line, now.saver))
        .flatten()
}

/// `ACLineStatus` is 0 on the battery, 1 plugged in and 255 unknown; `SystemStatusFlag` is 1 while battery saver is on.
#[cfg(any(target_os = "windows", test))]
fn windows_power(ac_line: u8, saver: u8) -> Option<Power> {
    match (saver, ac_line) {
        (1, _) => Some(Power::Saving),
        (_, 0) => Some(Power::Battery),
        (_, 1) => Some(Power::Plugged),
        _ => None,
    }
}

#[cfg(not(any(target_os = "linux", target_os = "macos", target_os = "windows")))]
fn read() -> Option<Power> {
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    fn supply(sys: &std::path::Path, name: &str, files: &[(&str, &str)]) {
        let dir = sys.join("class/power_supply").join(name);
        std::fs::create_dir_all(&dir).unwrap();
        for (file, text) in files {
            std::fs::write(dir.join(file), format!("{text}\n")).unwrap();
        }
    }

    #[test]
    fn linux_reads_the_computers_own_battery() {
        let dir = tempfile::tempdir().unwrap();
        let sys = dir.path();
        assert_eq!(read_sysfs(sys), None, "a computer that says nothing");
        supply(
            sys,
            "hidpp_battery_0",
            &[
                ("type", "Battery"),
                ("scope", "Device"),
                ("status", "Discharging"),
            ],
        );
        assert_eq!(
            read_sysfs(sys),
            None,
            "a mouse's battery is not the computer's"
        );
        supply(sys, "AC", &[("type", "Mains"), ("online", "0")]);
        supply(
            sys,
            "BAT0",
            &[("type", "Battery"), ("status", "Discharging")],
        );
        assert_eq!(read_sysfs(sys), Some(Power::Battery));
        supply(sys, "AC", &[("online", "1")]);
        supply(sys, "BAT0", &[("status", "Charging")]);
        assert_eq!(read_sysfs(sys), Some(Power::Plugged));
        std::fs::create_dir_all(sys.join("firmware/acpi")).unwrap();
        std::fs::write(sys.join("firmware/acpi/platform_profile"), "low-power\n").unwrap();
        assert_eq!(read_sysfs(sys), Some(Power::Saving));
    }

    #[test]
    fn macos_reads_pmset() {
        let settings = |on: u8| {
            format!("System-wide power settings:\nCurrently in use:\n standby              1\n lowpowermode         {on}\n")
        };
        assert_eq!(
            parse_pmset(
                "Now drawing from 'Battery Power'\n -InternalBattery-0 (id=1)\t81%; discharging;",
                &settings(0)
            ),
            Some(Power::Battery)
        );
        assert_eq!(
            parse_pmset("Now drawing from 'AC Power'\n", &settings(0)),
            Some(Power::Plugged)
        );
        assert_eq!(
            parse_pmset("Now drawing from 'AC Power'\n", &settings(1)),
            Some(Power::Saving)
        );
        assert_eq!(parse_pmset("", ""), None);
    }

    #[test]
    fn windows_reads_the_line_and_the_saver() {
        assert_eq!(
            (
                windows_power(0, 0),
                windows_power(1, 0),
                windows_power(255, 0)
            ),
            (Some(Power::Battery), Some(Power::Plugged), None)
        );
        assert_eq!(windows_power(0, 1), Some(Power::Saving));
    }
}
