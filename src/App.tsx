import { useState, useEffect } from "react";
import { GoogleOAuthProvider } from "@react-oauth/google";
import { AuthProvider, useAuth } from "./context/AuthContext";
import { LoginScreen } from "./components/LoginScreen";
import { Sidebar, canAccessView } from "./components/Sidebar";
import { NoAccess } from "./components/NoAccess";
import { RoleGate } from "./components/RoleGate";
import TopBar from "./components/TopBar";
import Feed from "./components/Feed";
import Dashboard from "./components/Dashboard";
import type { DashboardDataState } from "./components/Dashboard";
import NewRequest from "./components/NewRequest";
import ApprovalManagement from "./components/ApprovalManagement";
import RequestExplorer from "./components/RequestExplorer";
import ExchangeChart from "./components/ExchangeChart";
import FinanceManagement from "./components/FinanceManagement";
import DecisionPagos from "./components/DecisionPagos";
import CuentasPorPagar from "./components/CuentasPorPagar";
import PlaneacionPagos from "./components/PlaneacionPagos";
import { FLUJO_PROPUESTAS } from "./config/flujo";
import { ROLES_PLANEACION } from "./components/planeacion/logic";
import Help from "./components/Help";
import type { Request, ExchangeRate } from "./data/mockData";
import {
  fetchRequests,
  createRequest,
  updateRequestStatus,
  updateRequestStatusBulk,
  updateFinanceFields,
  updateFinanceFieldsBulk,
  updateFinanceFieldsBulkPerRequest,
  fetchExchangeRates,
} from "./services/sheets";

// Views deep-linkable via ?view=... (e.g. from an email CTA) — anything else
// falls back to the default landing view. RoleGate still hides content the
// user's role can't see, so an inapplicable deep link just renders nothing.
const VALID_VIEWS = new Set([
  "inicio", "dashboard", "nueva-solicitud", "mis-solicitudes", "aprobaciones",
  "finanzas", "explorador", "decision-pagos", "cuentas-por-pagar", "planeacion", "tipo-de-cambio", "configuracion", "ayuda",
]);
const getInitialView = () => {
  const requested = new URLSearchParams(window.location.search).get("view");
  return requested && VALID_VIEWS.has(requested) ? requested : "nueva-solicitud";
};

function AppContent() {
  const { isAuthenticated, user } = useAuth();
  const [currentView, setCurrentView] = useState(getInitialView);
  const [requests, setRequests] = useState<Request[]>([]);
  // Placeholder solo para que los consumidores tengan un número mientras llega el
  // real; el Panel general usa `exchangeRateReady` para no mostrarlo como dato.
  const [lastExchangeRate, setLastExchangeRate] = useState<ExchangeRate>({
    date: "2023-10-30",
    rate: 17.72,
  });
  const [previousExchangeRate, setPreviousExchangeRate] = useState<number | null>(null);
  const [exchangeRateReady, setExchangeRateReady] = useState(false);
  const [requestsState, setRequestsState] = useState<DashboardDataState>("loading");

  const loadRequests = () => {
    setRequestsState("loading");
    fetchRequests()
      .then((data) => {
        setRequests(data);
        setRequestsState("ready");
      })
      .catch((err) => {
        console.error(err);
        setRequestsState("error");
      });
  };

  useEffect(() => {
    loadRequests();

    fetchExchangeRates()
      .then((rates) => {
        if (rates && rates.length > 0) {
          const last = rates[rates.length - 1];
          setLastExchangeRate(last);
          // El endpoint repite cierres (el 16/10 viene 3 veces): "anterior" es el último de OTRO día.
          const prev = [...rates].reverse().find((r) => r.date !== last.date);
          setPreviousExchangeRate(prev ? prev.rate : null);
          setExchangeRateReady(true);
        }
      })
      .catch(console.error);
  }, []);

  const handleAddRequest = async (data: any) => {
    const created = await createRequest(data);
    setRequests((prev) => [created, ...prev]);
    return created;
  };

  const handleUpdateRequest = async (
    id: string,
    status: string,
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
  ) => {
    await updateRequestStatus(id, status, user?.email || "unknown@enlight.mx", extra);
    setRequests((prev) =>
      prev.map((r) =>
        r.id === id ? { ...r, status, ...extra } : r
      )
    );
  };

  const handleUpdateFinanceFields = async (
    id: string,
    fields: Partial<Request>
  ) => {
    await updateFinanceFields(id, fields);
    setRequests((prev) =>
      prev.map((r) => (r.id === id ? { ...r, ...fields } : r))
    );
  };

  // El evento deja rastro en la hoja Historial de quién capturó el comprobante.
  const handleSaveProof =
    user && ["analista_contable", "superadmin"].includes(user.role)
      ? async (id: string, paymentProof: string) => {
          await updateFinanceFields(id, { paymentProof, event: "COMPROBANTE_AGREGADO", changedBy: user.email });
          setRequests((prev) => prev.map((r) => (r.id === id ? { ...r, paymentProof } : r)));
        }
      : undefined;

  // Bulk variants: one n8n webhook call for the whole batch instead of one
  // per request, so a single digest email goes out per recipient instead of
  // one email per request (see CLAUDE.md § bulk-action email digest).
  const handleUpdateRequestBulk = async (
    ids: string[],
    status: string,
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
  ) => {
    await updateRequestStatusBulk(ids, status, user?.email || "unknown@enlight.mx", extra);
    setRequests((prev) =>
      prev.map((r) => (ids.includes(r.id) ? { ...r, status, ...extra } : r))
    );
  };

  const handleUpdateFinanceFieldsBulk = async (
    ids: string[],
    fields: Partial<Request>
  ) => {
    await updateFinanceFieldsBulk(ids, fields);
    setRequests((prev) =>
      prev.map((r) => (ids.includes(r.id) ? { ...r, ...fields } : r))
    );
  };

  const handleUpdateFinanceFieldsBulkPerRequest = async (
    items: { id: string; fields: Partial<Request> }[]
  ) => {
    await updateFinanceFieldsBulkPerRequest(items);
    const fieldsById = new Map(items.map((item) => [item.id, item.fields]));
    setRequests((prev) =>
      prev.map((r) =>
        fieldsById.has(r.id) ? { ...r, ...fieldsById.get(r.id) } : r
      )
    );
  };

  if (!isAuthenticated) return <LoginScreen />;

  return (
    <div style={{ display: "flex", height: "100vh", background: "var(--enl-marino)" }}>
      <Sidebar currentView={currentView} setCurrentView={setCurrentView} />
      <div style={{ flex: 1, display: "flex", flexDirection: "column", overflow: "hidden" }}>
        <TopBar onNavigate={setCurrentView} />
        <main style={{ flex: 1, overflow: "auto", padding: "2rem" }}>
        {/* Los gates replican la matriz de visibilidad del Sidebar (2026-07-15).
            "inicio" queda intencionalmente sin RoleGate: todos los roles la leen (2026-08-20). */}
        {!canAccessView(currentView, user?.role) && (
          <NoAccess onGoHome={() => setCurrentView("mis-solicitudes")} />
        )}

        {currentView === "inicio" && <Feed />}

        <RoleGate
          allowedRoles={[
            "mac",
            "operaciones",
            "ingenieria",
            "servicios",
            "pmo",
            "admin",
            "superadmin",
          ]}
        >
          {currentView === "dashboard" && (
            <Dashboard
              requests={requests}
              lastExchangeRate={lastExchangeRate}
              previousExchangeRate={previousExchangeRate}
              exchangeRateReady={exchangeRateReady}
              dataState={requestsState}
              onRetry={loadRequests}
              onNavigate={setCurrentView}
            />
          )}
        </RoleGate>

        {currentView === "nueva-solicitud" && (
          <NewRequest
            onAddRequest={handleAddRequest}
            onNavigate={setCurrentView}
            existingRequests={requests}
          />
        )}

        {currentView === "mis-solicitudes" && (
          <RequestExplorer
            mode="mine"
            requests={requests.filter((r) =>
              r.submittedByEmail
                ? r.submittedByEmail === user?.email
                : r.submittedBy === user?.name
            )}
            onUpdateRequest={handleUpdateRequest}
            onCreateRequest={() => setCurrentView("nueva-solicitud")}
            onSaveProof={handleSaveProof}
          />
        )}

        <RoleGate
          allowedRoles={[
            "mac",
            "operaciones",
            "ingenieria",
            "servicios",
            "superadmin",
          ]}
        >
          {currentView === "aprobaciones" && (
            <ApprovalManagement
              requests={requests}
              onUpdateRequest={handleUpdateRequest}
              onUpdateRequestBulk={handleUpdateRequestBulk}
            />
          )}
        </RoleGate>

        <RoleGate allowedRoles={["analista_contable", "superadmin"]}>
          {currentView === "finanzas" && (
            <FinanceManagement
              requests={requests}
              lastExchangeRate={lastExchangeRate}
              onUpdateRequest={handleUpdateRequest}
              onUpdateFinanceFields={handleUpdateFinanceFields}
              onUpdateRequestBulk={handleUpdateRequestBulk}
              onUpdateFinanceFieldsBulk={handleUpdateFinanceFieldsBulk}
              onUpdateFinanceFieldsBulkPerRequest={handleUpdateFinanceFieldsBulkPerRequest}
              onReloadRequests={loadRequests}
            />
          )}
        </RoleGate>

        {/* Misma lista de roles que en Sidebar.navItems (fuente única de la matriz) */}
        <RoleGate allowedRoles={FLUJO_PROPUESTAS ? ROLES_PLANEACION : ["superadmin"]}>
          {currentView === "planeacion" && <PlaneacionPagos requests={requests} onReloadRequests={loadRequests} />}
        </RoleGate>

        <RoleGate allowedRoles={["admin", "superadmin", "analista_contable"]}>
          {currentView === "explorador" && (
            <RequestExplorer
              requests={requests}
              onUpdateRequest={handleUpdateRequest}
              exchangeRate={exchangeRateReady ? lastExchangeRate.rate : undefined}
              onSaveProof={handleSaveProof}
            />
          )}
          {currentView === "decision-pagos" && (
            <DecisionPagos
              onUpdateRequest={handleUpdateRequest}
              onUpdateRequestBulk={handleUpdateRequestBulk}
            />
          )}
        </RoleGate>

        <RoleGate allowedRoles={["admin", "superadmin", "analista_contable"]}>
          {currentView === "cuentas-por-pagar" && (
            <CuentasPorPagar
              requests={requests}
              tcHoy={exchangeRateReady ? lastExchangeRate.rate : null}
              tcFecha={exchangeRateReady ? lastExchangeRate.date : undefined}
            />
          )}
        </RoleGate>

        {currentView === "tipo-de-cambio" && <ExchangeChart />}

        {currentView === "configuracion" && (
          <div
            style={{ color: "#fff", fontFamily: "Alexandria, sans-serif" }}
          >
            <h2 style={{ fontSize: 20, marginBottom: 16 }}>Configuración</h2>
            <p style={{ color: "var(--wa-60)" }}>
              Sección de configuración — próximamente.
            </p>
          </div>
        )}

        {currentView === "ayuda" && <Help />}
        </main>
      </div>
    </div>
  );
}

export default function App() {
  return (
    <GoogleOAuthProvider clientId={import.meta.env.VITE_GOOGLE_CLIENT_ID!}>
      <AuthProvider>
        <AppContent />
      </AuthProvider>
    </GoogleOAuthProvider>
  );
}
