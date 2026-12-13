//! Wire frames of the link and the per-direction deflate that carries them.
//!
//! Layout: a 9-byte header (`u8 type`, `u32 BE stream`, `u32 BE length`) then the payload.
//! `Hello`, `Req` and `Res` payloads are JSON, `Rst` is UTF-8, `Window` is a `u32 BE`.
//! A stream opened with `ws: true` carries WebSocket messages, each as a 5-byte header (`u8 kind`:
//! `0x01` text, `0x02` binary; `u32 BE length`) then the message ([`ws_encode`], [`WsDecoder`]).
//! `Data` boundaries carry no meaning: a stream's data is a byte sequence the multiplexer splits by
//! `FRAME_MAX` and by credit, so a message may span several `Data` payloads and share one.
//!
//! One [`Packer::pack`] call is one binary WebSocket message: the frames' bytes through raw
//! deflate (no zlib header, level 6) ended with a sync flush, so the receiver can read the message
//! at once while the compression context lives for the whole link.

use bytes::{Buf, Bytes, BytesMut};
use flate2::{Compress, Compression, Decompress, FlushCompress, FlushDecompress, Status};
use serde::{Deserialize, Serialize};

pub const LINK_PROTOCOL: u32 = 1;
pub const PATH: &str = "/_relay/link";
/// Largest payload of one frame, for every frame type.
pub const FRAME_MAX: usize = 16 * 1024;
/// Per-stream receive credit a stream starts with.
pub const INITIAL_WINDOW: u32 = 256 * 1024;

const HEADER_LEN: usize = 9;
/// One message may not inflate to more than this, whatever its size on the wire.
const INFLATE_MAX: usize = 4 * 1024 * 1024;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Hello {
    pub protocol: u32,
    pub api: String,
    pub version: String,
    pub shell_build: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReqHead {
    pub method: String,
    /// Path with query.
    pub path: String,
    pub headers: Vec<(String, String)>,
    pub ws: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ResHead {
    pub status: u16,
    pub headers: Vec<(String, String)>,
}

#[derive(Debug, Clone, PartialEq)]
pub enum Frame {
    /// Type 0, stream 0.
    Hello(Hello),
    /// Type 1.
    Req { stream: u32, head: ReqHead },
    /// Type 2.
    Res { stream: u32, head: ResHead },
    /// Type 3.
    Data { stream: u32, bytes: Bytes },
    /// Type 4.
    End { stream: u32 },
    /// Type 5.
    Rst { stream: u32, reason: String },
    /// Type 6, stream 0.
    Ping,
    /// Type 7, stream 0.
    Pong,
    /// Type 8.
    Window { stream: u32, credit: u32 },
}

#[derive(Debug, PartialEq)]
pub enum FrameError {
    /// The header announces a payload over [`FRAME_MAX`].
    TooLarge,
    UnknownType(u8),
    /// The payload does not fit the frame type.
    BadPayload,
    /// The deflate stream is corrupt, or a message inflates past the limit.
    Inflate,
}

fn bad_payload<E>(_: E) -> FrameError {
    FrameError::BadPayload
}

/// Appends one frame to `out`. Callers keep every payload within [`FRAME_MAX`] (a `Data` payload by
/// chunking, a head by its size); a larger one trips a debug assertion, and in a release build is
/// written as is and refused by the peer's [`decode`].
pub fn encode(frame: &Frame, out: &mut Vec<u8>) {
    match frame {
        Frame::Hello(h) => encode_json(0, 0, h, out),
        Frame::Req { stream, head } => encode_json(1, *stream, head, out),
        Frame::Res { stream, head } => encode_json(2, *stream, head, out),
        Frame::Data { stream, bytes } => encode_slice(3, *stream, bytes, out),
        Frame::End { stream } => encode_slice(4, *stream, &[], out),
        Frame::Rst { stream, reason } => encode_slice(5, *stream, reason.as_bytes(), out),
        Frame::Ping => encode_slice(6, 0, &[], out),
        Frame::Pong => encode_slice(7, 0, &[], out),
        Frame::Window { stream, credit } => encode_slice(8, *stream, &credit.to_be_bytes(), out),
    }
}

#[inline]
fn encode_slice(ty: u8, stream: u32, payload: &[u8], out: &mut Vec<u8>) {
    debug_assert!(payload.len() <= FRAME_MAX, "frame payload over FRAME_MAX");
    out.reserve(HEADER_LEN + payload.len());
    out.push(ty);
    out.extend_from_slice(&stream.to_be_bytes());
    out.extend_from_slice(&(payload.len() as u32).to_be_bytes());
    out.extend_from_slice(payload);
}

#[inline]
fn encode_json<T: Serialize>(ty: u8, stream: u32, value: &T, out: &mut Vec<u8>) {
    out.reserve(HEADER_LEN + 128);
    out.push(ty);
    out.extend_from_slice(&stream.to_be_bytes());
    let len_pos = out.len();
    out.extend_from_slice(&[0u8; 4]);
    let start = out.len();
    // Plain structs of strings and numbers: serialization cannot fail.
    serde_json::to_writer(&mut *out, value).expect("link head serializes");
    let payload_len = out.len() - start;
    debug_assert!(payload_len <= FRAME_MAX, "frame payload over FRAME_MAX");
    out[len_pos..len_pos + 4].copy_from_slice(&(payload_len as u32).to_be_bytes());
}

/// Takes one frame off the front of `buf`. `Ok(None)` means more bytes are needed and nothing was
/// consumed. A bad type or an oversized length is refused from the header alone.
pub fn decode(buf: &mut BytesMut) -> Result<Option<Frame>, FrameError> {
    if buf.len() < HEADER_LEN {
        return Ok(None);
    }
    let ty = buf[0];
    let stream = u32::from_be_bytes([buf[1], buf[2], buf[3], buf[4]]);
    let len = u32::from_be_bytes([buf[5], buf[6], buf[7], buf[8]]) as usize;
    if ty > 8 {
        return Err(FrameError::UnknownType(ty));
    }
    if len > FRAME_MAX {
        return Err(FrameError::TooLarge);
    }
    if buf.len() < HEADER_LEN + len {
        return Ok(None);
    }
    buf.advance(HEADER_LEN);
    let payload = buf.split_to(len).freeze();
    let frame = match ty {
        0 | 6 | 7 if stream != 0 => return Err(FrameError::BadPayload),
        0 => Frame::Hello(serde_json::from_slice(&payload).map_err(bad_payload)?),
        1 => Frame::Req { stream, head: serde_json::from_slice(&payload).map_err(bad_payload)? },
        2 => Frame::Res { stream, head: serde_json::from_slice(&payload).map_err(bad_payload)? },
        3 => Frame::Data { stream, bytes: payload },
        4 | 6 | 7 if !payload.is_empty() => return Err(FrameError::BadPayload),
        4 => Frame::End { stream },
        5 => Frame::Rst {
            stream,
            reason: String::from_utf8(payload.to_vec()).map_err(bad_payload)?,
        },
        6 => Frame::Ping,
        7 => Frame::Pong,
        _ => {
            let credit: [u8; 4] = payload[..].try_into().map_err(bad_payload)?;
            Frame::Window { stream, credit: u32::from_be_bytes(credit) }
        }
    };
    Ok(Some(frame))
}

/// The sending half of one direction's compression: one deflate stream for the life of the link.
pub struct Packer {
    deflate: Compress,
    raw_buf: Vec<u8>,
    packed_hint: usize,
}

impl Default for Packer {
    fn default() -> Self {
        Self::new()
    }
}

impl Packer {
    pub fn new() -> Self {
        // Raw deflate level 6: maintains 99%+ compression on repetitive JSON/headers across the
        // persistent sliding window (minimizing cloud egress) while buffer reuse avoids per-call allocs.
        Self {
            deflate: Compress::new(Compression::new(6), false),
            raw_buf: Vec::with_capacity(FRAME_MAX + 256),
            packed_hint: 512,
        }
    }

    /// Encodes `frames` and compresses them into one message, ended with a sync flush.
    pub fn pack(&mut self, frames: &[Frame]) -> Vec<u8> {
        self.raw_buf.clear();
        for frame in frames {
            encode(frame, &mut self.raw_buf);
        }
        let init_cap = self.packed_hint.max(128).min(self.raw_buf.len() + 64);
        let mut out = Vec::with_capacity(init_cap);
        let mut input = &self.raw_buf[..];
        loop {
            let before = self.deflate.total_in();
            // Cannot fail on a stream that was never finished; stop rather than spin if it does.
            if self.deflate.compress_vec(input, &mut out, FlushCompress::Sync).is_err() {
                break;
            }
            input = &input[(self.deflate.total_in() - before) as usize..];
            // Output space left over after everything is consumed means the flush completed.
            if input.is_empty() && out.len() < out.capacity() {
                break;
            }
            out.reserve(4096);
        }
        // Adapt next allocation hint gently so steady-state messages fit in a single alloc without waste.
        let target = (out.len() + 64).clamp(128, 64 * 1024);
        self.packed_hint = (self.packed_hint * 3 + target) / 4;
        // Shrink scratch buffer back down if a single burst grew it unusually large.
        if self.raw_buf.capacity() > 256 * 1024 {
            self.raw_buf.shrink_to(FRAME_MAX + 256);
        }
        out
    }
}

/// The receiving half of one direction's compression. After an error the context is unusable and
/// the link must be closed.
pub struct Unpacker {
    inflate: Decompress,
    scratch: Box<[u8; 16 * 1024]>,
    inflated_hint: usize,
}

impl Default for Unpacker {
    fn default() -> Self {
        Self::new()
    }
}

impl Unpacker {
    pub fn new() -> Self {
        Self {
            inflate: Decompress::new(false),
            scratch: Box::new([0u8; 16 * 1024]),
            inflated_hint: 4 * 1024,
        }
    }

    /// Inflates one message and splits it into frames. Never panics on hostile input; output is
    /// bounded, a message inflating past 4 MiB is [`FrameError::Inflate`].
    pub fn unpack(&mut self, message: &[u8]) -> Result<Vec<Frame>, FrameError> {
        let cap = self.inflated_hint.max(message.len() * 4).clamp(256, 64 * 1024);
        let mut buf = BytesMut::with_capacity(cap);
        let mut input = message;
        loop {
            let (in0, out0) = (self.inflate.total_in(), self.inflate.total_out());
            let status = self
                .inflate
                .decompress(input, &mut self.scratch[..], FlushDecompress::Sync)
                .map_err(|_| FrameError::Inflate)?;
            let consumed = (self.inflate.total_in() - in0) as usize;
            let produced = (self.inflate.total_out() - out0) as usize;
            if buf.len() + produced > INFLATE_MAX {
                return Err(FrameError::Inflate);
            }
            buf.extend_from_slice(&self.scratch[..produced]);
            input = &input[consumed..];
            // A sync-flushed stream never ends; an end marker means the sender is not ours.
            if status == Status::StreamEnd {
                return Err(FrameError::Inflate);
            }
            if consumed == 0 && produced == 0 {
                // No progress: with nothing left to read the message is complete (the last chunk
                // may have filled exactly); with input left over the stream is stuck.
                if input.is_empty() {
                    break;
                }
                return Err(FrameError::Inflate);
            }
            // Every pass either makes progress or leaves the loop, and both input and output are
            // finite (output is capped above), so this terminates. A full chunk may have more
            // pending output, so it loops again even when the input is used up.
            if input.is_empty() && produced < self.scratch.len() {
                break;
            }
        }
        let inflated_len = buf.len();
        let target = (inflated_len + 64).clamp(256, 64 * 1024);
        self.inflated_hint = (self.inflated_hint * 3 + target) / 4;
        let mut frames = Vec::with_capacity(4);
        while let Some(frame) = decode(&mut buf)? {
            frames.push(frame);
        }
        // A message holds whole frames only.
        if !buf.is_empty() {
            return Err(FrameError::BadPayload);
        }
        Ok(frames)
    }
}

const WS_TEXT: u8 = 0x01;
const WS_BINARY: u8 = 0x02;
const WS_HEADER_LEN: usize = 5;
/// Largest WebSocket message a `ws: true` stream carries, as the host's own service sockets allow.
pub const WS_MESSAGE_MAX: usize = 64 * 1024 * 1024;

/// One WebSocket message on a `ws: true` stream. Control frames stay on their own side of the link.
#[derive(Debug, Clone, PartialEq)]
pub enum WsMessage {
    Text(String),
    Binary(Bytes),
}

/// Why a `ws: true` stream's data does not decode.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WsError {
    UnknownKind(u8),
    TooLarge,
    NotUtf8,
}

impl std::fmt::Display for WsError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            WsError::UnknownKind(kind) => write!(f, "unknown WebSocket message kind {kind}"),
            WsError::TooLarge => f.write_str("WebSocket message too large"),
            WsError::NotUtf8 => f.write_str("WebSocket text message is not UTF-8"),
        }
    }
}

impl std::error::Error for WsError {}

/// One message as stream data: header and body in one buffer, to be sent in one `send`.
/// Fails only for a message over [`WS_MESSAGE_MAX`].
pub fn ws_encode(message: &WsMessage) -> Result<Bytes, WsError> {
    let (kind, body) = match message {
        WsMessage::Text(text) => (WS_TEXT, text.as_bytes()),
        WsMessage::Binary(bytes) => (WS_BINARY, bytes.as_ref()),
    };
    if body.len() > WS_MESSAGE_MAX {
        return Err(WsError::TooLarge);
    }
    let mut out = Vec::with_capacity(WS_HEADER_LEN + body.len());
    out.push(kind);
    // At most `WS_MESSAGE_MAX`, so the length fits in a `u32`.
    out.extend_from_slice(&(body.len() as u32).to_be_bytes());
    out.extend_from_slice(body);
    Ok(out.into())
}

/// Reassembles the messages of a `ws: true` stream from its data, however the data was split.
/// Unusable after an error: the stream should be reset.
#[derive(Debug, Default)]
pub struct WsDecoder {
    buf: BytesMut,
}

impl WsDecoder {
    pub fn new() -> Self {
        Self::default()
    }

    /// Adds one chunk of stream data.
    pub fn push(&mut self, chunk: &[u8]) {
        self.buf.extend_from_slice(chunk);
    }

    /// Bytes held for messages that have not fully arrived.
    pub fn buffered(&self) -> usize {
        self.buf.len()
    }

    /// The next complete message, if one has arrived.
    pub fn next_message(&mut self) -> Result<Option<WsMessage>, WsError> {
        let Some(&kind) = self.buf.first() else {
            return Ok(None);
        };
        if kind != WS_TEXT && kind != WS_BINARY {
            return Err(WsError::UnknownKind(kind));
        }
        if self.buf.len() < WS_HEADER_LEN {
            return Ok(None);
        }
        let len = u32::from_be_bytes([self.buf[1], self.buf[2], self.buf[3], self.buf[4]]) as usize;
        if len > WS_MESSAGE_MAX {
            return Err(WsError::TooLarge);
        }
        if self.buf.len() < WS_HEADER_LEN + len {
            return Ok(None);
        }
        self.buf.advance(WS_HEADER_LEN);
        let body = self.buf.split_to(len).freeze();
        Ok(Some(if kind == WS_TEXT {
            WsMessage::Text(String::from_utf8(body.into()).map_err(|_| WsError::NotUtf8)?)
        } else {
            WsMessage::Binary(body)
        }))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use bytes::{Bytes, BytesMut};

    fn req() -> Frame {
        Frame::Req {
            stream: 3,
            head: ReqHead {
                method: "GET".into(),
                path: "/api/v1/status?x=1".into(),
                headers: vec![
                    ("accept".into(), "application/json".into()),
                    ("user-agent".into(), "mini-client/1".into()),
                ],
                ws: false,
            },
        }
    }

    fn every_frame() -> Vec<Frame> {
        vec![
            Frame::Hello(Hello {
                protocol: LINK_PROTOCOL,
                api: "v1".into(),
                version: "0.9.0".into(),
                shell_build: "abc123".into(),
            }),
            req(),
            Frame::Res {
                stream: 3,
                head: ResHead { status: 200, headers: vec![("content-type".into(), "text/plain".into())] },
            },
            Frame::Data { stream: 3, bytes: Bytes::from_static(b"\x01hello") },
            Frame::End { stream: 3 },
            Frame::Rst { stream: 5, reason: "gone \u{2014} bye".into() },
            Frame::Ping,
            Frame::Pong,
            Frame::Window { stream: 3, credit: 65_536 },
        ]
    }

    #[test]
    fn every_frame_type_round_trips_through_encode_and_decode() {
        let frames = every_frame();
        assert_eq!(frames.len(), 9);
        let mut wire = Vec::new();
        for f in &frames {
            encode(f, &mut wire);
        }
        let mut buf = BytesMut::from(&wire[..]);
        let mut got = Vec::new();
        while let Some(f) = decode(&mut buf).unwrap() {
            got.push(f);
        }
        assert_eq!(got, frames);
        assert!(buf.is_empty());
    }

    #[test]
    fn decode_returns_none_on_a_partial_frame_and_keeps_the_bytes() {
        let mut wire = Vec::new();
        encode(&req(), &mut wire);
        for cut in [0, 4, 9, wire.len() - 1] {
            let mut buf = BytesMut::from(&wire[..cut]);
            assert_eq!(decode(&mut buf), Ok(None), "cut at {cut}");
            assert_eq!(buf.len(), cut, "nothing consumed at {cut}");
        }
        let mut buf = BytesMut::from(&wire[..]);
        assert_eq!(decode(&mut buf).unwrap(), Some(req()));
    }

    #[test]
    fn a_payload_over_frame_max_is_rejected() {
        // Only the header has arrived: the length alone must be enough to refuse.
        let mut header = vec![3u8];
        header.extend_from_slice(&1u32.to_be_bytes());
        header.extend_from_slice(&((FRAME_MAX as u32) + 1).to_be_bytes());
        let mut buf = BytesMut::from(&header[..]);
        assert_eq!(decode(&mut buf), Err(FrameError::TooLarge));

        let mut at_max = vec![3u8];
        at_max.extend_from_slice(&1u32.to_be_bytes());
        at_max.extend_from_slice(&(FRAME_MAX as u32).to_be_bytes());
        let mut buf = BytesMut::from(&at_max[..]);
        assert_eq!(decode(&mut buf), Ok(None));
    }

    #[test]
    fn an_unknown_type_is_rejected() {
        let mut wire = vec![9u8];
        wire.extend_from_slice(&0u32.to_be_bytes());
        wire.extend_from_slice(&0u32.to_be_bytes());
        let mut buf = BytesMut::from(&wire[..]);
        assert_eq!(decode(&mut buf), Err(FrameError::UnknownType(9)));
    }

    #[test]
    fn malformed_payloads_are_rejected() {
        let frame = |ty: u8, payload: &[u8]| {
            let mut w = vec![ty];
            w.extend_from_slice(&0u32.to_be_bytes());
            w.extend_from_slice(&(payload.len() as u32).to_be_bytes());
            w.extend_from_slice(payload);
            BytesMut::from(&w[..])
        };
        assert_eq!(decode(&mut frame(1, b"not json")), Err(FrameError::BadPayload));
        assert_eq!(decode(&mut frame(5, &[0xff, 0xfe])), Err(FrameError::BadPayload));
        assert_eq!(decode(&mut frame(8, &[0, 0, 1])), Err(FrameError::BadPayload));
        assert_eq!(decode(&mut frame(4, b"x")), Err(FrameError::BadPayload));
        assert_eq!(decode(&mut frame(6, b"x")), Err(FrameError::BadPayload));
    }

    #[test]
    fn two_packed_messages_unpack_in_order_with_one_context() {
        let mut packer = Packer::new();
        let first = packer.pack(&[req(), Frame::Ping]);
        let second = packer.pack(&[req()]);
        let mut unpacker = Unpacker::new();
        assert_eq!(unpacker.unpack(&first).unwrap(), vec![req(), Frame::Ping]);
        assert_eq!(unpacker.unpack(&second).unwrap(), vec![req()]);

        // The second message leans on the first's dictionary: a fresh context cannot read it.
        assert!(Unpacker::new().unpack(&second).map_or(true, |f| f != vec![req()]));
    }

    #[test]
    fn repeated_headers_shrink_after_the_first_message() {
        let mut packer = Packer::new();
        let first = packer.pack(&[req()]);
        let second = packer.pack(&[req()]);
        assert!(second.len() < first.len() / 2, "first {} second {}", first.len(), second.len());
    }

    #[test]
    fn garbage_fails_to_unpack_without_panicking() {
        let mut unpacker = Unpacker::new();
        assert_eq!(unpacker.unpack(&[0xff, 0xff, 0xff, 0xff]), Err(FrameError::Inflate));
    }

    #[test]
    fn a_message_that_inflates_past_the_limit_is_refused() {
        let zeros = Bytes::from(vec![0u8; FRAME_MAX]);
        // 5 MiB of zeros deflates to a few KiB but would inflate past the 4 MiB cap.
        let frames: Vec<Frame> =
            (0..320).map(|_| Frame::Data { stream: 1, bytes: zeros.clone() }).collect();
        let message = Packer::new().pack(&frames);
        assert!(message.len() < 64 * 1024, "bomb is small on the wire: {}", message.len());
        assert_eq!(Unpacker::new().unpack(&message), Err(FrameError::Inflate));

        // Just under the cap is fine.
        let ok: Vec<Frame> =
            (0..200).map(|_| Frame::Data { stream: 1, bytes: zeros.clone() }).collect();
        let message = Packer::new().pack(&ok);
        assert_eq!(Unpacker::new().unpack(&message).unwrap().len(), 200);
    }

    #[test]
    fn a_message_inflating_to_an_exact_chunk_multiple_unpacks() {
        // 9-byte header + 16375 payload = exactly one 16 KiB inflate chunk.
        let noisy = |seed: u32| -> Bytes {
            let mut x = seed;
            Bytes::from(
                (0..16375)
                    .map(|_| {
                        x = x.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
                        (x >> 24) as u8
                    })
                    .collect::<Vec<u8>>(),
            )
        };
        let one = vec![Frame::Data { stream: 1, bytes: noisy(1) }];
        let two = vec![
            Frame::Data { stream: 1, bytes: Bytes::from(vec![7u8; 16375]) },
            Frame::Data { stream: 2, bytes: noisy(2) },
        ];
        let ping = vec![Frame::Ping];
        let (mut packer, mut unpacker) = (Packer::new(), Unpacker::new());
        for frames in [one, two, ping] {
            let message = packer.pack(&frames);
            assert_eq!(unpacker.unpack(&message).unwrap(), frames);
        }
    }

    #[test]
    fn ws_messages_survive_any_split_of_the_stream_data() {
        let messages = [
            WsMessage::Text("echo hi\n".into()),
            WsMessage::Binary(Bytes::from(vec![7u8; 3 * FRAME_MAX + 5])),
            WsMessage::Text(String::new()),
            WsMessage::Binary(Bytes::new()),
        ];
        let data: Vec<u8> = messages.iter().flat_map(|m| ws_encode(m).unwrap()).collect();
        for split in [1, 4, 5, 6, 1000, FRAME_MAX, data.len()] {
            let mut decoder = WsDecoder::new();
            let mut out = Vec::new();
            for chunk in data.chunks(split) {
                decoder.push(chunk);
                while let Some(message) = decoder.next_message().unwrap() {
                    out.push(message);
                }
            }
            assert_eq!(out, messages, "split {split}");
        }
    }

    #[test]
    fn ws_data_that_cannot_be_a_message_is_refused_early() {
        let mut decoder = WsDecoder::new();
        decoder.push(&[9]);
        assert_eq!(decoder.next_message(), Err(WsError::UnknownKind(9)));
        let mut decoder = WsDecoder::new();
        decoder.push(&[WS_BINARY]);
        decoder.push(&(WS_MESSAGE_MAX as u32 + 1).to_be_bytes());
        assert_eq!(decoder.next_message(), Err(WsError::TooLarge));
        let mut decoder = WsDecoder::new();
        decoder.push(&[WS_TEXT, 0, 0, 0, 1, 0xff]);
        assert_eq!(decoder.next_message(), Err(WsError::NotUtf8));
    }

    #[test]
    #[ignore = "Relay link framing benchmark: CARGO_PROFILE_RELEASE_LTO=off CARGO_PROFILE_RELEASE_CODEGEN_UNITS=16 cargo test -p mini-host --release --lib bench_relay_link_pack_unpack -- --ignored --nocapture"]
    fn bench_relay_link_pack_unpack() {
        use std::time::Instant;
        let payload_json = Bytes::from(format!(
            r#"{{"items":[{}],"meta":{{"org":"org_1","cursor":987654,"more":false}}}}"#,
            (0..64)
                .map(|i| format!(
                    r#"{{"id":"msg_{i}","author":"u_{}","body":"collaborative relay message payload {i}","ts":1780000000{i:03}}}"#,
                    i % 8
                ))
                .collect::<Vec<_>>()
                .join(",")
        ));
        let frames = vec![
            Frame::Res {
                stream: 1,
                head: ResHead {
                    status: 200,
                    headers: vec![
                        ("content-type".into(), "application/json".into()),
                        ("cache-control".into(), "no-store".into()),
                    ],
                },
            },
            Frame::Data { stream: 1, bytes: payload_json.clone() },
            Frame::End { stream: 1 },
        ];

        let mut packer = Packer::new();
        let mut unpacker = Unpacker::new();
        let iters = 3_000usize;
        let mut raw_total = 0usize;
        let mut wire_total = 0usize;
        let mut lat_ns = Vec::with_capacity(iters);

        let t0 = Instant::now();
        for _ in 0..iters {
            let ts = Instant::now();
            let packed = packer.pack(&frames);
            wire_total += packed.len();
            raw_total += payload_json.len();
            let unpacked = unpacker.unpack(&packed).unwrap();
            assert_eq!(unpacked.len(), 3);
            lat_ns.push(ts.elapsed().as_nanos());
        }
        let el = t0.elapsed();
        lat_ns.sort_unstable();
        let pct = |v: &[u128], q: f64| v[((v.len() - 1) as f64 * q).round() as usize] as f64 / 1000.0;
        println!(
            "BENCH R3_relay_link_pack_unpack ({iters} msgs, payload={}B):\n  \
             throughput={:.0} msg/s ({:.1} MiB/s raw) | p50={:.1}us p99={:.1}us | wire_ratio={:.2}% ({:.2}MiB -> {:.2}MiB)",
            payload_json.len(),
            iters as f64 / el.as_secs_f64(),
            raw_total as f64 / (1024.0 * 1024.0) / el.as_secs_f64(),
            pct(&lat_ns, 0.50),
            pct(&lat_ns, 0.99),
            (wire_total as f64 / raw_total as f64) * 100.0,
            raw_total as f64 / (1024.0 * 1024.0),
            wire_total as f64 / (1024.0 * 1024.0),
        );
    }
}
