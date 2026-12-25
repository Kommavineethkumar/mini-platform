//! The one Rust bridge behind the worker `Intl` shim (`intl.js`): questions about IANA time zones,
//! answered from the tz database that `jiff` bundles into the binary (never the machine's zoneinfo,
//! which Windows does not have and which differs between hosts).

use jiff::tz::TimeZone;
use jiff::Timestamp;

/// What the zone `zone` looks like at the instant `epoch_ms`, as `"<offsetSeconds>\t<abbreviation>\t<ianaName>"`,
/// or `None` when the name is not an IANA zone (the shim turns that into the `RangeError` the standard throws).
/// Names are matched without regard to ASCII case and answered in the database's own spelling.
pub(crate) fn lookup(zone: &str, epoch_ms: f64) -> Option<String> {
    let tz = TimeZone::get(zone).ok()?;
    // An instant outside jiff's range (about ±9999 years) is the caller's problem; clamp so the zone check still answers.
    let ms = if epoch_ms.is_finite() { epoch_ms.clamp(-253_402_300_799_000.0, 253_402_300_799_000.0) as i64 } else { 0 };
    let ts = Timestamp::from_millisecond(ms).ok()?;
    let info = tz.to_offset_info(ts);
    Some(format!("{}\t{}\t{}", info.offset().seconds(), info.abbreviation(), tz.iana_name().unwrap_or(zone)))
}

/// The IANA name of the host's own zone (what `Intl.DateTimeFormat().resolvedOptions().timeZone` reports),
/// `"UTC"` when the host does not say.
pub(crate) fn default_zone() -> String {
    TimeZone::system().iana_name().map(str::to_owned).unwrap_or_else(|| "UTC".to_owned())
}

/// Take up the machine's own time zone again. `Date` in a worker asks the C library (`localtime_r`), which on Linux reads the
/// zone once per process: without this, a computer that travelled keeps the hours of the place Mini was started in, while the
/// host's schedules already go by the new ones. It costs one look at a file's date; Windows asks the system each time.
pub(crate) fn follow_system() {
    #[cfg(unix)]
    {
        extern "C" {
            fn tzset();
        }
        // SAFETY: part of POSIX, takes nothing and returns nothing; the C library locks its own zone data.
        unsafe { tzset() }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn offset(zone: &str, ms: f64) -> Option<i64> {
        lookup(zone, ms).map(|s| s.split('\t').next().unwrap().parse::<i64>().unwrap() / 60)
    }

    #[test]
    fn answers_from_the_bundled_database() {
        let jan = 1_767_600_000_000.0; // 2026-01-05T08:00:00Z
        let jul = 1_783_238_400_000.0; // 2026-07-05T08:00:00Z
        assert_eq!(offset("UTC", jan), Some(0));
        assert_eq!(offset("asia/kolkata", jan), Some(330), "names match without regard to case");
        assert_eq!(offset("America/Los_Angeles", jan), Some(-480));
        assert_eq!(offset("America/Los_Angeles", jul), Some(-420));
        assert_eq!(offset("Australia/Lord_Howe", jan), Some(660));
        assert_eq!(offset("Australia/Lord_Howe", jul), Some(630));
        assert_eq!(offset("Asia/Kathmandu", jan), Some(345));
        assert_eq!(offset("Not/AZone", jan), None);
        assert_eq!(offset("", jan), None);
        assert_eq!(lookup("europe/london", jul).unwrap().split('\t').nth(2), Some("Europe/London"));
        assert!(!default_zone().is_empty());
    }
}
