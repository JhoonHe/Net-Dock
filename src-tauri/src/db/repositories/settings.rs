//! Repositorio SQLite de `app_settings` (pares clave/valor).

use rusqlite::{params, Connection, OptionalExtension, Row};
use serde::de::DeserializeOwned;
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

/// Lee y deserializa un ajuste almacenado como JSON.
///
/// Si el valor histórico no es JSON válido (p. ej. texto plano), devuelve `None`
/// para que el llamador aplique su valor por defecto.
pub fn get_json<T: DeserializeOwned>(
    conn: &Connection,
    key: &str,
) -> rusqlite::Result<Option<T>> {
    let Some(raw) = get(conn, key)? else {
        return Ok(None);
    };
    match serde_json::from_str::<T>(&raw) {
        Ok(value) => Ok(Some(value)),
        Err(_) => {
            let quoted = serde_json::to_string(&raw).unwrap_or_default();
            Ok(serde_json::from_str::<T>(&quoted).ok())
        }
    }
}

/// Serializa un ajuste como JSON y lo guarda con su marca `updated_at`.
pub fn set_json<T: Serialize>(
    conn: &Connection,
    key: &str,
    value: &T,
    updated_at: &str,
) -> rusqlite::Result<()> {
    let serialized = serde_json::to_string(value)
        .map_err(|error| rusqlite::Error::ToSqlConversionFailure(Box::new(error)))?;
    set(conn, key, &serialized, updated_at)
}

/// Devuelve el umbral de histéresis offline (`offline_grace_scans`).
///
/// Acepta valores JSON (`2`) o texto plano (`"2"`) y cae al valor por defecto
/// (`2`) si la clave no existe o es inválida.
pub fn get_offline_grace_scans(conn: &Connection, default: i64) -> rusqlite::Result<i64> {
    let fallback = if default >= 1 { default } else { 2 };
    let Some(raw) = get(conn, "offline_grace_scans")? else {
        return Ok(fallback);
    };
    let parsed = serde_json::from_str::<i64>(&raw)
        .ok()
        .or_else(|| raw.trim().parse::<i64>().ok());
    Ok(parsed.filter(|value| *value >= 1).unwrap_or(fallback))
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

    #[test]
    fn json_y_histeresis_offline() {
        let conn = open_in_memory().expect("db en memoria");

        assert_eq!(get_offline_grace_scans(&conn, 2).expect("default"), 2);

        set_json(&conn, "theme", &"light", "2026-12-30T10:00:00Z").expect("guardar tema");
        assert_eq!(
            get_json::<String>(&conn, "theme").expect("leer tema"),
            Some("light".to_string())
        );

        set_json(&conn, "offline_grace_scans", &3_i64, "2026-12-30T10:01:00Z")
            .expect("guardar histéresis");
        assert_eq!(get_offline_grace_scans(&conn, 2).expect("leer histéresis"), 3);

        // Valor histórico en texto plano.
        set(&conn, "offline_grace_scans", "4", "2026-12-30T10:02:00Z").unwrap();
        assert_eq!(get_offline_grace_scans(&conn, 2).expect("texto plano"), 4);

        // Valor inválido cae al default.
        set(&conn, "offline_grace_scans", "cero", "2026-12-30T10:03:00Z").unwrap();
        assert_eq!(get_offline_grace_scans(&conn, 2).expect("inválido"), 2);
    }
}
