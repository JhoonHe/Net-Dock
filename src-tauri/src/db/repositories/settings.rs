//! Repositorio SQLite de `app_settings` (pares clave/valor).

use rusqlite::{params, Connection, OptionalExtension, Row};
use serde::Serialize;

/// Fila persistida en la tabla `app_settings` (SPEC.md §4.2).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSetting {
    pub key: String,
    pub value: String,
    pub updated_at: String,
}

fn map_setting(row: &Row<'_>) -> rusqlite::Result<AppSetting> {
    Ok(AppSetting {
        key: row.get("key")?,
        value: row.get("value")?,
        updated_at: row.get("updated_at")?,
    })
}

/// Lee el valor serializado de una clave, si existe.
pub fn get(conn: &Connection, key: &str) -> rusqlite::Result<Option<String>> {
    conn.query_row(
        "SELECT value FROM app_settings WHERE key = ?1",
        params![key],
        |row| row.get(0),
    )
    .optional()
}

/// Inserta o actualiza el valor de una clave con su marca `updated_at`.
pub fn set(conn: &Connection, key: &str, value: &str, updated_at: &str) -> rusqlite::Result<()> {
    conn.execute(
        "INSERT INTO app_settings (key, value, updated_at)
         VALUES (?1, ?2, ?3)
         ON CONFLICT(key) DO UPDATE SET
            value = excluded.value,
            updated_at = excluded.updated_at",
        params![key, value, updated_at],
    )?;
    Ok(())
}

/// Lista todos los ajustes ordenados por clave.
pub fn list_all(conn: &Connection) -> rusqlite::Result<Vec<AppSetting>> {
    let mut stmt = conn.prepare(
        "SELECT key, value, updated_at FROM app_settings ORDER BY key ASC",
    )?;
    let rows = stmt.query_map([], map_setting)?;
    rows.collect()
}

/// Elimina una clave de ajustes. Devuelve `true` si existía.
pub fn delete(conn: &Connection, key: &str) -> rusqlite::Result<bool> {
    let affected = conn.execute(
        "DELETE FROM app_settings WHERE key = ?1",
        params![key],
    )?;
    Ok(affected > 0)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::open_in_memory;

    #[test]
    fn crud_basico_de_settings() {
        let conn = open_in_memory().expect("db en memoria");

        assert!(get(&conn, "theme").expect("leer inexistente").is_none());

        set(&conn, "theme", "\"dark\"", "2026-12-30T10:00:00Z").expect("insertar");
        assert_eq!(
            get(&conn, "theme").expect("leer"),
            Some("\"dark\"".to_string())
        );

        // Upsert de la misma clave.
        set(&conn, "theme", "\"light\"", "2026-12-30T10:01:00Z").expect("actualizar");
        assert_eq!(
            get(&conn, "theme").expect("leer actualizado"),
            Some("\"light\"".to_string())
        );

        set(&conn, "offline_grace_scans", "2", "2026-12-30T10:02:00Z").expect("insertar otra");
        let all = list_all(&conn).expect("listar");
        assert_eq!(all.len(), 2);
        assert_eq!(all[0].key, "offline_grace_scans");
        assert_eq!(all[1].key, "theme");
        assert_eq!(all[1].updated_at, "2026-12-30T10:01:00Z");

        assert!(delete(&conn, "theme").expect("eliminar"));
        assert!(get(&conn, "theme").expect("leer tras eliminar").is_none());
        assert!(!delete(&conn, "theme").expect("eliminar inexistente"));
    }
}
