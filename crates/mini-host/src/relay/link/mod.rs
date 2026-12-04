//! The link: one multiplexed WebSocket between a Mini client and a Mini server.
//!
//! Each side's first message is its hello, packed and unpacked by one-shot deflate contexts of its own
//! ([`hello_message`], [`read_hello`]); the multiplexer then starts fresh contexts for the rest of the link.
pub mod frame;
pub mod mux;
pub(crate) mod server;

pub use frame::*;
pub use mux::*;

/// What this Mini says about itself when a link opens.
pub fn local_hello() -> Hello {
    Hello {
        protocol: LINK_PROTOCOL,
        api: mini_contract::HOST_API_VERSION.into(),
        version: env!("CARGO_PKG_VERSION").into(),
        shell_build: crate::assets::shell_build_id().into(),
    }
}

/// The first message a side sends: `hello` alone, in a deflate context of its own.
pub fn hello_message(hello: Hello) -> Vec<u8> {
    Packer::new().pack(&[Frame::Hello(hello)])
}

/// The peer's hello, if `message` is a first message as [`hello_message`] makes it.
pub fn read_hello(message: &[u8]) -> Option<Hello> {
    match Unpacker::new().unpack(message).ok()?.as_slice() {
        [Frame::Hello(hello)] => Some(hello.clone()),
        _ => None,
    }
}
