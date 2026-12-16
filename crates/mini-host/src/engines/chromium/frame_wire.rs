//! The binary form of a `webview.frame` event: a fixed little-endian header, the page id, the cursor, then the image
//! bytes as Chrome encoded them. It replaces base64 inside a JSON text message (a third more bytes on the wire, and an
//! `atob` plus a byte copy loop on the Browser's main thread for every frame). The Browser decodes it in
//! `apps/browser/src/engines/frameWire.ts`; the two must agree on this layout.
//!
//! ```text
//! offset size field
//!      0    4 magic "MWF1"
//!      4    1 mime         1 = image/jpeg, 2 = image/png
//!      5    1 flags        bit 0: `generation` is present
//!      6    1 id length    bytes of UTF-8
//!      7    1 cursor length bytes of UTF-8 (0 = none)
//!      8    4 seq          u32
//!     12    4 generation   u32 (0 when absent)
//!     16    4 width        u32, pixels
//!     20    4 height       u32, pixels
//!     24    4 scale        f32, pixels per CSS pixel
//!     28    4 offsetTop    f32 (NaN when absent)
//!     32    4 pageScale    f32 (NaN when absent)
//!     36    … id, cursor, image bytes
//! ```
use base64::Engine as _;
use serde_json::{Map, Value};

pub const MAGIC: &[u8; 4] = b"MWF1";
pub const HEADER_LEN: usize = 36;

fn mime_code(mime: &str) -> Option<u8> {
    match mime {
        "image/jpeg" => Some(1),
        "image/png" => Some(2),
        _ => None,
    }
}

fn f32_or_nan(v: &Value) -> f32 {
    v.as_f64().map(|x| x as f32).unwrap_or(f32::NAN)
}

/// The binary message for the fields of a `webview.frame` event (its payload as the engine builds it, with base64
/// `data`). `None` when the fields cannot be carried this way (an unknown mime, an id or cursor over 255 bytes, bad
/// base64); the caller then sends the text event as before.
pub fn encode_fields(payload: &Map<String, Value>) -> Option<Vec<u8>> {
    // A missing field reads as null, as indexing a `Value` would.
    let fields = |k: &str| payload.get(k).unwrap_or(&Value::Null);
    let id = fields("id").as_str()?;
    let cursor = fields("cursor").as_str().unwrap_or("");
    let mime = mime_code(fields("mime").as_str().unwrap_or("image/jpeg"))?;
    let (id_len, cursor_len) = (u8::try_from(id.len()).ok()?, u8::try_from(cursor.len()).ok()?);
    let data = fields("data").as_str()?;
    let generation = fields("generation").as_u64().and_then(|g| u32::try_from(g).ok());
    let u32_of = |k: &str| fields(k).as_u64().and_then(|n| u32::try_from(n).ok());
    let mut out = Vec::with_capacity(HEADER_LEN + id.len() + cursor.len() + data.len() / 4 * 3);
    out.extend_from_slice(MAGIC);
    out.push(mime);
    out.push(u8::from(generation.is_some()));
    out.push(id_len);
    out.push(cursor_len);
    out.extend_from_slice(&u32_of("seq")?.to_le_bytes());
    out.extend_from_slice(&generation.unwrap_or(0).to_le_bytes());
    out.extend_from_slice(&u32_of("width").unwrap_or(0).to_le_bytes());
    out.extend_from_slice(&u32_of("height").unwrap_or(0).to_le_bytes());
    out.extend_from_slice(&(fields("scale").as_f64().unwrap_or(1.0) as f32).to_le_bytes());
    out.extend_from_slice(&f32_or_nan(fields("offsetTop")).to_le_bytes());
    out.extend_from_slice(&f32_or_nan(fields("pageScale")).to_le_bytes());
    out.extend_from_slice(id.as_bytes());
    out.extend_from_slice(cursor.as_bytes());
    base64::engine::general_purpose::STANDARD.decode_vec(data, &mut out).ok()?;
    Some(out)
}

/// Single-pass binary encoder for raw `Page.screencastFrame` base64 data:
/// allocates one buffer, base64-decodes once directly into it, inspects JPEG/PNG dimensions
/// from the already-decoded bytes (no second base64 decode), and patches the 36-byte header in-place.
#[allow(clippy::too_many_arguments)]
pub fn encode_raw_frame(
    id: &str,
    seq: u64,
    generation: u64,
    mime_code: u8,
    b64_data: &str,
    device_w: Option<f64>,
    device_h: Option<f64>,
    asked_scale: f64,
    offset_top: Option<f64>,
    page_scale: Option<f64>,
) -> Option<Vec<u8>> {
    let id_len = u8::try_from(id.len()).ok()?;
    let seq_u32 = u32::try_from(seq).ok()?;
    let gen_u32 = u32::try_from(generation).ok()?;
    let decoded_est = (b64_data.len() / 4).saturating_mul(3).saturating_add(3);
    let img_off = HEADER_LEN + id.len();
    let mut out = Vec::with_capacity(img_off + decoded_est);
    out.extend_from_slice(MAGIC);
    out.push(mime_code);
    out.push(1); // flags: generation present
    out.push(id_len);
    out.push(0); // cursor_len: 0
    out.extend_from_slice(&seq_u32.to_le_bytes());
    out.extend_from_slice(&gen_u32.to_le_bytes());
    out.extend_from_slice(&[0u8; 12]); // width, height, scale patched after decode
    out.extend_from_slice(&offset_top.map_or(f32::NAN, |v| v as f32).to_le_bytes());
    out.extend_from_slice(&page_scale.map_or(f32::NAN, |v| v as f32).to_le_bytes());
    out.extend_from_slice(id.as_bytes());
    base64::engine::general_purpose::STANDARD.decode_vec(b64_data, &mut out).ok()?;

    let img_bytes = &out[img_off..];
    let css = |v: Option<f64>| v.filter(|v| v.is_finite() && *v >= 1.0);
    let (w, h, scale) = match (crate::engines::autoplan::image_size(img_bytes), css(device_w), css(device_h)) {
        (Some((w, h)), Some(dw), _) => {
            let s = ((w as f64 / dw) * 100.0).round() / 100.0;
            (w, h, if s.is_finite() && (0.25..=8.0).contains(&s) { s } else { asked_scale })
        }
        (Some((w, h)), None, _) => (w, h, asked_scale),
        (None, dw, dh) => (dw.map_or(0, |v| v.round() as u32), dh.map_or(0, |v| v.round() as u32), asked_scale),
    };
    out[16..20].copy_from_slice(&w.to_le_bytes());
    out[20..24].copy_from_slice(&h.to_le_bytes());
    out[24..28].copy_from_slice(&(scale as f32).to_le_bytes());
    Some(out)
}

/// Lazily reconstruct a text `webview.frame` JSON event from a binary `MWF1` buffer.
/// Only called if a legacy text-only WebSocket reads a binary-only `Frame`, avoiding retaining
/// a 300 KB base64 `serde_json::Value` AST in RAM for every frame.
pub fn binary_to_text_event(app_id: &str, b: &[u8]) -> Option<String> {
    if b.len() < HEADER_LEN || &b[0..4] != MAGIC {
        return None;
    }
    let mime = match b[4] {
        1 => "image/jpeg",
        2 => "image/png",
        _ => return None,
    };
    let has_gen = (b[5] & 1) != 0;
    let id_len = b[6] as usize;
    let cursor_len = b[7] as usize;
    let id_end = HEADER_LEN + id_len;
    let cursor_end = id_end + cursor_len;
    if cursor_end > b.len() {
        return None;
    }
    let id = std::str::from_utf8(&b[HEADER_LEN..id_end]).ok()?;
    let cursor = std::str::from_utf8(&b[id_end..cursor_end]).ok()?;
    let seq = u32::from_le_bytes(b[8..12].try_into().ok()?);
    let generation = u32::from_le_bytes(b[12..16].try_into().ok()?);
    let width = u32::from_le_bytes(b[16..20].try_into().ok()?);
    let height = u32::from_le_bytes(b[20..24].try_into().ok()?);
    let scale = f32::from_le_bytes(b[24..28].try_into().ok()?);
    let offset_top = f32::from_le_bytes(b[28..32].try_into().ok()?);
    let page_scale = f32::from_le_bytes(b[32..36].try_into().ok()?);
    let data = base64::engine::general_purpose::STANDARD.encode(&b[cursor_end..]);

    let mut payload = serde_json::Map::new();
    payload.insert("id".into(), Value::String(id.to_owned()));
    payload.insert("seq".into(), Value::from(seq));
    if has_gen {
        payload.insert("generation".into(), Value::from(generation));
    }
    payload.insert("mime".into(), Value::String(mime.to_owned()));
    payload.insert("data".into(), Value::String(data));
    payload.insert("width".into(), Value::from(width));
    payload.insert("height".into(), Value::from(height));
    payload.insert("scale".into(), Value::from(f64::from(scale)));
    if !cursor.is_empty() {
        payload.insert("cursor".into(), Value::String(cursor.to_owned()));
    }
    if !offset_top.is_nan() {
        payload.insert("offsetTop".into(), Value::from(f64::from(offset_top)));
    }
    if !page_scale.is_nan() {
        payload.insert("pageScale".into(), Value::from(f64::from(page_scale)));
    }
    let ev = mini_contract::Event::new(crate::state::FRAME_EVENT, Value::Object(payload)).for_app(app_id);
    serde_json::to_string(&ev).ok()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    /// The tests write the payload as a JSON object.
    fn encode_fields(fields: &Value) -> Option<Vec<u8>> {
        super::encode_fields(fields.as_object()?)
    }

    fn u32_at(b: &[u8], at: usize) -> u32 {
        u32::from_le_bytes(b[at..at + 4].try_into().unwrap())
    }
    fn f32_at(b: &[u8], at: usize) -> f32 {
        f32::from_le_bytes(b[at..at + 4].try_into().unwrap())
    }

    #[test]
    fn encodes_header_id_and_raw_image_bytes() {
        let jpeg = [0xFFu8, 0xD8, 0xFF, 0xE0, 0x00, 0x10];
        let data = base64::engine::general_purpose::STANDARD.encode(jpeg);
        let b = encode_fields(&json!({
            "id": "cr-7", "seq": 42, "generation": 3, "mime": "image/jpeg", "data": data,
            "width": 1600, "height": 1000, "scale": 2.0, "offsetTop": 0, "pageScale": 1.0,
        }))
        .unwrap();
        assert_eq!(&b[0..4], MAGIC);
        assert_eq!((b[4], b[5], b[6], b[7]), (1, 1, 4, 0));
        assert_eq!((u32_at(&b, 8), u32_at(&b, 12), u32_at(&b, 16), u32_at(&b, 20)), (42, 3, 1600, 1000));
        assert_eq!((f32_at(&b, 24), f32_at(&b, 28), f32_at(&b, 32)), (2.0, 0.0, 1.0));
        assert_eq!(&b[HEADER_LEN..HEADER_LEN + 4], b"cr-7");
        assert_eq!(&b[HEADER_LEN + 4..], &jpeg);
    }

    #[test]
    fn absent_generation_and_metadata_are_flagged_and_cursor_is_carried() {
        let b = encode_fields(&json!({"id": "a", "seq": 1, "mime": "image/png", "data": "", "width": 1, "height": 1, "scale": 1.0, "cursor": "text"})).unwrap();
        assert_eq!((b[4], b[5], b[6], b[7]), (2, 0, 1, 4));
        assert!(f32_at(&b, 28).is_nan() && f32_at(&b, 32).is_nan());
        assert_eq!(&b[HEADER_LEN..], b"atext");
    }

    #[test]
    fn falls_back_to_text_for_what_the_header_cannot_carry() {
        let ok = json!({"id": "a", "seq": 1, "mime": "image/jpeg", "data": "AAAA", "width": 1, "height": 1, "scale": 1.0});
        assert!(encode_fields(&ok).is_some());
        let mut v = ok.clone();
        v["mime"] = json!("image/webp");
        assert!(encode_fields(&v).is_none(), "unknown mime");
        let mut v = ok.clone();
        v["id"] = json!("x".repeat(256));
        assert!(encode_fields(&v).is_none(), "id over 255 bytes");
        let mut v = ok.clone();
        v["data"] = json!("not base64!");
        assert!(encode_fields(&v).is_none(), "bad base64");
        let mut v = ok;
        v.as_object_mut().unwrap().remove("seq");
        assert!(encode_fields(&v).is_none(), "no seq");
    }

    #[test]
    fn single_pass_encode_raw_frame_matches_encode_fields_and_reconstructs_text() {
        let mut jpeg = vec![0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, b'J', b'F', b'I', b'F', 0, 1, 1, 0, 0, 1, 0, 1, 0, 0];
        jpeg.extend([0xFF, 0xC0, 0x00, 0x11, 8]);
        jpeg.extend(1200u16.to_be_bytes());
        jpeg.extend(1600u16.to_be_bytes());
        jpeg.extend([3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1, 0xFF, 0xD9]);
        let b64 = base64::engine::general_purpose::STANDARD.encode(&jpeg);

        let raw = encode_raw_frame("cr_7", 42, 3, 1, &b64, Some(800.0), Some(600.0), 2.0, Some(0.0), Some(1.0)).unwrap();
        let fields = encode_fields(&json!({
            "id": "cr_7", "seq": 42, "generation": 3, "mime": "image/jpeg", "data": b64,
            "width": 1600, "height": 1200, "scale": 2.0, "offsetTop": 0.0, "pageScale": 1.0,
        }))
        .unwrap();
        assert_eq!(raw, fields);

        // Legacy text reconstruction from binary bytes produces a valid webview.frame JSON event
        let text = binary_to_text_event("dev.mini.browser", &raw).unwrap();
        let v: Value = serde_json::from_str(&text).unwrap();
        assert_eq!(v["type"], "webview.frame");
        assert_eq!(v["appId"], "dev.mini.browser");
        assert_eq!(v["id"], "cr_7");
        assert_eq!(v["seq"], 42);
        assert_eq!(v["generation"], 3);
        assert_eq!(v["width"], 1600);
        assert_eq!(v["height"], 1200);
        assert_eq!(v["data"], b64);
    }

    /// A 180 KB JPEG of 1600x1200 pixels (a typical screencast frame), as base64.
    fn full_size_frame() -> String {
        let mut jpeg = vec![0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, b'J', b'F', b'I', b'F', 0, 1, 1, 0, 0, 1, 0, 1, 0, 0];
        jpeg.extend([0xFF, 0xC0, 0x00, 0x11, 8]);
        jpeg.extend(1200u16.to_be_bytes());
        jpeg.extend(1600u16.to_be_bytes());
        jpeg.extend(vec![0x55u8; 180 * 1024]);
        jpeg.extend([0xFF, 0xD9]);
        base64::engine::general_purpose::STANDARD.encode(&jpeg)
    }

    /// The path `encode_raw_frame` replaced: geometry from a partial decode, a JSON payload holding a copy of the
    /// base64, then `encode_fields` decoding all of it again.
    fn old_path(b64: &str, seq: u64) -> Vec<u8> {
        let (w, h, s) = super::super::frame_geometry(b64, Some(800.0), Some(600.0), 2.0);
        let payload = json!({
            "id": "cr_bench", "seq": seq, "generation": 1, "mime": "image/jpeg", "data": b64.to_owned(),
            "width": w, "height": h, "scale": s, "offsetTop": 0.0, "pageScale": 1.0,
        });
        encode_fields(&payload).unwrap()
    }

    fn single_pass(b64: &str, seq: u64) -> Vec<u8> {
        encode_raw_frame("cr_bench", seq, 1, 1, b64, Some(800.0), Some(600.0), 2.0, Some(0.0), Some(1.0)).unwrap()
    }

    /// What the single pass is for, checked without a clock (the timing is `bench_single_pass_frame_wire_encoding`):
    /// on a full-size frame it gives exactly the old path's bytes, and it decodes straight into the one buffer it sized
    /// up front. That buffer has at most 5 bytes to spare (the estimate rounds up by 3, and up to 2 are `=` padding);
    /// one that had to grow during the decode would have about as much room again as it holds.
    #[test]
    fn single_pass_encoding_of_a_full_size_frame_matches_the_old_path_in_one_buffer() {
        let b64 = full_size_frame();
        let new = single_pass(&b64, 7);
        assert_eq!(new, old_path(&b64, 7));
        assert_eq!((u32_at(&new, 16), u32_at(&new, 20), f32_at(&new, 24)), (1600, 1200, 2.0));
        assert!(new.capacity() - new.len() <= 5, "grew while decoding: {} bytes in a buffer of {}", new.len(), new.capacity());
    }

    /// Before/after timing of the frame encoding. Wall-clock, so not part of the normal suite: on a busy machine (the
    /// full parallel lib run) a pause during either loop decides the comparison, and in a debug build the two are
    /// only about 5% apart.
    #[test]
    #[ignore = "bench: CARGO_PROFILE_RELEASE_LTO=off CARGO_PROFILE_RELEASE_CODEGEN_UNITS=16 cargo test -p mini-host --release --lib bench_single_pass_frame_wire_encoding -- --ignored --nocapture"]
    fn bench_single_pass_frame_wire_encoding() {
        use std::hint::black_box;
        use std::time::Instant;

        let b64 = full_size_frame();
        const N: u64 = 200;
        let t0 = Instant::now();
        for seq in 1..=N {
            black_box(old_path(black_box(&b64), seq));
        }
        let old_us = t0.elapsed().as_nanos() as f64 / (N as f64 * 1000.0);

        let t0 = Instant::now();
        for seq in 1..=N {
            black_box(single_pass(black_box(&b64), seq));
        }
        let new_us = t0.elapsed().as_nanos() as f64 / (N as f64 * 1000.0);

        println!(
            "FRAME_WIRE_BENCH | 180KB_jpeg_encode: {old_us:.1} us -> {new_us:.1} us ({:.2}x)",
            old_us / new_us.max(0.01),
        );
        assert!(new_us < old_us, "the single pass is slower: {old_us:.1} us -> {new_us:.1} us");
    }
}
