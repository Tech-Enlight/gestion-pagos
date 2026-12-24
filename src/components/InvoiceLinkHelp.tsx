import React from "react";
import type { RegisteredInvoice } from "../lib/factura";

interface Props {
  link: string;
  billNumber?: string;
  /** null = la consulta falló; undefined = la solicitud no tiene OC que consultar */
  invoices: RegisteredInvoice[] | null | undefined;
  onPick: (url: string) => void;
}

/** Bajo "Link Factura": abre el documento para verificarlo o, si no se encontró el exacto, ofrece los registrados para la OC. */
export const InvoiceLinkHelp: React.FC<Props> = ({ link, billNumber, invoices, onPick }) => {
  if (/^https?:\/\//.test(link)) {
    return (
      <a href={link} target="_blank" rel="noopener noreferrer" className="text-jade text-xs mt-1 inline-block underline">
        Abrir factura
      </a>
    );
  }
  if (link || invoices === undefined) return null;
  if (invoices === null) {
    return <p className="text-yellow-300 text-xs mt-1">No se pudo consultar Recepción de Facturas. Pega el link.</p>;
  }
  return (
    <div className="mt-1 space-y-1">
      <p className="text-yellow-300 text-xs">
        {invoices.length
          ? `La factura ${billNumber || "de este pago"} no aparece con ese número en Recepción de Facturas. Elige la correcta o pega el link.`
          : "Esta OC no tiene facturas en Recepción de Facturas. Pega el link."}
      </p>
      {invoices.length > 0 && (
        <select
          aria-label="Facturas registradas para esta OC"
          value=""
          onChange={(e) => onPick(e.target.value)}
          className="w-full px-2 py-1 rounded text-white text-xs outline-none border border-white/20 focus:border-jade transition-colors"
          style={{ backgroundColor: "var(--enl-acero)", fontFamily: "Alexandria, sans-serif" }}
        >
          <option value="">Facturas registradas ({invoices.length})</option>
          {invoices.map((i, idx) => (
            <option key={`${i.url}-${idx}`} value={i.url}>{i.number || "Sin número"}</option>
          ))}
        </select>
      )}
    </div>
  );
};
