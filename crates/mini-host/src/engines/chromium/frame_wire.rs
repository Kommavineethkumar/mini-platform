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
}
