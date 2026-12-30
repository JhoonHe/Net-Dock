//! Repositorios SQLite base de NetDock.
//!
//! T-009 incluye los repositorios de `devices`, `device_events` y
//! `app_settings`. T-014 añade `speedtest` y T-016 añade `latency`.

pub mod devices;
pub mod events;
pub mod latency;
pub mod settings;
pub mod speedtest;
