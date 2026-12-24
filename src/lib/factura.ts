// Factura registrada por el proveedor en Recepción de Facturas para una OC.
export interface RegisteredInvoice {
  number: string;
  url: string;
}

const norm = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, "");
const isFolioFiscal = (s: string) => /^[0-9A-F]{8}(-[0-9A-F]{4}){3}-[0-9A-F]{12}$/i.test(s.trim());

/**
 * Documento de la factura que se está pagando, o null si no hay certeza.
 * Una OC suele tener varias facturas: tomar la primera guardaba el link de otra
 * en casi la mitad de los pagos (37 de 80 revisados en diciembre de 2026).
 */
export function findInvoiceUrl(
  invoices: RegisteredInvoice[] | null | undefined,
  billNumber: string | null | undefined
): string | null {
  const target = norm(billNumber ?? "");
  if (!target || !invoices) return null;
  const same = invoices.filter((i) => {
    const n = norm(i.number);
    // Algunos proveedores registran solo el primer bloque del folio fiscal
    return n === target || (isFolioFiscal(billNumber!) && /^[0-9A-F]{8}$/.test(n) && target.startsWith(n));
  });
  // Si la misma factura se registró dos veces, la última es la corregida
  return same.length ? same[same.length - 1].url : null;
}
