---
id: T-001
titulo: "Scaffold de Tauri v2, Vite, React, TypeScript y Tailwind CSS"
estado: en_revision
prioridad: alta
creada: 2026-12-30
fase: 1
---

## Objetivo
Inicializar la estructura base de **NetDock** combinando **Tauri v2 (Rust)**, **React**, **Vite**, **TypeScript** y **Tailwind CSS** usando `pnpm`. Configurar `src-tauri/tauri.conf.json` (identificador de app, título `NetDock`, dimensiones mínimas de ventana), los permisos en `src-tauri/capabilities/` y los archivos iniciales de comunicación IPC tipada (`src/lib/tauri.ts` y `src/types/netdock.ts`).

## Archivos que puede tocar
- `package.json`
- `pnpm-lock.yaml`
- `index.html`
- `tsconfig.json`
- `vite.config.ts`
- `tailwind.config.ts`
- `postcss.config.js`
- `src/main.tsx`
- `src/App.tsx`
- `src/lib/tauri.ts`
- `src/types/netdock.ts`
- `src-tauri/Cargo.toml`
- `src-tauri/Cargo.lock`
- `src-tauri/build.rs`
- `src-tauri/tauri.conf.json`
- `src-tauri/capabilities/default.json`
- `src-tauri/src/main.rs`
- `src-tauri/src/lib.rs`

## Contrato que debe respetar
- `SPEC.md` §1 (requisitos Windows 10/11 x64 y operación sin privilegios elevados: manifiesto `asInvoker`), §3.1 (árbol de directorios) y §3.2 (contratos IPC base).
- Usar `pnpm` como gestor de paquetes frontend.
- `src/lib/tauri.ts` y `src/types/netdock.ts` deben centralizar los tipos y wrappers de `invoke()` / `listen()` para evitar llamadas sueltas a `@tauri-apps/api` en componentes.

## Criterios de aceptación
- La estructura `src/` y `src-tauri/` coincide con `SPEC.md` §3.1.
- `pnpm tsc --noEmit`, `pnpm build` y `cargo check` en `src-tauri/` terminan sin errores.
- `pnpm tauri dev` abre la ventana nativa de `NetDock` en Windows.

## Comando de verificación
```powershell
pnpm tsc --noEmit
pnpm build
cd src-tauri
cargo check
```
