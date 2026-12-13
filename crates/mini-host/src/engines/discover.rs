//! Cross-platform discovery of installed Chromium-based browsers (Chrome, Edge, Chromium, Brave,
//! Vivaldi, Opera, Arc, Dia, Aside) with executable validation.
//!
//! Discovery alone does not guarantee CDP compatibility: callers should still run a runtime
//! capability check before offering an unverified candidate as the default engine.

use serde::Serialize;
use std::collections::HashSet;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiscoveredBrowser {
    /// Stable identifier (e.g. `"chrome"`, `"edge"`, `"chromium"`, `"brave"`, `"arc"`, `"dia"`, `"aside"`).
    pub id: &'static str,
    /// Human-readable label shown in onboarding and settings.
    pub label: &'static str,
    /// Verified executable path on disk.
    pub path: PathBuf,
}

struct CandidateSpec {
    id: &'static str,
    label: &'static str,
    paths: &'static [&'static str],
}

#[cfg(target_os = "macos")]
const CANDIDATES: &[CandidateSpec] = &[
    CandidateSpec {
        id: "chrome",
        label: "Google Chrome",
        paths: &["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"],
    },
    CandidateSpec {
        id: "edge",
        label: "Microsoft Edge",
        paths: &["/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge"],
    },
    CandidateSpec {
        id: "chromium",
        label: "Chromium",
        paths: &["/Applications/Chromium.app/Contents/MacOS/Chromium"],
    },
    CandidateSpec {
        id: "brave",
        label: "Brave",
        paths: &["/Applications/Brave Browser.app/Contents/MacOS/Brave Browser"],
    },
    CandidateSpec {
        id: "vivaldi",
        label: "Vivaldi",
        paths: &["/Applications/Vivaldi.app/Contents/MacOS/Vivaldi"],
    },
    CandidateSpec {
        id: "opera",
        label: "Opera",
        paths: &["/Applications/Opera.app/Contents/MacOS/Opera"],
    },
    CandidateSpec {
        id: "arc",
        label: "Arc",
        paths: &["/Applications/Arc.app/Contents/MacOS/Arc"],
    },
    CandidateSpec {
        id: "dia",
        label: "Dia",
        paths: &["/Applications/Dia.app/Contents/MacOS/Dia"],
    },
    CandidateSpec {
        id: "aside",
        label: "Aside",
        paths: &["/Applications/Aside.app/Contents/MacOS/Aside"],
    },
];

#[cfg(target_os = "windows")]
const CANDIDATES: &[CandidateSpec] = &[
    CandidateSpec {
        id: "chrome",
        label: "Google Chrome",
        paths: &[
            r"C:\Program Files\Google\Chrome\Application\chrome.exe",
            r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
        ],
    },
    CandidateSpec {
        id: "edge",
        label: "Microsoft Edge",
        paths: &[
            r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
            r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
        ],
    },
    CandidateSpec {
        id: "brave",
        label: "Brave",
        paths: &[
            r"C:\Program Files\BraveSoftware\Brave-Browser\Application\brave.exe",
            r"C:\Program Files (x86)\BraveSoftware\Brave-Browser\Application\brave.exe",
        ],
    },
    CandidateSpec {
        id: "vivaldi",
        label: "Vivaldi",
        paths: &[r"C:\Program Files\Vivaldi\Application\vivaldi.exe"],
    },
    CandidateSpec {
        id: "chromium",
        label: "Chromium",
        paths: &[r"C:\Program Files\Chromium\Application\chrome.exe"],
    },
];

#[cfg(all(unix, not(target_os = "macos")))]
const CANDIDATES: &[CandidateSpec] = &[
    CandidateSpec {
        id: "chrome",
        label: "Google Chrome",
        paths: &["/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/opt/google/chrome/chrome"],
    },
    CandidateSpec {
        id: "edge",
        label: "Microsoft Edge",
        paths: &["/usr/bin/microsoft-edge", "/usr/bin/microsoft-edge-stable", "/opt/microsoft/msedge/msedge"],
    },
    CandidateSpec {
        id: "chromium",
        label: "Chromium",
        paths: &["/usr/bin/chromium", "/usr/bin/chromium-browser", "/snap/bin/chromium"],
    },
    CandidateSpec {
        id: "brave",
        label: "Brave",
        paths: &["/usr/bin/brave-browser", "/usr/bin/brave", "/opt/brave.com/brave/brave"],
    },
    CandidateSpec {
        id: "vivaldi",
        label: "Vivaldi",
        paths: &["/usr/bin/vivaldi", "/usr/bin/vivaldi-stable"],
    },
    CandidateSpec {
        id: "opera",
        label: "Opera",
        paths: &["/usr/bin/opera"],
    },
    CandidateSpec {
        id: "arc",
        label: "Arc",
        paths: &["/usr/bin/arc"],
    },
    CandidateSpec {
        id: "dia",
        label: "Dia",
        paths: &["/usr/bin/dia"],
    },
    CandidateSpec {
        id: "aside",
        label: "Aside",
        paths: &["/usr/bin/aside"],
    },
];

/// Returns `true` when `path` resolves to a regular, executable file.
pub fn is_valid_executable(path: &Path) -> bool {
    let Ok(meta) = std::fs::metadata(path) else {
        return false;
    };
    if !meta.is_file() {
        return false;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        meta.permissions().mode() & 0o111 != 0
    }
    #[cfg(not(unix))]
    {
        true
    }
}

/// Discover installed Chromium-based browsers on this machine, deduplicated by canonical path.
pub fn discover_installed() -> Vec<DiscoveredBrowser> {
    discover_with(is_valid_executable)
}

fn discover_with(mut check: impl FnMut(&Path) -> bool) -> Vec<DiscoveredBrowser> {
    let mut found = Vec::new();
    let mut seen_paths = HashSet::new();
    for spec in CANDIDATES {
        for raw in spec.paths {
            let path = PathBuf::from(raw);
            if !check(&path) {
                continue;
            }
            let canon = std::fs::canonicalize(&path).unwrap_or_else(|_| path.clone());
            if seen_paths.insert(canon) {
                found.push(DiscoveredBrowser {
                    id: spec.id,
                    label: spec.label,
                    path,
                });
                break;
            }
        }
    }
    found
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn discovers_and_deduplicates_in_priority_order() {
        let hits = discover_with(|p| {
            let s = p.to_string_lossy();
            s.contains("google-chrome") || s.contains("Google Chrome") || s.contains("msedge") || s.contains("Microsoft Edge") || s.contains("microsoft-edge")
        });
        assert!(hits.len() >= 2);
        assert_eq!(hits[0].id, "chrome");
        assert_eq!(hits[1].id, "edge");
    }

    #[test]
    fn rejects_nonexistent_paths() {
        assert!(!is_valid_executable(Path::new("/nonexistent/mini/browser/bin")));
    }
}
