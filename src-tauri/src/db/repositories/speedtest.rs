//! Repositorio SQLite de `speedtest_results` (SPEC.md §4.2 y §4.3).

use rusqlite::{params, Connection, OptionalExtension, Row};
use serde::Serialize;

/// Resultado persistido de una prueba de velocidad (`SpeedtestResult`).
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SpeedtestResult {
    pub id: i64,
    pub download_mbps: f64,
    pub upload_mbps: f64,
    pub ping_ms: f64,
    pub jitter_ms: f64,
    pub packet_loss_pct: f64,
    pub server_name: Option<String>,
    pub server_location: Option<String>,
    pub isp: Option<String>,
    pub provider: String,
    pub created_at: String,
}

/// Datos de entrada para insertar un resultado de speedtest.
#[derive(Debug, Clone, PartialEq)]
pub struct NewSpeedtestResult {
    pub download_mbps: f64,
    pub upload_mbps: f64,
    pub ping_ms: f64,
    pub jitter_ms: f64,
    pub packet_loss_pct: f64,
    pub server_name: Option<String>,
    pub server_location: Option<String>,
    pub isp: Option<String>,
    pub provider: String,
    pub created_at: String,
}

const RESULT_COLUMNS: &str = "id, download_mbps, upload_mbps, ping_ms, jitter_ms, \
    packet_loss_pct, server_name, server_location, isp, provider, created_at";

fn map_result(row: &Row<'_>) -> rusqlite::Result<SpeedtestResult> {
    let packet_loss_pct: Option<f64> = row.get("packet_loss_pct")?;
    Ok(SpeedtestResult {
        id: row.get("id")?,
        download_mbps: row.get("download_mbps")?,
        upload_mbps: row.get("upload_mbps")?,
        ping_ms: row.get("ping_ms")?,
        jitter_ms: row.get("jitter_ms")?,
        packet_loss_pct: packet_loss_pct.unwrap_or(0.0),
        server_name: row.get("server_name")?,
        server_location: row.get("server_location")?,
        isp: row.get("isp")?,
        provider: row.get("provider")?,
        created_at: row.get("created_at")?,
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

/// Inserta un resultado completo y lo devuelve con su `id` asignado.
pub fn insert(
    conn: &Connection,
    entry: &NewSpeedtestResult,
) -> rusqlite::Result<SpeedtestResult> {
    conn.execute(
        "INSERT INTO speedtest_results (
            download_mbps, upload_mbps, ping_ms, jitter_ms, packet_loss_pct,
            server_name, server_location, isp, provider, created_at
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
        params![
            entry.download_mbps,
            entry.upload_mbps,
            entry.ping_ms,
            entry.jitter_ms,
            entry.packet_loss_pct,
            entry.server_name,
            entry.server_location,
            entry.isp,
            entry.provider,
            entry.created_at,
        ],
    )?;
    let id = conn.last_insert_rowid();
    get_by_id(conn, id)?.ok_or(rusqlite::Error::QueryReturnedNoRows)
}

/// Busca un resultado por su identificador.
pub fn get_by_id(conn: &Connection, id: i64) -> rusqlite::Result<Option<SpeedtestResult>> {
    let sql = format!("SELECT {RESULT_COLUMNS} FROM speedtest_results WHERE id = ?1");
    conn.query_row(&sql, params![id], map_result).optional()
}

/// Lista todo el historial, más reciente primero.
pub fn list_all(conn: &Connection) -> rusqlite::Result<Vec<SpeedtestResult>> {
    let sql = format!(
        "SELECT {RESULT_COLUMNS} FROM speedtest_results
         ORDER BY created_at DESC, id DESC"
    );
    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt.query_map([], map_result)?;
    rows.collect()
}

/// Lista el historial filtrado por rango temporal (`"7d"`, `"30d"` o `"all"`).
pub fn list_by_range(conn: &Connection, range: &str) -> rusqlite::Result<Vec<SpeedtestResult>> {
    let cutoff = match range {
        "7d" => Some("-7 days"),
        "30d" => Some("-30 days"),
        _ => None,
    };

    match cutoff {
        Some(modifier) => {
            let sql = format!(
                "SELECT {RESULT_COLUMNS} FROM speedtest_results
                 WHERE created_at >= strftime('%Y-%m-%dT%H:%M:%SZ', 'now', ?1)
                 ORDER BY created_at DESC, id DESC"
            );
            let mut stmt = conn.prepare(&sql)?;
            let rows = stmt.query_map(params![modifier], map_result)?;
            rows.collect()
        }
        None => list_all(conn),
    }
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

    fn sample_entry(created_at: &str, download_mbps: f64) -> NewSpeedtestResult {
        NewSpeedtestResult {
            download_mbps,
            upload_mbps: 20.0,
            ping_ms: 12.5,
            jitter_ms: 1.5,
            packet_loss_pct: 0.0,
            server_name: Some("Cloudflare".to_string()),
            server_location: Some("San Francisco, US".to_string()),
            isp: Some("ISP de prueba".to_string()),
            provider: "cloudflare".to_string(),
            created_at: created_at.to_string(),
        }
    }

    #[test]
    fn inserta_resultado_y_lo_recupera_con_id() {
        let conn = open_in_memory().expect("db en memoria");
        let created_at = "2026-12-30T10:00:00Z";
        let inserted = insert(&conn, &sample_entry(created_at, 100.25)).expect("insertar");
        assert!(inserted.id > 0);
        assert_eq!(inserted.download_mbps, 100.25);
        assert_eq!(inserted.upload_mbps, 20.0);
        assert_eq!(inserted.ping_ms, 12.5);
        assert_eq!(inserted.jitter_ms, 1.5);
        assert_eq!(inserted.packet_loss_pct, 0.0);
        assert_eq!(inserted.server_name.as_deref(), Some("Cloudflare"));
        assert_eq!(inserted.provider, "cloudflare");
        assert_eq!(inserted.created_at, created_at);

        let loaded = get_by_id(&conn, inserted.id)
            .expect("consultar")
            .expect("resultado existente");
        assert_eq!(loaded, inserted);
        assert!(get_by_id(&conn, 9999).unwrap().is_none());
    }

    #[test]
    fn lista_historial_ordenado_y_filtra_por_rango() {
        let conn = open_in_memory().expect("db en memoria");
        let old = insert(
            &conn,
            &sample_entry(&sqlite_time(&conn, "-40 days"), 10.0),
        )
        .expect("insertar antiguo");
        let month = insert(
            &conn,
            &sample_entry(&sqlite_time(&conn, "-10 days"), 30.0),
        )
        .expect("insertar mes");
        let recent = insert(
            &conn,
            &sample_entry(&sqlite_time(&conn, "-1 day"), 50.0),
        )
        .expect("insertar reciente");

        let all = list_by_range(&conn, "all").expect("historial completo");
        let ids: Vec<i64> = all.iter().map(|result| result.id).collect();
        assert_eq!(ids, vec![recent.id, month.id, old.id]);

        let week = list_by_range(&conn, "7d").expect("7d");
        assert_eq!(week.len(), 1);
        assert_eq!(week[0].id, recent.id);

        let thirty = list_by_range(&conn, "30d").expect("30d");
        let ids_30: Vec<i64> = thirty.iter().map(|result| result.id).collect();
        assert_eq!(ids_30, vec![recent.id, month.id]);

        assert_eq!(list_all(&conn).expect("list_all").len(), 3);
    }
}
