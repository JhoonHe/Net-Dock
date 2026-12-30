//! Resolución offline de fabricantes por OUI (registro IEEE MA-L).
//!
//! El diccionario `resources/oui.json` se empaqueta como recurso de Tauri y se
//! carga de forma perezosa una única vez en `OnceLock<HashMap<String, String>>`
//! para consultas O(1). No se realiza ninguna petición de red en ejecución.

use std::collections::HashMap;
use std::fs::File;
use std::io::BufReader;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

/// Etiqueta usada para MAC administradas localmente sin coincidencia en la OUI.
pub const RANDOM_PRIVATE_MAC_LABEL: &str = "MAC aleatoria / privada";

/// Ruta del recurso relativa al directorio de recursos de Tauri.
const OUI_RESOURCE_PATH: &str = "resources/oui.json";

/// Base OUI cargada una sola vez durante toda la vida del proceso.
static OUI_DATABASE: OnceLock<HashMap<String, String>> = OnceLock::new();

/// Devuelve la base OUI en memoria (carga perezosa y única).
pub fn oui_database() -> &'static HashMap<String, String> {
    OUI_DATABASE.get_or_init(|| load_database().unwrap_or_default())
}

/// Normaliza una dirección MAC a la clave OUI de 6 hex en mayúsculas.
///
/// Acepta formatos con `:`, `-`, `.` o sin separadores, en minúsculas o
/// mayúsculas, y tanto una MAC completa (12 hex) como un OUI de 6 hex.
/// Devuelve `None` si la entrada no tiene 6 o 12 dígitos hexadecimales válidos.
pub fn normalize_oui(mac: &str) -> Option<String> {
    let mut hex = String::with_capacity(12);
    for character in mac.chars() {
        if character == ':' || character == '-' || character == '.' || character.is_ascii_whitespace() {
            continue;
        }
        if !character.is_ascii_hexdigit() {
            return None;
        }
        hex.push(character.to_ascii_uppercase());
    }

    if hex.len() == 6 || hex.len() == 12 {
        Some(hex[..6].to_string())
    } else {
        None
    }
}

/// Indica si el primer octeto de la MAC tiene activo el bit U/L (bit 1, `0x02`),
/// propio de direcciones administradas localmente.
pub fn is_locally_administered(mac: &str) -> bool {
    normalize_oui(mac)
        .and_then(|oui| u8::from_str_radix(&oui[..2], 16).ok())
        .is_some_and(|first_octet| first_octet & 0x02 != 0)
}

/// Resuelve el fabricante de una MAC usando la base OUI local en O(1).
///
/// - Coincidencia en la base: devuelve el fabricante (`Some`).
/// - Sin coincidencia y MAC administrada localmente: devuelve
///   [`RANDOM_PRIVATE_MAC_LABEL`].
/// - Sin coincidencia y MAC global desconocida, o MAC inválida: `None`.
pub fn lookup_vendor(mac: &str) -> Option<String> {
    let oui = normalize_oui(mac)?;

    if let Some(vendor) = oui_database().get(&oui) {
        return Some(vendor.clone());
    }

    if is_locally_administered(&oui) {
        return Some(RANDOM_PRIVATE_MAC_LABEL.to_string());
    }

    None
}

/// Carga el diccionario desde la ruta de recursos resuelta por la API de Tauri.
fn load_database() -> Result<HashMap<String, String>, String> {
    let resource_path = resolve_resource_path()?;

    match load_from_file(&resource_path) {
        Ok(database) => Ok(database),
        Err(primary_error) => {
            // En pruebas unitarias el binario vive en `target/debug/deps`, fuera
            // del directorio donde `tauri-build` copia los recursos.
            #[cfg(debug_assertions)]
            {
                let fallback = Path::new(env!("CARGO_MANIFEST_DIR")).join(OUI_RESOURCE_PATH);
                if let Ok(database) = load_from_file(&fallback) {
                    return Ok(database);
                }
            }

            Err(primary_error)
        }
    }
}

/// Obtiene `<resource_dir>/resources/oui.json` usando la misma resolución de
/// recursos que `tauri::path::PathResolver` (`BaseDirectory::Resource`).
fn resolve_resource_path() -> Result<PathBuf, String> {
    let package_info = tauri::PackageInfo {
        name: env!("CARGO_PKG_NAME").to_string(),
        version: env!("CARGO_PKG_VERSION")
            .parse()
            .map_err(|error| format!("versión del paquete inválida: {error}"))?,
        authors: env!("CARGO_PKG_AUTHORS"),
        description: env!("CARGO_PKG_DESCRIPTION"),
        crate_name: env!("CARGO_PKG_NAME"),
    };
    let env = tauri::Env::default();

    let resource_dir = tauri::utils::platform::resource_dir(&package_info, &env)
        .map_err(|error| format!("no se pudo resolver el directorio de recursos: {error}"))?;

    Ok(resource_dir.join(OUI_RESOURCE_PATH))
}

fn load_from_file(path: &Path) -> Result<HashMap<String, String>, String> {
    let file = File::open(path)
        .map_err(|error| format!("no se pudo abrir {}: {error}", path.display()))?;
    let reader = BufReader::new(file);

    let raw: HashMap<String, String> = serde_json::from_reader(reader)
        .map_err(|error| format!("no se pudo parsear {}: {error}", path.display()))?;

    let database = raw
        .into_iter()
        .filter_map(|(key, vendor)| {
            let normalized = normalize_oui(&key)?;
            if normalized.len() == 6 && key.len() == 6 && key == normalized && !vendor.is_empty() {
                Some((normalized, vendor))
            } else {
                None
            }
        })
        .collect();

    Ok(database)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normaliza_oui_a_seis_hex_mayusculas() {
        assert_eq!(normalize_oui("F4:F2:6D:11:22:33"), Some("F4F26D".to_string()));
        assert_eq!(normalize_oui("f4-f2-6d-11-22-33"), Some("F4F26D".to_string()));
        assert_eq!(normalize_oui("f4f2.6d11.2233"), Some("F4F26D".to_string()));
        assert_eq!(normalize_oui("f4f26d112233"), Some("F4F26D".to_string()));
        assert_eq!(normalize_oui("f4:f2:6d"), Some("F4F26D".to_string()));
        assert_eq!(normalize_oui("F4:F2:6D"), Some("F4F26D".to_string()));
        assert_eq!(normalize_oui("no-es-mac"), None);
        assert_eq!(normalize_oui("F4:F2"), None);
        assert_eq!(normalize_oui(""), None);
    }

    #[test]
    fn lookup_hit_devuelve_fabricante_de_oui_json() {
        let vendor = lookup_vendor("F4:F2:6D:11:22:33");
        assert_eq!(vendor.as_deref(), Some("TP-Link Technologies Co.,Ltd."));
        assert_eq!(
            lookup_vendor("f4-f2-6d-11-22-33"),
            Some("TP-Link Technologies Co.,Ltd.".to_string())
        );
    }

    #[test]
    fn lookup_miss_global_devuelve_none() {
        // Prefijo con bit U/L = 0 (global) que no existe en el registro IEEE.
        assert!(!is_locally_administered("FC:FF:FF:00:00:01"));
        assert_eq!(lookup_vendor("FC:FF:FF:00:00:01"), None);
        assert_eq!(lookup_vendor("entrada-invalida"), None);
    }

    #[test]
    fn detecta_bit_ul_y_etiqueta_mac_privada_desconocida() {
        // 0x02 y 0xDA tienen activo el bit U/L (0x02) en el primer octeto.
        assert!(is_locally_administered("02:00:00:11:22:33"));
        assert!(is_locally_administered("DA:A1:19:00:00:01"));
        assert!(is_locally_administered("02-00-00-11-22-33"));
        assert!(!is_locally_administered("F4:F2:6D:11:22:33"));
        assert!(!is_locally_administered("00:1A:2B:3C:4D:5E"));
        assert!(!is_locally_administered("invalida"));

        assert_eq!(
            lookup_vendor("02:00:00:11:22:33").as_deref(),
            Some(RANDOM_PRIVATE_MAC_LABEL)
        );
        assert_eq!(
            lookup_vendor("da-a1-19-00-00-01").as_deref(),
            Some("MAC aleatoria / privada")
        );
    }
}
