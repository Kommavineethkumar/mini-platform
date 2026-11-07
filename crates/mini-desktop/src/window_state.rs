//! Remembered window geometry, stored in `<profile>/window.json`.

use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

pub const MIN_WIDTH: f64 = 960.0;
pub const MIN_HEIGHT: f64 = 600.0;
pub const DEFAULT_WIDTH: f64 = 1280.0;
pub const DEFAULT_HEIGHT: f64 = 820.0;
const MAX_SIZE: f64 = 16_000.0;

/// Logical (scale independent) geometry.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct WindowState {
    pub width: f64,
    pub height: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub x: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub y: Option<f64>,
    #[serde(default)]
    pub maximized: bool,
}

impl Default for WindowState {
    fn default() -> Self {
        WindowState { width: DEFAULT_WIDTH, height: DEFAULT_HEIGHT, x: None, y: None, maximized: false }
    }
}

/// A monitor's logical rectangle `(x, y, w, h)`.
pub type MonitorRect = (f64, f64, f64, f64);

impl WindowState {
    pub fn path(profile: &Path) -> PathBuf {
        profile.join("window.json")
    }

    /// Read the saved state; anything unreadable gives the default.
    pub fn load(profile: &Path) -> WindowState {
        std::fs::read(Self::path(profile)).ok().and_then(|b| serde_json::from_slice::<WindowState>(&b).ok()).unwrap_or_default()
    }

    /// Write atomically; failures are only logged (losing the window size is not worth an error).
    pub fn save(&self, profile: &Path) {
        let path = Self::path(profile);
        let tmp = path.with_extension("json.tmp");
        let result = serde_json::to_vec_pretty(self)
            .map_err(std::io::Error::other)
            .and_then(|body| std::fs::write(&tmp, body))
            .and_then(|_| std::fs::rename(&tmp, &path));
        if let Err(e) = result {
            tracing::debug!("could not save the window state: {e}");
        }
    }

    /// Clamp to the allowed range and drop a position that is no longer on any screen.
    pub fn sanitized(mut self, monitors: &[MonitorRect]) -> WindowState {
        let fix = |v: f64, min: f64, default: f64| if v.is_finite() { v.clamp(min, MAX_SIZE) } else { default };
        self.width = fix(self.width, MIN_WIDTH, DEFAULT_WIDTH);
        self.height = fix(self.height, MIN_HEIGHT, DEFAULT_HEIGHT);
        if let (Some(x), Some(y)) = (self.x, self.y) {
            // A usable position leaves at least a 100 x 60 corner of the window on some screen.
            let visible = x.is_finite()
                && y.is_finite()
                && monitors.iter().any(|&(mx, my, mw, mh)| x + 100.0 <= mx + mw && x + self.width - 100.0 >= mx && y >= my - 1.0 && y + 60.0 <= my + mh);
            if !visible {
                self.x = None;
                self.y = None;
            }
        } else {
            self.x = None;
            self.y = None;
        }
        self
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const SCREEN: MonitorRect = (0.0, 0.0, 1920.0, 1080.0);

    #[test]
    fn round_trips_through_the_profile_dir() {
        let dir = tempfile::tempdir().unwrap();
        let s = WindowState { width: 1400.0, height: 900.0, x: Some(40.0), y: Some(30.0), maximized: true };
        s.save(dir.path());
        assert_eq!(WindowState::load(dir.path()), s);
        assert!(dir.path().join("window.json").exists());
        assert!(!dir.path().join("window.json.tmp").exists());
    }

    #[test]
    fn missing_or_broken_files_give_defaults() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(WindowState::load(dir.path()), WindowState::default());
        std::fs::write(dir.path().join("window.json"), b"{ not json").unwrap();
        assert_eq!(WindowState::load(dir.path()), WindowState::default());
        std::fs::write(dir.path().join("window.json"), br#"{"width": 1000, "height": 700}"#).unwrap();
        let s = WindowState::load(dir.path());
        assert_eq!((s.width, s.height, s.x, s.maximized), (1000.0, 700.0, None, false));
    }

    #[test]
    fn sizes_respect_the_minimum() {
        let s = WindowState { width: 300.0, height: 100.0, x: None, y: None, maximized: false }.sanitized(&[SCREEN]);
        assert_eq!((s.width, s.height), (MIN_WIDTH, MIN_HEIGHT));
        let s = WindowState { width: f64::NAN, height: 1e9, x: None, y: None, maximized: false }.sanitized(&[SCREEN]);
        assert_eq!((s.width, s.height), (DEFAULT_WIDTH, 16_000.0));
    }

    #[test]
    fn positions_off_screen_are_dropped() {
        let on = WindowState { width: 1200.0, height: 800.0, x: Some(100.0), y: Some(50.0), maximized: false };
        assert_eq!(on.sanitized(&[SCREEN]).x, Some(100.0));
        // the monitor it was on is gone
        let off = WindowState { x: Some(4000.0), ..on };
        assert_eq!(off.sanitized(&[SCREEN]).x, None);
        // title bar above the screen
        let above = WindowState { y: Some(-500.0), ..on };
        assert_eq!(above.sanitized(&[SCREEN]).y, None);
        // second monitor to the left is fine when it exists
        let left = WindowState { x: Some(-1800.0), ..on };
        assert_eq!(left.sanitized(&[SCREEN, (-1920.0, 0.0, 1920.0, 1080.0)]).x, Some(-1800.0));
        assert_eq!(left.sanitized(&[SCREEN]).x, None);
        // half a position is no position
        let half = WindowState { y: None, ..on };
        assert_eq!(half.sanitized(&[SCREEN]).x, None);
    }
}
