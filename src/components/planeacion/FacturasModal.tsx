import React, { useEffect, useMemo, useState } from "react";
import { Loader2, RefreshCw } from "lucide-react";
import { T, NUM } from "../decision/tokens";
import { ActionBtn, BarBtn } from "../decision/ui";
import { money } from "../approvals/helpers";
import { CORTE_ANTIGUO_DIAS, enriquecer, loadBills, planeables } from "../../services/bills";
import type { Planeable } from "../../services/bills";
import type { Request } from "../../data/mockData";
import { ModalShell } from "../ModalShell";

const overlay: React.CSSProperties = { position: "fixed", inset: 0, background: "var(--scrim)", zIndex: 300, display: "flex", alignItems: "center", justifyContent: "center", padding: 20 };
const box: React.CSSProperties = { background: T.modalBg, borderRadius: 12, border: `1px solid ${T.jade}70`, boxShadow: "0 16px 60px rgba(0,0,0,0.5)", padding: 24, width: "min(760px, 100%)", maxHeight: "86vh", display: "flex", flexDirection: "column" };
const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

const atrasoTexto = (dias: number | null) =>
  dias == null ? "sin fecha" : dias > 0 ? `${dias} d de atraso` : dias === 0 ? "vence hoy" : `vence en ${-dias} d`;

/**
 * Facturas abiertas de NetSuite que se pueden pasar a una propuesta aunque nadie las haya solicitado.
 * Al confirmar, el padre crea una solicitud por factura y las agrega a la propuesta.
 */
export const FacturasModal: React.FC<{
  requests: Request[];
  nombrePropuesta: string;
  busy: boolean;
  onConfirm: (bills: Planeable[]) => void;
  onCancel: () => void;
}> = ({ requests, nombrePropuesta, busy, onConfirm, onCancel }) => {
  const [rows, setRows] = useState<Planeable[] | null>(null);
  const [error, setError] = useState(false);
  const [query, setQuery] = useState("");
  const [checked, setChecked] = useState<string[]>([]);
  const [intento, setIntento] = useState(0);

  useEffect(() => {
    let alive = true;
    loadBills(intento > 0)
      .then((d) => { if (alive) { setRows(planeables(enriquecer(d.bills, requests), requests)); setError(false); } })
      .catch(() => { if (alive) setError(true); });
    return () => { alive = false; };
    // Solo recarga al reintentar: las solicitudes cambian al crear y no deben re-disparar la consulta a NetSuite
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [intento]);

  const q = query.trim().toLowerCase();
  const libres = useMemo(() => (rows ?? []).filter((r) => r.bloqueo === null), [rows]);
  const visibles = useMemo(
    () => libres
      .filter((r) => !q || [r.proveedor, r.tranid, r.oc, r.proyecto].some((v) => (v || "").toLowerCase().includes(q)))
      // Lo más atrasado primero: es lo que Finanzas quiere ver arriba
      .sort((a, b) => (b.dias ?? -9999) - (a.dias ?? -9999)),
    [libres, q]
  );
  const antiguas = (rows ?? []).filter((r) => r.bloqueo === "mas90").length;
  const sel = libres.filter((r) => checked.includes(r.id));
  const suma = (moneda: string) => sel.filter((r) => r.moneda === moneda).reduce((n, r) => n + r.saldo, 0);
  const totales = ["MXN", "USD"].filter((m) => sel.some((r) => r.moneda === m)).map((m) => `${money(suma(m))} ${m}`).join(" + ");
  const todasVisibles = visibles.length > 0 && visibles.every((r) => checked.includes(r.id));

  const toggle = (id: string) => setChecked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  const toggleAll = () => setChecked((p) => (todasVisibles ? p.filter((x) => !visibles.some((v) => v.id === x)) : [...new Set([...p, ...visibles.map((v) => v.id)])]));

  return (
    <ModalShell labelledBy="pl-fact-title" onClose={busy ? undefined : onCancel} onBackdropClick={busy ? undefined : onCancel} style={overlay}>
      <div style={box}>
        <div id="pl-fact-title" style={{ fontSize: 16, fontWeight: 700, color: T.text, fontFamily: T.font, marginBottom: 4 }}>Agregar facturas de NetSuite a «{nombrePropuesta}»</div>
        <p style={{ fontSize: 13, color: T.textSub, fontFamily: T.fontAlt, margin: "0 0 12px", lineHeight: 1.5 }}>
          Facturas abiertas que nadie ha solicitado en el portal. Al agregarlas se crea su solicitud con el saldo real de NetSuite y siguen el mismo camino de aprobación.
        </p>

        {!rows && !error && (
          <div role="status" style={{ display: "flex", alignItems: "center", gap: 8, padding: "28px 0", justifyContent: "center", color: T.textSub, fontSize: 13, fontFamily: T.fontAlt }}>
            <Loader2 size={16} className="dp-spin" aria-hidden /> Consultando NetSuite… puede tardar unos segundos.
          </div>
        )}
        {error && (
          <div role="alert" style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap", padding: "12px 0", color: T.text, fontSize: 13, fontFamily: T.fontAlt }}>
            No se pudo consultar NetSuite.
            <BarBtn label="Reintentar" icon={<RefreshCw size={13} aria-hidden />} onClick={() => { setError(false); setIntento((n) => n + 1); }} />
          </div>
        )}

        {rows && (
          <>
            <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap", marginBottom: 8 }}>
              <label style={{ display: "inline-flex", alignItems: "center", gap: 10, fontSize: 12, color: T.textSub, fontFamily: T.fontAlt, cursor: "pointer" }}>
                <input type="checkbox" className="pl-check" checked={todasVisibles} onChange={toggleAll} disabled={busy || visibles.length === 0} />
                Seleccionar {q ? "las visibles" : "todas"} ({visibles.length})
              </label>
              <input type="search" className="dp-input" aria-label="Buscar por proveedor, factura, OC o proyecto" placeholder="Buscar factura…" value={query} onChange={(e) => setQuery(e.target.value)}
                style={{ marginLeft: "auto", flex: "0 1 240px", minWidth: 160, boxSizing: "border-box", padding: "7px 10px", borderRadius: 6, background: T.ink, color: T.text, fontSize: 12, fontFamily: T.fontAlt, border: `1px solid ${T.cardBorder}`, outline: "none" }} />
            </div>

            <ul style={{ listStyle: "none", margin: 0, padding: 0, overflowY: "auto", border: `1px solid ${T.cardBorder}`, borderRadius: 8, minHeight: 80 }}>
              {visibles.length === 0 && (
                <li style={{ padding: "24px 16px", textAlign: "center", fontSize: 13, color: T.textSub, fontFamily: T.fontAlt }}>
                  {libres.length === 0 ? "No hay facturas abiertas sin solicitud." : "Ninguna factura coincide con la búsqueda."}
                </li>
              )}
              {visibles.map((r) => {
                const on = checked.includes(r.id);
                return (
                  <li key={r.id} className="pl-row" data-checked={on} onClick={() => !busy && toggle(r.id)}>
                    <input type="checkbox" className="pl-check" aria-label={`Seleccionar factura ${r.tranid}`} checked={on} disabled={busy} onChange={() => toggle(r.id)} onClick={(e) => e.stopPropagation()} />
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontSize: 14, fontWeight: 600, color: T.text, fontFamily: T.font, overflowWrap: "anywhere" }}>{r.proveedor}</div>
                      <div style={{ marginTop: 2, fontSize: 12, color: T.textMuted, fontFamily: T.fontAlt }}>
                        {[`Factura ${r.tranid}`, r.oc ?? "Sin OC", r.proyecto, atrasoTexto(r.dias)].filter(Boolean).join(" · ")}
                      </div>
                    </div>
                    <div style={{ ...NUM, fontSize: 14, fontWeight: 700, color: T.text, textAlign: "right", whiteSpace: "nowrap" }}>
                      {money(r.saldo)}
                      <div style={{ fontSize: 11, fontWeight: 500, color: T.textMuted }}>{r.moneda}</div>
                    </div>
                  </li>
                );
              })}
            </ul>

            {antiguas > 0 && (
              <p style={{ margin: "10px 0 0", fontSize: 12, color: T.amber, fontFamily: T.fontAlt, lineHeight: 1.5 }}>
                {antiguas} {plural(antiguas, "factura de más", "facturas de más")} de {CORTE_ANTIGUO_DIAS} días no se pueden planear: hay que limpiarlas primero en NetSuite.
              </p>
            )}
          </>
        )}

        <div style={{ display: "flex", gap: 10, alignItems: "center", justifyContent: "flex-end", marginTop: 16, flexWrap: "wrap" }}>
          {sel.length > 0 && (
            <span style={{ ...NUM, marginRight: "auto", fontSize: 12, color: T.textSub }}>
              {sel.length} {plural(sel.length, "seleccionada", "seleccionadas")} · {totales}
            </span>
          )}
          <button type="button" onClick={onCancel} disabled={busy} className="dp-barbtn">Cancelar</button>
          <ActionBtn solid large color={T.jade} disabled={busy || sel.length === 0}
            label={busy ? "Agregando…" : `Agregar ${sel.length || ""} ${plural(sel.length, "factura", "facturas")}`.replace("  ", " ")}
            onClick={() => onConfirm(sel)} />
        </div>
      </div>
    </ModalShell>
  );
};
