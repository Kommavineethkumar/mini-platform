//! `system.read`: read-only numbers about this whole computer (CONTRACT § 3.14, AK7b).
//!
//! The partner of `host.metrics`, which is about Mini itself (§ 3.13): use `host.metrics` for "how much does Mini use" and
//! `system.read` for "how busy is this computer". Each app declares the **fields** it wants (`cpu`, `mem`, `disk`, `net`,
//! `procs`); the person approves the list at install and a call that names a field outside the grant is `forbidden`. The list
//! of programs (`procs`) is the only field that names other programs, and their command lines are never sent unless the call
//! asks for them with `cmd: true`, which also needs `procs`.
//!
//! Sampling is lazy and shared: nothing runs while nobody asks, CPU, memory and network are re-read at most twice a second,
//! disks every 5 seconds and processes every 2 seconds; a call inside those spans answers `cached: true`. One `read` op.
//! Rate limit: 40 calls per 10 seconds per app (409 `rate_limited`, like `host.metrics`).
//!
//! Reads `sysinfo`, which supports Linux, macOS and Windows; there is no per-platform code here.

use mini_contract::surfaces::SYSTEM_READ_FIELDS;
use mini_contract::{now_ms, Actor, BoxFuture, CapCall, CapOutput, Capability, ErrorCode, MiniError, MiniResult, SideEffect};
use serde_json::{json, Value};
use std::collections::{HashMap, VecDeque};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

pub const CAPABILITY: &str = "system.read";
const OPS: &[&str] = &["read"];
const FAST_EVERY: Duration = Duration::from_millis(500);
const DISK_EVERY: Duration = Duration::from_secs(5);
const PROCS_EVERY: Duration = Duration::from_secs(2);
const RATE_CALLS: usize = 40;
const RATE_WINDOW: Duration = Duration::from_secs(10);
const PROCS_DEFAULT: usize = 15;
const PROCS_MAX: usize = 50;
const DISKS_MAX: usize = 32;
const CMD_MAX: usize = 200;

/// Finite, rounded to two decimals: JSON has no NaN and a client should never have to check.
fn num(x: f64) -> f64 {
    if x.is_finite() { (x * 100.0).round() / 100.0 } else { 0.0 }
}

#[derive(Default)]
struct Sampler {
    sys: Option<sysinfo::System>,
    disks: Option<sysinfo::Disks>,
    nets: Option<sysinfo::Networks>,
    fast_at: Option<Instant>,
    disk_at: Option<Instant>,
    procs_at: Option<Instant>,
    procs_cmd: bool,
}

fn is_loopback(name: &str) -> bool {
    name == "lo" || name == "lo0" || name.starts_with("Loopback")
}

impl Sampler {
    fn sys(&mut self) -> Option<&mut sysinfo::System> {
        if self.sys.is_none() {
            self.sys = sysinfo::System::new().ok();
        }
        self.sys.as_mut()
    }

    /// Read the asked fields. Returns the JSON and whether anything was measured afresh.
    fn read(&mut self, fields: &[&str], top: usize, cmd: bool) -> (Value, bool) {
        let now = Instant::now();
        let mut out = serde_json::Map::new();
        let mut fresh = false;
        let want = |f: &str| fields.contains(&f);

        // CPU, memory and network share one sample.
        if want("cpu") || want("mem") || want("net") {
            let due = self.fast_at.is_none_or(|t| now.duration_since(t) >= FAST_EVERY);
            let first = self.fast_at.is_none();
            if due {
                if want("net") && self.nets.is_none() {
                    self.nets = sysinfo::Networks::new_with_refreshed_list().ok();
                }
                if let Some(sys) = self.sys() {
                    if want("cpu") {
                        sys.refresh_cpu_usage();
                        if first {
                            // The very first look has nothing to compare with: take two samples a moment apart.
                            std::thread::sleep(sysinfo::MINIMUM_CPU_UPDATE_INTERVAL);
                            sys.refresh_cpu_usage();
                        }
                    }
                    if want("mem") {
                        sys.refresh_memory();
                    }
                }
                if want("net") {
                    if let Some(n) = self.nets.as_mut() {
                        n.refresh(true);
                    }
                }
                self.fast_at = Some(Instant::now());
                fresh = true;
            }
        }
        if want("cpu") {
            let (percent, cores) = self.sys().map(|s| (s.global_cpu_usage() as f64, s.cpus().len())).unwrap_or((0.0, 0));
            let cores = if cores > 0 { cores } else { std::thread::available_parallelism().map(|n| n.get()).unwrap_or(1) };
            out.insert("cpu".into(), json!({ "percent": num(percent.clamp(0.0, 100.0)), "cores": cores }));
        }
        if want("mem") {
            let m = self.sys().map(|s| (s.total_memory(), s.used_memory(), s.available_memory(), s.total_swap(), s.used_swap())).unwrap_or_default();
            out.insert("mem".into(), json!({ "totalBytes": m.0, "usedBytes": m.1.min(m.0), "availableBytes": m.2, "swapTotalBytes": m.3, "swapUsedBytes": m.4 }));
        }
        if want("net") {
            let (mut rx, mut tx, mut trx, mut ttx) = (0u64, 0u64, 0u64, 0u64);
            if let Some(n) = self.nets.as_ref() {
                // Totals only: interface names, addresses and MACs are not sent.
                for (name, d) in n {
                    if is_loopback(&name.to_string_lossy()) {
                        continue;
                    }
                    rx = rx.saturating_add(d.received());
                    tx = tx.saturating_add(d.transmitted());
                    trx = trx.saturating_add(d.total_received());
                    ttx = ttx.saturating_add(d.total_transmitted());
                }
            }
            out.insert("net".into(), json!({ "receivedBytes": rx, "transmittedBytes": tx, "totalReceivedBytes": trx, "totalTransmittedBytes": ttx }));
        }
        if want("disk") {
            if self.disk_at.is_none_or(|t| now.duration_since(t) >= DISK_EVERY) || self.disks.is_none() {
                match self.disks.as_mut() {
                    Some(d) => d.refresh(true),
                    None => self.disks = sysinfo::Disks::new_with_refreshed_list().ok(),
                }
                self.disk_at = Some(Instant::now());
                fresh = true;
            }
            let list: Vec<Value> = self
                .disks
                .as_ref()
                .map(|d| {
                    d.iter()
                        .filter(|x| x.total_space() > 0)
                        .take(DISKS_MAX)
                        .map(|x| json!({ "mount": x.mount_point().to_string_lossy(), "fileSystem": x.file_system().to_string_lossy(), "totalBytes": x.total_space(), "availableBytes": x.available_space() }))
                        .collect()
                })
                .unwrap_or_default();
            out.insert("disk".into(), Value::Array(list));
        }
        if want("procs") {
            // A call that wants command lines needs them read; one that did not ask must never receive them.
            let due = self.procs_at.is_none_or(|t| now.duration_since(t) >= PROCS_EVERY) || (cmd && !self.procs_cmd);
            if due {
                let mut kind = sysinfo::ProcessRefreshKind::nothing().with_cpu().with_memory();
                if cmd {
                    kind = kind.with_cmd(sysinfo::UpdateKind::OnlyIfNotSet);
                }
                if let Some(sys) = self.sys() {
                    sys.refresh_processes_specifics(sysinfo::ProcessesToUpdate::All, true, kind);
                }
                self.procs_at = Some(Instant::now());
                self.procs_cmd = self.procs_cmd || cmd;
                fresh = true;
            }
            let mut rows: Vec<(u64, Value)> = Vec::new();
            if let Some(sys) = self.sys.as_ref() {
                for p in sys.processes().values() {
                    let mut row = json!({ "pid": p.pid().as_u32(), "name": p.name().to_string_lossy(), "cpu": num(p.cpu_usage() as f64), "rssBytes": p.memory() });
                    if cmd {
                        let line = p.cmd().iter().map(|a| a.to_string_lossy()).collect::<Vec<_>>().join(" ");
                        row["cmd"] = json!(line.chars().take(CMD_MAX).collect::<String>());
                    }
                    rows.push((p.memory(), row));
                }
            }
            rows.sort_by_key(|r| std::cmp::Reverse(r.0));
            out.insert(
                "procs".into(),
                Value::Array(rows.into_iter().take(top).map(|r| r.1).collect()),
            );
        }
        (Value::Object(out), fresh)
    }
}

pub struct SystemReadCap {
    sampler: Arc<Mutex<Sampler>>,
    rate: Mutex<HashMap<String, VecDeque<Instant>>>,
}

impl Default for SystemReadCap {
    fn default() -> Self {
        Self { sampler: Arc::new(Mutex::new(Sampler::default())), rate: Mutex::new(HashMap::new()) }
    }
}

impl SystemReadCap {
    fn check_rate(&self, who: &str) -> MiniResult<()> {
        let now = Instant::now();
        let mut m = self.rate.lock().unwrap();
        let q = m.entry(who.to_string()).or_default();
        while q.front().is_some_and(|t| now.duration_since(*t) > RATE_WINDOW) {
            q.pop_front();
        }
        if q.len() >= RATE_CALLS {
            let wait = RATE_WINDOW.saturating_sub(now.duration_since(*q.front().unwrap())).as_millis() as u64;
            return Err(MiniError::new(ErrorCode::Conflict, "Too many reads. Ask less often.").with_detail(json!({ "reason": "rate_limited", "retryAfterMs": wait + 50 })));
        }
        q.push_back(now);
        Ok(())
    }
}

/// The fields a call asks for, checked against the list the person approved.
fn asked_fields(args: &Value, constraints: &Value) -> MiniResult<Vec<&'static str>> {
    let asked: Vec<&str> = match args.get("fields") {
        Some(Value::Array(a)) => a.iter().filter_map(Value::as_str).collect(),
        _ => Vec::new(),
    };
    if asked.is_empty() {
        return Err(MiniError::invalid("fields is required: a list from cpu, mem, disk, net, procs."));
    }
    let granted: Vec<&str> = constraints.get("fields").and_then(Value::as_array).map(|a| a.iter().filter_map(Value::as_str).collect()).unwrap_or_default();
    let mut out: Vec<&'static str> = Vec::new();
    for f in asked {
        let Some(known) = SYSTEM_READ_FIELDS.iter().find(|k| **k == f) else {
            return Err(MiniError::invalid(format!("system.read has no field {f}: use cpu, mem, disk, net or procs.")));
        };
        if !granted.contains(known) {
            return Err(MiniError::forbidden(format!("This app was not given the system.read field {f}.")).with_detail(json!({ "reason": "field_not_declared", "field": f })));
        }
        if !out.contains(known) {
            out.push(known);
        }
    }
    Ok(out)
}

/// The install review sentence for the fields an app declares (CONTRACT § 3.14): every line says "this computer" and what is
/// read; the programs line says that it names other programs, and that command lines are a separate ask.
pub fn review_label(constraints: &serde_json::Map<String, Value>) -> String {
    let fields: Vec<&str> = constraints.get("fields").and_then(Value::as_array).map(|a| a.iter().filter_map(Value::as_str).collect()).unwrap_or_default();
    let mut parts: Vec<&str> = Vec::new();
    for (f, text) in [
        ("cpu", "how busy the processor is"),
        ("mem", "how much memory is in use"),
        ("disk", "how full the disks are"),
        ("net", "how much data the network moves"),
    ] {
        if fields.contains(&f) {
            parts.push(text);
        }
    }
    let mut s = if parts.is_empty() { "Read numbers about this computer".to_string() } else { format!("See {} on this computer (read only)", parts.join(", ")) };
    if fields.contains(&"procs") {
        s.push_str(if parts.is_empty() { ": the names, processor and memory of the programs that are running" } else { ", and the names, processor and memory of the programs that are running" });
        s.push_str(" (including programs other than Mini)");
    }
    s
}

/// Check a call's op and arguments against the approved fields: `(fields, top, cmd)`.
fn prepare(op: &str, args: &Value, constraints: &Value) -> MiniResult<(Vec<&'static str>, usize, bool)> {
    if op != "read" {
        return Err(MiniError::not_found(format!("system.read has no operation {op}.")));
    }
    let fields = asked_fields(args, constraints)?;
    let cmd = args.get("cmd").and_then(Value::as_bool) == Some(true);
    if cmd && !fields.contains(&"procs") {
        return Err(MiniError::invalid("cmd needs the procs field."));
    }
    let top = match args.get("top") {
        None | Some(Value::Null) => PROCS_DEFAULT,
        Some(v) => match v.as_u64() {
            Some(n) if (1..=PROCS_MAX as u64).contains(&n) => n as usize,
            _ => return Err(MiniError::invalid(format!("top must be a whole number from 1 to {PROCS_MAX}."))),
        },
    };
    Ok((fields, top, cmd))
}

impl Capability for SystemReadCap {
    fn id(&self) -> &'static str {
        CAPABILITY
    }
    fn ops(&self) -> &'static [&'static str] {
        OPS
    }
    fn op_side_effect(&self, _op: &str) -> SideEffect {
        SideEffect::None
    }
    fn call(&self, call: CapCall) -> BoxFuture<'static, MiniResult<CapOutput>> {
        let who = match &call.actor {
            Actor::App { app_id } | Actor::Agent { app_id, .. } => Ok(app_id.clone()),
            Actor::User | Actor::System => Ok("user".to_string()),
            _ => Err(MiniError::forbidden("Only an app can read this computer's resource use.")),
        };
        let gate = who.and_then(|w| self.check_rate(&w)).and_then(|_| prepare(&call.op, &call.args, &call.constraints));
        let sampler = self.sampler.clone();
        Box::pin(async move {
            let (fields, top, cmd) = gate?;
            let (mut v, fresh) = tokio::task::spawn_blocking(move || sampler.lock().unwrap().read(&fields, top, cmd))
                .await
                .map_err(|_| MiniError::internal("the sampler stopped"))?;
            v["t"] = json!(now_ms());
            v["cached"] = json!(!fresh);
            Ok(CapOutput::Json(v))
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// What a capability call does after the host's declared-and-granted check: validate, then sample.
    fn run(sampler: &mut Sampler, fields: Value, granted: Value, extra: Value) -> MiniResult<Value> {
        let mut args = json!({ "fields": fields });
        if let Value::Object(e) = extra {
            args.as_object_mut().unwrap().extend(e);
        }
        let (f, top, cmd) = prepare("read", &args, &json!({ "fields": granted }))?;
        Ok(sampler.read(&f, top, cmd).0)
    }

    fn all() -> Value {
        json!(["cpu", "mem", "disk", "net", "procs"])
    }

    #[test]
    fn cpu_and_mem_are_finite_numbers() {
        let mut s = Sampler::default();
        let v = run(&mut s, json!(["cpu", "mem"]), all(), json!({})).unwrap();
        let cpu = v["cpu"]["percent"].as_f64().unwrap();
        assert!(cpu.is_finite() && (0.0..=100.0).contains(&cpu), "{v}");
        assert!(v["cpu"]["cores"].as_u64().unwrap() >= 1);
        let m = &v["mem"];
        let (total, used) = (m["totalBytes"].as_u64().unwrap(), m["usedBytes"].as_u64().unwrap());
        assert!(total > 0 && used <= total, "{v}");
        assert!(m["availableBytes"].as_u64().is_some() && m["swapTotalBytes"].as_u64().is_some());
        assert!(v.get("disk").is_none() && v.get("net").is_none() && v.get("procs").is_none(), "only what was asked: {v}");
    }

    #[test]
    fn disk_and_net_have_the_documented_shape() {
        let mut s = Sampler::default();
        let v = run(&mut s, json!(["disk", "net"]), all(), json!({})).unwrap();
        assert!(v["disk"].is_array());
        for d in v["disk"].as_array().unwrap() {
            assert!(d["totalBytes"].as_u64().unwrap() >= d["availableBytes"].as_u64().unwrap());
            assert!(d["mount"].is_string());
        }
        for k in ["receivedBytes", "transmittedBytes", "totalReceivedBytes", "totalTransmittedBytes"] {
            assert!(v["net"][k].as_u64().is_some(), "{k}: {v}");
        }
        assert!(v["net"].get("interfaces").is_none(), "no interface names or addresses");
    }

    #[test]
    fn a_field_outside_the_grant_is_forbidden_and_unknown_is_invalid() {
        let mut s = Sampler::default();
        let e = run(&mut s, json!(["cpu", "procs"]), json!(["cpu", "mem"]), json!({})).unwrap_err();
        assert_eq!(e.code, ErrorCode::Forbidden);
        assert_eq!(e.detail.as_ref().unwrap()["field"], "procs");
        assert_eq!(run(&mut s, json!(["gpu"]), all(), json!({})).unwrap_err().code, ErrorCode::InvalidInput);
        assert_eq!(run(&mut s, json!([]), all(), json!({})).unwrap_err().code, ErrorCode::InvalidInput);
        assert_eq!(run(&mut s, json!(["cpu"]), json!([]), json!({})).unwrap_err().code, ErrorCode::Forbidden, "no granted fields at all");
        assert_eq!(prepare("write", &json!({}), &json!({})).unwrap_err().code, ErrorCode::NotFound);
    }

    #[test]
    fn command_lines_only_when_asked_and_only_with_procs() {
        let mut s = Sampler::default();
        let v = run(&mut s, json!(["procs"]), all(), json!({ "top": 5 })).unwrap();
        let rows = v["procs"].as_array().unwrap();
        assert!(!rows.is_empty() && rows.len() <= 5, "{v}");
        assert!(rows.iter().all(|r| r.get("cmd").is_none()), "no command lines unless asked: {v}");
        assert!(rows.iter().all(|r| r["pid"].as_u64().is_some() && r["rssBytes"].as_u64().is_some() && r["cpu"].as_f64().unwrap().is_finite()));
        let v = run(&mut s, json!(["procs"]), all(), json!({ "top": 5, "cmd": true })).unwrap();
        assert!(v["procs"].as_array().unwrap().iter().all(|r| r["cmd"].is_string()));
        // And asking again without cmd gives none, even though they were read a moment ago.
        let v = run(&mut s, json!(["procs"]), all(), json!({ "top": 5 })).unwrap();
        assert!(v["procs"].as_array().unwrap().iter().all(|r| r.get("cmd").is_none()));
        assert_eq!(run(&mut s, json!(["cpu"]), all(), json!({ "cmd": true })).unwrap_err().code, ErrorCode::InvalidInput, "cmd needs procs");
        assert_eq!(run(&mut s, json!(["procs"]), all(), json!({ "top": 0 })).unwrap_err().code, ErrorCode::InvalidInput);
    }

    #[test]
    fn a_second_read_inside_the_span_is_cached() {
        let mut s = Sampler::default();
        let f = ["mem"];
        assert!(s.read(&f, 1, false).1);
        assert!(!s.read(&f, 1, false).1);
    }

    #[test]
    fn the_rate_limit_answers_409_with_a_retry_time() {
        let cap = SystemReadCap::default();
        for _ in 0..RATE_CALLS {
            cap.check_rate("dev.t.a").unwrap();
        }
        let e = cap.check_rate("dev.t.a").unwrap_err();
        assert_eq!(e.code, ErrorCode::Conflict);
        assert_eq!(e.detail.unwrap()["reason"], "rate_limited");
        cap.check_rate("dev.t.b").unwrap();
    }
}
