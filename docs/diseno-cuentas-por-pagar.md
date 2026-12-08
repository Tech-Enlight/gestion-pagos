# Cuentas por pagar — diseño (plan, 2026-12-07)

Vista de **solo lectura** de las facturas de proveedor abiertas en NetSuite, tengan o no solicitud en el portal. Maqueta visual: [mock-cuentas-por-pagar.html](mock-cuentas-por-pagar.html).
Ticket aparte de "Gastos de departamento" (ver CLAUDE.md y la memoria `vista-global-pagos-vencidos`).

## 1. Para quién y para qué
- **Usuarios:** `analista_contable` (José Eduardo), `admin` (Pedro, Lesly), `superadmin`. Mismos roles que Decisión de Pagos y Explorador.
- **Pregunta que responde:** "¿Qué le debemos a proveedores, qué está vencido y qué de eso nadie ha pedido pagar?"
- **Lo que NO hace (MVP):** no crea solicitudes ni propuestas, no paga, no edita NetSuite.

## 2. Ubicación
- `Sidebar.navItems`: `{ id: "cuentas-por-pagar", label: "Cuentas por pagar", roles: ["admin","analista_contable","superadmin"], group: "gestion" }`, justo después de "Decisión de Pagos". Icono Lucide `ReceiptText`.
- `canAccessView` ya cubre el resto (un rol fuera de la matriz ve `NoAccess`). Mantener el `RoleGate` en `App.tsx` como defensa en profundidad.

## 3. Hallazgos de datos que mandan el diseño (consulta real, 2026-12-07)
| Tramo (días de atraso) | Facturas | USD |
|---|---|---|
| Vigente | 191 | 1.74 M |
| 1–30 | 149 | 614 mil |
| 31–60 | 27 | 145 mil |
| 61–90 | **0** | 0 |
| Más de 90 | 131 | **1.70 M** |

- El 69% del "vencido" son 131 facturas de más de 90 días, 115 de más de un año, **todas sin solicitud ni OC en el portal**. El tramo 61–90 está vacío: parece un corte histórico (datos heredados). Si se mezclan, el indicador principal miente.
- **Decisión (Emiliano):** el bloque ">90 días" va aparte y **fuera de los totales por defecto**, con un interruptor "Incluir en los totales".
- Cruce con el portal de las vencidas ≤90 días: 108 ya están `Solicitada` (USD 520 mil), 39 **sin solicitud** (USD 118 mil), 13 **sin OC** (USD 67 mil), 13 con solicitud `Paid` pero la factura sigue abierta en NetSuite (pagada en el portal, falta conciliar), 3 en `Payment Approved`/`Pending Fin`.

## 4. Estructura de la pantalla (de arriba abajo)
1. **Encabezado:** título, "actualizado hh:mm · T/C x del d/m", selector `USD | MXN` (USD por defecto, recordado por persona en `localStorage`), "Actualizar", "Exportar CSV".
2. **4 indicadores** (rejilla 4×1; 2×2 en pantallas angostas): Vencido ≤90 días (rojo) · Vence en 7 días (ámbar) · **Vencido sin solicitud en el portal** (resaltado: es el dato nuevo) · Vigente.
3. **Franja ">90 días":** número, monto, "N tienen más de un año", botones "Ver las N" y "Incluir en los totales". Borde punteado, no un color de alerta: es higiene de datos, no urgencia.
4. **Antigüedad del saldo:** 5 columnas (Vigente, 1–30, 31–60, 61–90, >90 rayado y marcado "fuera de totales"). Solo CSS/SVG, sin Recharts nuevo en esta vista.
5. **Filtros:** chips de estado en el portal con conteo (Todas, Sin solicitud, Sin OC, Solicitada, En propuesta o programada, Pagada en portal · falta en NetSuite), búsqueda (proveedor/factura/OC), proyecto, subsidiaria.
6. **Tabla** (cabecera fija, 25 por página, orden por días de atraso desc.; clic en cabecera cambia el orden con `aria-sort`): Proveedor · Factura · OC · Proyecto · Vence (días + fecha) · Saldo en su moneda · Saldo en la moneda elegida · Estado en el portal.
7. **Panel lateral de detalle** (clic en fila, Esc cierra, `ModalShell`/patrón del Explorador): total y saldo, T/C propio de la factura, enlace a la solicitud del portal si existe, fecha de factura y de vencimiento.

## 5. Reglas
- **Vencido** = `duedate < hoy` y saldo > 0 (confirmado). Los parciales entran por su saldo (`foreignamountunpaid`).
- **Moneda:** facturas en USD se muestran tal cual; en MXN se pasan a USD con el T/C de hoy (`/tipo-cambio`, último valor). La fila siempre conserva su monto original. Si no llega T/C: totales en "—" y aviso, nunca un número inventado (misma regla de `sin_tc`). El T/C propio de cada factura (`exchangerate`) solo se muestra en el detalle.
- **Cruce con el portal:** por número de OC contra `poNumber` de las solicitudes ya cargadas en `App.tsx` (sin llamada nueva). Prioridad de la etiqueta cuando una OC tiene varias solicitudes: Paid → Payment Approved → Pending Fin → Solicitada. Sin OC en NetSuite → "Sin OC".
- **Etiquetas:** Sin solicitud (ámbar) · Sin OC (gris) · Solicitada (cerceta) · En propuesta/Programada (jade) · Pagada en portal, falta en NetSuite (ámbar). Cada una con punto + texto, nunca solo color.
- **Datos raros a mostrar sin ocultar:** 4 facturas con vencimiento anterior a su fecha, 9 sin proyecto. Se muestran con "—" y se pueden filtrar; no se corrigen aquí.

## 6. Estados de la pantalla
- **Cargando:** esqueletos de indicadores y filas (no spinner a pantalla completa).
- **Cruce pendiente** (solicitudes aún no cargadas): chips de estado con "—" y la columna "Estado en el portal" en "Calculando…".
- **Error de NetSuite:** mensaje específico + "Reintentar"; conserva los datos previos si los hay.
- **Vacío:** "No hay facturas abiertas" (poco probable) y "Ningún resultado con estos filtros" + "Limpiar filtros".

## 7. Sistema de diseño y accesibilidad
- Tokens y primitivos existentes: `T`/`NUM` de `decision/tokens`, `Chip`/`ActionBtn` de `decision/ui`, `csvCell`/`downloadCsv` de `lib/csv`. Colores desde `index.css`; no hex nuevos.
- Alexandria en títulos, Albert Sans (peso ≥400, `tabular-nums`) en cifras y etiquetas. Mínimo de letra **12px** en esta vista (más que el 11px actual del portal).
- Tabla con `<caption>`, `scope="col"`, foco visible, chips con `aria-pressed`, objetivos táctiles ≥ 36px (44px en móvil), contraste AA sobre fondo oscuro (`T.textMuted` = 0.6).
- Un solo CTA primario por vista: "Actualizar" es secundario; no hay acciones destructivas.

## 8. Datos y rendimiento
- **Backend:** webhook nuevo `GET /bills-vencidos` en `Portal de Pagos` (con el patrón de OAuth de `Code: OAuth CeCo`). **Dos SuiteQL**: (a) facturas `type='VendBill' AND status='A'` con `t.id, tranid, trandate, duedate, BUILTIN.DF(currency), foreignamountunpaid, foreigntotal, exchangerate, BUILTIN.DF(entity), entity, BUILTIN.DF(subsidiary), BUILTIN.DF(custbody_bb_project)`; (b) `SELECT DISTINCT` de la liga `nexttransactionlinelink` (OC → bill) para esas facturas. **Nunca** un LEFT JOIN directo: duplica filas (498 → 1,820). Hoy 498 + 455 filas, sin paginar; si se acercan a 1,000 hay que paginar.
- **No usar** `createdfrom` ni `amountunpaid` (error 500). `foreigntotal` viene negativo en bills.
- Respuesta: `{ generado, bills: [{ id, tranid, trandate, duedate, moneda, saldo, total, tc, proveedor, proveedor_id, subsidiaria, proyecto, oc }] }`. `duedate`/`trandate` llegan como `DD/MM/YYYY`: parsear con `parseDay` (Known Issue #19), nunca `new Date()`.
- **Caché de 20 min en memoria** (como `decision.ts`), una petición en vuelo, solo el botón Actualizar fuerza; **sin polling por timer** (cada llamada es una ejecución de n8n). Con la prueba, dos consultas por carga.
- Autenticación: el endpoint es de lectura abierta como `/solicitudes`, pero **expone saldos de proveedores**; evaluar exigir `x-portal-secret` también en lectura (hoy solo lo exigen las escrituras).

## 9. Pre-mortem
- **Techo de escala:** 10× (5 mil facturas abiertas) obliga a paginar la SuiteQL y a paginar/virtualizar la tabla; el cruce por OC es un `Map`, no un problema. Si la consulta se vuelve lenta, foto programada a Sheets.
- **Deuda técnica:** las credenciales de NetSuite hardcodeadas en Code nodes (Known Issue #13) se copiarían una vez más; conviene resolverlo antes de multiplicar nodos. El corte de >90 días es una regla de negocio: debe poder ajustarse (constante nombrada, no un número suelto).
- **Interoperabilidad:** el cruce depende de que `poNumber` de las solicitudes coincida con el `tranid` de la OC; revisar con datos (solicitudes sin OC, OCs con varias solicitudes). Las solicitudes de Gastos de departamento (OC creada automáticamente) entrarán al cruce sin cambios.

## 10. Fases de construcción
1. Backend `/bills-vencidos` + prueba con curl y comparación contra NetSuite (conteos y un saldo a mano).
2. Servicio `src/services/bills.ts` (caché, parseo de fechas, conversión de moneda) con pruebas de las funciones puras (tramos, conversión, etiqueta de cruce).
3. Pantalla `CuentasPorPagar.tsx` + `cuentas/` (indicadores, antigüedad, tabla, filtros, detalle) y navegación.
4. Refinado (`impeccable`: audit → polish), manual (@agent-manual) y verificación en navegador con cada rol.

## 11. Preguntas abiertas
1. ¿Se muestra el T/C propio de cada factura para los totales en MXN (más exacto) o se unifica con el de hoy (más simple)? Propuesta: de hoy, con el propio en el detalle.
2. ¿Quién limpia las 131 facturas viejas en NetSuite? Sin eso la franja ">90 días" no desaparece.
3. ¿Las 13 "pagadas en portal, falta en NetSuite" son un pendiente de conciliación de José Eduardo? Merecen su propio aviso.
4. ¿Se expone la vista con `x-portal-secret` también en lectura? (ver §8)
