// Lector de CFDI 4.0 (XML de factura mexicana) para "Gastos de departamento".
// Se lee en el navegador para prellenar RFC/UUID/monto/moneda; el servidor debe volver a validar
// (el solicitante puede editar el XML), por eso aquí solo se extrae, no se autoriza nada.

export interface CfdiDatos {
  version: string;
  uuid: string | null; // folio fiscal del TimbreFiscalDigital; null = factura sin timbrar
  fecha: string;
  rfcEmisor: string;
  nombreEmisor: string;
  rfcReceptor: string;
  moneda: string; // "MXN" | "USD" | …
  tipoCambio: number | null;
  subtotal: number;
  descuento: number;
  iva: number; // TotalImpuestosTrasladados (trasladados = IVA/IEPS)
  retenciones: number;
  total: number;
  /** Monto de la OC = subtotal − descuento + impuestos trasladados (= subtotal + IVA cuando no hay descuento). */
  montoOc: number;
  serie: string;
  folio: string;
  tipoComprobante: string; // I = ingreso (el esperado); P = pago, E = egreso…
}

export class CfdiError extends Error {}

const num = (v: string | null | undefined) => {
  const n = parseFloat(v ?? "");
  return Number.isFinite(n) ? n : 0;
};

// Se busca por nombre local: el prefijo (cfdi:, tfd:) lo escoge el emisor y no es fiable
const hijos = (el: Element, local: string) => Array.from(el.children).filter((c) => c.localName === local);
const primero = (el: Element, local: string) => hijos(el, local)[0] ?? null;

export function leerCfdi(xml: string): CfdiDatos {
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  if (doc.getElementsByTagName("parsererror").length) throw new CfdiError("El archivo no es un XML válido.");
  const c = doc.documentElement;
  if (!c || c.localName !== "Comprobante") throw new CfdiError("El XML no es un CFDI (falta el nodo Comprobante).");

  const version = c.getAttribute("Version") ?? c.getAttribute("version") ?? "";
  // 3.3 usa los mismos nombres para lo que se lee; versiones anteriores no se soportan (ya no son válidas en SAT)
  if (!/^(4\.0|3\.3)$/.test(version)) throw new CfdiError(`Versión de CFDI no soportada (${version || "desconocida"}).`);

  const emisor = primero(c, "Emisor");
  const receptor = primero(c, "Receptor");
  if (!emisor?.getAttribute("Rfc")) throw new CfdiError("El CFDI no trae RFC del emisor.");

  const timbre = primero(c, "Complemento") ? hijos(primero(c, "Complemento")!, "TimbreFiscalDigital")[0] : null;
  const impuestos = primero(c, "Impuestos"); // el del comprobante, no los de cada concepto

  const subtotal = num(c.getAttribute("SubTotal"));
  const descuento = num(c.getAttribute("Descuento"));
  const iva = num(impuestos?.getAttribute("TotalImpuestosTrasladados"));
  const tc = c.getAttribute("TipoCambio");

  return {
    version,
    uuid: timbre?.getAttribute("UUID")?.toUpperCase() ?? null,
    fecha: c.getAttribute("Fecha") ?? "",
    rfcEmisor: emisor.getAttribute("Rfc")!.trim().toUpperCase(),
    nombreEmisor: emisor.getAttribute("Nombre") ?? "",
    rfcReceptor: receptor?.getAttribute("Rfc")?.trim().toUpperCase() ?? "",
    moneda: (c.getAttribute("Moneda") ?? "MXN").toUpperCase(),
    tipoCambio: tc && num(tc) > 0 ? num(tc) : null,
    subtotal,
    descuento,
    iva,
    retenciones: num(impuestos?.getAttribute("TotalImpuestosRetenidos")),
    total: num(c.getAttribute("Total")),
    // Redondeo a centavos: sumar flotantes de 2 decimales deja ruido (0.1+0.2)
    montoOc: Math.round((subtotal - descuento + iva) * 100) / 100,
    serie: c.getAttribute("Serie") ?? "",
    folio: c.getAttribute("Folio") ?? "",
    tipoComprobante: c.getAttribute("TipoDeComprobante") ?? "",
  };
}

/** Avisos que el formulario debe mostrar antes de enviar (no son errores de lectura). */
export function avisosCfdi(d: CfdiDatos): string[] {
  const a: string[] = [];
  if (!d.uuid) a.push("La factura no está timbrada (no trae UUID): no se puede usar.");
  if (d.tipoComprobante && d.tipoComprobante !== "I") a.push("El comprobante no es de ingreso (tipo " + d.tipoComprobante + ").");
  // Con retenciones el Total del XML es menor que subtotal+IVA: la OC va por subtotal+IVA, pero el pago será menor
  if (d.retenciones > 0) a.push("La factura trae retenciones: el pago real será menor al monto de la OC.");
  return a;
}
