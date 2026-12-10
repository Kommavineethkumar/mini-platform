//! Channels: talk to Mini's agent from a messaging app (Telegram first).
//! Design: docs/superpowers/specs/2026-12-10-channels-design.md

pub mod adapter;
pub mod pairing;
pub mod secret;
pub mod state;
pub mod telegram;
pub mod text;
