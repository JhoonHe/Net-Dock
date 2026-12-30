//! Repositorio SQLite de `latency_samples` (SPEC.md §4.2 y §4.4).

use rusqlite::types::Value;
use rusqlite::{params, params_from_iter, Connection, OptionalExtension, Row};
use serde::Serialize;

/// Muestra persistida de latencia (`LatencySample` del contrato IPC).
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LatencySample {
    pub id: i64,
    pub target: String,
    pub target_ip: String,
    pub rtt_ms: Option<f64>,
    pub success: bool,
    pub recorded_at: String,
}

/// Datos de entrada para insertar una muestra de latencia.
#[derive(Debug, Clone, PartialEq)]
pub struct NewLatencySample {
    pub target: String,
    pub target_ip: String,
    pub rtt_ms: Option<f64>,
    pub success: bool,
    pub recorded_at: String,
}

const SAMPLE_COLUMNS: &str =
    "id, target, target_ip, rtt_ms, success, recorded_at";

fn map_sample(row: &Row<'_>) -> rusqlite::Result<LatencySample> {
    let success: i64 = row.get("success")?;
    Ok(LatencySample {
        id: row.get("id")?,
        target: row.get("target")?,
        target_ip: row.get("target_ip")?,
        rtt_ms: row.get("rtt_ms")?,
        success: success != 0,
        recorded_at: row.get("recorded_at")?,
    })
}

/// Marca de tiempo UTC actual con el mismo formato ISO-8601 del esquema.
pub fn utc_now(conn: &Connection) -> rusqlite::Result<String> {
    conn.query_row(
        "SELECT strftime('%Y-%m-%dT%H:%M:%SZ', 'now')",
        [],
        |row| row.get(0),
    )
}

/// Inserta una muestra (éxito con RTT o timeout con `rtt_ms = NULL`) y la
/// devuelve con su `id` asignado.
pub fn insert(conn: &Connection, entry: &NewLatencySample) -> rusqlite::Result<LatencySample> {
    let success = if entry.success { 1_i64 } else { 0_i64 };
    conn.execute(
        "INSERT INTO latency_samples (target, target_ip, rtt_ms, success, recorded_at)
         VALUES (?1, ?2, ?3, ?4, ?5)",
        params![
            entry.target,
            entry.target_ip,
            entry.rtt_ms,
            success,
            entry.recorded_at,
        ],
    )?;
    let id = conn.last_insert_rowid();
    get_by_id(conn, id)?.ok_or(rusqlite::Error::QueryReturnedNoRows)
}

/// Busca una muestra por su identificador.
pub fn get_by_id(conn: &Connection, id: i64) -> rusqlite::Result<Option<LatencySample>> {
    let sql = format!("SELECT {SAMPLE_COLUMNS} FROM latency_samples WHERE id = ?1");
    conn.query_row(&sql, params![id], map_sample).optional()
}

/// Lista muestras recientes con filtros opcionales de objetivo y ventana.
///
/// `window_minutes` limita a las muestras registradas dentro de los últimos N
/// minutos respecto al reloj de SQLite. El orden es más reciente primero.
pub fn list_recent(
    conn: &Connection,
    target: Option<&str>,
    window_minutes: Option<i64>,
) -> rusqlite::Result<Vec<LatencySample>> {
    let mut sql = format!("SELECT {SAMPLE_COLUMNS} FROM latency_samples");
    let mut conditions: Vec<String> = Vec::new();
    let mut values: Vec<Value> = Vec::new();

    if let Some(target_value) = target {
        values.push(Value::Text(target_value.to_string()));
        conditions.push(format!("target = ?{}", values.len()));
    }
    if let Some(minutes) = window_minutes {
        values.push(Value::Text(format!("-{} minutes", minutes.max(0))));
        let index = values.len();
        conditions.push(format!(
            "recorded_at >= strftime('%Y-%m-%dT%H:%M:%SZ', 'now', ?{index})"
        ));
    }

    if !conditions.is_empty() {
        sql.push_str(" WHERE ");
        sql.push_str(&conditions.join(" AND "));
    }
    sql.push_str(" ORDER BY recorded_at DESC, id DESC");

    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt.query_map(params_from_iter(values.iter()), map_sample)?;
    rows.collect()
}

/// Lista todo el historial de latencia, más reciente primero.
pub fn list_all(conn: &Connection) -> rusqlite::Result<Vec<LatencySample>> {
    list_recent(conn, None, None)
}

/// Purga muestras más antiguas que `retention_hours` respecto a `now`.
///
/// Devuelve la cantidad total de filas eliminadas. Se ejecuta una sentencia
/// por objetivo para aprovechar el índice `(target, recorded_at DESC)`.
pub fn purge_older_than_hours(
    conn: &Connection,
    retention_hours: i64,
) -> rusqlite::Result<usize> {
    let modifier = format!("-{} hours", retention_hours.max(0));
    let mut deleted = 0_usize;
    for target in ["gateway", "wan"] {
        deleted += conn.execute(
            "DELETE FROM latency_samples
             WHERE target = ?1
               AND recorded_at < strftime('%Y-%m-%dT%H:%M:%SZ', 'now', ?2)",
            params![target, modifier],
        )?;
    }
    Ok(deleted)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::open_in_memory;

    fn sqlite_time(conn: &Connection, modifier: &str) -> String {
        conn.query_row(
            "SELECT strftime('%Y-%m-%dT%H:%M:%SZ', 'now', ?1)",
            params![modifier],
            |row| row.get(0),
        )
        .expect("marca de tiempo SQLite")
    }

    fn success_sample(target: &str, rtt_ms: f64, recorded_at: &str) -> NewLatencySample {
        NewLatencySample {
            target: target.to_string(),
            target_ip: if target == "gateway" {
                "192.168.1.1".to_string()
            } else {
                "1.1.1.1".to_string()
            },
            rtt_ms: Some(rtt_ms),
            success: true,
            recorded_at: recorded_at.to_string(),
        }
    }

    fn timeout_sample(target: &str, recorded_at: &str) -> NewLatencySample {
        NewLatencySample {
            target: target.to_string(),
            target_ip: if target == "gateway" {
                "192.168.1.1".to_string()
            } else {
                "1.1.1.1".to_string()
            },
            rtt_ms: None,
            success: false,
            recorded_at: recorded_at.to_string(),
        }
    }

    #[test]
    fn inserta_muestras_exitosas_y_timeouts_con_rtt_nulo() {
        let conn = open_in_memory().expect("db en memoria");
        let ok = insert(
            &conn,
            &success_sample("gateway", 4.25, "2026-12-30T10:00:00Z"),
        )
        .expect("insertar éxito");
        assert!(ok.id > 0);
        assert_eq!(ok.target, "gateway");
        assert_eq!(ok.target_ip, "192.168.1.1");
        assert_eq!(ok.rtt_ms, Some(4.25));
        assert!(ok.success);
        assert_eq!(ok.recorded_at, "2026-12-30T10:00:00Z");

        let timeout = insert(&conn, &timeout_sample("wan", "2026-12-30T10:00:01Z"))
            .expect("insertar timeout");
        assert_eq!(timeout.target, "wan");
        assert_eq!(timeout.target_ip, "1.1.1.1");
        assert_eq!(timeout.rtt_ms, None);
        assert!(!timeout.success);

        let loaded = get_by_id(&conn, timeout.id)
            .expect("consultar")
            .expect("muestra existente");
        assert_eq!(loaded, timeout);
        assert!(get_by_id(&conn, 9999).unwrap().is_none());
    }

    #[test]
    fn lista_recientes_filtra_por_objetivo_y_ventana() {
        let conn = open_in_memory().expect("db en memoria");
        let old = insert(
            &conn,
            &success_sample("gateway", 2.0, &sqlite_time(&conn, "-30 minutes")),
        )
        .expect("insertar antiguo");
        let recent_gateway = insert(
            &conn,
            &success_sample("gateway", 5.0, &sqlite_time(&conn, "-2 minutes")),
        )
        .expect("insertar gateway reciente");
        let recent_wan = insert(
            &conn,
            &timeout_sample("wan", &sqlite_time(&conn, "-1 minutes")),
        )
        .expect("insertar wan reciente");

        let all = list_all(&conn).expect("listar todo");
        let ids: Vec<i64> = all.iter().map(|sample| sample.id).collect();
        assert_eq!(ids, vec![recent_wan.id, recent_gateway.id, old.id]);

        let gateway = list_recent(&conn, Some("gateway"), Some(10)).expect("filtrar gateway");
        assert_eq!(gateway.len(), 1);
        assert_eq!(gateway[0].id, recent_gateway.id);
        assert_eq!(gateway[0].rtt_ms, Some(5.0));

        let ten_minutes = list_recent(&conn, None, Some(10)).expect("ventana 10m");
        assert_eq!(ten_minutes.len(), 2);
        assert!(ten_minutes.iter().all(|sample| sample.id != old.id));

        let wan = list_recent(&conn, Some("wan"), None).expect("filtrar wan");
        assert_eq!(wan.len(), 1);
        assert_eq!(wan[0].id, recent_wan.id);
        assert!(!wan[0].success);
        assert_eq!(wan[0].rtt_ms, None);
    }

    #[test]
    fn purga_automatica_elimina_muestras_mas_antiguas_que_retencion() {
        let conn = open_in_memory().expect("db en memoria");

        let expired_gateway = insert(
            &conn,
            &success_sample("gateway", 3.0, &sqlite_time(&conn, "-49 hours")),
        )
        .expect("insertar gateway expirado");
        let expired_wan = insert(
            &conn,
            &timeout_sample("wan", &sqlite_time(&conn, "-60 hours")),
        )
        .expect("insertar wan expirado");
        let recent_gateway = insert(
            &conn,
            &success_sample("gateway", 4.0, &sqlite_time(&conn, "-47 hours")),
        )
        .expect("insertar gateway reciente");
        let recent_wan = insert(
            &conn,
            &success_sample("wan", 18.0, &sqlite_time(&conn, "-1 hours")),
        )
        .expect("insertar wan reciente");

        let deleted = purge_older_than_hours(&conn, 48).expect("purga 48h");
        assert_eq!(deleted, 2);

        let remaining: Vec<i64> = list_all(&conn)
            .expect("listar restantes")
            .into_iter()
            .map(|sample| sample.id)
            .collect();
        assert!(remaining.contains(&recent_gateway.id));
        assert!(remaining.contains(&recent_wan.id));
        assert!(!remaining.contains(&expired_gateway.id));
        assert!(!remaining.contains(&expired_wan.id));

        // Una segunda purga con la misma retención no elimina nada más.
        assert_eq!(purge_older_than_hours(&conn, 48).unwrap(), 0);
    }
}
