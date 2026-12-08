import React, { useCallback, useEffect, useMemo, useState } from "react";
import { RefreshCw, Download, X, ArrowUp, ArrowDown } from "lucide-react";
import type { Request } from "../data/mockData";
import {
  loadBills, billsCacheAt, enriquecer, resumir, convertir, parseDay,
  ESTADOS_PORTAL, TRAMOS, CORTE_ANTIGUO_DIAS,
  type BillRow, type BillsData, type EstadoPortal, type Moneda, type Suma, type Tramo,
} from "../services/bills";
import { csvCell, downloadCsv, todayStamp } from "../lib/csv";
import { T, NUM } from "./decision/tokens";
import { Chip, ActionBtn } from "./decision/ui";
import ModalShell from "./ModalShell";
import "./cuentas.css";

interface Props {
  requests: Request[];
  tcHoy: number | null; // MXN por USD; null mientras no llega el real
  tcFecha?: string;
}

const PAGE = 25;
const MONEDA_KEY = "cxp.moneda";

const ESTADO_STYLE: Record<EstadoPortal, { color: string; bg: string }> = {
  sin_solicitud: { color: T.amber, bg: T.amberFaint },
  sin_oc: { color: T.textSub, bg: T.cardBg },
  solicitada: { color: T.steel, bg: T.steelFaint },
  programada: { color: T.jade, bg: T.jadeFaint },
  pagada_portal: { color: T.amber, bg: T.amberFaint },
};
const ESTADO_LABEL = Object.fromEntries(ESTADOS_PORTAL.map((e) => [e.id, e.label])) as Record<EstadoPortal, string>;

const fmtNum = (n: number, d = 0) => n.toLocaleString("es-MX", { minimumFractionDigits: d, maximumFractionDigits: d });
const fmtMoney = (n: number | null, m: string) => (n == null ? "—" : `${m === "MXN" ? "MXN" : "USD"} ${fmtNum(n, 2)}`);
const fmtCompact = (n: number) =>
  n >= 1_000_000 ? `${fmtNum(n / 1_000_000, 2)} M` : n >= 10_000 ? `${fmtNum(n / 1000, 0)} mil` : fmtNum(n, 0);
const fmtDay = (s: string) => {
  const d = parseDay(s);
  return d ? d.toLocaleDateString("es-MX", { day: "2-digit", month: "short", year: "numeric" }) : "—";
};
const vencTexto = (dias: number | null) =>
  dias == null ? "Sin fecha" : dias > 0 ? `${dias} d de atraso` : dias === 0 ? "Vence hoy" : `en ${-dias} d`;

const sumaTexto = (s: Suma, moneda: Moneda, listo: boolean) => (!listo ? "—" : `${moneda} ${fmtCompact(s.monto)}`);

type SortKey = "dias" | "proveedor" | "saldo";

export default function CuentasPorPagar({ requests, tcHoy, tcFecha }: Props) {
  const [data, setData] = useState<BillsData | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [error, setError] = useState("");
  const [moneda, setMoneda] = useState<Moneda>(() => (localStorage.getItem(MONEDA_KEY) === "MXN" ? "MXN" : "USD"));
  const [incluirAntiguas, setIncluirAntiguas] = useState(false);
  const [estadoF, setEstadoF] = useState<EstadoPortal | "todas">("todas");
  const [tramoF, setTramoF] = useState<Tramo | null>(null);
  const [q, setQ] = useState("");
  const [proyectoF, setProyectoF] = useState("");
  const [subsidiariaF, setSubsidiariaF] = useState("");
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: "dias", dir: -1 });
  const [page, setPage] = useState(0);
  const [sel, setSel] = useState<BillRow | null>(null);

  const cargar = useCallback(async (force = false) => {
    setState((s) => (s === "ready" ? s : "loading"));
    try {
      const d = await loadBills(force);
      setData(d);
      setState("ready");
      setError("");
    } catch (e: any) {
      // Con datos previos se conservan y solo se avisa; sin ellos, pantalla de error
      setError(e?.message || "No se pudieron cargar las facturas");
      setState((s) => (s === "ready" ? "ready" : "error"));
    }
  }, []);
  useEffect(() => { cargar(); }, [cargar]);

  const elegirMoneda = (m: Moneda) => { setMoneda(m); localStorage.setItem(MONEDA_KEY, m); };

  // `hoy` fijo por carga: así los días de atraso no cambian entre renders
  const hoy = useMemo(() => new Date(), [data]); // eslint-disable-line react-hooks/exhaustive-deps
  const rows = useMemo(() => (data ? enriquecer(data.bills, requests, hoy) : []), [data, requests, hoy]);
  const tcListo = tcHoy != null;
  // Filtros que acotan el "universo" de indicadores, antigüedad y chips (todos menos estado y tramo, que se explican con ellos)
  const pasa = useCallback((r: BillRow, conEstado: boolean) => {
    const needle = q.trim().toLowerCase();
    return (!conEstado || estadoF === "todas" || r.estado === estadoF) &&
      (!proyectoF || r.proyecto === proyectoF) &&
      (!subsidiariaF || r.subsidiaria === subsidiariaF) &&
      (!needle || [r.proveedor, r.tranid, r.oc, r.proyecto].some((x) => (x ?? "").toLowerCase().includes(needle)));
  }, [q, estadoF, proyectoF, subsidiariaF]);
  // Indicadores y antigüedad responden a estado, proyecto, subsidiaria y búsqueda; el tramo es un zoom sobre la tabla, no cambia los totales
  const alcance = useMemo(() => rows.filter((r) => pasa(r, true)), [rows, pasa]);
  const resumen = useMemo(() => resumir(alcance, moneda, tcHoy, incluirAntiguas), [alcance, moneda, tcHoy, incluirAntiguas]);
  const total = useMemo(() => ({
    n: resumen.vencido.n + resumen.vigente.n,
    monto: resumen.vencido.monto + resumen.vigente.monto,
    sinConversion: resumen.vencido.sinConversion + resumen.vigente.sinConversion,
  }), [resumen]);
  // Las >90 días solo entran a la tabla si se pidieron (tramo seleccionado) o se incluyen en los totales
  const visibleTramo = useCallback((r: BillRow) => (tramoF ? r.tramo === tramoF : incluirAntiguas || r.tramo !== "mas90"), [tramoF, incluirAntiguas]);
  // Conteos de los chips: respetan los demás filtros, pero no el propio estado (así se ve cuántas habría en cada uno)
  const baseRows = useMemo(() => rows.filter((r) => pasa(r, false) && visibleTramo(r)), [rows, pasa, visibleTramo]);
  const proyectos = useMemo(() => [...new Set(rows.map((r) => r.proyecto).filter(Boolean) as string[])].sort(), [rows]);
  const subsidiarias = useMemo(() => [...new Set(rows.map((r) => r.subsidiaria).filter(Boolean))].sort(), [rows]);

  const filtradas = useMemo(() => {
    const f = alcance.filter(visibleTramo);
    const val = (r: BillRow) =>
      sort.key === "dias" ? (r.dias ?? -Infinity) : sort.key === "saldo" ? (convertir(r.saldo, r.moneda, moneda, tcHoy) ?? -Infinity) : r.proveedor.toLowerCase();
    return [...f].sort((a, b) => {
      const x = val(a), y = val(b);
      return (x < y ? -1 : x > y ? 1 : 0) * sort.dir;
    });
  }, [alcance, visibleTramo, sort, moneda, tcHoy]);

  useEffect(() => { setPage(0); }, [estadoF, proyectoF, subsidiariaF, q, tramoF, incluirAntiguas, sort]);
  const pages = Math.max(1, Math.ceil(filtradas.length / PAGE));
  const visibles = filtradas.slice(page * PAGE, page * PAGE + PAGE);

  const conteo = (e: EstadoPortal) => baseRows.filter((r) => r.estado === e).length;
  const hayFiltros = estadoF !== "todas" || !!proyectoF || !!subsidiariaF || !!q || tramoF !== null;
  const limpiar = () => { setEstadoF("todas"); setProyectoF(""); setSubsidiariaF(""); setQ(""); setTramoF(null); };

  const toggleSort = (key: SortKey) => setSort((s) => (s.key === key ? { key, dir: (s.dir * -1) as 1 | -1 } : { key, dir: key === "proveedor" ? 1 : -1 }));
  const ariaSort = (key: SortKey) => (sort.key === key ? (sort.dir === 1 ? "ascending" : "descending") : "none");

  const exportar = () => {
    const head = ["Proveedor", "Factura", "OC", "Proyecto", "Subsidiaria", "Vencimiento", "Días de atraso", "Moneda", "Saldo", `Saldo ${moneda}`, "Estado en el portal", "Solicitud"];
    const lines = filtradas.map((r) =>
      [r.proveedor, r.tranid, r.oc ?? "", r.proyecto ?? "", r.subsidiaria, r.duedate, r.dias ?? "", r.moneda, r.saldo, convertir(r.saldo, r.moneda, moneda, tcHoy)?.toFixed(2) ?? "", ESTADO_LABEL[r.estado], r.solicitudId ?? ""].map(csvCell).join(",")
    );
    downloadCsv(`cuentas-por-pagar-${todayStamp()}.csv`, [head.map(csvCell).join(","), ...lines].join("\n"));
  };

  const actualizado = billsCacheAt();
  const sinConv = total.sinConversion;

  return (
    <div style={{ color: T.text, fontFamily: T.fontAlt, maxWidth: 1400 }}>
      {/* Encabezado */}
      <div style={{ display: "flex", flexWrap: "wrap", gap: 12, alignItems: "flex-end", justifyContent: "space-between", marginBottom: 20 }}>
        <div>
          <h2 style={{ fontFamily: T.font, fontSize: 22, fontWeight: 600, margin: 0 }}>Cuentas por pagar</h2>
          <p style={{ margin: "4px 0 0", fontSize: 13, color: T.textMuted }}>
            Facturas de proveedor abiertas en NetSuite{actualizado ? ` · actualizado ${new Date(actualizado).toLocaleTimeString("es-MX", { hour: "2-digit", minute: "2-digit" })}` : ""}
            {tcListo ? ` · T/C ${tcHoy!.toFixed(4)}${tcFecha ? ` del ${tcFecha}` : ""}` : " · sin T/C"}
          </p>
        </div>
        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <div role="group" aria-label="Moneda de los totales" style={{ display: "inline-flex", border: `1px solid ${T.cardBorder}`, borderRadius: 8, overflow: "hidden" }}>
            {(["USD", "MXN"] as Moneda[]).map((m) => (
              <button key={m} type="button" aria-pressed={moneda === m} onClick={() => elegirMoneda(m)}
                style={{ minHeight: 36, padding: "0 14px", border: 0, cursor: "pointer", fontFamily: T.fontAlt, fontWeight: 600, fontSize: 13, color: moneda === m ? T.pageBg : T.textSub, background: moneda === m ? T.jade : "transparent" }}>
                {m}
              </button>
            ))}
          </div>
          <ActionBtn label="Actualizar" color={T.steel} icon={<RefreshCw size={14} />} onClick={() => cargar(true)} />
          <ActionBtn label="Exportar CSV" color={T.steel} icon={<Download size={14} />} onClick={exportar} disabled={!filtradas.length} />
        </div>
      </div>

      {error && (
        <div role="alert" style={{ background: T.redFaint, border: `1px solid ${T.red}55`, borderRadius: 8, padding: "10px 14px", marginBottom: 16, fontSize: 13, display: "flex", gap: 12, alignItems: "center", justifyContent: "space-between" }}>
          <span>{error}{state === "ready" ? " — se muestran los datos anteriores." : ""}</span>
          <ActionBtn label="Reintentar" color={T.red} onClick={() => cargar(true)} />
        </div>
      )}

      {state === "loading" && <Esqueleto />}

      {state === "error" && !data && (
        <div style={{ ...card, textAlign: "center", color: T.textMuted }}>No se pudo cargar la lista de facturas.</div>
      )}

      {data && (
        <>
          {!tcListo && (
            <div role="status" style={{ ...card, borderColor: `${T.amber}55`, marginBottom: 16, fontSize: 13 }}>
              Aún no llega el tipo de cambio: los totales en {moneda} no se muestran para no inventar una cifra.
            </div>
          )}
          {tcListo && sinConv > 0 && (
            <div role="status" style={{ ...card, borderColor: `${T.amber}55`, marginBottom: 16, fontSize: 13 }}>
              {sinConv} facturas están en otra moneda y no entran a los totales (siguen en la tabla).
            </div>
          )}

          {/* Indicadores */}
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 12, marginBottom: 16 }}>
            <Kpi label={`Vencido${incluirAntiguas ? "" : ` ≤${CORTE_ANTIGUO_DIAS} días`}`} value={sumaTexto(resumen.vencido, moneda, tcListo || moneda === "USD")} sub={`${resumen.vencido.n} facturas`} color={T.red} />
            <Kpi label="Vence en 7 días" value={sumaTexto(resumen.vencePronto, moneda, tcListo || moneda === "USD")} sub={`${resumen.vencePronto.n} facturas`} color={T.amber} />
            <Kpi label="Vencido sin solicitud en el portal" value={sumaTexto(resumen.vencidoSinSolicitud, moneda, tcListo || moneda === "USD")} sub={`${resumen.vencidoSinSolicitud.n} facturas · nadie ha pedido pagarlas`} color={T.amber} destacado
              onClick={() => { setTramoF(null); setEstadoF("sin_solicitud"); }} />
            <Kpi label="Total abierto" value={sumaTexto(total, moneda, tcListo || moneda === "USD")} sub={`${total.n} facturas · vigente + vencido`} color={T.text} />
          </div>
          {(estadoF !== "todas" || proyectoF || subsidiariaF || q) && (
            <p role="status" style={{ margin: "-8px 0 16px", fontSize: 12, color: T.textMuted }}>
              Indicadores y antigüedad calculados con los filtros activos ({alcance.length} de {rows.length} facturas).
            </p>
          )}

          {/* Franja >90 días: higiene de datos, no urgencia */}
          {resumen.antiguas.n > 0 && (
            <div style={{ border: `1px dashed ${T.cardBorder}`, borderRadius: 10, padding: "12px 16px", marginBottom: 16, display: "flex", flexWrap: "wrap", gap: 12, alignItems: "center", justifyContent: "space-between" }}>
              <div style={{ fontSize: 13, color: T.textSub }}>
                <strong style={{ color: T.text }}>{resumen.antiguas.n} facturas con más de {CORTE_ANTIGUO_DIAS} días de atraso</strong>
                {" · "}<span style={NUM}>{sumaTexto(resumen.antiguas, moneda, tcListo || moneda === "USD")}</span>
                {resumen.antiguasMasDeUnAnio > 0 && ` · ${resumen.antiguasMasDeUnAnio} con más de un año`}
                <div style={{ color: T.textMuted, marginTop: 2 }}>Parecen corte histórico: están fuera de los totales de arriba.</div>
              </div>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <ActionBtn label={tramoF === "mas90" ? "Quitar filtro" : `Ver las ${resumen.antiguas.n}`} color={T.steel} onClick={() => setTramoF((v) => (v === "mas90" ? null : "mas90"))} />
                <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 13, color: T.textSub, minHeight: 36, cursor: "pointer" }}>
                  <input type="checkbox" style={{ accentColor: "var(--enl-jade)", width: 16, height: 16 }} checked={incluirAntiguas} onChange={(e) => setIncluirAntiguas(e.target.checked)} />
                  Incluir en los totales
                </label>
              </div>
            </div>
          )}

          {/* Antigüedad del saldo */}
          <section aria-label="Antigüedad del saldo" className="cxp-aging" style={{ marginBottom: 20 }}>
            {TRAMOS.map((t) => {
              const s = resumen.porTramo[t.id as Tramo];
              const fuera = t.id === "mas90" && !incluirAntiguas;
              return (
                <button key={t.id} type="button" className="cxp-kpi" aria-pressed={tramoF === t.id} disabled={s.n === 0}
                  onClick={() => setTramoF((v) => (v === t.id ? null : (t.id as Tramo)))}
                  title={tramoF === t.id ? "Quitar el filtro de este tramo" : "Ver solo las facturas de este tramo"}
                  style={{ ...card, padding: "10px 12px", textAlign: "left", fontFamily: T.fontAlt, color: T.text, cursor: s.n === 0 ? "default" : "pointer", opacity: fuera && tramoF !== t.id ? 0.7 : 1, borderStyle: fuera ? "dashed" : "solid", borderColor: tramoF === t.id ? T.jade : T.cardBorder }}>
                  <div style={{ fontSize: 12, color: T.textMuted }}>{t.label}{fuera ? " · fuera de totales" : ""}</div>
                  <div style={{ ...NUM, fontSize: 16, fontWeight: 600, marginTop: 2 }}>{sumaTexto(s, moneda, tcListo || moneda === "USD")}</div>
                  <div style={{ fontSize: 12, color: T.textMuted }}>{s.n} facturas</div>
                </button>
              );
            })}
          </section>

          {/* Filtros */}
          <div className="cxp-controls" style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 10 }} role="group" aria-label="Filtrar por estado en el portal">
            <Pill active={estadoF === "todas"} onClick={() => setEstadoF("todas")} label={`Todas ${baseRows.length}`} />
            {ESTADOS_PORTAL.map((e) => (
              <Pill key={e.id} active={estadoF === e.id} onClick={() => setEstadoF(e.id)} label={`${e.label} ${conteo(e.id)}`} />
            ))}
          </div>
          <div className="cxp-controls" style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 14 }}>
            <input type="search" className="cxp-input" aria-label="Buscar proveedor, factura u OC" placeholder="Buscar proveedor, factura u OC" value={q} onChange={(e) => setQ(e.target.value)} style={{ ...input, flex: "1 1 260px" }} />
            <select className="cxp-input" aria-label="Proyecto" value={proyectoF} onChange={(e) => setProyectoF(e.target.value)} style={input}>
              <option value="">Todos los proyectos</option>
              {proyectos.map((p) => <option key={p} value={p}>{p}</option>)}
            </select>
            <select className="cxp-input" aria-label="Subsidiaria" value={subsidiariaF} onChange={(e) => setSubsidiariaF(e.target.value)} style={input}>
              <option value="">Todas las subsidiarias</option>
              {subsidiarias.map((p) => <option key={p} value={p}>{p}</option>)}
            </select>
            {hayFiltros && <ActionBtn label="Limpiar filtros" color={T.steel} onClick={limpiar} />}
          </div>

          {/* Tabla */}
          <div style={{ ...card, padding: 0, overflow: "auto", maxHeight: "70vh" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
              <caption style={{ textAlign: "left", padding: "10px 14px", color: T.textMuted, fontSize: 12, position: "sticky", left: 0 }}>
                {filtradas.length} de {rows.length} facturas · orden por {sort.key === "dias" ? "días de atraso" : sort.key === "saldo" ? "saldo" : "proveedor"}
              </caption>
              <thead>
                <tr>
                  <Th sortable ariaSort={ariaSort("proveedor")} onSort={() => toggleSort("proveedor")}>Proveedor</Th>
                  <Th>Factura</Th>
                  <Th>OC</Th>
                  <Th>Proyecto</Th>
                  <Th sortable ariaSort={ariaSort("dias")} onSort={() => toggleSort("dias")}>Vence</Th>
                  <Th right>Saldo</Th>
                  <Th right sortable ariaSort={ariaSort("saldo")} onSort={() => toggleSort("saldo")}>Saldo en {moneda}</Th>
                  <Th>Estado en el portal</Th>
                </tr>
              </thead>
              <tbody>
                {visibles.map((r) => {
                  const st = ESTADO_STYLE[r.estado];
                  const conv = convertir(r.saldo, r.moneda, moneda, tcHoy);
                  return (
                    <tr key={r.id} className="cxp-row" onClick={() => setSel(r)}
                      style={{ borderTop: `1px solid ${T.cardBorder}`, background: sel?.id === r.id ? T.cardBg : undefined }}>
                      <Td><button type="button" className="cxp-open" onClick={(e) => { e.stopPropagation(); setSel(r); }} aria-label={`Ver detalle de la factura ${r.tranid} de ${r.proveedor}`}>{r.proveedor}</button><div style={{ fontSize: 12, color: T.textMuted }}>{r.subsidiaria}</div></Td>
                      <Td num>{r.tranid}</Td>
                      <Td num>{r.oc ?? "—"}</Td>
                      <Td>{r.proyecto ?? "—"}</Td>
                      <Td><span style={{ color: r.dias != null && r.dias > 0 ? T.red : T.textSub, fontWeight: 600 }}>{vencTexto(r.dias)}</span><div style={{ fontSize: 12, color: T.textMuted }}>{fmtDay(r.duedate)}</div></Td>
                      <Td num right>{fmtMoney(r.saldo, r.moneda)}</Td>
                      <Td num right>{r.moneda === moneda ? "" : conv == null ? "—" : fmtMoney(conv, moneda)}</Td>
                      <Td><Chip label={ESTADO_LABEL[r.estado]} color={st.color} bg={st.bg} /></Td>
                    </tr>
                  );
                })}
                {!visibles.length && (
                  <tr><td colSpan={8} style={{ padding: 28, textAlign: "center", color: T.textMuted }}>
                    {rows.length ? "Ningún resultado con estos filtros." : "No hay facturas abiertas."}
                  </td></tr>
                )}
              </tbody>
            </table>
          </div>
          {pages > 1 && (
            <div style={{ display: "flex", gap: 8, alignItems: "center", justifyContent: "flex-end", marginTop: 10, fontSize: 13, color: T.textSub }}>
              <ActionBtn label="Anterior" color={T.steel} onClick={() => setPage((p) => Math.max(0, p - 1))} disabled={page === 0} />
              <span style={NUM}>{page + 1} / {pages}</span>
              <ActionBtn label="Siguiente" color={T.steel} onClick={() => setPage((p) => Math.min(pages - 1, p + 1))} disabled={page >= pages - 1} />
            </div>
          )}
        </>
      )}

      {sel && <Detalle row={sel} moneda={moneda} tcHoy={tcHoy} onClose={() => setSel(null)} />}
    </div>
  );
}

// ─── Piezas ───
const card: React.CSSProperties = { background: T.cardBg, border: `1px solid ${T.cardBorder}`, borderRadius: 10, padding: "12px 16px" };
const input: React.CSSProperties = { minHeight: 36, background: T.panelBg, color: T.text, border: `1px solid ${T.cardBorder}`, borderRadius: 8, padding: "0 10px", fontFamily: T.fontAlt, fontSize: 13 };

function Kpi({ label, value, sub, color, destacado, onClick }: { label: string; value: string; sub: string; color: string; destacado?: boolean; onClick?: () => void }) {
  const body = (
    <>
      <div style={{ fontSize: 12, color: T.textMuted }}>{label}</div>
      <div style={{ ...NUM, fontSize: destacado ? 28 : 24, fontWeight: 600, color, margin: "4px 0 2px" }}>{value}</div>
      <div style={{ fontSize: 12, color: T.textMuted }}>{sub}</div>
    </>
  );
  const style: React.CSSProperties = { ...card, textAlign: "left", borderColor: destacado ? `${color}66` : T.cardBorder, fontFamily: T.fontAlt, color: T.text };
  return onClick ? <button type="button" className="cxp-kpi" onClick={onClick} style={{ ...style, cursor: "pointer" }}>{body}</button> : <div className="cxp-kpi" style={style}>{body}</div>;
}

const Pill = ({ active, onClick, label }: { active: boolean; onClick: () => void; label: string }) => (
  <button type="button" aria-pressed={active} onClick={onClick}
    style={{ minHeight: 36, padding: "0 12px", borderRadius: 999, cursor: "pointer", fontFamily: T.fontAlt, fontSize: 13, fontWeight: 600, border: `1px solid ${active ? T.jade : T.cardBorder}`, color: active ? T.jade : T.textSub, background: active ? T.jadeFaint : "transparent" }}>
    {label}
  </button>
);

const Th = ({ children, right, sortable, ariaSort, onSort }: { children: React.ReactNode; right?: boolean; sortable?: boolean; ariaSort?: "ascending" | "descending" | "none"; onSort?: () => void }) => (
  <th scope="col" aria-sort={sortable ? ariaSort : undefined}
    style={{ position: "sticky", top: 0, background: T.panelBg, textAlign: right ? "right" : "left", padding: "8px 14px", fontSize: 12, fontWeight: 600, color: T.textMuted, whiteSpace: "nowrap" }}>
    {sortable ? (
      <button type="button" className="cxp-sort" onClick={onSort}>
        {children}{ariaSort === "ascending" ? <ArrowUp size={12} aria-hidden /> : ariaSort === "descending" ? <ArrowDown size={12} aria-hidden /> : null}
      </button>
    ) : children}
  </th>
);

const Td = ({ children, num, right }: { children: React.ReactNode; num?: boolean; right?: boolean }) => (
  <td style={{ padding: "10px 14px", verticalAlign: "top", textAlign: right ? "right" : "left", ...(num ? NUM : {}) }}>{children}</td>
);

function Esqueleto() {
  return (
    <div aria-busy="true" aria-label="Cargando facturas">
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 12, marginBottom: 16 }}>
        {[0, 1, 2, 3].map((i) => <div key={i} style={{ ...card, height: 92 }} />)}
      </div>
      {[0, 1, 2, 3, 4].map((i) => <div key={i} style={{ ...card, height: 44, marginBottom: 6 }} />)}
    </div>
  );
}

function Detalle({ row, moneda, tcHoy, onClose }: { row: BillRow; moneda: Moneda; tcHoy: number | null; onClose: () => void }) {
  const conv = convertir(row.saldo, row.moneda, moneda, tcHoy);
  const st = ESTADO_STYLE[row.estado];
  const campo = (k: string, v: React.ReactNode) => (
    <div style={{ display: "flex", justifyContent: "space-between", gap: 12, padding: "8px 0", borderTop: `1px solid ${T.cardBorder}`, fontSize: 13 }}>
      <span style={{ color: T.textMuted }}>{k}</span><span style={{ ...NUM, textAlign: "right" }}>{v}</span>
    </div>
  );
  return (
    <ModalShell labelledBy="cxp-detalle-titulo" onClose={onClose} onBackdropClick={onClose}
      style={{ position: "fixed", inset: 0, zIndex: 50, background: "var(--scrim)", display: "flex", justifyContent: "flex-end" }}>
     <div style={{ width: "min(420px, 100vw)", height: "100%", background: T.modalBg, borderLeft: `1px solid ${T.cardBorder}`, padding: 20, overflowY: "auto", color: T.text, fontFamily: T.fontAlt }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12 }}>
        <div>
          <h3 id="cxp-detalle-titulo" style={{ fontFamily: T.font, fontSize: 17, fontWeight: 600, margin: 0 }}>{row.proveedor}</h3>
          <p style={{ margin: "4px 0 0", fontSize: 13, color: T.textMuted }}>Factura {row.tranid}</p>
        </div>
        <button type="button" className="cxp-close" onClick={onClose} aria-label="Cerrar detalle"><X size={18} /></button>
      </div>
      <div style={{ margin: "14px 0 10px" }}><Chip label={ESTADO_LABEL[row.estado]} color={st.color} bg={st.bg} /></div>
      {campo("Saldo", fmtMoney(row.saldo, row.moneda))}
      {row.moneda !== moneda && campo(`Saldo en ${moneda} (T/C de hoy)`, conv == null ? "—" : fmtMoney(conv, moneda))}
      {campo("Total de la factura", fmtMoney(row.total, row.moneda))}
      {campo("T/C de la factura", row.tc ? row.tc.toFixed(4) : "—")}
      {campo("Fecha de factura", fmtDay(row.trandate))}
      {campo("Vencimiento", `${fmtDay(row.duedate)} · ${vencTexto(row.dias)}`)}
      {campo("OC", row.oc ?? "Sin OC")}
      {campo("Proyecto", row.proyecto ?? "—")}
      {campo("Subsidiaria", row.subsidiaria || "—")}
      {campo("Solicitud en el portal", row.solicitudId ?? "Ninguna")}
      {row.dias != null && row.dias > 0 && (() => {
        const d = parseDay(row.duedate), f = parseDay(row.trandate);
        return d && f && d < f ? <p style={{ fontSize: 12, color: T.amber, marginTop: 12 }}>El vencimiento es anterior a la fecha de la factura: revisar el dato en NetSuite.</p> : null;
      })()}
     </div>
    </ModalShell>
  );
}
