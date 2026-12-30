//! Repositorios SQLite base de NetDock.
//!
//! T-009 incluye los repositorios de `devices`, `device_events` y
//! `app_settings`. T-014 añade `speedtest`; el de latencia llegará en T-016.

pub mod devices;
pub mod events;
pub mod settings;
pub mod speedtest;
