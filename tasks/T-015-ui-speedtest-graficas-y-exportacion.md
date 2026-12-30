---
id: T-015
titulo: "Vista Speedtest con medidores, gráficas históricas y export CSV/JSON"
estado: en_revision
prioridad: media
creada: 2026-12-30
fase: 4
---

## Objetivo
Construir la interfaz completa de `SpeedtestView` en `src/features/speedtest/`:
- Indicadores/medidores en vivo para **Descarga (Mbps)**, **Subida (Mbps)**, **Ping (ms)** y **Jitter (ms)** actualizados por `speedtest:progress`.
- Botones *Iniciar prueba* y *Cancelar*, con indicador de etapa (`ping` / `download` / `upload`) y progreso porcentual.
- Gráfica histórica interactiva (series cian y azul eléctrico usando tokens `--nd-*`) con filtros temporales `7d`, `30d` y `Todo` y tooltip detallado.
- Tabla de historial con eliminación individual y exportación a **CSV** y **JSON**.

## Dependencias
- `T-004` (shell tipo VS Code y tokens CSS).
- `T-014` (comandos y eventos de speedtest).

## Archivos que puede tocar
- `package.json`
- `pnpm-lock.yaml`
- `src/features/speedtest/SpeedtestView.tsx`
- `src/features/speedtest/SpeedtestChart.tsx`
- `src/features/speedtest/export.ts`

## Contrato que debe respetar
- `SPEC.md` §2.2 (tokens CSS dark/light) y §4.3 (funcionalidad UI y exportación).
- Si se usa una librería de gráficas, debe respetar tema claro/oscuro vía variables CSS sin colores fijos ilegibles.

## Criterios de aceptación
- Los medidores en vivo reflejan las fases del speedtest y permiten cancelar en mitad de la medición.
- Al finalizar, el nuevo registro aparece en la gráfica y tabla histórica y se conserva tras reiniciar.
- La exportación CSV y JSON genera archivos válidos con todos los campos medidos.

## Comando de verificación
```powershell
pnpm tsc --noEmit
pnpm build
```
