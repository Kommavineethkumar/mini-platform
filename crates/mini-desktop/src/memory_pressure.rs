//! Low-frequency, allocation-light system memory pressure sampling.

use std::time::{Duration, Instant};

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum PressureLevel {
    Normal,
    Warning,
    Critical,
}

impl PressureLevel {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Normal => "normal",
            Self::Warning => "warning",
            Self::Critical => "critical",
        }
    }
}

#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct LinuxPressure {
    pub some_avg10: Option<f64>,
    pub full_avg10: Option<f64>,
    pub available_ratio: Option<f64>,
}

impl LinuxPressure {
    pub fn level(self) -> PressureLevel {
        let available = self.available_ratio.unwrap_or(1.0);
        if available < 0.07 || self.full_avg10.is_some_and(|v| v >= 1.0) {
            PressureLevel::Critical
        } else if available < 0.15 || self.some_avg10.is_some_and(|v| v >= 10.0) {
            PressureLevel::Warning
        } else {
            PressureLevel::Normal
        }
    }
}

pub fn parse_linux_pressure(psi: &str, meminfo: &str) -> LinuxPressure {
    let mut out = LinuxPressure::default();
    for line in psi.lines() {
        let mut words = line.split_ascii_whitespace();
        let Some(kind) = words.next() else { continue };
        let avg10 = words
            .find_map(|field| field.strip_prefix("avg10=")?.parse::<f64>().ok())
            .filter(|v| v.is_finite());
        match kind {
            "some" => out.some_avg10 = avg10,
            "full" => out.full_avg10 = avg10,
            _ => {}
        }
    }
    let mut available_kib = None;
    let mut total_kib = None;
    for line in meminfo.lines() {
        let mut words = line.split_ascii_whitespace();
        match words.next() {
            Some("MemAvailable:") => {
                available_kib = words.next().and_then(|v| v.parse::<u64>().ok())
            }
            Some("MemTotal:") => total_kib = words.next().and_then(|v| v.parse::<u64>().ok()),
            _ => {}
        }
    }
    if let (Some(available), Some(total)) = (available_kib, total_kib.filter(|n| *n > 0)) {
        out.available_ratio = Some((available as f64 / total as f64).clamp(0.0, 1.0));
    }
    out
}

#[derive(Debug, Clone, Copy)]
pub struct PressureMonitor {
    level: PressureLevel,
    candidate: PressureLevel,
    samples: u8,
    last_change: Instant,
}

impl PressureMonitor {
    pub fn new(now: Instant) -> Self {
        Self {
            level: PressureLevel::Normal,
            candidate: PressureLevel::Normal,
            samples: 0,
            last_change: now,
        }
    }

    /// Requires repeated samples and a cooldown before publishing a transition.
    pub fn observe(&mut self, raw: PressureLevel, now: Instant) -> Option<PressureLevel> {
        let wanted = match (self.level, raw) {
            (PressureLevel::Critical, PressureLevel::Warning) => PressureLevel::Warning,
            (PressureLevel::Critical, PressureLevel::Normal) => PressureLevel::Warning,
            (PressureLevel::Warning, PressureLevel::Normal) => PressureLevel::Normal,
            (_, value) => value,
        };
        if wanted == self.level {
            self.candidate = wanted;
            self.samples = 0;
            return None;
        }
        if wanted == self.candidate {
            self.samples = self.samples.saturating_add(1);
        } else {
            self.candidate = wanted;
            self.samples = 1;
        }
        if self.samples < 2 || now.duration_since(self.last_change) < Duration::from_secs(10) {
            return None;
        }
        self.level = wanted;
        self.last_change = now;
        self.samples = 0;
        Some(self.level)
    }

    pub fn level(&self) -> PressureLevel {
        self.level
    }

    /// How long to wait for the next sample: `quiet` while memory is normal and no change is being confirmed,
    /// `busy` otherwise (a change is confirmed, and a raised level watched, at the faster pace).
    pub fn next_sample(&self, quiet: Duration, busy: Duration) -> Duration {
        if self.level == PressureLevel::Normal && self.samples == 0 {
            quiet
        } else {
            busy
        }
    }
}

#[cfg(target_os = "linux")]
pub fn sample() -> PressureLevel {
    let psi = std::fs::read_to_string("/proc/pressure/memory").unwrap_or_default();
    let mem = std::fs::read_to_string("/proc/meminfo").unwrap_or_default();
    parse_linux_pressure(&psi, &mem).level()
}

#[cfg(target_os = "macos")]
pub fn sample() -> PressureLevel {
    use std::ffi::CString;
    let name = CString::new("kern.memorystatus_vm_pressure_level").expect("static sysctl name");
    let mut value: u32 = 0;
    let mut size = std::mem::size_of_val(&value);
    // Darwin exposes a numeric VM pressure level; 1 is normal, 2 warning, 4 critical.
    let result = unsafe {
        libc::sysctlbyname(
            name.as_ptr(),
            (&mut value as *mut u32).cast(),
            &mut size,
            std::ptr::null_mut(),
            0,
        )
    };
    if result != 0 {
        return PressureLevel::Normal;
    }
    match value {
        4.. => PressureLevel::Critical,
        2..=3 => PressureLevel::Warning,
        _ => PressureLevel::Normal,
    }
}

// The Windows sampler stays isolated until the Win32 memory status API is enabled for this crate.
#[cfg(windows)]
pub fn sample() -> PressureLevel {
    PressureLevel::Normal
}

#[cfg(not(any(target_os = "linux", target_os = "macos", windows)))]
pub fn sample() -> PressureLevel {
    PressureLevel::Normal
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sampling_slows_down_only_while_memory_is_normal_and_settled() {
        let (quiet, busy) = (Duration::from_secs(30), Duration::from_secs(5));
        let t = Instant::now();
        let mut m = PressureMonitor::new(t);
        assert_eq!(m.next_sample(quiet, busy), quiet);
        // A first warning sample: confirm it at the faster pace.
        assert_eq!(
            m.observe(PressureLevel::Warning, t + Duration::from_secs(30)),
            None
        );
        assert_eq!(m.next_sample(quiet, busy), busy);
        assert_eq!(
            m.observe(PressureLevel::Warning, t + Duration::from_secs(35)),
            Some(PressureLevel::Warning)
        );
        // Raised: keep watching closely until it is back to normal.
        assert_eq!(m.next_sample(quiet, busy), busy);
        assert_eq!(
            m.observe(PressureLevel::Normal, t + Duration::from_secs(40)),
            None
        );
        assert_eq!(
            m.observe(PressureLevel::Normal, t + Duration::from_secs(50)),
            Some(PressureLevel::Normal)
        );
        assert_eq!(m.next_sample(quiet, busy), quiet);
        // A one-off blip that goes away: back to the slow pace.
        assert_eq!(
            m.observe(PressureLevel::Critical, t + Duration::from_secs(80)),
            None
        );
        assert_eq!(m.next_sample(quiet, busy), busy);
        assert_eq!(
            m.observe(PressureLevel::Normal, t + Duration::from_secs(85)),
            None
        );
        assert_eq!(m.next_sample(quiet, busy), quiet);
    }

    #[test]
    fn parses_linux_psi_and_meminfo_fixture() {
        let psi = "some avg10=12.50 avg60=3.00 avg300=1.00 total=100\nfull avg10=0.40 avg60=0.10 avg300=0.02 total=10\n";
        let mem =
            "MemTotal:       8000000 kB\nMemFree:        1000000 kB\nMemAvailable:   1200000 kB\n";
        let p = parse_linux_pressure(psi, mem);
        assert_eq!(p.some_avg10, Some(12.5));
        assert_eq!(p.full_avg10, Some(0.4));
        assert_eq!(p.available_ratio, Some(0.15));
        assert_eq!(p.level(), PressureLevel::Warning);
    }

    #[test]
    fn malformed_and_partial_fixtures_fall_back_safely() {
        let p = parse_linux_pressure(
            "some avg10=NaN avg60=x\nfull nope=1\n",
            "MemTotal: 0 kB\nMemAvailable: bad kB\n",
        );
        assert_eq!(p, LinuxPressure::default());
        assert_eq!(p.level(), PressureLevel::Normal);
        assert_eq!(
            parse_linux_pressure("", "MemTotal: 100 kB\nMemAvailable: 1 kB\n").level(),
            PressureLevel::Critical
        );
    }

    #[test]
    fn pressure_transitions_require_two_samples_and_cooldown() {
        let t = Instant::now();
        let mut m = PressureMonitor::new(t);
        assert_eq!(m.observe(PressureLevel::Critical, t), None);
        assert_eq!(
            m.observe(PressureLevel::Critical, t + Duration::from_secs(9)),
            None
        );
        assert_eq!(
            m.observe(PressureLevel::Critical, t + Duration::from_secs(10)),
            Some(PressureLevel::Critical)
        );
        assert_eq!(
            m.observe(PressureLevel::Normal, t + Duration::from_secs(20)),
            None
        );
        assert_eq!(
            m.observe(PressureLevel::Normal, t + Duration::from_secs(30)),
            Some(PressureLevel::Warning)
        );
        assert_eq!(
            m.observe(PressureLevel::Normal, t + Duration::from_secs(31)),
            None
        );
        assert_eq!(
            m.observe(PressureLevel::Normal, t + Duration::from_secs(40)),
            Some(PressureLevel::Normal)
        );
    }
}
