use super::*;

pub async fn landing() -> Response {
    status_page(false)
}

pub(super) fn status_page(ended: bool) -> Response {
    let title = if ended {
        "This connection has ended"
    } else {
        "Your Mini, wherever you are"
    };
    let message = if ended {
        "This session expired, was stopped, or could not be found. Open Remote in Mini on your computer and create a fresh pairing link."
    } else {
        "On your computer, open Mini, choose Remote, then Pair a phone. Scan the QR code or open the pairing link on this device."
    };
    let html = format!(
        r#"<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light dark"><title>Mini Remote</title><style>:root{{font:16px/1.7 system-ui;background:#f3f5fa;color:#232b3e}}body{{margin:0;min-height:100svh;display:grid;place-items:center;padding:24px;box-sizing:border-box}}main{{max-width:480px;padding:40px;border:1px solid #8883;border-radius:28px;box-shadow:0 28px 100px #3331}}small{{letter-spacing:.16em;color:#8b80df}}h1{{font-size:34px;line-height:1.15;letter-spacing:-.04em}}p{{opacity:.75}}a,button{{font:inherit;background:#7568dc;color:white;border:0;border-radius:12px;padding:12px 22px;display:inline-block;text-decoration:none;cursor:pointer}}@media(prefers-color-scheme:dark){{:root{{background:#11151f;color:#edf0f7}}main{{background:#1b202e}}}}</style></head><body><main><small>MINI / REMOTE CONTROL</small><h1>{title}</h1><p>{message}</p><p>Keep Mini open and your computer awake while connecting. Access and session duration are chosen on your computer.</p><a href="/remote">Connection help</a></main></body></html>"#
    );
    (
        if ended {
            StatusCode::GONE
        } else {
            StatusCode::OK
        },
        [
            (header::CONTENT_TYPE, "text/html; charset=utf-8"),
            (header::CACHE_CONTROL, "no-store"),
        ],
        html,
    )
        .into_response()
}
