---
id: T-012
titulo: "UI de gestión de dispositivos LAN e inspector lateral editable"
estado: en_revision
prioridad: media
creada: 2026-12-30
fase: 3
---

## Objetivo
Completar la experiencia de inventario y flujo de **lista blanca (`is_trusted`)** en `DevicesView`, `Sidebar` e `Inspector`:
- Filtros rápidos en `Sidebar` y controles en `DevicesView` para separar explícitamente equipos en **Lista blanca (`is_trusted = true`)** vs **Desconocidos (`is_trusted = false`)**: `Todos`, `Online`, `Offline`, `Lista blanca`, `Desconocidos`, además de resumen de subred y accesos rápidos a Gateway y host local.
- Tabla de dispositivos con búsqueda por nombre/IP/MAC/fabricante, ordenamiento por columnas y catálogo completo de íconos Lucide para `device_type` (`router`, `pc`, `laptop`, `phone`, `tablet`, `tv`, `console`, `iot`, `printer`, `server`, `unknown`).
- **Botón rápido en cada fila de dispositivo para copiar la dirección MAC al portapapeles** con confirmación visual breve (ícono de check / etiqueta temporal *"Copiada"* durante ~1.5–2 s), pensado para pegar y bloquear manualmente intrusos en el panel del router si hace falta.
- Panel `Inspector` lateral derecho desplegable al seleccionar una fila para editar `custom_name`, `device_type`, `notes`, alternar `is_trusted` (añadir/quitar de lista blanca), copiar MAC, revisar eventos recientes del equipo, eliminar registro y usar la acción rápida *Añadir a lista blanca y nombrar*.

## Dependencias
- `T-010` (CRUD SQLite).
- `T-011` (eventos del dispositivo y flujo de alertas).

## Archivos que puede tocar
- `src/features/devices/DevicesView.tsx`
- `src/features/devices/DeviceIcon.tsx`
- `src/features/devices/DeviceInspector.tsx`
- `src/components/layout/Sidebar.tsx`
- `src/components/layout/Inspector.tsx`
- `src/components/layout/StatusBar.tsx`

## Contrato que debe respetar
- `SPEC.md` §2.2 (tokens CSS `--nd-*`), §2.3 (layout modular con inspector derecho) y §4.2 (catálogo de 11 `device_type`).

## Criterios de aceptación
- Los 11 valores de `device_type` muestran un ícono diferenciado con coloración por estado.
- Existe un filtro rápido claro para separar dispositivos en **Lista blanca (`is_trusted = true`)** vs **Desconocidos (`is_trusted = false`)**, tanto en `Sidebar` como en `DevicesView`.
- Cada fila de dispositivo incluye un botón rápido para copiar la dirección MAC al portapapeles con confirmación visual breve (check / *"Copiada"*).
- Filtrar, buscar y ordenar funciona de forma fluida sobre el inventario cargado desde SQLite.
- Editar alias, tipo, notas o `is_trusted` desde el `Inspector` persiste en SQLite y se refleja al instante en tabla y `StatusBar`.

## Comando de verificación
```powershell
pnpm tsc --noEmit
pnpm build
```
