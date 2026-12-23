import React, { useState, useEffect, useCallback } from "react";
import { FLUJO_PROPUESTAS } from "../config/flujo";
const ESTADO_INICIAL = FLUJO_PROPUESTAS ? "Solicitada" : "Autorización";
import { useAuth } from "../context/AuthContext";
import { fetchProjects, fetchOCsByProject, fetchVendorName, fetchBillsByOC, fetchCecoList, type NSCeco } from "../services/sheets";
import { cecoDisplayName } from "../lib/ceco";
import type { Request } from "../data/mockData";
import { STATUS, STATUS_LABEL } from "../data/mockData";
import { Combobox } from "./Combobox";
import { CheckCircle2, AlertTriangle } from "lucide-react";

/* ------------------------------------------------------------------ */
/*  Types for NS endpoint responses                                    */
/* ------------------------------------------------------------------ */
interface NSProject {
  code: string;
  name: string;
  internal_id: string;
  project_type?: string;
  start_date?: string;
  customer?: { id: string; code: string; name: string };
}

interface NSOC {
  internal_id: string;
  oc_number: string;
  fecha: string;
  estatus: string;
  vendor_id: string;
  vendor_code: string;
  moneda: string;
  tipo_cambio: number;
  monto_total: number;
  nota?: string;
}

interface NSVendor {
  id: string;
  code: string;
  name: string;
  rfc: string;
  email?: string;
}

/* ------------------------------------------------------------------ */
/*  Props                                                              */
/* ------------------------------------------------------------------ */
interface Props {
  /** Guarda la solicitud y devuelve la que creó el servidor (con su folio definitivo). */
  onAddRequest: (req: Omit<Request, "id">) => Promise<Request>;
  onNavigate: (tab: string) => void;
  // All requests currently loaded in the app — used to warn/block on duplicate
  // requests against the same PO. Loaded once at app mount, so a request
  // submitted by someone else in the last few minutes may not show up yet;
  // this is a UX nudge, not a hard guarantee.
  existingRequests: Request[];
}

// Statuses that mean "this request is done, its PO slot is free again" —
// anything else (including Draft, which just means it's paused for
// aclaración) still occupies the PO and should be surfaced/guarded against.
const CLOSED_STATUSES: string[] = [STATUS.PAID, STATUS.REJECTED];

/* ------------------------------------------------------------------ */
/*  Helpers                                                            */
/* ------------------------------------------------------------------ */
/** Map NS moneda string → standard currency code */
const normalizeCurrency = (moneda: string): string => {
  const m = moneda.toLowerCase();
  if (m.includes("dollar") || m.includes("usd") || m.includes("dólar")) return "USD";
  return "MXN";
};

/* ------------------------------------------------------------------ */
/*  Component                                                          */
/* ------------------------------------------------------------------ */
const NewRequest: React.FC<Props> = ({ onAddRequest, onNavigate, existingRequests }) => {
  const { user } = useAuth();

  // ---- Cascade data ----
  const [projects, setProjects] = useState<NSProject[]>([]);
  const [ocList, setOcList] = useState<NSOC[]>([]);
  const [cecoList, setCecoList] = useState<NSCeco[]>([]);
  // Whether the *selected* OC already has a fully-paid bill in NetSuite
  // ("Pagado por completo") — "Estatus OC: Totalmente facturada" only means
  // fully billed, not fully paid, so this needs its own check against the
  // bills/payments endpoint. null = not yet checked / still checking (treated
  // as unsafe-to-submit, same as a confirmed paid OC).
  const [selectedOcPaid, setSelectedOcPaid] = useState<boolean | null>(null);
  const [checkingPaidStatus, setCheckingPaidStatus] = useState(false);
  const [vendor, setVendor] = useState<NSVendor | null>(null);

  // ---- Loading / error states ----
  const [loadingProjects, setLoadingProjects] = useState(true);
  const [loadingCeco, setLoadingCeco] = useState(true);
  const [loadingOCs, setLoadingOCs] = useState(false);
  const [loadingVendor, setLoadingVendor] = useState(false);
  const [fetchError, setFetchError] = useState<string | null>(null);

  // ---- Selections ----
  const [selectedProjectId, setSelectedProjectId] = useState("");
  const [selectedOcId, setSelectedOcId] = useState("");

  // ---- Manual fields ----
  const [paymentType, setPaymentType] = useState<"Completo" | "Parcial">("Completo");
  const [partialSubtotal, setPartialSubtotal] = useState("");
  const [concept, setConcept] = useState("");
  const [department, setDepartment] = useState("");

  // ---- Validation ----
  const [errors, setErrors] = useState<Record<string, string>>({});

  // ---- Post-submit ----
  const [submitted, setSubmitted] = useState(false);
  const [generatedId, setGeneratedId] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  // ---- Derived from selected OC ----
  const selectedOC = ocList.find((oc) => oc.internal_id === selectedOcId) ?? null;
  const selectedProject = projects.find((p) => p.internal_id === selectedProjectId) ?? null;

  const currency = selectedOC ? normalizeCurrency(selectedOC.moneda) : "MXN";
  const ocTotal = selectedOC?.monto_total ?? 0;
  const exchangeRate = selectedOC?.tipo_cambio ?? 0;

  // ocTotal viene de NetSuite como t.total, que YA incluye el 16% de IVA.
  const subtotalNum =
    paymentType === "Completo"
      ? +(ocTotal / 1.16).toFixed(2)
      : Number(partialSubtotal) || 0;
  const iva =
    paymentType === "Completo"
      ? +(ocTotal - subtotalNum).toFixed(2)
      : +(subtotalNum * 0.16).toFixed(2);
  const total = paymentType === "Completo" ? ocTotal : +(subtotalNum + iva).toFixed(2);

  // ---- Duplicate/overlapping request check for the selected OC ----
  // Partial payments are legitimate — the same PO can have several open
  // requests over time — so this only warns, and blocks only when another
  // open request already asks for the same amount (an accidental duplicate,
  // not a different installment).
  const openRequestsForOc = selectedOC
    ? existingRequests.filter(
        (r) => r.poNumber === selectedOC.oc_number && !CLOSED_STATUSES.includes(r.status)
      )
    : [];
  const duplicateAmountMatch =
    total > 0
      ? openRequestsForOc.find((r) => Math.abs(r.amount - total) <= Math.max(1, total * 0.01))
      : undefined;

  // ================================================================
  //  1. Fetch projects on mount
  // ================================================================
  useEffect(() => {
    let cancelled = false;
    setLoadingProjects(true);
    setFetchError(null);
    fetchProjects()
      .then((list: any[]) => {
        if (!cancelled) setProjects(list as NSProject[]);
      })
      .catch((err) => {
        if (!cancelled) setFetchError("No se pudieron cargar los proyectos.");
        console.error(err);
      })
      .finally(() => {
        if (!cancelled) setLoadingProjects(false);
      });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoadingCeco(true);
    fetchCecoList()
      .then((list) => {
        if (!cancelled) setCecoList(list);
      })
      .catch((err) => {
        console.error(err);
      })
      .finally(() => {
        if (!cancelled) setLoadingCeco(false);
      });
    return () => { cancelled = true; };
  }, []);

  // ================================================================
  //  2. Fetch OCs when project changes
  // ================================================================
  const handleProjectChange = useCallback((projectId: string) => {
    setSelectedProjectId(projectId);
    // Reset downstream
    setSelectedOcId("");
    setOcList([]);
    setSelectedOcPaid(null);
    setCheckingPaidStatus(false);
    setVendor(null);
    setPaymentType("Completo");
    setPartialSubtotal("");
    setErrors({});

    if (!projectId) return;

    setLoadingOCs(true);
    setFetchError(null);
    fetchOCsByProject(projectId)
      .then((data: any) => {
        setOcList((data.oc_list || []) as NSOC[]);
      })
      .catch((err) => {
        setFetchError("No se pudieron cargar las OCs del proyecto.");
        console.error(err);
      })
      .finally(() => setLoadingOCs(false));
  }, []);

  // ================================================================
  //  3. Fetch vendor when OC changes
  // ================================================================
  const handleOCChange = useCallback(
    (ocInternalId: string) => {
      setSelectedOcId(ocInternalId);
      setVendor(null);
      setPaymentType("Completo");
      setPartialSubtotal("");
      setSelectedOcPaid(null);
      setErrors({});

      const oc = ocList.find((o) => o.internal_id === ocInternalId);
      if (!oc) return;

      setLoadingVendor(true);
      fetchVendorName(oc.vendor_id)
        .then((v: any) => setVendor(v as NSVendor))
        .catch((err) => {
          setFetchError("No se pudo obtener datos del proveedor.");
          console.error(err);
        })
        .finally(() => setLoadingVendor(false));

      // Only the selected OC is checked for an already-completed payment —
      // "Estatus OC: Totalmente facturada" means fully billed, not fully paid.
      // NOTE: an OC is routinely billed/paid across many separate bills (each
      // invoice its own line), so `bills.some(b => b.is_paid)` was wrong — it
      // flagged the whole OC as paid the moment ANY one bill cleared, even
      // with most of the OC's amount still open or not yet billed at all
      // (found live on PO-00098183: 23/28 bills paid but $580.31 still open
      // plus ~$13k never billed — a legitimate partial-payment request was
      // being blocked). Only block when the OC's total paid amount already
      // covers its full amount, within a small tolerance.
      setCheckingPaidStatus(true);
      fetchBillsByOC(oc.internal_id)
        .then((billsData) => {
          const tolerance = Math.max(1, oc.monto_total * 0.01);
          setSelectedOcPaid(oc.monto_total - billsData.summary.paid_total <= tolerance);
        })
        .catch((err) => {
          setSelectedOcPaid(null);
          console.error(err);
        })
        .finally(() => setCheckingPaidStatus(false));
    },
    [ocList]
  );

  // ================================================================
  //  Validation
  // ================================================================
  const validate = (): Record<string, string> => {
    const e: Record<string, string> = {};
    if (!selectedProjectId) e.project = "Selecciona un proyecto";
    if (!selectedOcId) e.oc = "Selecciona una OC";
    else if (checkingPaidStatus) e.oc = "Verificando estado de pago en NetSuite, espera un momento";
    else if (selectedOcPaid !== false) e.oc = "Esta OC ya tiene un pago registrado en NetSuite (o no se pudo verificar)";
    else if (duplicateAmountMatch) e.oc = `Ya existe una solicitud abierta (${duplicateAmountMatch.id}) por el mismo monto en esta OC`;
    else if (loadingVendor) e.oc = "Obteniendo el proveedor de NetSuite, espera un momento";
    else if (!vendor?.name) e.oc = "No se pudo obtener el proveedor (beneficiario) de esta OC. Vuelve a seleccionarla.";
    if (!concept.trim()) e.concept = "Concepto requerido";
    if (!department.trim()) e.department = "Departamento requerido";
    if (paymentType === "Parcial") {
      const v = Number(partialSubtotal);
      if (!partialSubtotal || v <= 0) e.subtotal = "Subtotal válido requerido";
      else if (v > ocTotal) e.subtotal = `No puede exceder el total de la OC ($${ocTotal.toLocaleString("es-MX", { minimumFractionDigits: 2 })})`;
    }
    return e;
  };

  // ================================================================
  //  Submit
  // ================================================================
  const handleSubmit = async () => {
    if (submitting) return;
    const e = validate();
    if (Object.keys(e).length > 0) { setErrors(e); return; }

    // Sin id a propósito: el folio lo asigna n8n. Sorteado aquí se repetía y borraba solicitudes ajenas (dic-2026).
    const newReq: Omit<Request, "id"> = {
      poNumber: selectedOC?.oc_number || "",
      projectNumber: selectedProject ? `${selectedProject.code} — ${selectedProject.name}` : "",
      beneficiary: vendor?.name || "",
      concept: concept.trim(),
      subtotal: subtotalNum,
      iva,
      amount: total,
      currency,
      department: department.trim(),
      status: ESTADO_INICIAL,
      submittedBy: user?.name || "Usuario Actual",
      submittedByEmail: user?.email,
      date: new Date().toISOString().slice(0, 10),
      statusHistory: [
        { status: "Draft", timestamp: new Date().toISOString(), changedBy: user?.name || "" },
        { status: ESTADO_INICIAL, timestamp: new Date().toISOString(), changedBy: user?.name || "" },
      ],
      // NS-sourced metadata
      nsProjectId: selectedProjectId,
      nsOcInternalId: selectedOcId,
      vendorId: vendor?.id,
      vendorRfc: vendor?.rfc,
      paymentType,
      ocTotal,
      exchangeRate,
    };
    setSubmitting(true);
    setSubmitError(null);
    try {
      const created = await onAddRequest(newReq);
      setGeneratedId(created.id);
      setSubmitted(true);
    } catch (err) {
      console.error(err);
      // La respuesta pudo perderse después de guardar: reintentar a ciegas duplicaría la solicitud
      setSubmitError("No se pudo confirmar el envío. Recarga y revisa Mis solicitudes antes de intentar de nuevo.");
    } finally {
      setSubmitting(false);
    }
  };

  // ================================================================
  //  Reset
  // ================================================================
  const resetForm = () => {
    setSubmitted(false);
    setSubmitError(null);
    setSelectedProjectId("");
    setSelectedOcId("");
    setOcList([]);
    setSelectedOcPaid(null);
    setCheckingPaidStatus(false);
    setVendor(null);
    setPaymentType("Completo");
    setPartialSubtotal("");
    setConcept("");
    setDepartment("");
    setErrors({});
    setFetchError(null);
  };

  // ================================================================
  //  Success screen (unchanged UX)
  // ================================================================
  if (submitted) {
    return (
      <div className="flex items-center justify-center py-20">
        <div
          className="rounded-xl p-8 text-center border border-jade shadow-xl max-w-md w-full"
          style={{ backgroundColor: "var(--surface-modal)" }}
        >
          <div className="mx-auto mb-4 w-16 h-16 rounded-full bg-jade/20 text-jade flex items-center justify-center">
            <CheckCircle2 size={32} />
          </div>
          <h2 className="text-white text-2xl font-bold mb-2" style={{ fontFamily: "Alexandria, sans-serif" }}>
            ¡Solicitud Enviada!
          </h2>
          <p className="text-white/60 mb-4">Tu solicitud ha sido registrada y enviada a Finanzas, que la incluirá en una propuesta de pagos.</p>
          <div className="bg-acero rounded-lg px-4 py-3 mb-6">
            <p className="text-white/60 text-xs mb-1">ID de Solicitud</p>
            <p className="text-jade text-2xl font-bold">{generatedId}</p>
          </div>
          <p className="text-white/60 text-sm mb-6">Tu solicitud será revisada en un plazo de 1-2 días hábiles.</p>
          <div className="flex gap-3 justify-center">
            <button onClick={resetForm} className="px-5 py-2 rounded-lg text-white font-medium" style={{ backgroundColor: "var(--enl-acero)" }}>
              Nueva Solicitud
            </button>
            <button onClick={() => onNavigate("mis-solicitudes")} className="px-5 py-2 rounded-lg text-white font-medium" style={{ backgroundColor: "var(--enl-jade)" }}>
              Ver Mis Solicitudes
            </button>
          </div>
        </div>
      </div>
    );
  }

  // ================================================================
  //  Main form
  // ================================================================
  return (
    <div className="max-w-3xl mx-auto space-y-6">
      <div>
        <h2 className="text-white text-2xl font-bold mb-1" style={{ fontFamily: "Alexandria, sans-serif" }}>
          Nueva Solicitud de Pago
        </h2>
        <p className="text-white/60 text-sm">Selecciona proyecto y OC. Los datos se auto-llenan desde NetSuite.</p>
      </div>

      {/* Global fetch error banner */}
      {fetchError && (
        <div className="rounded-lg px-4 py-3 border border-red-700 text-red-300 text-sm" style={{ backgroundColor: "rgba(239,68,68,0.08)" }}>
          {fetchError}
        </div>
      )}

      {/* ---- Section 1: Proyecto ---- */}
      <FormSection title="Proyecto">
        <div>
          <label className="block text-white/80 text-xs font-medium mb-1" style={{ fontFamily: "Alexandria, sans-serif" }}>
            Proyecto <span className="text-red-400">*</span>
          </label>
          {loadingProjects ? (
            <Skeleton />
          ) : (
            <Combobox
              options={projects.map((p) => ({
                value: p.internal_id,
                label: `${p.code} — ${p.name}`,
              }))}
              value={selectedProjectId}
              onChange={handleProjectChange}
              placeholder="Seleccionar proyecto..."
              emptyMessage="No se encontraron proyectos."
              hasError={!!errors.project}
            />
          )}
          {errors.project && <p className="text-red-400 text-xs mt-1">{errors.project}</p>}
        </div>
      </FormSection>

      {/* ---- Section 2: OC (visible after project selected) ---- */}
      {selectedProjectId && (
        <FormSection title="Orden de Compra">
          <div>
            <label className="block text-white/80 text-xs font-medium mb-1" style={{ fontFamily: "Alexandria, sans-serif" }}>
              OC <span className="text-red-400">*</span>
            </label>
            {loadingOCs ? (
              <Skeleton />
            ) : ocList.length === 0 ? (
              <p className="text-white/60 text-sm py-2">No se encontraron OCs abiertas para este proyecto.</p>
            ) : (
              <Combobox
                options={ocList.map((oc) => ({
                  value: oc.internal_id,
                  label: `${oc.oc_number} — $${oc.monto_total.toLocaleString("es-MX", { minimumFractionDigits: 2 })} ${normalizeCurrency(oc.moneda)}`,
                }))}
                value={selectedOcId}
                onChange={handleOCChange}
                placeholder="Seleccionar OC..."
                emptyMessage="No se encontraron OCs."
                hasError={!!errors.oc}
              />
            )}
            {errors.oc && <p className="text-red-400 text-xs mt-1">{errors.oc}</p>}
          </div>
        </FormSection>
      )}

      {/* ---- Section 3: Auto-filled fields (visible after OC + vendor loaded) ---- */}
      {selectedOC && (
        <FormSection title="Datos de la OC (NetSuite)">
          {loadingVendor ? (
            <Skeleton />
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {checkingPaidStatus ? (
                <div className="md:col-span-2 flex items-center gap-2 px-3 py-2 rounded-lg border border-white/20 bg-acero text-white/60 text-xs font-medium">
                  Verificando en NetSuite si esta OC ya tiene un pago registrado…
                </div>
              ) : selectedOcPaid && (
                <div className="md:col-span-2 flex items-center gap-2 px-3 py-2 rounded-lg border border-yellow-500/40 bg-yellow-500/10 text-yellow-400 text-xs font-medium">
                  <AlertTriangle size={14} className="shrink-0" />
                  Esta OC ya tiene un pago completo registrado en NetSuite. No se puede enviar una solicitud para ella.
                </div>
              )}
              {!checkingPaidStatus && openRequestsForOc.length > 0 && (
                <div className="md:col-span-2 flex items-start gap-2 px-3 py-2 rounded-lg border border-blue-400/30 bg-blue-400/10 text-blue-300 text-xs">
                  <AlertTriangle size={14} className="shrink-0 mt-0.5" />
                  <div>
                    <p className="font-medium mb-1">
                      Esta OC ya tiene {openRequestsForOc.length === 1 ? "otra solicitud abierta" : `${openRequestsForOc.length} otras solicitudes abiertas`} en el portal — revisa que esta no sea un duplicado (los pagos parciales sobre la misma OC son válidos):
                    </p>
                    <ul className="space-y-0.5">
                      {openRequestsForOc.map((r) => (
                        <li key={r.id}>
                          {r.id} — $ {r.amount.toLocaleString("es-MX", { minimumFractionDigits: 2 })} {r.currency} · {STATUS_LABEL[r.status] || r.status}
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
              )}
              <ReadonlyField label="OC" value={selectedOC.oc_number} />
              <ReadonlyField label="Beneficiario" value={vendor?.name || "Cargando..."} />
              <ReadonlyField label="RFC" value={vendor?.rfc || "—"} />
              <ReadonlyField label="Moneda" value={currency} />
              <ReadonlyField label="Tipo de Cambio" value={exchangeRate > 0 ? exchangeRate.toFixed(4) : "—"} />
              <ReadonlyField
                label="Monto Total OC"
                value={`$ ${ocTotal.toLocaleString("es-MX", { minimumFractionDigits: 2 })} ${currency}`}
              />
              <ReadonlyField label="Estatus OC" value={selectedOC.estatus} />
              <ReadonlyField label="Fecha OC" value={selectedOC.fecha} />
            </div>
          )}
        </FormSection>
      )}

      {/* ---- Section 4: Payment details (visible after OC selected) ---- */}
      {selectedOC && !loadingVendor && (
        <FormSection title="Detalles del Pago">
          {/* Payment type toggle */}
          <div>
            <label className="block text-white/80 text-xs font-medium mb-2" style={{ fontFamily: "Alexandria, sans-serif" }}>
              Tipo de pago <span className="text-red-400">*</span>
            </label>
            <div className="flex gap-2">
              {(["Completo", "Parcial"] as const).map((t) => (
                <button
                  key={t}
                  onClick={() => {
                    setPaymentType(t);
                    setPartialSubtotal("");
                    setErrors((prev) => { const n = { ...prev }; delete n.subtotal; return n; });
                  }}
                  className={`px-4 py-2 rounded-lg text-xs font-medium transition-colors border ${paymentType === t
                    ? "text-white border-jade"
                    : "text-white/60 border-white/10 hover:border-white/30"
                    }`}
                  style={{
                    backgroundColor: paymentType === t ? "rgba(0,170,133,0.15)" : "#293C47",
                    fontFamily: "Alexandria, sans-serif",
                  }}
                >
                  {t}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Subtotal */}
            {paymentType === "Completo" ? (
              <ReadonlyField
                label="Subtotal"
                value={`$ ${subtotalNum.toLocaleString("es-MX", { minimumFractionDigits: 2 })}`}
              />
            ) : (
              <div>
                <label className="block text-white/80 text-xs font-medium mb-1" style={{ fontFamily: "Alexandria, sans-serif" }}>
                  Subtotal <span className="text-red-400">*</span>
                </label>
                <input
                  type="number"
                  value={partialSubtotal}
                  onChange={(e) => {
                    setPartialSubtotal(e.target.value);
                    setErrors((prev) => { const n = { ...prev }; delete n.subtotal; return n; });
                  }}
                  placeholder={`Máximo ${ocTotal.toLocaleString("es-MX", { minimumFractionDigits: 2 })}`}
                  step="0.01"
                  max={ocTotal}
                  className={`w-full px-3 py-2 rounded-lg text-white text-sm outline-none border transition-colors ${errors.subtotal ? "border-red-500" : "border-white/20 focus:border-jade"
                    }`}
                  style={{ backgroundColor: "var(--enl-acero)", fontFamily: "Alexandria, sans-serif" }}
                />
                {errors.subtotal && <p className="text-red-400 text-xs mt-1">{errors.subtotal}</p>}
              </div>
            )}

            {/* IVA */}
            <ReadonlyField
              label="IVA (16%)"
              value={iva > 0 ? `$ ${iva.toLocaleString("es-MX", { minimumFractionDigits: 2 })}` : "—"}
            />
          </div>

          {/* Monto Solicitado + Divisa */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="rounded-lg px-3 py-2 border border-jade" style={{ backgroundColor: "var(--enl-acero)" }}>
              <label className="block text-jade text-xs font-semibold mb-1" style={{ fontFamily: "Alexandria, sans-serif" }}>
                Monto Solicitado
              </label>
              <p className="text-white text-lg font-bold" style={{ fontFamily: "Alexandria, sans-serif" }}>
                {total > 0 ? `$ ${total.toLocaleString("es-MX", { minimumFractionDigits: 2 })}` : "—"}
              </p>
            </div>
            <ReadonlyField label="Divisa" value={currency} />
          </div>
        </FormSection>
      )}

      {/* ---- Section 5: Concepto + Solicitante ---- */}
      {selectedOC && !loadingVendor && (
        <>
          <FormSection title="Concepto">
            <div>
              <label className="block text-white/80 text-xs font-medium mb-1" style={{ fontFamily: "Alexandria, sans-serif" }}>
                Concepto de pago <span className="text-red-400">*</span>
              </label>
              <textarea
                value={concept}
                onChange={(e) => {
                  setConcept(e.target.value);
                  setErrors((prev) => { const n = { ...prev }; delete n.concept; return n; });
                }}
                placeholder="Describe el concepto del pago"
                rows={3}
                className={`w-full px-3 py-2 rounded-lg text-white text-sm outline-none border transition-colors resize-none ${errors.concept ? "border-red-500" : "border-white/20 focus:border-jade"
                  }`}
                style={{ backgroundColor: "var(--enl-acero)", fontFamily: "Alexandria, sans-serif" }}
              />
              {errors.concept && <p className="text-red-400 text-xs mt-1">{errors.concept}</p>}
            </div>
          </FormSection>

          <FormSection title="Solicitante">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-white/80 text-xs font-medium mb-1" style={{ fontFamily: "Alexandria, sans-serif" }}>
                  Departamento solicitante <span className="text-red-400">*</span>
                </label>
                {loadingCeco ? (
                  <Skeleton />
                ) : (
                  <Combobox
                    options={cecoList.map((c) => ({
                      value: cecoDisplayName(c),
                      label: cecoDisplayName(c),
                      badge: c.code,
                    }))}
                    value={department}
                    onChange={(v) => {
                      setDepartment(v);
                      setErrors((prev) => { const n = { ...prev }; delete n.department; return n; });
                    }}
                    placeholder="Seleccionar departamento..."
                    emptyMessage="No se encontraron departamentos."
                    hasError={!!errors.department}
                  />
                )}
                {errors.department && <p className="text-red-400 text-xs mt-1">{errors.department}</p>}
              </div>
              <ReadonlyField label="Persona Solicitante" value={user?.name || "Sin sesión"} />
            </div>
          </FormSection>

          {/* Submit */}
          <div className="flex flex-col items-end gap-1.5">
            <button
              onClick={handleSubmit}
              disabled={submitting || checkingPaidStatus || (!!selectedOC && !!selectedOcPaid) || !!duplicateAmountMatch}
              className="px-8 py-3 rounded-lg text-white font-semibold text-sm transition-colors disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:opacity-40 hover:opacity-90"
              style={{ backgroundColor: "var(--enl-jade)", fontFamily: "Alexandria, sans-serif" }}
            >
              {submitting ? "Enviando…" : "Enviar Solicitud →"}
            </button>
            {submitError && <p role="alert" className="text-red-400 text-xs">{submitError}</p>}
            {checkingPaidStatus ? (
              <p className="text-white/60 text-xs">Verificando estado de pago en NetSuite…</p>
            ) : selectedOC && selectedOcPaid ? (
              <p className="text-yellow-400 text-xs">
                Esta OC ya tiene un pago registrado en NetSuite — no se puede enviar.
              </p>
            ) : duplicateAmountMatch ? (
              <p className="text-yellow-400 text-xs">
                Ya existe una solicitud abierta ({duplicateAmountMatch.id}) por el mismo monto en esta OC — no se puede enviar.
              </p>
            ) : null}
          </div>
        </>
      )}
    </div>
  );
};

/* ================================================================== */
/*  Reusable sub-components                                            */
/* ================================================================== */

const FormSection: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => (
  <div className="rounded-xl p-5 border border-white/10 space-y-4" style={{ backgroundColor: "var(--surface-modal)" }}>
    <h3 className="text-jade text-sm font-semibold uppercase tracking-wider" style={{ fontFamily: "Alexandria, sans-serif" }}>
      {title}
    </h3>
    {children}
  </div>
);

const ReadonlyField: React.FC<{ label: string; value: string }> = ({ label, value }) => (
  <div>
    <label className="block text-white/80 text-xs font-medium mb-1" style={{ fontFamily: "Alexandria, sans-serif" }}>
      {label}
    </label>
    <div
      className="w-full px-3 py-2 rounded-lg text-white/60 text-sm border border-white/20 cursor-not-allowed"
      style={{ backgroundColor: "#243340", fontFamily: "Alexandria, sans-serif" }}
    >
      {value}
    </div>
  </div>
);

/** Placeholder skeleton while async data loads */
const Skeleton: React.FC = () => (
  <div className="w-full h-10 rounded-lg animate-pulse" style={{ backgroundColor: "var(--enl-acero)" }} />
);

export default NewRequest;