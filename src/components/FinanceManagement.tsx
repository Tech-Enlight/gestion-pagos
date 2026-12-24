import React, { useState, useMemo, useEffect } from "react";
import { ModalShell } from "./ModalShell";
import { FLUJO_PROPUESTAS } from "../config/flujo";
import EjecucionPagos from "./ejecucion/EjecucionPagos";
import {
  CheckCircle2,
  Banknote,
  HelpCircle,
  XCircle,
  Save,
  User,
  Clock,
  Loader2,
  DollarSign,
  AlertTriangle,
  X
} from "lucide-react";
import StatusPill from "./StatusPill";
import RejectModal from "./RejectModal";
import PaymentModal from "./PaymentModal";
import { STATUS } from "../data/mockData";
import type { Request, FinanceNote, ExchangeRate } from "../data/mockData";
import { useAuth } from "../context/AuthContext";
import type { PaymentData } from "./PaymentModal";
import { fetchPagosNsDe, fetchInvoicesByOC, nsRefDe } from "../services/sheets";
import type { RegisteredInvoice } from "../lib/factura";
import type { NSBill } from "../services/sheets";

interface Props {
  requests: Request[];
  lastExchangeRate: ExchangeRate;
  onUpdateRequest: (id: string, status: string, extra?: any) => void;
  onUpdateFinanceFields: (id: string, fields: Partial<Request>) => void;
  onUpdateRequestBulk?: (ids: string[], status: string, extra?: any) => Promise<void>;
  onUpdateFinanceFieldsBulk?: (ids: string[], fields: Partial<Request>) => Promise<void>;
  onUpdateFinanceFieldsBulkPerRequest?: (items: { id: string; fields: Partial<Request> }[]) => Promise<void>;
  /** Refresca las solicitudes de la app (la vista de Ejecución cambia estados desde el servidor). */
  onReloadRequests?: () => void;
}

type Filter = "all" | "pending" | "approved" | "paymentApproved";

const FinanceManagement: React.FC<Props> = ({
  requests,
  lastExchangeRate,
  onUpdateRequest,
  onUpdateFinanceFields,
  onUpdateRequestBulk,
  onUpdateFinanceFieldsBulk,
  onUpdateFinanceFieldsBulkPerRequest,
  onReloadRequests,
}) => {
  const { user } = useAuth();
  const isAnalista = user?.role === "analista_contable";
  const [filter, setFilter] = useState<Filter>("all");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [rejectTarget, setRejectTarget] = useState<string | null>(null);
  const [clarifyTarget, setClarifyTarget] = useState<string | null>(null);
  const [payTarget, setPayTarget] = useState<string | null>(null);
  const [estimatedDateTarget, setEstimatedDateTarget] = useState<string | null>(null);

  // Bulk Selection States
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [isBulkOperating, setIsBulkOperating] = useState(false);
  const [isBulkPaying, setIsBulkPaying] = useState(false);
  const [bulkClarifyTarget, setBulkClarifyTarget] = useState<string[] | null>(null);
  const [bulkRejectTarget, setBulkRejectTarget] = useState<string[] | null>(null);
  const [bulkEstimatedDateTarget, setBulkEstimatedDateTarget] = useState<string[] | null>(null);

  // NS bills gate state
  const [nsLoading, setNsLoading] = useState(false);
  const [nsBlockMessage, setNsBlockMessage] = useState<string | null>(null);
  const [nsPaidBills, setNsPaidBills] = useState<NSBill[] | null>(null);
  const [nsPoStatus, setNsPoStatus] = useState<string | null>(null);
  const [nsProjectClient, setNsProjectClient] = useState<string | null>(null);
  const [nsInvoices, setNsInvoices] = useState<RegisteredInvoice[] | null | undefined>(undefined);
  const [nsClientMap, setNsClientMap] = useState<Record<string, string> | null>(null);
  const [nsInvoicesMap, setNsInvoicesMap] = useState<Record<string, RegisteredInvoice[] | null> | null>(null);
  const [nsOcStatusMap, setNsOcStatusMap] = useState<Record<string, string> | null>(null);
  // For bulk: track which requests were blocked
  const [nsBulkBlocked, setNsBulkBlocked] = useState<string[]>([]);
  const [nsPaidBillsMap, setNsPaidBillsMap] = useState<Record<string, NSBill[]> | null>(null);

  // Editable finance fields for the selected request
  const [finObs, setFinObs] = useState("");

  const lastRate = lastExchangeRate;

  // Payment IDs already claimed by some other solicitud — never re-offer these
  // as a match, so two solicitudes can't be marked paid off the same NS payment.
  const claimedPaymentIds = useMemo(
    () => new Set(requests.map((r) => r.nsPaymentId).filter(Boolean) as string[]),
    [requests]
  );

  // A candidate payment is eligible for a request if it hasn't been claimed by
  // another solicitud and its amount matches the request's (tolerant of small
  // FX/rounding differences — bills settle in installments, not always exactly).
  const matchPaymentsForRequest = (bills: NSBill[], req: Request): NSBill[] => {
    const tolerance = Math.max(1, req.amount * 0.01);
    return bills.filter(
      (b) =>
        b.payment_id &&
        !claimedPaymentIds.has(b.payment_id) &&
        b.payment_amount != null &&
        Math.abs(b.payment_amount - req.amount) <= tolerance
    );
  };

  // Fallback when nothing matches within tolerance: any unclaimed NS payment for
  // the OC, regardless of amount. NetSuite bills routinely come in net of a
  // retención (garantía, ISR, etc.) applied at billing time, which can put the
  // real payment several points away from the requested amount — that's not a
  // data error, so instead of blocking outright we surface these as candidates
  // the analista must actively confirm (PaymentModal shows the $/% difference).
  const findUnclaimedBills = (bills: NSBill[]): NSBill[] =>
    bills.filter((b) => b.payment_id && !claimedPaymentIds.has(b.payment_id));

  // Filter logic — el analista solo trabaja la bandeja de pagos aprobados;
  // superadmin conserva las pestañas de seguimiento (incl. Pago Aprobado).
  const financeRequests = useMemo(() => {
    if (isAnalista || FLUJO_PROPUESTAS) {
      return requests.filter((r) => r.status === STATUS.PAYMENT_APPROVED);
    }
    return requests.filter((r) => {
      if (filter === "pending") return r.status === STATUS.PENDING_FIN;
      if (filter === "approved") return r.status === STATUS.APPROVED;
      if (filter === "paymentApproved") return r.status === STATUS.PAYMENT_APPROVED;
      return (
        r.status === STATUS.PENDING_FIN ||
        r.status === STATUS.APPROVED ||
        r.status === STATUS.PAYMENT_APPROVED
      );
    });
  }, [requests, filter, isAnalista]);

  const selected = financeRequests.find((r) => r.id === selectedId) ?? null;

  // Clear selections when filter/tab changes
  useEffect(() => {
    setSelectedIds([]);
  }, [filter]);

  const counts = useMemo(() => {
    const pending = requests.filter((r) => r.status === STATUS.PENDING_FIN).length;
    const approved = requests.filter((r) => r.status === STATUS.APPROVED).length;
    const paymentApproved = requests.filter((r) => r.status === STATUS.PAYMENT_APPROVED).length;
    return { pending, approved, paymentApproved, all: pending + approved + paymentApproved };
  }, [requests]);

  const [isSaving, setIsSaving] = useState(false);
  const [saveSuccess, setSaveSuccess] = useState(false);

  // Selection calculations
  const selectedRequests = useMemo(() => {
    return requests.filter((r) => selectedIds.includes(r.id));
  }, [requests, selectedIds]);

  const allPending = selectedRequests.length > 0 && selectedRequests.every(r => r.status === STATUS.PENDING_FIN);
  const allApproved = selectedRequests.length > 0 && selectedRequests.every(r => r.status === STATUS.APPROVED);
  const allPaymentApproved = selectedRequests.length > 0 && selectedRequests.every(r => r.status === STATUS.PAYMENT_APPROVED);
  const isMixed = selectedRequests.length > 0 && !allPending && !allApproved && !allPaymentApproved;

  // When selecting a row, load its current finObs
  const handleSelect = (id: string | null) => {
    setSelectedId(id);
    setSaveSuccess(false);
    if (id) {
      const req = requests.find((r) => r.id === id);
      setFinObs(req?.financeObservations || "");
    }
  };

  // Actions — aprobar/rechazar del admin viven ahora en Decisión de Pagos;
  // aquí queda el flujo operativo de Finanzas (analista) y campos financieros.
  const handleMarkPaid = async (id: string, paymentData: PaymentData) => {
    // Must await the fields write before the status write — both PATCH the same
    // sheet row, and firing them concurrently races their read-modify-write cycles
    // (whichever lands last overwrites the other's columns with a stale snapshot).
    // `status: STATUS.PAID` is included here (not just in the separate status
    // PATCH below) because the "tu pago fue realizado" confirmation email is
    // built from this /finanzas call's own body — without it, that email's
    // trigger condition was never true, so it never fired (found 2026-09).
    await onUpdateFinanceFields(id, {
      status: STATUS.PAID,
      amountPaid: paymentData.amountPaid,
      exchangeRateUsed: paymentData.exchangeRate,
      amountMXN: paymentData.amountMXN,
      bankName: paymentData.bankName,
      operationRef: paymentData.operationRef,
      paymentMode: paymentData.paymentMode,
      invoiceNumber: paymentData.invoiceNumber,
      invoiceLink: paymentData.invoiceLink,
      expenseType: paymentData.expenseType,
      operationType: paymentData.operationType,
      ocStatus: paymentData.ocStatus,
      client: paymentData.client,
      serviceDelivery: paymentData.serviceDelivery,
      proposal: paymentData.proposal,
      paymentProof: paymentData.paymentProof,
      nsPaymentId: paymentData.nsPaymentId,
      financeObservations: finObs.trim() || undefined,
    });
    await onUpdateRequest(id, STATUS.PAID);
    setPayTarget(null);
    setSelectedId(null);
  };

  const handleReject = (id: string, comment: string) => {
    if (finObs.trim()) {
      onUpdateFinanceFields(id, { financeObservations: finObs.trim() });
    }
    onUpdateRequest(id, STATUS.REJECTED, { rejectReason: comment });
    setRejectTarget(null);
    setSelectedId(null);
  };

  const handleClarifyConfirm = (id: string, comment: string) => {
    if (finObs.trim()) {
      onUpdateFinanceFields(id, { financeObservations: finObs.trim() });
    }
    onUpdateRequest(id, STATUS.DRAFT, { clarificationRequest: comment });
    setClarifyTarget(null);
    setSelectedId(null);
  };

  const handleSaveEstimatedDate = (id: string, date: string) => {
    onUpdateFinanceFields(id, {
      estimatedPaymentDate: date,
      financeObservations: finObs.trim() || undefined,
    });
    setEstimatedDateTarget(null);
  };

  const handleSaveObs = async () => {
    if (!selected || isSaving || !finObs.trim()) return;
    setIsSaving(true);
    try {
      await onUpdateFinanceFields(selected.id, { financeObservations: finObs.trim() });
      setFinObs(""); // Clear the input
      setSaveSuccess(true);
      setTimeout(() => setSaveSuccess(false), 2000);
    } catch (e) {
      console.error(e);
    } finally {
      setIsSaving(false);
    }
  };

  // NS-gated "Marcar Pagado" — individual
  const handleMarkPaidGate = async (req: Request) => {
    if (!nsRefDe(req)) {
      setNsBlockMessage("No hay OC ni factura vinculada a NetSuite para esta solicitud.");
      return;
    }
    setNsLoading(true);
    setNsBlockMessage(null);
    setNsPoStatus(null);
    setNsProjectClient(null);
    setNsInvoices(undefined);
    try {
      // Juntas y antes de abrir: si las facturas llegaran después, podrían caer en el modal de otra solicitud
      const [data, invoices] = await Promise.all([
        fetchPagosNsDe(req),
        req.poNumber ? fetchInvoicesByOC(req.poNumber) : Promise.resolve(undefined),
      ]);
      const exactMatch = matchPaymentsForRequest(data.bills, req);
      const candidates = exactMatch.length > 0 ? exactMatch : findUnclaimedBills(data.bills);
      if (candidates.length === 0) {
        setNsBlockMessage(
          data.bills.length > 0
            ? "Hay pagos registrados en NetSuite para esta OC, pero ya fueron usados por otra solicitud."
            : "El pago aún no está registrado en NetSuite. Registra el pago en NS antes de marcar como pagado en el portal."
        );
      } else {
        setNsPaidBills(candidates);
        setNsPoStatus(data.po_status ?? null);
        // Cliente is resolved from the PO's linked project, not from the request's
        // own nsProjectId — that field is only set when the request was created with
        // a project selected, and isn't reliable for department-level or legacy requests.
        setNsProjectClient(
          data.customer_code && data.customer_name ? `${data.customer_code} — ${data.customer_name}` : null
        );
        setNsInvoices(invoices);
        setPayTarget(req.id);
      }
    } catch (err) {
      console.error(err);
      setNsBlockMessage("Error al consultar NetSuite. Intenta de nuevo.");
    } finally {
      setNsLoading(false);
    }
  };

  // NS-gated "Marcar Pagadas" — bulk
  const handleBulkMarkPaidGate = async () => {
    if (selectedIds.length === 0) return;
    setNsLoading(true);
    setNsBlockMessage(null);
    setNsBulkBlocked([]);

    const eligible: Request[] = [];
    const blocked: string[] = [];
    const allPaidBillsMap: Record<string, NSBill[]> = {};

    try {
      const allClientMap: Record<string, string> = {};
      const allInvoicesMap: Record<string, RegisteredInvoice[] | null> = {};
      const allOcStatusMap: Record<string, string> = {};

      for (const req of selectedRequests) {
        if (!nsRefDe(req)) {
          blocked.push(req.id);
          continue;
        }
        const [data, invoices] = await Promise.all([
          fetchPagosNsDe(req),
          req.poNumber ? fetchInvoicesByOC(req.poNumber) : Promise.resolve(undefined),
        ]);
        const exactMatch = matchPaymentsForRequest(data.bills, req);
        const candidates = exactMatch.length > 0 ? exactMatch : findUnclaimedBills(data.bills);
        if (candidates.length === 0) {
          blocked.push(req.id);
        } else {
          eligible.push(req);
          allPaidBillsMap[req.id] = candidates;
          if (data.po_status) allOcStatusMap[req.id] = data.po_status;
          if (data.customer_code && data.customer_name) {
            allClientMap[req.id] = `${data.customer_code} — ${data.customer_name}`;
          }
          if (invoices !== undefined) allInvoicesMap[req.id] = invoices;
        }
      }

      if (blocked.length > 0) {
        setNsBulkBlocked(blocked);
      }
      if (eligible.length === 0) {
        setNsBlockMessage(
          "Ninguna solicitud tiene un pago disponible en NetSuite (no está registrado aún, o ya fue usado por otra solicitud)."
        );
      } else {
        setNsPaidBillsMap(allPaidBillsMap);
        setNsClientMap(allClientMap);
        setNsInvoicesMap(allInvoicesMap);
        setNsOcStatusMap(allOcStatusMap);
        // Filter selectedIds to only eligible, then open bulk payment modal
        setSelectedIds(eligible.map((r) => r.id));
        setIsBulkPaying(true);
      }
    } catch (err) {
      console.error(err);
      setNsBlockMessage("Error al consultar NetSuite. Intenta de nuevo.");
    } finally {
      setNsLoading(false);
    }
  };

  // Bulk Action Handlers
  const allSelected = financeRequests.length > 0 && selectedIds.length === financeRequests.length;

  const handleSelectAll = () => {
    if (allSelected) {
      setSelectedIds([]);
    } else {
      setSelectedIds(financeRequests.map(r => r.id));
    }
  };

  const handleSelectRow = (e: React.ChangeEvent<HTMLInputElement>, id: string) => {
    e.stopPropagation();
    setSelectedIds(prev =>
      prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]
    );
  };

  // Cada handler bulk hace, como máximo, un llamado al webhook de finanzas y
  // uno al de status para todo el lote (en vez de 2 por solicitud), para que
  // n8n mande un digest por destinatario en lugar de un correo por solicitud.
  const handleBulkClarificationConfirm = async (_labelId: string, comment: string) => {
    if (!bulkClarifyTarget) return;
    setIsBulkOperating(true);
    try {
      if (onUpdateFinanceFieldsBulk && onUpdateRequestBulk) {
        if (finObs.trim()) {
          await onUpdateFinanceFieldsBulk(bulkClarifyTarget, { financeObservations: finObs.trim() });
        }
        await onUpdateRequestBulk(bulkClarifyTarget, STATUS.DRAFT, { clarificationRequest: comment });
      } else {
        for (const id of bulkClarifyTarget) {
          if (finObs.trim()) {
            await onUpdateFinanceFields(id, { financeObservations: finObs.trim() });
          }
          await onUpdateRequest(id, STATUS.DRAFT, { clarificationRequest: comment });
        }
      }
      setSelectedIds([]);
      setBulkClarifyTarget(null);
      setSelectedId(null);
    } catch (error) {
      console.error("Error bulk clarifying:", error);
    } finally {
      setIsBulkOperating(false);
    }
  };

  const handleBulkRejectConfirm = async (_labelId: string, comment: string) => {
    if (!bulkRejectTarget) return;
    setIsBulkOperating(true);
    try {
      if (onUpdateFinanceFieldsBulk && onUpdateRequestBulk) {
        if (finObs.trim()) {
          await onUpdateFinanceFieldsBulk(bulkRejectTarget, { financeObservations: finObs.trim() });
        }
        await onUpdateRequestBulk(bulkRejectTarget, STATUS.REJECTED, { rejectReason: comment });
      } else {
        for (const id of bulkRejectTarget) {
          if (finObs.trim()) {
            await onUpdateFinanceFields(id, { financeObservations: finObs.trim() });
          }
          await onUpdateRequest(id, STATUS.REJECTED, { rejectReason: comment });
        }
      }
      setSelectedIds([]);
      setBulkRejectTarget(null);
      setSelectedId(null);
    } catch (error) {
      console.error("Error bulk rejecting:", error);
    } finally {
      setIsBulkOperating(false);
    }
  };

  const handleBulkSaveEstimatedDate = async (_labelId: string, date: string) => {
    if (!bulkEstimatedDateTarget) return;
    setIsBulkOperating(true);
    try {
      if (onUpdateFinanceFieldsBulk) {
        await onUpdateFinanceFieldsBulk(bulkEstimatedDateTarget, {
          estimatedPaymentDate: date,
          financeObservations: finObs.trim() || undefined,
        });
      } else {
        for (const id of bulkEstimatedDateTarget) {
          await onUpdateFinanceFields(id, {
            estimatedPaymentDate: date,
            financeObservations: finObs.trim() || undefined,
          });
        }
      }
      setSelectedIds([]);
      setBulkEstimatedDateTarget(null);
    } catch (error) {
      console.error("Error bulk saving estimated date:", error);
    } finally {
      setIsBulkOperating(false);
    }
  };

  const handleBulkMarkPaidConfirm = async (data: { id: string; paymentData: PaymentData }[]) => {
    setIsBulkOperating(true);
    setIsBulkPaying(false);
    try {
      // status: STATUS.PAID is included in the /finanzas fields (not just the
      // separate status call below) so the "tu pago fue realizado" digest
      // email — built from this PATCH's own body — actually triggers. See
      // handleMarkPaid for the single-item version of the same fix.
      if (onUpdateFinanceFieldsBulkPerRequest && onUpdateRequestBulk) {
        await onUpdateFinanceFieldsBulkPerRequest(
          data.map((item) => ({
            id: item.id,
            fields: { ...item.paymentData, status: STATUS.PAID, financeObservations: finObs.trim() || undefined },
          }))
        );
        await onUpdateRequestBulk(data.map((item) => item.id), STATUS.PAID);
      } else {
        for (const item of data) {
          await onUpdateFinanceFields(item.id, {
            ...item.paymentData,
            status: STATUS.PAID,
            financeObservations: finObs.trim() || undefined,
          });
          await onUpdateRequest(item.id, STATUS.PAID);
        }
      }
      setSelectedIds([]);
      setSelectedId(null);
    } catch (error) {
      console.error("Error bulk marking paid:", error);
    } finally {
      setIsBulkOperating(false);
    }
  };

  return (
    <div className="space-y-5">
      {!FLUJO_PROPUESTAS && (<>
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h2
            className="text-white text-2xl font-bold mb-1"
            style={{ fontFamily: "Alexandria, sans-serif" }}
          >
            Gestión de Finanzas
          </h2>
          <p className="text-white/60 text-sm">
            Control de tesorería y programación de pagos
          </p>
        </div>

        <div className="flex items-center gap-2">
          {isBulkOperating && (
            <div className="flex items-center gap-2 text-xs text-jade font-semibold bg-surface-hover px-3 py-1.5 rounded-lg border border-jade/20 animate-pulse mr-2">
              <Loader2 size={14} className="animate-spin" />
              Procesando lote...
            </div>
          )}

          {/* Banxico T/C indicator */}
          <div
            className="px-3 py-1.5 rounded-lg border border-white/10 text-xs text-white/60 flex items-center gap-1.5"
            style={{ backgroundColor: "var(--surface-modal)" }}
          >
            <DollarSign size={12} className="text-jade" />
            <span>T/C Banxico:</span>
            <strong className="text-white">
              ${lastRate.rate.toFixed(4)}
            </strong>
            <span className="text-white/60">({lastRate.date})</span>
          </div>
        </div>
      </div>

      {/* Aviso: la decisión del admin se toma en Decisión de Pagos */}
      {!isAnalista && (
        <div
          className="rounded-xl border border-jade/30 px-4 py-3 text-sm text-white/80"
          style={{ backgroundColor: "var(--surface-modal)", fontFamily: "Albert Sans, sans-serif" }}
        >
          Las aprobaciones del admin se realizan en <strong className="text-jade">Decisión de Pagos</strong>.
          Esta vista es para la operación de Finanzas: programar pago, marcar pagado, aclaraciones y notas.
        </div>
      )}

      {/* Tabs / Filters */}
      <div className="flex gap-2">
        {isAnalista ? (
          <button
            className="px-4 py-2 rounded-lg text-sm font-medium bg-jade text-white"
            style={{ fontFamily: "Alexandria, sans-serif" }}
          >
            Pago Aprobado ({counts.paymentApproved})
          </button>
        ) : (
          <>
            <button
              onClick={() => setFilter("all")}
              className={`px-4 py-2 rounded-lg text-sm font-medium transition-all ${filter === "all"
                ? "bg-jade text-white"
                : "bg-surface-modal text-white/60 hover:text-white"
                }`}
              style={{ fontFamily: "Alexandria, sans-serif" }}
            >
              Todas ({counts.all})
            </button>
            <button
              onClick={() => setFilter("pending")}
              className={`px-4 py-2 rounded-lg text-sm font-medium transition-all ${filter === "pending"
                ? "bg-jade text-white"
                : "bg-surface-modal text-white/60 hover:text-white"
                }`}
              style={{ fontFamily: "Alexandria, sans-serif" }}
            >
              Pendientes Finanzas ({counts.pending})
            </button>
            <button
              onClick={() => setFilter("approved")}
              className={`px-4 py-2 rounded-lg text-sm font-medium transition-all ${filter === "approved"
                ? "bg-jade text-white"
                : "bg-surface-modal text-white/60 hover:text-white"
                }`}
              style={{ fontFamily: "Alexandria, sans-serif" }}
            >
              Aprobadas ({counts.approved})
            </button>
            <button
              onClick={() => setFilter("paymentApproved")}
              className={`px-4 py-2 rounded-lg text-sm font-medium transition-all ${filter === "paymentApproved"
                ? "bg-jade text-white"
                : "bg-surface-modal text-white/60 hover:text-white"
                }`}
              style={{ fontFamily: "Alexandria, sans-serif" }}
            >
              Pago Aprobado ({counts.paymentApproved})
            </button>
          </>
        )}
      </div>

      {/* Bulk Actions Bar */}
      {selectedIds.length > 0 && (
        <div className="flex items-center justify-between p-4 rounded-xl border border-jade/30 bg-surface-hover shadow-lg shadow-[#00aa85]/5 transition-all duration-300">
          <div className="flex flex-col gap-0.5">
            <div className="flex items-center gap-2">
              <span className="text-jade text-sm font-bold">✓</span>
              <span className="text-white/90 text-sm font-medium">
                {selectedIds.length} solicitud{selectedIds.length !== 1 ? "es" : ""} seleccionada{selectedIds.length !== 1 ? "s" : ""}
              </span>
            </div>
            {isMixed && (
              <span className="text-yellow-400 text-[11px] font-medium">
                <AlertTriangle size={11} className="inline mr-1" /> Selección mixta: Filtra por pestaña para ver acciones específicas (Aprobación/Pago).
              </span>
            )}
          </div>
          <div className="flex items-center gap-2">
            {/* Programar Pago: la fecha estimada aplica a Pago Aprobado (flujo actual)
                y a Approved (legacy). El solicitante recibe la fecha por correo. */}
            {(allApproved || allPaymentApproved) && (
              <button
                onClick={() => setBulkEstimatedDateTarget(selectedIds)}
                disabled={isBulkOperating}
                className="flex items-center gap-1.5 px-4 py-1.5 rounded-lg text-white text-xs font-semibold bg-blue-600 hover:bg-blue-700 disabled:opacity-50 transition-colors shadow shadow-blue-950/20"
              >
                <Clock size={14} />
                Programar Pago
              </button>
            )}

            {allPaymentApproved && (
              <button
                onClick={handleBulkMarkPaidGate}
                disabled={isBulkOperating || nsLoading}
                className="flex items-center gap-1.5 px-4 py-1.5 rounded-lg text-white text-xs font-semibold bg-purple-600 hover:bg-purple-700 disabled:opacity-50 transition-colors shadow shadow-purple-950/20"
              >
                {nsLoading ? <Loader2 size={14} className="animate-spin" /> : <Banknote size={14} />}
                {nsLoading ? "Consultando NS..." : "Marcar Pagadas"}
              </button>
            )}

            <button
              onClick={() => setBulkClarifyTarget(selectedIds)}
              disabled={isBulkOperating}
              className="flex items-center gap-1.5 px-4 py-1.5 rounded-lg text-white text-xs font-semibold bg-yellow-600 hover:bg-yellow-700 disabled:opacity-50 transition-colors shadow shadow-yellow-950/20"
            >
              <HelpCircle size={14} />
              Aclaración
            </button>
            <button
              onClick={() => setBulkRejectTarget(selectedIds)}
              disabled={isBulkOperating}
              className="flex items-center gap-1.5 px-4 py-1.5 rounded-lg text-white text-xs font-semibold bg-red-600 hover:bg-red-700 disabled:opacity-50 transition-colors shadow shadow-red-950/20"
            >
              <XCircle size={14} />
              Rechazar
            </button>
            <div className="w-[1px] h-6 bg-white/10 mx-1"></div>
            <button
              onClick={() => setSelectedIds([])}
              disabled={isBulkOperating}
              className="px-3 py-1.5 rounded-lg text-white/60 hover:text-white text-xs font-medium border border-white/20 hover:border-white/30 transition-colors"
            >
              Cancelar
            </button>
          </div>
        </div>
      )}

      {/* Main Table */}
      <div
        className="rounded-xl border border-white/10 overflow-hidden"
        style={{ backgroundColor: "var(--surface-modal)" }}
      >
        <table className="w-full text-sm">
          <thead>
            <tr style={{ backgroundColor: "var(--enl-acero)" }}>
              <th className="px-4 py-3 w-10 text-center">
                <input
                  type="checkbox"
                  checked={allSelected}
                  onChange={handleSelectAll}
                  disabled={isBulkOperating || financeRequests.length === 0}
                  className="rounded border-white/20 text-jade focus:ring-0 focus:ring-offset-0 bg-acero cursor-pointer disabled:opacity-50"
                />
              </th>
              <th className="text-left px-4 py-3 text-white/80 font-semibold">
                ID
              </th>
              <th className="text-left px-4 py-3 text-white/80 font-semibold">
                Beneficiario
              </th>
              <th className="text-left px-4 py-3 text-white/80 font-semibold">
                Proyecto / Depto
              </th>
              <th className="text-right px-4 py-3 text-white/80 font-semibold">
                Monto
              </th>
              <th className="text-center px-4 py-3 text-white/80 font-semibold">
                Estado
              </th>
              <th className="text-center px-4 py-3 text-white/80 font-semibold">
                Acción
              </th>
            </tr>
          </thead>
          <tbody>
            {financeRequests.length === 0 && (
              <tr>
                <td colSpan={7} className="px-4 py-8 text-center text-white/60">
                  No hay solicitudes en esta bandeja
                </td>
              </tr>
            )}
            {financeRequests.map((r) => (
              <tr
                key={r.id}
                className={`border-t border-white/10 transition-colors cursor-pointer ${selectedId === r.id ? "bg-surface-hover" : "hover:bg-surface-hover"
                  }`}
                onClick={() => handleSelect(selectedId === r.id ? null : r.id)}
              >
                <td className="px-4 py-3 text-center" onClick={(e) => e.stopPropagation()}>
                  <input
                    type="checkbox"
                    checked={selectedIds.includes(r.id)}
                    onChange={(e) => handleSelectRow(e, r.id)}
                    disabled={isBulkOperating}
                    className="rounded border-white/20 text-jade focus:ring-0 focus:ring-offset-0 bg-acero cursor-pointer disabled:opacity-50"
                  />
                </td>
                <td className="px-4 py-3 text-jade font-medium">{r.id}</td>
                <td className="px-4 py-3 text-white/80">{r.beneficiary}</td>
                <td className="px-4 py-3 text-white/60">{r.projectNumber}</td>
                <td className="px-4 py-3 text-white/90 text-right">
                  {r.amount.toLocaleString("es-MX")} {r.currency}
                </td>
                <td className="px-4 py-3 text-center">
                  <StatusPill status={r.status} />
                </td>
                <td className="px-4 py-3 text-center">
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      handleSelect(r.id);
                    }}
                    className="px-3 py-1 rounded text-xs font-medium text-white transition-colors hover:opacity-90 animate-fadeIn"
                    style={{ backgroundColor: "var(--enl-cerceta)" }}
                  >
                    Revisar
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Inline Detail Panel (when selected) */}
      {selected && (
        <div
          className="rounded-xl border border-white/10 overflow-hidden animate-fadeIn"
          style={{ backgroundColor: "var(--surface-modal)" }}
        >
          {/* Panel Header */}
          <div
            className="flex items-center justify-between px-5 py-3 border-b border-white/10"
            style={{ backgroundColor: "var(--enl-acero)" }}
          >
            <div className="flex items-center gap-3">
              <span
                className="text-white font-semibold"
                style={{ fontFamily: "Alexandria, sans-serif" }}
              >
                {selected.id}
              </span>
              <StatusPill status={selected.status} />
            </div>
            <button
              onClick={() => handleSelect(null)}
              className="btn-close" aria-label="Cerrar"
            >
              <X size={18} />
            </button>
          </div>

          {/* Core Info */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 p-5">
            <Field label="Beneficiario" value={selected.beneficiary} />
            <Field label="Proyecto / Depto." value={selected.projectNumber} />
            <Field label="OC" value={selected.poNumber} />
            <Field label="Concepto" value={selected.concept} />
            <Field label="Departamento" value={selected.department} />
            <Field label="Solicitante" value={selected.submittedBy} />
            <Field
              label="Subtotal"
              value={`$${selected.subtotal.toLocaleString("es-MX", {
                minimumFractionDigits: 2,
              })}`}
            />
            <Field
              label="IVA"
              value={`$${selected.iva.toLocaleString("es-MX", {
                minimumFractionDigits: 2,
              })}`}
            />
            <Field
              label="Monto Solicitado"
              value={`$${selected.amount.toLocaleString("es-MX", {
                minimumFractionDigits: 2,
              })} ${selected.currency}`}
              highlight
            />
          </div>

          {/* Finance notes section */}
          <div className="px-5 py-4 border-t border-white/10">
            <label className="text-white/60 text-xs font-medium mb-1 block">
              Notas y Observaciones de Finanzas
            </label>
            <div className="flex gap-2">
              <textarea
                value={finObs}
                onChange={(e) => setFinObs(e.target.value)}
                placeholder="Escribe una observación interna..."
                rows={2}
                className="flex-1 px-3 py-1.5 rounded-lg text-white text-sm outline-none border border-white/20 focus:border-jade resize-none"
                style={{ backgroundColor: "var(--enl-acero)", fontFamily: "Alexandria, sans-serif" }}
              />
              <button
                onClick={handleSaveObs}
                disabled={isSaving || !finObs.trim()}
                className="px-4 rounded-lg text-white text-xs font-semibold bg-jade hover:opacity-90 disabled:opacity-50 flex items-center gap-1.5 transition-all"
              >
                {isSaving ? (
                  <Loader2 size={12} className="animate-spin" />
                ) : saveSuccess ? (
                  <>
                    <CheckCircle2 size={14} />
                    ¡Guardado!
                  </>
                ) : (
                  <>
                    <Save size={14} />
                    Guardar nota
                  </>
                )}
              </button>
            </div>

            {/* Observation History Timeline */}
            {selected.financeObservations && (
              <div className="mt-4 space-y-3 max-h-40 overflow-y-auto pr-2 custom-scrollbar">
                {(() => {
                  let notes: FinanceNote[] = [];
                  try {
                    const parsed = JSON.parse(selected.financeObservations);
                    notes = Array.isArray(parsed) ? parsed : [{ text: selected.financeObservations, timestamp: new Date().toISOString(), user: "Nota anterior" }];
                  } catch {
                    notes = [{ text: selected.financeObservations, timestamp: new Date().toISOString(), user: "Nota anterior" }];
                  }

                  return notes.slice().reverse().map((note, idx) => (
                    <div key={idx} className="bg-[#1a2b34] p-3 rounded-lg border border-white/5">
                      <div className="flex justify-between items-start mb-1">
                        <div className="flex items-center gap-1.5 text-[11px] text-jade font-medium uppercase tracking-wider">
                          <User size={10} />
                          {note.user}
                        </div>
                        <div className="flex items-center gap-1 text-[11px] text-white/60">
                          <Clock size={10} />
                          {new Date(note.timestamp).toLocaleString('es-MX', {
                            day: '2-digit',
                            month: '2-digit',
                            year: '2-digit',
                            hour: '2-digit',
                            minute: '2-digit'
                          })}
                        </div>
                      </div>
                      <p className="text-white/80 text-xs leading-relaxed" style={{ fontFamily: "Alexandria, sans-serif" }}>
                        {note.text}
                      </p>
                    </div>
                  ));
                })()}
              </div>
            )}
          </div>

          {/* Show previously saved finance data if exists */}
          {(selected.amountPaid ||
            selected.bankName ||
            selected.operationRef ||
            selected.estimatedPaymentDate) && (
              <div className="px-5 py-3 border-t border-white/10">
                <p
                  className="text-purple-400 text-xs font-semibold mb-3 uppercase tracking-wide"
                  style={{ fontFamily: "Alexandria, sans-serif" }}
                >
                  Datos de Pago Registrados / Programados
                </p>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  {selected.estimatedPaymentDate && (
                    <Field
                      label="Fecha Est. Pago"
                      value={selected.estimatedPaymentDate}
                    />
                  )}
                  {selected.amountPaid && (
                    <Field
                      label="Monto Pagado"
                      value={`$${selected.amountPaid.toLocaleString("es-MX", {
                        minimumFractionDigits: 2,
                      })} ${selected.currency}`}
                    />
                  )}
                  {selected.bankName && (
                    <Field label="Banco" value={selected.bankName} />
                  )}
                  {selected.operationRef && (
                    <Field label="Ref. Operación" value={selected.operationRef} />
                  )}
                  {selected.paymentMode && (
                    <Field label="Modo Pago" value={selected.paymentMode} />
                  )}
                  {selected.exchangeRateUsed && (
                    <Field
                      label="T/C Usado"
                      value={selected.exchangeRateUsed.toFixed(4)}
                    />
                  )}
                  {selected.amountMXN && (
                    <Field
                      label="Monto MXN"
                      value={`$${selected.amountMXN.toLocaleString("es-MX", {
                        minimumFractionDigits: 2,
                      })}`}
                    />
                  )}
                  {selected.invoiceNumber && (
                    <Field label="Factura" value={selected.invoiceNumber} />
                  )}
                  {selected.operationType && (
                    <Field
                      label="Tipo Operación"
                      value={selected.operationType}
                    />
                  )}
                  {selected.expenseType && (
                    <Field label="Tipo Gasto" value={selected.expenseType} />
                  )}
                </div>
              </div>
            )}

          {/* Comment from previous step */}
          {selected.comment && (
            <div className="px-5 pb-4">
              <div
                className="rounded-lg p-3 border border-yellow-600"
                style={{ backgroundColor: "var(--surface-warn)" }}
              >
                <p className="text-yellow-400 text-xs font-medium mb-1">
                  Comentario de Aclaración / Rechazo anterior
                </p>
                <p className="text-yellow-200 text-xs">{selected.comment}</p>
              </div>
            </div>
          )}

          {/* Actions */}
          <div className="flex items-center gap-3 px-5 py-4 border-t border-white/10 flex-wrap">
            {(selected.status === STATUS.APPROVED ||
              selected.status === STATUS.PAYMENT_APPROVED) && (
              <button
                onClick={() => setEstimatedDateTarget(selected.id)}
                className="flex items-center gap-2 px-5 py-2 rounded-lg text-white text-sm font-semibold bg-blue-600 hover:bg-blue-700 transition-colors shadow-lg shadow-blue-900/20"
              >
                <Clock size={16} />
                Programar Pago
              </button>
            )}
            {selected.status === STATUS.PAYMENT_APPROVED && (
              <button
                onClick={() => handleMarkPaidGate(selected)}
                disabled={nsLoading}
                className="flex items-center gap-2 px-5 py-2 rounded-lg text-white text-sm font-semibold bg-purple-600 hover:bg-purple-700 disabled:opacity-50 transition-colors shadow-lg shadow-purple-900/20"
              >
                {nsLoading ? <Loader2 size={16} className="animate-spin" /> : <Banknote size={16} />}
                {nsLoading ? "Consultando NS..." : "Marcar Pagado"}
              </button>
            )}
            <button
              onClick={() => setClarifyTarget(selected.id)}
              className="flex items-center gap-2 px-5 py-2 rounded-lg text-white text-sm font-semibold bg-yellow-600 hover:bg-yellow-700 transition-colors shadow-lg shadow-yellow-900/20"
            >
              <HelpCircle size={16} />
              Aclaración
            </button>
            <button
              onClick={() => setRejectTarget(selected.id)}
              className="flex items-center gap-2 px-5 py-2 rounded-lg text-white text-sm font-semibold bg-red-600 hover:bg-red-700 transition-colors shadow-lg shadow-red-900/20"
            >
              <XCircle size={16} />
              Rechazar
            </button>
          </div>
        </div>
      )}

      </>)}

      {/* Ejecución de pagos (flujo de propuestas): usa el mismo motor de selección, cruce con NetSuite y PaymentModal de este componente */}
      {FLUJO_PROPUESTAS && (
        <EjecucionPagos
          requests={requests}
          rate={lastRate.rate}
          rateDate={lastRate.date}
          selectedId={selectedId}
          onSelect={handleSelect}
          selectedIds={selectedIds}
          setSelectedIds={setSelectedIds}
          busy={isBulkOperating}
          nsLoading={nsLoading}
          claimedPaymentIds={claimedPaymentIds}
          onMarkPaid={handleMarkPaidGate}
          onBulkMarkPaid={handleBulkMarkPaidGate}
          onUpdateRequest={onUpdateRequest}
          onUpdateFinanceFields={onUpdateFinanceFields}
          onReloadRequests={onReloadRequests}
        />
      )}

      {/* NS Block Message Banner */}
      {nsBlockMessage && (
        <div
          className="rounded-xl border border-red-600/50 p-4 flex items-start gap-3 animate-fadeIn"
          style={{ backgroundColor: "var(--surface-error)" }}
        >
          <XCircle size={20} className="text-red-400 flex-shrink-0 mt-0.5" />
          <div className="flex-1">
            <p className="text-red-300 text-sm font-medium">{nsBlockMessage}</p>
            {nsBulkBlocked.length > 0 && (
              <p className="text-red-400/70 text-xs mt-1">
                Solicitudes bloqueadas: {nsBulkBlocked.join(", ")}
              </p>
            )}
          </div>
          <button
            onClick={() => { setNsBlockMessage(null); setNsBulkBlocked([]); }}
            className="btn-close" aria-label="Cerrar"
          >
            <X size={18} />
          </button>
        </div>
      )}

      {/* Individual Modals */}
      {rejectTarget && (
        <RejectModal
          requestId={rejectTarget}
          onConfirm={handleReject}
          onCancel={() => setRejectTarget(null)}
        />
      )}
      {clarifyTarget && (
        <ClarifyModal
          requestId={clarifyTarget}
          onConfirm={handleClarifyConfirm}
          onCancel={() => setClarifyTarget(null)}
        />
      )}
      {payTarget && selected && (
        <PaymentModal
          request={selected}
          lastExchangeRate={lastExchangeRate}
          nsPaidBills={nsPaidBills ?? undefined}
          nsPoStatus={nsPoStatus ?? undefined}
          nsProjectClient={nsProjectClient ?? undefined}
          nsInvoices={nsInvoices}
          onConfirm={handleMarkPaid}
          onCancel={() => { setPayTarget(null); setNsPaidBills(null); setNsPoStatus(null); setNsProjectClient(null); setNsInvoices(undefined); }}
        />
      )}
      {estimatedDateTarget && selected && (
        <EstimatedDateModal
          requestId={estimatedDateTarget}
          currentDate={selected.estimatedPaymentDate}
          onConfirm={handleSaveEstimatedDate}
          onCancel={() => setEstimatedDateTarget(null)}
        />
      )}

      {/* Bulk Action Modals */}
      {bulkClarifyTarget && (
        <ClarifyModal
          requestId={`${bulkClarifyTarget.length} solicitudes`}
          onConfirm={handleBulkClarificationConfirm}
          onCancel={() => setBulkClarifyTarget(null)}
        />
      )}
      {bulkRejectTarget && (
        <RejectModal
          requestId={`de ${bulkRejectTarget.length} solicitudes`}
          onConfirm={handleBulkRejectConfirm}
          onCancel={() => setBulkRejectTarget(null)}
        />
      )}
      {bulkEstimatedDateTarget && (
        <EstimatedDateModal
          requestId={`${bulkEstimatedDateTarget.length} solicitudes`}
          onConfirm={handleBulkSaveEstimatedDate}
          onCancel={() => setBulkEstimatedDateTarget(null)}
        />
      )}
      {isBulkPaying && (
        <PaymentModal
          requests={selectedRequests}
          lastExchangeRate={lastExchangeRate}
          nsPaidBillsMap={nsPaidBillsMap ?? undefined}
          nsClientMap={nsClientMap ?? undefined}
          nsInvoicesMap={nsInvoicesMap ?? undefined}
          nsOcStatusMap={nsOcStatusMap ?? undefined}
          onConfirm={() => { }}
          onConfirmBulk={handleBulkMarkPaidConfirm}
          onCancel={() => { setIsBulkPaying(false); setNsPaidBillsMap(null); setNsClientMap(null); setNsInvoicesMap(null); setNsOcStatusMap(null); }}
        />
      )}
    </div>
  );
};

/* Reusable field display */
const Field: React.FC<{
  label: string;
  value: string;
  highlight?: boolean;
}> = ({ label, value, highlight }) => (
  <div className="flex flex-col gap-0.5">
    <span className="text-white/60 text-xs">{label}</span>
    <span
      className={`text-sm font-medium ${highlight ? "text-jade" : "text-white/90"
        }`}
      style={{ fontFamily: "Alexandria, sans-serif" }}
    >
      {value}
    </span>
  </div>
);

/* Clarify modal */
const ClarifyModal: React.FC<{
  requestId: string;
  onConfirm: (id: string, comment: string) => void;
  onCancel: () => void;
}> = ({ requestId, onConfirm, onCancel }) => {
  const [comment, setComment] = React.useState("");
  const [error, setError] = React.useState("");

  const handleConfirm = () => {
    if (!comment.trim()) {
      setError("Describe qué necesitas que se aclare.");
      return;
    }
    onConfirm(requestId, comment.trim());
  };

  return (
    <ModalShell
      labelledBy="fin-clarify-title"
      onClose={onCancel}
      className="fixed inset-0 flex items-center justify-center z-50"
      style={{ backgroundColor: "var(--scrim)" }}
    >
      <div
        className="rounded-xl p-6 border border-yellow-700 shadow-2xl max-w-md w-full mx-4"
        style={{ backgroundColor: "var(--surface-modal)" }}
      >
        <h3
          id="fin-clarify-title"
          className="text-white text-lg font-bold mb-2"
          style={{ fontFamily: "Alexandria, sans-serif" }}
        >
          Solicitar Aclaración — {requestId}
        </h3>
        <p className="text-white/60 text-sm mb-4">
          Describe qué información necesitas que se corrija o se aclare.
        </p>
        <textarea
          value={comment}
          onChange={(e) => {
            setComment(e.target.value);
            setError("");
          }}
          placeholder="Ej: Falta factura anexa, verificar monto..."
          rows={4}
          className="w-full px-3 py-2 rounded-lg text-white text-sm outline-none border border-white/20 focus:border-yellow-500 resize-none"
          style={{
            backgroundColor: "var(--enl-acero)",
            fontFamily: "Alexandria, sans-serif",
          }}
        />
        {error && <p className="text-yellow-400 text-xs mt-1">{error}</p>}
        <div className="flex gap-3 mt-4 justify-end">
          <button
            onClick={onCancel}
            className="px-4 py-2 rounded-lg text-white/80 text-sm font-medium border border-white/20 hover:border-white/40 transition-colors"
          >
            Cancelar
          </button>
          <button
            onClick={handleConfirm}
            className="px-4 py-2 rounded-lg text-white text-sm font-semibold bg-yellow-600 hover:bg-yellow-700 transition-colors"
          >
            Enviar Aclaración
          </button>
        </div>
      </div>
    </ModalShell>
  );
};

/* Estimated Date modal */
const EstimatedDateModal: React.FC<{
  requestId: string;
  currentDate?: string;
  onConfirm: (id: string, date: string) => void;
  onCancel: () => void;
}> = ({ requestId, currentDate = "", onConfirm, onCancel }) => {
  const [date, setDate] = React.useState(currentDate);
  const [error, setError] = React.useState("");

  const handleConfirm = () => {
    if (!date) {
      setError("Por favor selecciona una fecha.");
      return;
    }
    onConfirm(requestId, date);
  };

  return (
    <ModalShell
      labelledBy="fin-date-title"
      onClose={onCancel}
      className="fixed inset-0 flex items-center justify-center z-50"
      style={{ backgroundColor: "var(--scrim)" }}
    >
      <div
        className="rounded-xl p-6 border border-blue-700 shadow-2xl max-w-md w-full mx-4"
        style={{ backgroundColor: "var(--surface-modal)" }}
      >
        <h3
          id="fin-date-title"
          className="text-white text-lg font-bold mb-2"
          style={{ fontFamily: "Alexandria, sans-serif" }}
        >
          Programar Pago — {requestId}
        </h3>
        <p className="text-white/60 text-sm mb-4">
          Selecciona la fecha en la que se realizará el pago. El solicitante
          recibirá la fecha programada por correo.
        </p>
        <input
          type="date"
          value={date}
          onChange={(e) => {
            setDate(e.target.value);
            setError("");
          }}
          className="w-full px-3 py-2 rounded-lg text-white text-sm outline-none border border-white/20 focus:border-blue-500"
          style={{
            backgroundColor: "var(--enl-acero)",
            fontFamily: "Alexandria, sans-serif",
          }}
        />
        {error && <p className="text-red-400 text-xs mt-1">{error}</p>}
        <div className="flex gap-3 mt-6 justify-end">
          <button
            onClick={onCancel}
            className="px-4 py-2 rounded-lg text-white/80 text-sm font-medium border border-white/20 hover:border-white/40 transition-colors"
          >
            Cancelar
          </button>
          <button
            onClick={handleConfirm}
            className="px-5 py-2 rounded-lg text-white text-sm font-semibold bg-blue-600 hover:bg-blue-700 transition-colors"
          >
            Programar Pago
          </button>
        </div>
      </div>
    </ModalShell>
  );
};

export default FinanceManagement;