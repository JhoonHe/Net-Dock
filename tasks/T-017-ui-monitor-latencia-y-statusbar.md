---
id: T-017
titulo: "Vista de monitor de latencia en vivo y métricas en StatusBar"
estado: en_revision
prioridad: media
creada: 2026-12-30
fase: 4
---

## Objetivo
Construir la vista `LatencyView` en `src/features/latency/`:
- Gráfica en tiempo real con ambas series superpuestas (Gateway en cian `--nd-accent-secondary`, `1.1.1.1` en azul eléctrico `--nd-accent-primary`) y marcadores visuales de timeouts/pérdida (`--nd-status-danger`).
- Tarjetas de estadísticas en ventana móvil (RTT actual, media, min, max, jitter, % pérdida) y panel de diagnóstico diferencial (**LAN/Wi-Fi vs ISP Claro**).
- Controles *Iniciar* / *Pausar* / *Limpiar ventana* y selector de ventana visible (`1m`, `5m`, `15m`, `60m`).
- Integrar el resumen compacto en vivo (`GW: X ms | 1.1.1.1: Y ms`) y aviso de pérdida en la `StatusBar`, más los campos de intervalo, umbrales de pico y horas de retención en `SettingsView`.

## Dependencias
- `T-004` (shell tipo VS Code y `StatusBar`).
- `T-016` (motor de latencia e IPC).

## Archivos que puede tocar
- `src/features/latency/LatencyView.tsx`
- `src/features/latency/LatencyChart.tsx`
- `src/components/layout/StatusBar.tsx`
- `src/features/settings/SettingsView.tsx`

## Contrato que debe respetar
- `SPEC.md` §2.2 (tokens CSS), §2.3 (`StatusBar` con RTT en vivo) y §4.4 (diagnóstico diferencial LAN vs Claro).

## Criterios de aceptación
- La gráfica distingue con claridad picos en el gateway local frente a picos o pérdida exclusivamente en `1.1.1.1`.
- La `StatusBar` muestra la latencia actualizada sin cambiar de vista.
- Cambiar tema `dark` ↔ `light` actualiza correctamente ejes, rejilla, tooltips y series de la gráfica.

## Comando de verificación
```powershell
pnpm tsc --noEmit
pnpm build
```
