---
id: T-013
titulo: "Escaneo periódico configurable, vista Configuración y tests DB"
estado: en_revision
prioridad: baja
creada: 2026-12-30
fase: 3
---

## Objetivo
Implementar el escaneo automático periódico en segundo plano (intervalo configurable desde *Configuración* y desactivable) respetando el lock de escaneo único. Completar la vista `SettingsView` conectada a `app_settings` (tema `dark`/`light`/`system`, intervalo de auto-escaneo, umbral `offline_grace_scans`, incluir adaptadores virtuales) y sincronizar el tema con SQLite tras el arranque. Consolidar tests unitarios en Rust sobre SQLite en memoria cubriendo migraciones, CRUD, merge, histéresis y eventos.

## Dependencias
- `T-011`.
- `T-012`.

## Archivos que puede tocar
- `src-tauri/src/commands/settings.rs`
- `src-tauri/src/network/mod.rs`
- `src-tauri/src/lib.rs`
- `src/features/settings/SettingsView.tsx`
- `src/state/theme.ts`

## Contrato que debe respetar
- `SPEC.md` §2.2 (sincronización `localStorage` + `app_settings`) y §4.2 (escaneo periódico e histéresis configurable).
- El auto-escaneo no debe solaparse con un escaneo manual en curso.

## Criterios de aceptación
- Los ajustes guardados en *Configuración* persisten en `netdock.db` tras reiniciar la app.
- El auto-escaneo respeta el intervalo y se detiene al deshabilitarlo.
- `cargo test` pasa la suite completa de persistencia SQLite en memoria.

## Comando de verificación
```powershell
cd src-tauri
cargo test
cd ..
pnpm tsc --noEmit
pnpm build
```
