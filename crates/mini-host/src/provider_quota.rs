//! Account quota reads through the provider CLIs, and the parsers for the quota answers Claude Code and
//! Codex give over their own transports. Missing data remains unavailable.
use crate::acp_registration::{parse_timestamp, Registration, Window};
use serde_json::Value;
use std::{process::Stdio, time::Duration};
use tokio::io::AsyncReadExt;

pub(crate) async fn read(registration: &Registration) -> Option<Vec<Window>> {
    if registration.args != ["acp"] {
        return None;
    }
    let runtime = registration.executable_name()?;
    let args: &[&str] = match runtime {
        "hermes" => &["usage", "--json"],
        "opencode" => &[
            "api",
            "--standalone",
            "GET",
            "/api/experimental/usage/limits",
        ],
        // The print command uses the CLI's default account. ACP profile flags
        // cannot be applied to it, so only use its data for the default account.
        "agy" | "antigravity" if registration.profile.is_none() => &[
            "--print",
            "/usage",
            "--output-format",
            "json",
            "--print-timeout",
            "12s",
        ],
        _ => return None,
    };
    let mut command = registration.configured_command();
    command
        .args(args)
        .current_dir(std::env::temp_dir())
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true);
    crate::acp_registration::proc_guard::lead_group(&mut command);
    let mut child = command.spawn().ok()?;
    // Ends the CLI's whole process tree once the read finishes, fails or is cancelled.
    let _group = crate::acp_registration::proc_guard::track(child.id());
    let doc: Value = tokio::time::timeout(Duration::from_secs(13), async {
        let mut data = Vec::new();
        child
            .stdout
            .take()?
            .take(512 * 1024)
            .read_to_end(&mut data)
            .await
            .ok()?;
        if !child.wait().await.ok()?.success() {
            return None;
        }
        serde_json::from_slice(&data).ok()
    })
    .await
    .ok()
    .flatten()?;
    match runtime {
        "hermes" => hermes(&doc),
        "opencode" => opencode(&doc),
        _ => antigravity(&doc),
    }
}

/// Claude Code's `get_usage` control response. `None` when it has no `rate_limits` object.
pub(crate) fn claude(response: &Value) -> Option<Vec<Window>> {
    let limits = response["rate_limits"].as_object()?;
    Some(
        [
            ("five_hour", "Session", 300),
            ("seven_day", "Weekly", 10_080),
            ("seven_day_opus", "Weekly Opus", 10_080),
            ("seven_day_sonnet", "Weekly Sonnet", 10_080),
        ]
        .into_iter()
        .filter_map(|(key, label, duration)| {
            let window = limits.get(key)?;
            // `used_percentage` is a tolerated alternate name, not one a real answer is known to use.
            let used = window["utilization"]
                .as_f64()
                .or_else(|| window["used_percentage"].as_f64())?;
            Some(Window {
                label: Some(label.into()),
                used_percent: used.clamp(0., 100.),
                resets_at: parse_timestamp(&window["resets_at"]),
                duration_minutes: Some(duration),
            })
        })
        .collect(),
    )
}

/// Codex app-server `account/rateLimits/read` result. Empty when no known window is present.
pub(crate) fn codex(limits: &Value) -> Vec<Window> {
    let snapshot = limits["rateLimitsByLimitId"]["codex"]
        .as_object()
        .or_else(|| limits["rateLimits"].as_object());
    ["primary", "secondary"]
        .into_iter()
        .filter_map(|key| {
            let window = snapshot?.get(key)?;
            Some(Window {
                label: None,
                used_percent: window["usedPercent"].as_f64()?.clamp(0., 100.),
                duration_minutes: window["windowDurationMins"].as_u64(),
                resets_at: parse_timestamp(&window["resetsAt"]),
            })
        })
        .collect()
}

fn hermes(doc: &Value) -> Option<Vec<Window>> {
    Some(
        doc["windows"]
            .as_array()?
            .iter()
            .filter_map(|window| {
                let label = window["label"].as_str()?;
                let duration_minutes = match label.to_ascii_lowercase().as_str() {
                    "session" | "5-hour" | "5h" | "session (5h)" => Some(300),
                    "weekly" | "7-day" | "weekly (7d)" => Some(10_080),
                    _ => None,
                };
                Some(Window {
                    label: Some(label.into()),
                    used_percent: window["used_percent"].as_f64()?.clamp(0., 100.),
                    resets_at: parse_timestamp(&window["resets_at"]),
                    duration_minutes,
                })
            })
            .collect(),
    )
}

fn antigravity(doc: &Value) -> Option<Vec<Window>> {
    if doc["command"]["name"] != "usage" || doc["num_turns"] != 0 {
        return None;
    }
    Some(
        doc["command"]["data"]["groups"]
            .as_array()?
            .iter()
            .flat_map(|group| {
                group["buckets"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter_map(|bucket| {
                        let duration_minutes = match bucket["window"].as_str() {
                            Some("5h") => Some(300),
                            Some("weekly") => Some(10_080),
                            _ => None,
                        };
                        Some(Window {
                            label: Some(format!(
                                "{} · {}",
                                group["name"].as_str()?,
                                bucket["name"].as_str()?
                            )),
                            used_percent: 100.
                                * (1. - bucket["remaining_fraction"].as_f64()?.clamp(0., 1.)),
                            resets_at: parse_timestamp(&bucket["reset_time"]),
                            duration_minutes,
                        })
                    })
            })
            .collect(),
    )
}

fn opencode(doc: &Value) -> Option<Vec<Window>> {
    let data = doc["data"].as_object()?;
    let mut windows = Vec::new();
    if let Some(go) = data.get("go") {
        for (key, label, duration) in [
            ("rolling", "Go · Session", Some(300)),
            ("weekly", "Go · Weekly", Some(10_080)),
            ("monthly", "Go · Monthly", None),
        ] {
            let meter = &go[key];
            if let Some(percent) = meter["percent"].as_f64() {
                windows.push(Window {
                    label: Some(label.into()),
                    used_percent: if meter["limited"] == true {
                        100.
                    } else {
                        percent.clamp(0., 100.)
                    },
                    resets_at: meter["resetsAt"]
                        .as_u64()
                        .filter(|value| *value > 0)
                        .map(|value| value / 1000),
                    duration_minutes: duration,
                });
            }
        }
    }
    if let Some(budgets) = data.get("budgets").and_then(Value::as_array) {
        for budget in budgets {
            let (Some(spent), Some(limit)) = (budget["spent"].as_f64(), budget["limit"].as_f64())
            else {
                continue;
            };
            let scope = if budget["shared"] == true || budget["scope"] == "combined" {
                "Shared"
            } else {
                "Individual"
            };
            let models = budget["models"].as_array().into_iter().flatten();
            let names: Vec<_> = models.filter_map(|model| model["name"].as_str()).collect();
            let coverage = if budget["coverage"] == "all" || names.is_empty() {
                "All spend".into()
            } else {
                names.join(", ")
            };
            let used_percent = if limit <= 0. {
                100.
            } else {
                (100. * spent / limit).clamp(0., 100.)
            };
            windows.push(Window {
                label: Some(format!("Console · {scope} · {coverage}")),
                used_percent,
                resets_at: budget["resetsAt"]
                    .as_u64()
                    .filter(|value| *value > 0)
                    .map(|value| value / 1000),
                duration_minutes: None,
            });
        }
    }
    Some(windows)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn quota_readers_preserve_units_and_ignore_missing_accounts() {
        let doc = json!({"command":{"name":"usage","data":{"groups":[{"name":"Models","buckets":[
            {"name":"Five-hour limit","window":"5h","remaining_fraction":0.25,"reset_time":"2026-11-18T12:30:00Z"}
        ]}]}},"num_turns":0});
        let windows = antigravity(&doc).unwrap();
        assert_eq!(windows[0].used_percent, 75.);
        assert_eq!(windows[0].duration_minutes, Some(300));
        assert!(windows[0].resets_at.is_some());
        assert!(opencode(&json!({"data":null})).is_none());
        let doc = json!({"data":{"go":{"weekly":{"percent":5,"limited":true,"resetsAt":1700000000000u64}}}});
        let windows = opencode(&doc).unwrap();
        assert_eq!(windows[0].used_percent, 100.);
        assert_eq!(windows[0].resets_at, Some(1700000000));
    }

    #[test]
    fn claude_usage_maps_each_known_window() {
        let windows = claude(&json!({"rate_limits":{
            "five_hour":{"utilization":12.5,"resets_at":"2023-11-14T22:13:20Z"},
            "seven_day":{"utilization":40,"resets_at":1700000000},
            "seven_day_opus":{"utilization":150,"resets_at":null},
            "seven_day_sonnet":{"utilization":-3},
            "unknown_window":{"utilization":9}
        }}))
        .unwrap();
        let seen: Vec<_> = windows
            .iter()
            .map(|window| {
                (
                    window.label.as_deref(),
                    window.used_percent,
                    window.duration_minutes,
                    window.resets_at,
                )
            })
            .collect();
        assert_eq!(
            seen,
            [
                (Some("Session"), 12.5, Some(300), Some(1700000000)),
                (Some("Weekly"), 40., Some(10_080), Some(1700000000)),
                (Some("Weekly Opus"), 100., Some(10_080), None),
                (Some("Weekly Sonnet"), 0., Some(10_080), None),
            ]
        );
    }

    #[test]
    fn claude_usage_skips_windows_without_a_percentage_and_accepts_the_alternate_name() {
        let windows = claude(&json!({"rate_limits":{
            "five_hour":{"resets_at":1700000000},
            "seven_day":{"used_percentage":61,"resets_at":1700000000},
            "seven_day_opus":{"utilization":"high"},
            "seven_day_sonnet":{"utilization":7,"used_percentage":99}
        }}))
        .unwrap();
        let seen: Vec<_> = windows
            .iter()
            .map(|window| (window.label.as_deref(), window.used_percent))
            .collect();
        assert_eq!(
            seen,
            [(Some("Weekly"), 61.), (Some("Weekly Sonnet"), 7.)]
        );
    }

    #[test]
    fn claude_usage_without_rate_limits_is_unavailable() {
        assert!(claude(&json!({})).is_none());
        assert!(claude(&json!({"rate_limits":null})).is_none());
        assert!(claude(&json!({"rate_limits":[]})).is_none());
        // An answer that has the object but no known window is an answer: no windows.
        assert!(claude(&json!({"rate_limits":{}})).unwrap().is_empty());
    }

    #[test]
    fn codex_limits_prefer_the_codex_limit_id_and_fall_back_to_rate_limits() {
        let both = json!({
            "rateLimitsByLimitId":{"codex":{
                "primary":{"usedPercent":25,"windowDurationMins":300,"resetsAt":1700000000},
                "secondary":{"usedPercent":140,"windowDurationMins":10080,"resetsAt":"2023-11-14T22:13:20Z"}
            }},
            "rateLimits":{"primary":{"usedPercent":99,"windowDurationMins":1,"resetsAt":5}}
        });
        let windows = codex(&both);
        assert_eq!(windows.len(), 2);
        assert!(windows.iter().all(|window| window.label.is_none()));
        assert_eq!(windows[0].used_percent, 25.);
        assert_eq!(windows[0].duration_minutes, Some(300));
        assert_eq!(windows[0].resets_at, Some(1700000000));
        assert_eq!(windows[1].used_percent, 100.);
        assert_eq!(windows[1].duration_minutes, Some(10_080));
        assert_eq!(windows[1].resets_at, Some(1700000000));

        let fallback = json!({
            "rateLimitsByLimitId":{"other":{"primary":{"usedPercent":1}}},
            "rateLimits":{"secondary":{"usedPercent":62.5,"resetsAt":1700000000000u64}}
        });
        let windows = codex(&fallback);
        assert_eq!(windows.len(), 1);
        assert_eq!(windows[0].used_percent, 62.5);
        assert_eq!(windows[0].duration_minutes, None);
        assert_eq!(windows[0].resets_at, Some(1700000000));
    }

    #[test]
    fn codex_limits_with_no_known_window_are_empty() {
        assert!(codex(&json!({})).is_empty());
        assert!(codex(&Value::Null).is_empty());
        assert!(codex(&json!({"rateLimits":{"tertiary":{"usedPercent":5}}})).is_empty());
        assert!(codex(&json!({"rateLimits":{"primary":{"windowDurationMins":300}}})).is_empty());
    }

    #[test]
    fn timestamps_are_read_as_seconds_whatever_their_shape() {
        for raw in [
            json!(1700000000),
            json!(1700000000000u64),
            json!(1700000000.9),
            json!(1700000000900.5),
            json!("1700000000"),
            json!(" 1700000000000 "),
            json!("1700000000.9"),
            json!("2023-11-14T22:13:20Z"),
            json!("2023-11-14T23:13:20+01:00"),
        ] {
            assert_eq!(parse_timestamp(&raw), Some(1700000000), "{raw}");
        }
        for raw in [
            json!(null),
            json!("soon"),
            json!(""),
            json!(-5),
            json!(-5.5),
            json!("-5"),
            json!("NaN"),
            json!("inf"),
            json!(true),
            json!({"at":1700000000}),
        ] {
            assert_eq!(parse_timestamp(&raw), None, "{raw}");
        }
    }
}
