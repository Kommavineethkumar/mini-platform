//! Account quota reads through the provider CLIs. Missing data remains unavailable.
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
}
