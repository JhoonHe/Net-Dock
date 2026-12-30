---
id: T-003
titulo: "Sistema de temas claro/oscuro con tokens CSS y anti-FOUC"
estado: pendiente
prioridad: alta
creada: 2026-12-30
fase: 1
---

## Objetivo
Implementar el sistema de tokens CSS en `src/styles/tokens.css` controlado por `data-theme="dark" | "light"` sobre `<html>`, con `dark` como tema por defecto y la paleta de acento fiel al logo oficial: azul eléctrico (`#3B82F6` dark / `#2563EB` light) y cian (`#22D3EE` dark / `#0891B2` light). Integrar los tokens en `tailwind.config.ts`, crear el gestor de preferencia (`dark` / `light` / `system`) con persistencia en `localStorage` y añadir el script síncrono mínimo anti-FOUC en `index.html`.

## Dependencias
- `T-001`.

## Archivos que puede tocar
- `index.html`
- `tailwind.config.ts`
- `src/styles/tokens.css`
- `src/main.tsx`
- `src/state/theme.ts`

## Contrato que debe respetar
- `SPEC.md` §2.2 (tabla completa de variables `--nd-bg-*`, `--nd-border`, `--nd-text-*`, `--nd-accent-*`, `--nd-status-*`).
- Ningún componente de UI debe usar colores hexadecimales fijos para fondos, bordes o textos primarios cuando exista un token `--nd-*`.
- La clave `localStorage` para el tema es `netdock:theme`.

## Criterios de aceptación
- Todos los tokens listados en `SPEC.md` §2.2 están definidos para `dark` y `light`.
- Al cambiar entre `dark`, `light` y `system`, la interfaz actualiza todos sus colores al instante sin pérdida de contraste.
- Al recargar la ventana con tema `light` guardado, no se observa parpadeo oscuro inicial (FOUC).

## Comando de verificación
```powershell
pnpm tsc --noEmit
pnpm build
```
