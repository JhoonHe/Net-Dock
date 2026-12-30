//! Persistencia SQLite de NetDock: conexión, PRAGMAs y migraciones.
//!
//! La base se ubica en `<app_data_dir>/netdock.db` (SPEC.md §4.2), con
//! `journal_mode = WAL`, `synchronous = NORMAL`, `foreign_keys = ON` y
//! `busy_timeout = 5000`. Las migraciones se ejecutan desde `schema.sql` y
//! son idempotentes en cada arranque.

use std::fmt;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard};

use rusqlite::Connection;

pub mod repositories;

/// DDL completo de la base (SPEC.md §4.2).
pub const SCHEMA_SQL: &str = include_str!("schema.sql");

/// Nombre del archivo de base de datos dentro de `app_data_dir`.
pub const DATABASE_FILE_NAME: &str = "netdock.db";

/// Error de inicialización o acceso a la base de datos.
#[derive(Debug)]
pub enum DbError {
    Sqlite(rusqlite::Error),
    Io(std::io::Error),
}

impl fmt::Display for DbError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            DbError::Sqlite(error) => write!(f, "error de SQLite: {error}"),
            DbError::Io(error) => write!(f, "error de E/S al preparar la base de datos: {error}"),
        }
    }
}

impl std::error::Error for DbError {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        match self {
            DbError::Sqlite(error) => Some(error),
            DbError::Io(error) => Some(error),
        }
    }
}

impl From<rusqlite::Error> for DbError {
    fn from(error: rusqlite::Error) -> Self {
        DbError::Sqlite(error)
    }
}

impl From<std::io::Error> for DbError {
    fn from(error: std::io::Error) -> Self {
        DbError::Io(error)
    }
}

/// Ruta de la base de datos dentro de `app_data_dir`.
pub fn database_path(app_data_dir: &Path) -> PathBuf {
    app_data_dir.join(DATABASE_FILE_NAME)
}

/// Aplica los PRAGMAs de conexión y de rendimiento/concurrencia (SPEC.md §4.2).
pub fn configure_connection(conn: &Connection) -> Result<(), DbError> {
    conn.execute_batch(
        "PRAGMA journal_mode = WAL;
         PRAGMA synchronous = NORMAL;
         PRAGMA foreign_keys = ON;
         PRAGMA busy_timeout = 5000;",
    )?;
    Ok(())
}

/// Ejecuta las migraciones definidas en `schema.sql`.
///
/// El DDL usa `CREATE TABLE/INDEX IF NOT EXISTS`, por lo que puede invocarse
/// repetidamente sin perder datos ni duplicar estructuras.
pub fn apply_migrations(conn: &Connection) -> Result<(), DbError> {
    conn.execute_batch(SCHEMA_SQL)?;
    Ok(())
}

/// Crea la carpeta si hace falta, abre `netdock.db`, configura PRAGMAs y migra.
pub fn init_database(app_data_dir: &Path) -> Result<Database, DbError> {
    Database::open(&database_path(app_data_dir))
}

/// Abre una conexión en memoria con PRAGMAs y migraciones aplicadas (tests).
pub fn open_in_memory() -> Result<Connection, DbError> {
    let conn = Connection::open_in_memory()?;
    configure_connection(&conn)?;
    apply_migrations(&conn)?;
    Ok(conn)
}

/// Conexión SQLite compartida y protegida para el estado de la aplicación.
pub struct Database {
    conn: Mutex<Connection>,
}

impl Database {
    /// Abre (o crea) la base en `path`, configura PRAGMAs y aplica migraciones.
    pub fn open(path: &Path) -> Result<Self, DbError> {
        if let Some(parent) = path.parent() {
            if !parent.as_os_str().is_empty() {
                fs::create_dir_all(parent)?;
            }
        }
        let conn = Connection::open(path)?;
        configure_connection(&conn)?;
        apply_migrations(&conn)?;
        Ok(Self {
            conn: Mutex::new(conn),
        })
    }

    /// Crea una base efímera en memoria con el esquema ya migrado.
    pub fn open_in_memory() -> Result<Self, DbError> {
        let conn = Connection::open_in_memory()?;
        configure_connection(&conn)?;
        apply_migrations(&conn)?;
        Ok(Self {
            conn: Mutex::new(conn),
        })
    }

    /// Obtiene el candado de la conexión subyacente.
    pub fn lock(&self) -> MutexGuard<'_, Connection> {
        self.conn.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn temp_dir(label: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("reloj válido")
            .as_nanos();
        std::env::temp_dir().join(format!(
            "netdock-test-{label}-{}-{nanos}",
            std::process::id()
        ))
    }

    fn table_exists(conn: &Connection, name: &str) -> bool {
        let count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = ?1",
                [name],
                |row| row.get(0),
            )
            .expect("consulta sqlite_master");
        count == 1
    }

    fn index_exists(conn: &Connection, name: &str) -> bool {
        let count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM sqlite_master WHERE type = 'index' AND name = ?1",
                [name],
                |row| row.get(0),
            )
            .expect("consulta sqlite_master");
        count == 1
    }

    #[test]
    fn migraciones_son_idempotentes_y_crean_esquema_completo() {
        let conn = Connection::open_in_memory().expect("db en memoria");
        configure_connection(&conn).expect("pragmas");

        apply_migrations(&conn).expect("primera migración");
        apply_migrations(&conn).expect("segunda migración");
        apply_migrations(&conn).expect("tercera migración");

        for table in [
            "devices",
            "device_events",
            "speedtest_results",
            "latency_samples",
            "app_settings",
        ] {
            assert!(table_exists(&conn, table), "falta tabla {table}");
        }

        for index in [
            "idx_device_events_ack_created",
            "idx_speedtest_created",
            "idx_latency_target_time",
        ] {
            assert!(index_exists(&conn, index), "falta índice {index}");
        }
    }

    #[test]
    fn restricciones_check_y_claves_foraneas_estan_activas() {
        let conn = open_in_memory().expect("db en memoria");

        // Estado inválido rechazado por CHECK.
        let invalid_status = conn.execute(
            "INSERT INTO devices (mac_address, last_ip, status, first_seen, last_seen)
             VALUES ('AA:BB:CC:DD:EE:01', '192.168.1.2', 'paused', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')",
            [],
        );
        assert!(invalid_status.is_err(), "status inválido debe fallar");

        // Evento para MAC inexistente rechazado por FK.
        let orphan_event = conn.execute(
            "INSERT INTO device_events (mac_address, event_type, created_at)
             VALUES ('FF:FF:FF:FF:FF:FF', 'new_device', '2026-01-01T00:00:00Z')",
            [],
        );
        assert!(orphan_event.is_err(), "FK debe rechazar evento huérfano");
    }

    #[test]
    fn init_database_crea_archivo_con_wal_y_pragmas() {
        let dir = temp_dir("wal");
        let database = init_database(&dir).expect("inicializar base");
        let db_path = database_path(&dir);
        assert!(db_path.exists(), "netdock.db debe existir tras inicializar");

        let conn = database.lock();
        let journal_mode: String = conn
            .query_row("PRAGMA journal_mode", [], |row| row.get(0))
            .expect("journal_mode");
        assert_eq!(journal_mode.to_lowercase(), "wal");

        let foreign_keys: i64 = conn
            .query_row("PRAGMA foreign_keys", [], |row| row.get(0))
            .expect("foreign_keys");
        assert_eq!(foreign_keys, 1);

        let synchronous: i64 = conn
            .query_row("PRAGMA synchronous", [], |row| row.get(0))
            .expect("synchronous");
        assert_eq!(synchronous, 1); // NORMAL

        let busy_timeout: i64 = conn
            .query_row("PRAGMA busy_timeout", [], |row| row.get(0))
            .expect("busy_timeout");
        assert_eq!(busy_timeout, 5000);

        drop(conn);
        drop(database);

        // Segundo arranque sobre el mismo archivo: idempotente.
        let reopened = init_database(&dir).expect("reabrir base");
        {
            let conn = reopened.lock();
            let devices_count: i64 = conn
                .query_row(
                    "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = 'devices'",
                    [],
                    |row| row.get(0),
                )
                .expect("consulta devices");
            assert_eq!(devices_count, 1);
        }
        drop(reopened);
        let _ = fs::remove_dir_all(&dir);
    }
}
