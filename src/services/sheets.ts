import type { Role } from "../types/auth";
import type { RegisteredInvoice } from "../lib/factura";
import type { Request } from "../data/mockData";
import type { Propuesta, PropuestaEvento } from "../types/propuestas";
import type { Bill } from "./bills";

const BASE = import.meta.env.VITE_N8N_WEBHOOK_BASE;
const PORTAL_SECRET = import.meta.env.VITE_PORTAL_SHARED_SECRET;

// Minimum-viable gate on the write endpoints (POST /solicitudes, PATCH
// /solicitudes/status, PATCH /solicitudes/finanzas) — an n8n IF node checks
// this header before the sheet is touched. Doesn't stop someone reading the
// bundle in devtools, but blocks casual/opportunistic direct calls.
const AUTH_HEADERS = { "x-portal-secret": PORTAL_SECRET };

async function safeJson(res: Response): Promise<any> {
  const text = await res.text();
  if (!text || !text.trim()) return null;
  return JSON.parse(text);
}

/**
 * Ensures the payload only contains primitive values.
 * n8n / Google Sheets struggles with nested objects/arrays in a single row.
 */
function cleanPayload<T extends object>(data: T): Partial<T> {
  const cleaned: any = {};
  for (const [key, value] of Object.entries(data)) {
    if (value === null || typeof value !== "object") {
      cleaned[key] = value;
    }
  }
  return cleaned;
}

export async function getRoleByEmail(email: string): Promise<Role> {
  try {
    const res = await fetch(`${BASE}/role?email=${encodeURIComponent(email)}`);
    if (!res.ok) return "solicitante";
    const data = await res.json();
    // La hoja puede traer "PMO" o espacios; el resto del código compara en minúsculas
    const role = String(data?.role ?? "").trim().toLowerCase();
    return (role as Role) || "solicitante";
  } catch {
    return "solicitante";
  }
}

// ─── Propuestas de pago (planeación semanal) ───────────────────
export async function fetchPropuestas(): Promise<Propuesta[]> {
  const res = await fetch(`${BASE}/propuestas`);
  if (!res.ok) throw new Error("Error al cargar propuestas");
  const data = await safeJson(res);
  return data?.propuestas ?? [];
}

/**
 * Manda uno o varios eventos de una propuesta en una sola llamada (un webhook = una ejecución de n8n).
 * `propuestaId` es null cuando el primer evento es "crear": el servidor genera el id y lo devuelve.
 * Lanza Error con el mensaje del servidor cuando rechaza el lote (rol, estado, solicitud ya ocupada…).
 */
export async function enviarEventosPropuesta(
  actor: { email: string; name: string; role: string },
  propuestaId: string | null,
  eventos: PropuestaEvento[]
): Promise<{ propuestaId: string; eventos: number }> {
  const res = await fetch(`${BASE}/propuestas/evento`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...AUTH_HEADERS },
    body: JSON.stringify({ actor, propuestaId, eventos }),
  });
  const data = await safeJson(res).catch(() => null);
  if (!res.ok || data?.ok === false) throw new Error(data?.error || "No se pudo guardar la propuesta");
  return data;
}

export async function fetchRequests(): Promise<Request[]> {
  const res = await fetch(`${BASE}/solicitudes`);
  if (!res.ok) throw new Error("Error al cargar solicitudes");
  const data = await safeJson(res);
  return data ?? [];
}

export async function createRequest(data: Partial<Request>): Promise<Request> {
  // Clean payload to ensure no nested objects (like statusHistory) are sent
  const payload = cleanPayload(data);

  const res = await fetch(`${BASE}/solicitudes`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...AUTH_HEADERS },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error("Error al crear solicitud");
  return res.json();
}

/**
 * Crea la solicitud de una factura abierta de NetSuite que nadie había solicitado, para poder planearla.
 * Monto = saldo real de la factura (el alta normal forzaría IVA 16 %) y `silent` evita los correos de alta:
 * la crea la propia analista, que ya sabe de ella.
 */
export async function crearSolicitudDeFactura(b: Bill, actor: { email: string; name: string }): Promise<Request> {
  return createRequest({
    tipoSolicitud: "factura_ns",
    nsBillId: b.id,
    silent: true,
    poNumber: b.oc ?? "",
    projectNumber: b.proyecto ?? "",
    beneficiary: b.proveedor,
    concept: `Factura ${b.tranid} (NetSuite)`,
    subtotal: b.saldo,
    iva: 0,
    amount: b.saldo,
    currency: b.moneda,
    department: "Cuentas por pagar",
    submittedBy: actor.name,
    submittedByEmail: actor.email,
    vendorId: b.proveedor_id,
    paymentType: b.saldo < b.total ? "Parcial" : "Completo",
    ocTotal: b.total,
  } as Partial<Request>);
}

export async function updateRequestStatus(
  id: string,
  status: string,
  changedBy: string,
  extra?: {
    comment?: string;
    rejectReason?: string;
    clarificationRequest?: string;
    clarificationResponse?: string;
    // Edited on resubmit after an aclaración ("Editar solicitud" path)
    concept?: string;
    department?: string;
    subtotal?: number;
    iva?: number;
    amount?: number;
    paymentType?: string;
  }
): Promise<void> {
  const res = await fetch(`${BASE}/solicitudes/status`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", ...AUTH_HEADERS },
    body: JSON.stringify({ id, status, changedBy, ...extra }),
  });
  if (!res.ok) throw new Error("Error al actualizar status");
}

export async function updateFinanceFields(
  id: string,
  fields: Record<string, any>
): Promise<void> {
  // Clean fields to ensure no nested objects are sent
  const cleanedFields = cleanPayload(fields);

  const res = await fetch(`${BASE}/solicitudes/finanzas`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", ...AUTH_HEADERS },
    body: JSON.stringify({ id, ...cleanedFields }),
  });
  if (!res.ok) throw new Error("Error al actualizar finanzas");
}

// Bulk variant of updateRequestStatus: one webhook call for N ids instead of
// N separate calls, so n8n can send a single digest email per recipient
// instead of one email per request. Same shared `status`/`extra` for every id
// (bulk Aprobar/Aclaración/Rechazar apply the same transition to every
// selected request).
export async function updateRequestStatusBulk(
  ids: string[],
  status: string,
  changedBy: string,
  extra?: {
    comment?: string;
    rejectReason?: string;
    clarificationRequest?: string;
    clarificationResponse?: string;
    concept?: string;
    department?: string;
    subtotal?: number;
    iva?: number;
    amount?: number;
    paymentType?: string;
  }
): Promise<void> {
  if (ids.length === 0) return;
  const res = await fetch(`${BASE}/solicitudes/status`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", ...AUTH_HEADERS },
    body: JSON.stringify({ ids, status, changedBy, ...extra }),
  });
  if (!res.ok) throw new Error("Error al actualizar status (bulk)");
}

// Bulk variant of updateFinanceFields for Programar Pago, where every
// selected request gets the same fields (e.g. the same estimatedPaymentDate).
export async function updateFinanceFieldsBulk(
  ids: string[],
  fields: Record<string, any>
): Promise<void> {
  if (ids.length === 0) return;
  const cleanedFields = cleanPayload(fields);
  const res = await fetch(`${BASE}/solicitudes/finanzas`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", ...AUTH_HEADERS },
    body: JSON.stringify({ ids, ...cleanedFields }),
  });
  if (!res.ok) throw new Error("Error al actualizar finanzas (bulk)");
}

// Bulk variant for Marcar Pagado, where each request carries its own
// NetSuite-matched fields (different bill/bank/reference per row) — still one
// webhook call for the whole batch.
export async function updateFinanceFieldsBulkPerRequest(
  items: { id: string; fields: Record<string, any> }[]
): Promise<void> {
  if (items.length === 0) return;
  const cleanedItems = items.map((item) => ({
    id: item.id,
    ...cleanPayload(item.fields),
  }));
  const res = await fetch(`${BASE}/solicitudes/finanzas`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", ...AUTH_HEADERS },
    body: JSON.stringify({ items: cleanedItems }),
  });
  if (!res.ok) throw new Error("Error al actualizar finanzas (bulk)");
}

export async function fetchExchangeRates(): Promise<
  { date: string; rate: number }[]
> {
  const res = await fetch(`${BASE}/tipo-cambio`);
  if (!res.ok) throw new Error("Error al cargar tipo de cambio");
  const data = await safeJson(res);
  return data ?? [];
}

export async function fetchProjects(): Promise<any[]> {
  const res = await fetch(`${BASE}/lista-proyectos-pp`);
  if (!res.ok) throw new Error("Error al cargar proyectos");
  const data = await safeJson(res);
  return data?.proj_list ?? [];
}

export async function fetchOCsByProject(projectId: string): Promise<any> {
  const res = await fetch(`${BASE}/ocs-por-proyecto?projectId=${projectId}`);
  if (!res.ok) throw new Error("Error al cargar OCs");
  return res.json();
}

export interface NSCeco {
  internal_id: string;
  code: string;
  nombre: string;
}

export async function fetchCecoList(): Promise<NSCeco[]> {
  const res = await fetch(`${BASE}/ceco-list`);
  if (!res.ok) throw new Error("Error al cargar CeCo");
  const data = await safeJson(res);
  return data?.ceco_list ?? [];
}

// Agregar después de fetchOCsByProject:
export async function fetchProjectById(projectId: string): Promise<{ internal_id: string; code: string; name: string; customer: { id: string; code: string; name: string } } | null> {
  try {
    const res = await fetch(`${BASE}/proyecto-detalle?projectId=${encodeURIComponent(projectId)}`);
    if (!res.ok) return null;
    return res.json();
  } catch {
    return null;
  }
}

/** Facturas registradas para la OC en Recepción de Facturas. [] = no hay; null = falló la consulta. */
export async function fetchInvoicesByOC(ocNumber: string): Promise<RegisteredInvoice[] | null> {
  try {
    const res = await fetch(`${BASE}/link-factura?ocNumber=${encodeURIComponent(ocNumber)}`);
    if (!res.ok) return null;
    const data = await res.json();
    const matches: { invoiceNumber?: unknown; invoice_url?: string | null; folder_url?: string | null }[] = data.matches ?? [];
    return matches.flatMap((m) => {
      const url = m.invoice_url || m.folder_url;
      return url ? [{ number: String(m.invoiceNumber ?? ""), url }] : [];
    });
  } catch {
    return null;
  }
}

export async function fetchVendorName(vendorId: string): Promise<any> {
  const res = await fetch(`${BASE}/vendor-name?id=${vendorId}`);
  if (!res.ok) throw new Error("Error al cargar vendor");
  return res.json();
}

/* ---------- NetSuite: bills por OC ---------- */

function normalizeCurrency(nsCurrency: string): string {
  const map: Record<string, string> = {
    "US Dollar": "USD",
    "Mexican Peso": "MXN",
    "Canadian Dollar": "CAD",
    "Euro": "EUR",
  };
  return map[nsCurrency] ?? nsCurrency;
}

// One entry per (bill, payment) pair — a bill with 3 partial payments yields
// 3 entries here, each with its own payment_id, so a specific installment can
// be matched to a specific solicitud and marked as claimed.
export interface NSBill {
  bill_id: string;
  bill_number: string;
  bill_date: string;
  bill_total: number;
  bill_status: string;
  currency: string;          // normalized to USD/MXN
  exchange_rate: number;
  account: string;
  subsidiary: string;
  memo: string;
  is_paid: boolean;
  payment_id: string;
  payment_tranid: string | null;
  payment_date: string | null;
  payment_amount: number | null;
  bank_account: string | null;
  cep_url: string | null;
}

export interface NSBillsResponse {
  bills: NSBill[];
  po_status?: string;
  po_number?: string;
  customer_code?: string | null;
  customer_name?: string | null;
  summary: {
    total_bills: number;
    total_billed: number;
    paid_count: number;
    paid_total: number;
    open_count: number;
    open_total: number;
  };
}



/**
 * Pagos de NetSuite ligados a UNA factura (no a la OC). Lo usan las solicitudes que nacieron de una factura
 * de NetSuite (tipoSolicitud = factura_ns), que pueden no tener OC. Misma forma de respuesta que fetchBillsByOC.
 * Exige el secreto porque expone datos de proveedores.
 */
export async function fetchBillsByBill(billId: string, oc?: string): Promise<NSBillsResponse> {
  const qs = `billId=${encodeURIComponent(billId)}${oc ? `&oc=${encodeURIComponent(oc)}` : ""}`;
  const res = await fetch(`${BASE}/pagos-por-bill?${qs}`, { headers: AUTH_HEADERS });
  if (!res.ok) throw new Error("Error al cargar pagos de NS");
  const data = await res.json();
  data.bills = unaFilaPorPago((data.bills || []).map((b: any) => ({ ...b, currency: normalizeCurrency(b.currency) })));
  return data as NSBillsResponse;
}

/** Llave con la que se cruza una solicitud con NetSuite (cache y "¿tiene con qué cruzar?"); null si no hay ninguna. */
export function nsRefDe(r: Pick<Request, "tipoSolicitud" | "nsBillId" | "nsOcInternalId">): string | null {
  if (r.tipoSolicitud === "factura_ns" && r.nsBillId) return `bill:${r.nsBillId}`;
  return r.nsOcInternalId ? `oc:${r.nsOcInternalId}` : null;
}

/** Pagos de NetSuite de una solicitud: por factura si nació de una, si no por el id interno de su OC. */
export async function fetchPagosNsDe(r: Pick<Request, "tipoSolicitud" | "nsBillId" | "nsOcInternalId" | "poNumber">): Promise<NSBillsResponse> {
  if (r.tipoSolicitud === "factura_ns" && r.nsBillId) return fetchBillsByBill(r.nsBillId, r.poNumber || undefined);
  if (!r.nsOcInternalId) throw new Error("La solicitud no tiene OC ni factura de NetSuite");
  return fetchBillsByOC(r.nsOcInternalId);
}

/**
 * NetSuite devuelve cada pago una vez por cuenta: la real (banco o tarjeta) y la 119.01 "IVA pendiente de pago".
 * Se deja una sola fila por pago, con la cuenta real; antes se guardaba la de IVA como si fuera el banco.
 */
export function unaFilaPorPago(bills: NSBill[]): NSBill[] {
  const porPago = new Map<string, NSBill>();
  for (const b of bills) {
    const k = `${b.bill_id}/${b.payment_id}`;
    const previa = porPago.get(k);
    if (!previa || (/^119/.test(previa.bank_account ?? "") && b.bank_account)) porPago.set(k, b);
  }
  return [...porPago.values()];
}

export async function fetchBillsByOC(
  poInternalId: string
): Promise<NSBillsResponse> {
  const res = await fetch(
    `${BASE}/pagos-por-oc?poInternalId=${encodeURIComponent(poInternalId)}`
  );
  if (!res.ok) throw new Error("Error al cargar pagos de NS");
  const data = await res.json();

  // Normalize currency on each bill
  data.bills = unaFilaPorPago((data.bills || []).map((b: any) => ({
    ...b,
    currency: normalizeCurrency(b.currency),
  })));

  return data as NSBillsResponse;
}