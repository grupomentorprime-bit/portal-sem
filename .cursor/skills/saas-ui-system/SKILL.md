---
name: saas-ui-system
description: Sistema de diseño modular, limpio y de alto contraste para paneles SaaS, tablas, KPIs y tarjetas tipo bento.
---

# Sistema de Diseño SaaS

Al diseñar o programar cualquier vista del panel, aplica obligatoriamente estas reglas visuales:

## 1. Superficies, Bordes y Jerarquía
- **Modo Claro (Estilo Linear/Userflow):** Lienzo general en gris muy suave (`#F8F9FA` o `#F4F5F6`), tarjetas blancas puras (`#FFFFFF`) con bordes finos de `1px solid #E5E7EB` y radio `12px` a `16px`. Sin sombras pesadas (`shadow-none` o `shadow-2xs`).
- **Modo Oscuro (Estilo Toko):** Lienzo profundo (`#111111`), tarjetas elevadas (`#1C1C1E`), bordes sutiles (`#2C2C2E`) y texto blanco hueso (`#F5F5F7`).
- **Tarjetas Bento:** Agrupa métricas y módulos en bloques modulares bien alineados con espacios uniformes (`gap-4` o `gap-6`).

## 2. Color y Acentos
- **Acento Principal:** Usa un color vibrante único para acciones principales, indicadores activos y progreso (naranja cálido `#F25C3B` / `#EA580C` o negro sólido `#18181B` con texto blanco).
- **Badges y Estados:** Usa píldoras (`rounded-full`) con fondos pastel suaves y texto oscuro de alto contraste (ej. verde suave para `+9%` / `In Stock`, ámbar para `Restock`, rojo suave para alertas).

## 3. Tipografía y Datos
- **Números y KPIs:** Usa cifras grandes (`text-2xl` o `text-3xl`, `font-semibold`), `tabular-nums` para alinear columnas y etiquetas pequeñas en gris medio (`text-xs text-muted-foreground`) encima del valor.
- **Tablas:** Cabeceras limpias en gris suave, filas con hover sutil, checkboxes a la izquierda, barras de acciones flotantes al seleccionar filas y paginación limpia abajo.

## 4. Navegación y Controles
- **Botones:** Primarios en negro sólido (`#18181B`) o acento naranja con bordes redondeados (`rounded-lg` o `rounded-full`). Secundarios con borde fino y fondo blanco/transparente.
- **Cabecera de vista:** Título grande a la izquierda, controles de vista/filtros/exportación alineados en una barra limpia debajo o a la derecha.
