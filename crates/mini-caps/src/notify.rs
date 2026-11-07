//! `notify` — island, toast and badge. These only emit events; the shell renders them.
use crate::util::*;
use mini_contract::*;
use serde_json::{json, Value};

pub struct NotifyCap;

const MAX_TEXT: usize = 500;

fn text_of(args: &Value) -> MiniResult<String> {
    let t = arg_str(args, "text")?;
    if t.chars().count() > MAX_TEXT {
        return Err(MiniError::invalid(format!(
            "`text` is longer than {MAX_TEXT} characters"
        )));
    }
    Ok(t.to_string())
}

impl Capability for NotifyCap {
    fn id(&self) -> &'static str {
        "notify"
    }
    fn ops(&self) -> &'static [&'static str] {
        &["island", "toast", "badge"]
    }
    fn op_side_effect(&self, _op: &str) -> SideEffect {
        SideEffect::None
    }
    fn call(&self, call: CapCall) -> BoxFuture<'static, MiniResult<CapOutput>> {
        Box::pin(async move {
            let app = app_id_of(&call);
            match call.op.as_str() {
                "island" => {
                    let state = arg_str(&call.args, "state")?;
                    if state.is_empty() || state.len() > 32 {
                        return Err(MiniError::invalid("`state` must be 1–32 characters"));
                    }
                    let text = text_of(&call.args)?;
                    let progress = match call.args.get("progress") {
                        None | Some(Value::Null) => Value::Null,
                        Some(v) => {
                            let f = v
                                .as_f64()
                                .filter(|f| f.is_finite() && (0.0..=1.0).contains(f));
                            match f {
                                Some(f) => json!(f),
                                None => {
                                    return Err(MiniError::invalid(
                                        "`progress` is a fraction between 0 and 1",
                                    ))
                                }
                            }
                        }
                    };
                    call.env.emit(
                        Event::new("island", json!({ "appId": app, "state": state, "text": text, "progress": progress }))
                            .for_app(&app),
                    );
                }
                "toast" => {
                    let text = text_of(&call.args)?;
                    let action = call.args.get("action").cloned().unwrap_or(Value::Null);
                    call.env.emit(
                        Event::new(
                            "toast",
                            json!({ "appId": app, "text": text, "action": action }),
                        )
                        .for_app(&app),
                    );
                }
                "badge" => {
                    let count = call
                        .args
                        .get("count")
                        .and_then(Value::as_u64)
                        .filter(|c| *c <= 1_000_000)
                        .ok_or_else(|| {
                            MiniError::invalid(
                                "`count` must be a whole number (0 clears the badge)",
                            )
                        })?;
                    // Persist so the shell can restore badges after a reload; failure is not fatal.
                    let _ = call.env.kv_set("core:badges", &app, &json!(count));
                    call.env.emit(
                        Event::new("badge", json!({ "appId": app, "count": count })).for_app(&app),
                    );
                }
                other => return Err(unknown_op("notify", other)),
            }
            json(json!({ "ok": true }))
        })
    }
}
