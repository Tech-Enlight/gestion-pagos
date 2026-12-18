// Cuentas por pagar: facturas de proveedor abiertas en NetSuite (vendor bills), tengan o no solicitud en el portal.
// Contrato del backend `GET /bills-vencidos` y reglas en docs/diseno-cuentas-por-pagar.md.
import type { Request } from "../data/mockData";
import { STATUS } from "../data/mockData";

const BASE = import.meta.env.VITE_N8N_WEBHOOK_BASE;
// El endpoint expone saldos de proveedores: se manda el secreto desde ya para poder exigirlo en n8n sin tocar el front.
const AUTH_HEADERS = { "x-portal-secret": import.meta.env.VITE_PORTAL_SHARED_SECRET };

export interface Bill {
  id: string;
  tranid: string;
  trandate: string; // DD/MM/YYYY
  duedate: string; // DD/MM/YYYY
  moneda: string; // "USD" | "MXN" | …
  saldo: number; // foreignamountunpaid, en la moneda de la factura (positivo)
  total: number; // total de la factura en su moneda (positivo)
  tc: number | null; // T/C propio de la factura (solo para el detalle)
  proveedor: string;
  proveedor_id: string;
  subsidiaria: string;
  proyecto: string | null;
  oc: string | null; // número de OC ("PO-000…") o null si la factura no nace de una OC
}

export interface BillsData {
  generado: string;
  bills: Bill[];
}

// ─── Reglas de negocio (constantes con nombre: son decisiones de Finanzas, deben poder ajustarse) ───
/** Más allá de estos días de atraso la factura se considera corte histórico y no entra en los totales por defecto. */
export const CORTE_ANTIGUO_DIAS = 90;
/** Ventana del indicador "vence pronto". */
export const VENCE_PRONTO_DIAS = 7;

export type Tramo = "vigente" | "d1_30" | "d31_60" | "d61_90" | "mas90" | "sin_fecha";

export const TRAMOS: { id: Tramo; label: string }[] = [
  { id: "vigente", label: "Vigente" },
  { id: "d1_30", label: "1–30 días" },
  { id: "d31_60", label: "31–60 días" },
  { id: "d61_90", label: "61–90 días" },
  { id: "mas90", label: "Más de 90 días" },
];

// "DD/MM/YYYY" (NetSuite) o ISO → día LOCAL. new Date() sobre DD/MM/YYYY da Invalid Date (Known Issue #19).
export function parseDay(s: string | null | undefined): Date | null {
  if (!s) return null;
  const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return new Date(+iso[1], +iso[2] - 1, +iso[3]);
  const dmy = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (dmy) return new Date(+dmy[3], +dmy[2] - 1, +dmy[1]);
  return null;
}

const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());

/** Días de atraso: positivo = vencida, 0 = vence hoy, negativo = faltan días. null si no hay fecha legible. */
export function diasAtraso(duedate: string, hoy: Date = new Date()): number | null {
  const d = parseDay(duedate);
  if (!d) return null;
  // Math.round: entre dos medianoches locales una diferencia de horario de verano da 23/25 h
  return Math.round((startOfDay(hoy).getTime() - d.getTime()) / 86_400_000);
}

export function tramoDe(dias: number | null): Tramo {
  if (dias == null) return "sin_fecha";
  if (dias <= 0) return "vigente";
  if (dias <= 30) return "d1_30";
  if (dias <= 60) return "d31_60";
  if (dias <= CORTE_ANTIGUO_DIAS) return "d61_90";
  return "mas90";
}

export type Moneda = "USD" | "MXN";

/**
 * Convierte `monto` de la moneda de la factura a la elegida con el T/C de hoy (MXN por USD).
 * null cuando no se puede hacer sin inventar: falta el T/C, o la factura está en una tercera moneda.
 */
export function convertir(monto: number, desde: string, hacia: Moneda, tcHoy: number | null): number | null {
  if (desde === hacia) return monto;
  if (!tcHoy || tcHoy <= 0) return null;
  if (desde === "MXN" && hacia === "USD") return monto / tcHoy;
  if (desde === "USD" && hacia === "MXN") return monto * tcHoy;
  return null;
}

// ─── Cruce con las solicitudes del portal ───
export type EstadoPortal = "sin_oc" | "sin_solicitud" | "solicitada" | "programada" | "pagada_portal";

export const ESTADOS_PORTAL: { id: EstadoPortal; label: string }[] = [
  { id: "sin_solicitud", label: "Sin solicitud" },
  { id: "sin_oc", label: "Sin OC" },
  { id: "solicitada", label: "Solicitada" },
  { id: "programada", label: "En propuesta o programada" },
  { id: "pagada_portal", label: "Pagada en portal · falta en NetSuite" },
];

// Cuando una OC tiene varias solicitudes manda la más avanzada: Paid → Payment Approved → Pending Fin → Solicitada.
const RANGO: Record<string, { rank: number; estado: EstadoPortal }> = {
  [STATUS.PAID]: { rank: 4, estado: "pagada_portal" },
  [STATUS.PAYMENT_APPROVED]: { rank: 3, estado: "programada" },
  [STATUS.PENDING_FIN]: { rank: 2, estado: "solicitada" },
  [STATUS.APPROVED]: { rank: 2, estado: "solicitada" },
  [STATUS.SOLICITADA]: { rank: 1, estado: "solicitada" },
  [STATUS.AUTORIZACION]: { rank: 1, estado: "solicitada" },
};

export const normOc = (s: string | null | undefined) => (s ?? "").trim().toUpperCase();

export interface SolicitudRef {
  id: string;
  status: string;
}

/** OC → solicitud más avanzada. Draft/Rejected se ignoran: no hay un pago en marcha detrás. */
export function indexarSolicitudes(requests: Request[]): Map<string, SolicitudRef & { estado: EstadoPortal }> {
  const best = new Map<string, SolicitudRef & { estado: EstadoPortal; rank: number }>();
  for (const r of requests) {
    const key = normOc(r.poNumber);
    const rk = RANGO[r.status];
    if (!key || !rk) continue;
    const cur = best.get(key);
    if (!cur || rk.rank > cur.rank) best.set(key, { id: r.id, status: r.status, estado: rk.estado, rank: rk.rank });
  }
  return best;
}

export function estadoPortal(bill: Bill, idx: Map<string, { estado: EstadoPortal }>): EstadoPortal {
  const key = normOc(bill.oc);
  if (!key) return "sin_oc";
  return idx.get(key)?.estado ?? "sin_solicitud";
}

// ─── Derivados por factura ───
export interface BillRow extends Bill {
  dias: number | null;
  tramo: Tramo;
  estado: EstadoPortal;
  solicitudId: string | null;
}

export function enriquecer(bills: Bill[], requests: Request[], hoy: Date = new Date()): BillRow[] {
  const idx = indexarSolicitudes(requests);
  return bills.map((b) => {
    const dias = diasAtraso(b.duedate, hoy);
    const ref = b.oc ? idx.get(normOc(b.oc)) : undefined;
    return { ...b, dias, tramo: tramoDe(dias), estado: estadoPortal(b, idx), solicitudId: ref?.id ?? null };
  });
}

// ─── Facturas que Planeación puede convertir en pago aunque nadie las haya solicitado ───
/** Solicitudes que ya tienen detrás un pago en marcha para esa factura (Draft/Rejected no cuentan). */
const solicitudDeFactura = (requests: Request[]) => {
  const m = new Map<string, string>();
  for (const r of requests) if (r.nsBillId && RANGO[r.status]) m.set(r.nsBillId, r.id);
  return m;
};

export interface Planeable extends BillRow {
  /** Por qué no se puede planear; null si sí se puede. */
  bloqueo: "mas90" | "ya_solicitada" | "sin_saldo" | null;
}

/**
 * Decisión de Finanzas (2026-12-18): las de más de CORTE_ANTIGUO_DIAS quedan bloqueadas hasta que se limpien en NetSuite;
 * el resto se planea como cualquier solicitud. Con solicitud vigente (por OC o por id de factura) se planea esa solicitud, no se duplica.
 */
export function planeables(rows: BillRow[], requests: Request[]): Planeable[] {
  const porFactura = solicitudDeFactura(requests);
  return rows.map((r) => ({
    ...r,
    bloqueo:
      r.saldo <= 0 ? "sin_saldo"
      : r.tramo === "mas90" ? "mas90"
      : porFactura.has(r.id) || r.estado === "solicitada" || r.estado === "programada" || r.estado === "pagada_portal" ? "ya_solicitada"
      : null,
  }));
}

export interface Suma {
  n: number;
  monto: number; // en la moneda elegida, sin las facturas que no se pudieron convertir
  sinConversion: number; // facturas que no entran al monto por falta de T/C o moneda no soportada
}

export function sumar(rows: BillRow[], moneda: Moneda, tcHoy: number | null): Suma {
  let monto = 0;
  let sinConversion = 0;
  for (const r of rows) {
    const v = convertir(r.saldo, r.moneda, moneda, tcHoy);
    if (v == null) sinConversion++;
    else monto += v;
  }
  return { n: rows.length, monto, sinConversion };
}

export interface ResumenCxP {
  vencido: Suma; // atraso 1..CORTE (más de CORTE solo si incluirAntiguas)
  vencePronto: Suma; // vence entre hoy y VENCE_PRONTO_DIAS
  vencidoSinSolicitud: Suma; // vencido de los totales y sin solicitud (Sin OC cuenta aparte)
  vigente: Suma;
  antiguas: Suma;
  antiguasMasDeUnAnio: number;
  porTramo: Record<Tramo, Suma>;
}

export function resumir(rows: BillRow[], moneda: Moneda, tcHoy: number | null, incluirAntiguas: boolean): ResumenCxP {
  const enTotales = (r: BillRow) => incluirAntiguas || r.tramo !== "mas90";
  const venc = rows.filter((r) => r.dias != null && r.dias > 0 && enTotales(r));
  const porTramo = {} as Record<Tramo, Suma>;
  for (const t of [...TRAMOS.map((x) => x.id), "sin_fecha" as Tramo]) {
    porTramo[t] = sumar(rows.filter((r) => r.tramo === t), moneda, tcHoy);
  }
  const antiguas = rows.filter((r) => r.tramo === "mas90");
  return {
    vencido: sumar(venc, moneda, tcHoy),
    vencePronto: sumar(rows.filter((r) => r.dias != null && r.dias <= 0 && r.dias >= -VENCE_PRONTO_DIAS), moneda, tcHoy),
    vencidoSinSolicitud: sumar(venc.filter((r) => r.estado === "sin_solicitud"), moneda, tcHoy),
    vigente: sumar(rows.filter((r) => r.tramo === "vigente"), moneda, tcHoy),
    antiguas: porTramo.mas90,
    antiguasMasDeUnAnio: antiguas.filter((r) => r.dias != null && r.dias > 365).length,
    porTramo,
  };
}

// ─── Carga (caché de 20 min, una petición en vuelo; sin polling: cada llamada es una ejecución de n8n) ───
const TTL_MS = 20 * 60_000;
let cache: { at: number; data: BillsData } | null = null;
let inflight: Promise<BillsData> | null = null;

// NetSuite devuelve el nombre de la moneda ("US Dollar"), no el código
const CODIGO_MONEDA: Record<string, string> = { "US DOLLAR": "USD", "MEXICAN PESO": "MXN", USD: "USD", MXN: "MXN" };
export const codigoMoneda = (nombre: string) => CODIGO_MONEDA[nombre.trim().toUpperCase()] ?? nombre.trim().toUpperCase();

const num = (v: unknown) => (typeof v === "number" ? v : parseFloat(String(v ?? "")) || 0);

function normalizar(raw: any): BillsData {
  const bills: Bill[] = (raw?.bills ?? []).map((b: any) => ({
    id: String(b.id),
    tranid: String(b.tranid ?? ""),
    trandate: String(b.trandate ?? ""),
    duedate: String(b.duedate ?? ""),
    moneda: codigoMoneda(String(b.moneda ?? "")),
    // Los bills de NetSuite traen el total en negativo; el saldo siempre se maneja positivo
    saldo: Math.abs(num(b.saldo)),
    total: Math.abs(num(b.total)),
    tc: b.tc == null || b.tc === "" ? null : num(b.tc),
    proveedor: String(b.proveedor ?? ""),
    proveedor_id: String(b.proveedor_id ?? ""),
    subsidiaria: String(b.subsidiaria ?? ""),
    proyecto: b.proyecto ? String(b.proyecto) : null,
    oc: b.oc ? String(b.oc) : null,
  }));
  return { generado: String(raw?.generado ?? new Date().toISOString()), bills };
}

export const billsCacheAt = () => cache?.at ?? null;

export async function loadBills(force = false): Promise<BillsData> {
  if (!force && cache && Date.now() - cache.at < TTL_MS) return cache.data;
  if (inflight) return inflight;
  inflight = (async () => {
    const res = await fetch(`${BASE}/bills-vencidos`, { headers: AUTH_HEADERS });
    if (!res.ok) throw new Error(`NetSuite no respondió (${res.status})`);
    const text = await res.text();
    if (!text.trim()) throw new Error("NetSuite respondió vacío");
    const data = normalizar(JSON.parse(text));
    cache = { at: Date.now(), data };
    return data;
  })().finally(() => { inflight = null; });
  return inflight;
}
