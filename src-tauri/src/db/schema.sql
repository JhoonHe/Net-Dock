-- Esquema SQLite de NetDock (SPEC.md §4.2).
-- Las migraciones son idempotentes: se ejecutan en cada arranque de la app.

CREATE TABLE IF NOT EXISTS devices (
    mac_address      TEXT PRIMARY KEY,              -- Formato canónico AA:BB:CC:DD:EE:FF
    custom_name      TEXT,                          -- Alias asignado por el usuario
    hostname         TEXT,                          -- Nombre resuelto en LAN (si existe)
    last_ip          TEXT NOT NULL,                 -- Última IPv4 observada
    vendor           TEXT,                          -- Fabricante resuelto por OUI
    device_type      TEXT NOT NULL DEFAULT 'unknown',
    status           TEXT NOT NULL DEFAULT 'online' CHECK (status IN ('online', 'offline')),
    is_gateway       INTEGER NOT NULL DEFAULT 0 CHECK (is_gateway IN (0, 1)),
    is_local         INTEGER NOT NULL DEFAULT 0 CHECK (is_local IN (0, 1)),
    is_trusted       INTEGER NOT NULL DEFAULT 0 CHECK (is_trusted IN (0, 1)),
    missed_scans     INTEGER NOT NULL DEFAULT 0,    -- Contador para histéresis offline
    notes            TEXT,
    first_seen       TEXT NOT NULL,                 -- ISO-8601 UTC
    last_seen        TEXT NOT NULL                  -- ISO-8601 UTC
);

CREATE TABLE IF NOT EXISTS device_events (
    id               INTEGER PRIMARY KEY AUTOINCREMENT,
    mac_address      TEXT NOT NULL REFERENCES devices(mac_address) ON DELETE CASCADE,
    event_type       TEXT NOT NULL,                 -- new_device, ip_changed, came_online, went_offline
    details          TEXT,                          -- JSON o texto descriptivo
    acknowledged     INTEGER NOT NULL DEFAULT 0 CHECK (acknowledged IN (0, 1)),
    created_at       TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_device_events_ack_created
    ON device_events (acknowledged, created_at DESC);

CREATE TABLE IF NOT EXISTS speedtest_results (
    id               INTEGER PRIMARY KEY AUTOINCREMENT,
    download_mbps    REAL NOT NULL,
    upload_mbps      REAL NOT NULL,
    ping_ms          REAL NOT NULL,
    jitter_ms        REAL NOT NULL,
    packet_loss_pct  REAL DEFAULT 0,
    server_name      TEXT,
    server_location  TEXT,
    isp              TEXT,
    provider         TEXT NOT NULL DEFAULT 'cloudflare',
    created_at       TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_speedtest_created
    ON speedtest_results (created_at DESC);

CREATE TABLE IF NOT EXISTS latency_samples (
    id               INTEGER PRIMARY KEY AUTOINCREMENT,
    target           TEXT NOT NULL CHECK (target IN ('gateway', 'wan')),
    target_ip        TEXT NOT NULL,
    rtt_ms           REAL,                          -- NULL si hubo timeout
    success          INTEGER NOT NULL CHECK (success IN (0, 1)),
    recorded_at      TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_latency_target_time
    ON latency_samples (target, recorded_at DESC);

CREATE TABLE IF NOT EXISTS app_settings (
    key              TEXT PRIMARY KEY,
    value            TEXT NOT NULL,                 -- Valor serializado (JSON string)
    updated_at       TEXT NOT NULL
);
