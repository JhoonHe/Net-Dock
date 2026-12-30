---
id: T-004
titulo: "Shell modular tipo VS Code con sidebar colapsable y status bar"
estado: en_revision
prioridad: alta
creada: 2026-12-30
fase: 1
---

## Objetivo
Construir el layout principal de **NetDock** inspirado en VS Code dentro de `src/components/layout/` y conectarlo en `src/App.tsx`:
- `Titlebar` (`36px`): logo `BrandLogo`, título `NetDock`, selector de interfaz/subred (placeholder listo para Fase 2), botón de escaneo rápido y controles de ventana.
- `ActivityBar` (`48px` fija): navegación por íconos Lucide hacia 5 vistas (`Dispositivos LAN`, `Speedtest`, `Monitor de Latencia`, `Alertas y Eventos`, `Configuración`) con indicador azul eléctrico activo y soporte de badge numérico en *Alertas*.
- `Sidebar` colapsable (`220px–360px`): botón de colapso, atajo global `Ctrl+B`, redimensionamiento y persistencia de estado/ancho en `localStorage`.
- `Workspace` modular con vistas stub navegables e `Inspector` lateral derecho reutilizable.
- `StatusBar` (`24px`): slots para CIDR activo, `Online / Total`, conteo de dispositivos desconocidos (fuera de lista blanca), RTT Gateway / `1.1.1.1`, hora último escaneo y toggle rápido de tema.

## Dependencias
- `T-002` (componente `BrandLogo`).
- `T-003` (tokens CSS y gestor de tema).

## Archivos que puede tocar
- `src/App.tsx`
- `src/components/layout/Titlebar.tsx`
- `src/components/layout/ActivityBar.tsx`
- `src/components/layout/Sidebar.tsx`
- `src/components/layout/Workspace.tsx`
- `src/components/layout/Inspector.tsx`
- `src/components/layout/StatusBar.tsx`
- `src/features/devices/DevicesView.tsx`
- `src/features/speedtest/SpeedtestView.tsx`
- `src/features/latency/LatencyView.tsx`
- `src/features/alerts/AlertsView.tsx`
- `src/features/settings/SettingsView.tsx`

## Contrato que debe respetar
- `SPEC.md` §2.3 (diagrama y dimensiones de las zonas tipo VS Code) y §2.2 (uso estricto de tokens `--nd-*`).
- El atajo `Ctrl+B` debe ignorarse cuando el foco está en campos editables (`input`, `textarea`, `select`).

## Criterios de aceptación
- Las 5 vistas se alternan desde la `ActivityBar` manteniendo el shell fijo.
- La `Sidebar` se colapsa/expande con el botón y con `Ctrl+B`, conservando su estado y ancho al reiniciar.
- El toggle de tema en la `StatusBar` funciona en ambos temas (`dark` y `light`) con contraste legible.

## Comando de verificación
```powershell
pnpm tsc --noEmit
pnpm build
pnpm tauri dev
```
