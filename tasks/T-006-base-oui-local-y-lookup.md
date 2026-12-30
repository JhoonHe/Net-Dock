---
id: T-006
titulo: "Empaquetar base OUI local y resolución offline de fabricantes"
estado: en_revision
prioridad: media
creada: 2026-12-30
fase: 2
---

## Objetivo
Incorporar la base local `src-tauri/resources/oui.json` (generada desde el registro público IEEE MA-L con claves de 6 caracteres hexadecimales en mayúsculas sin separadores) y declararla en `bundle.resources` dentro de `src-tauri/tauri.conf.json`. Implementar `src-tauri/src/network/oui.rs` cargando el diccionario una sola vez en `OnceLock<HashMap<String, String>>` para consultas O(1) completamente offline, detectando también direcciones MAC administradas localmente (bit U/L activo) para etiquetarlas como `"MAC aleatoria / privada"` cuando no haya coincidencia.

## Dependencias
- `T-001`.

## Archivos que puede tocar
- `src-tauri/resources/oui.json`
- `src-tauri/tauri.conf.json`
- `src-tauri/src/network/mod.rs`
- `src-tauri/src/network/oui.rs`
- `scripts/update-oui.ps1` (opcional, script reproducible para regenerar `oui.json`)

## Contrato que debe respetar
- `SPEC.md` §4.1.4 (clave OUI de 6 hex en mayúsculas, `OnceLock<HashMap<String, String>>`, detección de MAC privada).
- Cero peticiones de red en tiempo de ejecución para resolver fabricantes.

## Criterios de aceptación
- `oui.json` se empaqueta correctamente y se resuelve tanto en `tauri dev` como en build de producción usando la API de recursos de Tauri.
- `lookup_vendor("F4:F2:6D:11:22:33")` devuelve el fabricante correspondiente en O(1).
- Una MAC localmente administrada desconocida devuelve `"MAC aleatoria / privada"`.
- Tests unitarios Rust verifican formato normalizado, hit, miss y bit U/L.

## Comando de verificación
```powershell
cd src-tauri
cargo test network::oui
```
