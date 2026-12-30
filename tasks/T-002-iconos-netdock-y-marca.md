---
id: T-002
titulo: "Generar íconos de NetDock desde assets/netdock-icon.png"
estado: en_revision
prioridad: alta
creada: 2026-12-30
fase: 1
---

## Objetivo
Verificar la presencia y calidad del logo oficial en `assets/netdock-icon.png` (PNG cuadrado de alta resolución, ideal ≥ 512×512 con el conector Ethernet RJ45 azul/blanco unido por cable cian a la letra `N` geométrica dentro de un dock). Ejecutar `pnpm tauri icon assets/netdock-icon.png`, confirmar la generación de todos los recursos en `src-tauri/icons/`, enlazarlos en `bundle.icon` dentro de `src-tauri/tauri.conf.json` y exponer el isotipo para su uso en la barra superior (`Titlebar`) y vistas de marca.

## Dependencias
- `T-001` (scaffold base de Tauri v2).
- Prerrequisito manual: el archivo `assets/netdock-icon.png` debe estar colocado en el workspace antes de ejecutar el comando.

## Archivos que puede tocar
- `assets/netdock-icon.png` (solo verificación; no reemplazar por placeholder falso)
- `src-tauri/icons/**`
- `src-tauri/tauri.conf.json`
- `src/assets/netdock-icon.png` (copia o import directo desde Vite según configuración)
- `src/components/common/BrandLogo.tsx`

## Contrato que debe respetar
- `SPEC.md` §2.1 (identidad visual oficial y pipeline `pnpm tauri icon assets/netdock-icon.png`).
- No inventar ni generar íconos sustitutos si `assets/netdock-icon.png` falta: detenerse e informar al usuario.

## Criterios de aceptación
- `src-tauri/icons/` contiene `icon.ico`, `32x32.png`, `128x128.png`, `128x128@2x.png` y tiles de Windows generados desde el logo oficial.
- `src-tauri/tauri.conf.json` referencia correctamente los íconos bajo `bundle.icon`.
- El componente `BrandLogo` renderiza el isotipo nítido a tamaños compactos (`20px`–`64px`).

## Comando de verificación
```powershell
Test-Path assets/netdock-icon.png
pnpm tauri icon assets/netdock-icon.png
Get-ChildItem src-tauri/icons
pnpm build
```
