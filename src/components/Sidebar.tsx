// ============================================================
// src/components/Sidebar.tsx — REEMPLAZO COMPLETO
// Drop-in para tu Sidebar actual. Mantiene la firma:
//   props: { currentView: string, setCurrentView: (v: string) => void }
// y usa tu hook `useAuth` igual que antes.
//
// Mejoras vs la versión anterior:
//   - Logo Enlight oficial (no Cloudinary)
//   - Agrupación por secciones (Principal / Gestión / Datos)
//   - Avatar con iniciales en gradient jade→acero (no <img> de Google)
//   - Cerrar sesión más sobrio (no rojo agresivo)
//   - Indicador activo con borde jade a la izquierda
// ============================================================

import React, { useState } from "react";
import { useAuth } from "../context/AuthContext";
import type { Role } from "../types/auth";
import { FLUJO_PROPUESTAS } from "../config/flujo";
import { ROLES_PLANEACION } from "./planeacion/logic";
import {
  LayoutDashboard,
  FilePlus2,
  ListTodo,
  ShieldCheck,
  CreditCard,
  Search,
  TrendingUp,
  Settings,
  LogOut,
  ClipboardCheck,
  ReceiptText,
  Home,
  ChevronLeft,
  ChevronRight,
  HelpCircle,
  CalendarRange,
} from "lucide-react";

const COLLAPSED_KEY = "sidebar-collapsed";

interface NavItem {
  id: string;
  label: string;
  roles: Role[] | "all";
  icon: React.ReactNode;
  group: "principal" | "gestion" | "datos";
  badge?: number;
}

// Matriz de visibilidad por rol (confirmada 2026-07-15, "Inicio" agregado 2026-08-20):
//   Panel general → dirección + admin/superadmin · Aprobaciones → dirección + superadmin
//   Finanzas → analista + superadmin · Decisión/Explorador → admin + analista + superadmin
//   Inicio, Nueva/Mis solicitudes, Tipo de cambio, Configuración y Ayuda → todos
const navItems: NavItem[] = [
  { id: "inicio", label: "Inicio", roles: "all", icon: <Home size={17} />, group: "principal" },
  { id: "dashboard", label: "Panel general", roles: ["mac", "operaciones", "ingenieria", "servicios", "pmo", "admin", "superadmin"], icon: <LayoutDashboard size={17} />, group: "principal" },
  { id: "nueva-solicitud", label: "Nueva solicitud", roles: "all", icon: <FilePlus2 size={17} />, group: "principal" },
  { id: "mis-solicitudes", label: "Mis solicitudes", roles: "all", icon: <ListTodo size={17} />, group: "principal" },
  // Con el flujo de propuestas ya no hay autorización individual de MAC: la pantalla se retira
  { id: "aprobaciones", label: "Aprobaciones", roles: FLUJO_PROPUESTAS ? [] : ["mac", "operaciones", "ingenieria", "servicios", "superadmin"], icon: <ShieldCheck size={17} />, group: "gestion" },
  // TEMPORAL (Fase 1 del flujo de propuestas): solo superadmin hasta que existan las aprobaciones de Nivel 1 y 2;
  // si Finanzas la usara antes, enviaría propuestas que nadie puede aprobar. Al cerrar la Fase 2 → ["analista_contable", "superadmin"].
  { id: "planeacion", label: "Planeación de pagos", roles: FLUJO_PROPUESTAS ? ROLES_PLANEACION : ["superadmin"], icon: <CalendarRange size={17} />, group: "gestion" },
  { id: "finanzas", label: "Finanzas", roles: ["analista_contable", "superadmin"], icon: <CreditCard size={17} />, group: "gestion" },
  { id: "decision-pagos", label: "Decisión de Pagos", roles: ["admin", "superadmin", "analista_contable"], icon: <ClipboardCheck size={17} />, group: "gestion" },
  { id: "cuentas-por-pagar", label: "Cuentas por pagar", roles: ["admin", "superadmin", "analista_contable"], icon: <ReceiptText size={17} />, group: "gestion" },
  { id: "explorador", label: "Explorador", roles: ["admin", "superadmin", "analista_contable"], icon: <Search size={17} />, group: "gestion" },
  { id: "tipo-de-cambio", label: "Tipo de cambio", roles: "all", icon: <TrendingUp size={17} />, group: "datos" },
  { id: "configuracion", label: "Configuración", roles: "all", icon: <Settings size={17} />, group: "datos" },
  { id: "ayuda", label: "Ayuda", roles: "all", icon: <HelpCircle size={17} />, group: "datos" },
];

// Fuente única de la matriz de visibilidad: App.tsx la usa para no renderizar
// una pantalla vacía cuando el rol no tiene acceso a la vista pedida.
export const canAccessView = (viewId: string, role: Role | undefined): boolean => {
  const item = navItems.find((n) => n.id === viewId);
  if (!item) return false;
  return item.roles === "all" || (!!role && item.roles.includes(role));
};

interface Props {
  currentView: string;
  setCurrentView: (v: string) => void;
}

export const Sidebar: React.FC<Props> = ({ currentView, setCurrentView }) => {
  const { user, logout } = useAuth();
  const [collapsed, setCollapsed] = useState<boolean>(() => {
    try { return localStorage.getItem(COLLAPSED_KEY) === "1"; } catch { return false; }
  });

  const toggleCollapsed = () => {
    setCollapsed((prev) => {
      const next = !prev;
      try { localStorage.setItem(COLLAPSED_KEY, next ? "1" : "0"); } catch { /* ignore */ }
      return next;
    });
  };

  const visible = navItems.filter(
    (item) => item.roles === "all" || (user && item.roles.includes(user.role))
  );

  const principales = visible.filter((n) => n.group === "principal");
  const gestion = visible.filter((n) => n.group === "gestion");
  const datos = visible.filter((n) => n.group === "datos");

  const renderItems = (items: NavItem[]) =>
    items.map((item) => {
      const active = currentView === item.id;
      return (
        <button
          key={item.id}
          onClick={() => setCurrentView(item.id)}
          title={collapsed ? item.label : undefined}
          style={{
            position: "relative",
            display: "flex",
            alignItems: "center",
            justifyContent: collapsed ? "center" : "flex-start",
            gap: 12,
            width: "100%",
            padding: collapsed ? "10px 0" : "10px 12px",
            marginBottom: 2,
            border: "none",
            borderRadius: 8,
            background: active ? "rgba(0,170,133,0.12)" : "transparent",
            color: active ? "#fff" : "rgba(255,255,255,0.74)",
            cursor: "pointer",
            fontSize: 13,
            fontFamily: "Alexandria, sans-serif",
            fontWeight: active ? 600 : 400,
            textAlign: "left",
            transition: "background 0.15s",
          }}
          onMouseEnter={(e) => { if (!active) e.currentTarget.style.background = "rgba(255,255,255,0.06)"; }}
          onMouseLeave={(e) => { if (!active) e.currentTarget.style.background = "transparent"; }}
        >
          {active && (
            <span style={{
              position: "absolute", left: -10, top: 8, bottom: 8, width: 3,
              background: "var(--enl-jade)", borderRadius: "0 2px 2px 0",
            }} />
          )}
          <span style={{ display: "inline-flex", width: 18, height: 18, alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
            {item.icon}
          </span>
          {!collapsed && (
            <>
              <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{item.label}</span>
              {item.badge !== undefined && (
                <span style={{
                  marginLeft: "auto",
                  background: "rgba(0,170,133,0.18)", color: "var(--enl-jade)",
                  fontSize: 11, fontWeight: 700, padding: "2px 7px",
                  borderRadius: 999, letterSpacing: 0.2,
                }}>{item.badge}</span>
              )}
            </>
          )}
        </button>
      );
    });

  const groupLabel = (text: string) =>
    !collapsed && (
      <div style={{
        fontFamily: "Albert Sans, sans-serif",
        fontSize: 11,
        fontWeight: 500,
        letterSpacing: "0.16em",
        textTransform: "uppercase",
        color: "var(--wa-40)",
        padding: "14px 12px 6px",
      }}>{text}</div>
    );

  return (
    <aside style={{
      width: collapsed ? 68 : 256, minWidth: collapsed ? 68 : 256,
      background: "var(--enl-acero)",
      display: "flex", flexDirection: "column",
      fontFamily: "Alexandria, sans-serif",
      borderRight: "1px solid var(--wa-08)",
      transition: "width 0.15s, min-width 0.15s",
      position: "relative",
    }}>
      {/* Collapse toggle */}
      <button
        onClick={toggleCollapsed}
        title={collapsed ? "Expandir menú" : "Colapsar menú"}
        style={{
          position: "absolute", top: 20, right: -12, zIndex: 10,
          width: 24, height: 24, borderRadius: "50%",
          background: "var(--enl-acero)", border: "1px solid var(--wa-14)",
          color: "var(--wa-70)", cursor: "pointer",
          display: "flex", alignItems: "center", justifyContent: "center",
        }}
        onMouseEnter={(e) => { e.currentTarget.style.color = "#fff"; e.currentTarget.style.borderColor = "#00AA85"; }}
        onMouseLeave={(e) => { e.currentTarget.style.color = "rgba(255,255,255,0.7)"; e.currentTarget.style.borderColor = "rgba(255,255,255,0.14)"; }}
      >
        {collapsed ? <ChevronRight size={13} /> : <ChevronLeft size={13} />}
      </button>

      {/* Brand */}
      <div style={{
        padding: collapsed ? "24px 8px 20px" : "24px 20px 20px",
        borderBottom: "1px solid var(--wa-08)",
        display: "flex", flexDirection: "column", alignItems: "center", textAlign: "center",
        overflow: "hidden",
      }}>
        <img
          src="/enlight/logo-white.svg"
          alt="Enlight"
          style={{ height: collapsed ? 20 : 28, maxWidth: "100%", objectFit: "contain", display: "block" }}
        />
        {!collapsed && (
          <>
            <div style={{ marginTop: 18, color: "#fff", fontSize: 14, fontWeight: 600, letterSpacing: "-0.005em" }}>
              Portal de Pagos
            </div>
            <div style={{
              marginTop: 2, fontFamily: "Albert Sans, sans-serif", fontSize: 11,
              color: "var(--wa-70)", letterSpacing: "0.04em", textTransform: "uppercase",
            }}>
              Clean Energy Microgrids
            </div>
          </>
        )}
      </div>

      {/* Nav */}
      <nav style={{ flex: 1, padding: collapsed ? "12px 8px" : "12px 10px", overflowY: "auto" }}>
        {principales.length > 0 && groupLabel("Principal")}
        {renderItems(principales)}
        {gestion.length > 0 && groupLabel("Gestión")}
        {renderItems(gestion)}
        {datos.length > 0 && groupLabel("Datos")}
        {renderItems(datos)}
      </nav>

      {/* User */}
      {user && (
        <div style={{ padding: collapsed ? "14px 8px 18px" : "14px 16px 18px", borderTop: "1px solid var(--wa-08)" }}>
          <div style={{ display: "flex", gap: 10, alignItems: "center", justifyContent: collapsed ? "center" : "flex-start", marginBottom: collapsed ? 8 : 12 }}>
            <div
              title={collapsed ? `${user.name} · ${user.role}` : undefined}
              style={{
                width: 36, height: 36, borderRadius: "50%",
                background: "linear-gradient(90deg, #00AA85 0%, #293C47 100%)",
                color: "white", display: "flex", alignItems: "center", justifyContent: "center",
                fontWeight: 700, fontSize: 13, flexShrink: 0,
              }}>
              <img
                src={user.picture}
                alt={user.name}
                style={{ width: 36, height: 36, borderRadius: "50%" }}
                referrerPolicy="no-referrer"
              />
            </div>
            {!collapsed && (
              <div style={{ overflow: "hidden" }}>
                <p style={{ color: "#fff", fontSize: 12.5, fontWeight: 600, margin: 0, lineHeight: 1.2, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {user.name}
                </p>
                <p style={{
                  color: "var(--enl-jade)", fontSize: 10.5, margin: "2px 0 0",
                  textTransform: "capitalize", fontFamily: "Albert Sans, sans-serif",
                  letterSpacing: "0.04em",
                }}>
                  {user.role}
                </p>
              </div>
            )}
          </div>
          <button
            onClick={logout}
            title={collapsed ? "Cerrar sesión" : undefined}
            style={{
              width: "100%",
              padding: 8,
              background: "transparent",
              color: "var(--wa-60)",
              border: "1px solid var(--wa-14)",
              borderRadius: 8,
              cursor: "pointer",
              fontSize: 12,
              fontFamily: "Alexandria, sans-serif",
              display: "flex", alignItems: "center", justifyContent: "center", gap: 8,
              transition: "all 0.15s",
            }}
            onMouseEnter={(e) => {
              e.currentTarget.style.borderColor = "rgba(255,255,255,0.3)";
              e.currentTarget.style.color = "#fff";
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.borderColor = "rgba(255,255,255,0.14)";
              e.currentTarget.style.color = "rgba(255,255,255,0.6)";
            }}
          >
            <LogOut size={13} />
            {!collapsed && "Cerrar sesión"}
          </button>
        </div>
      )}
    </aside>
  );
};
