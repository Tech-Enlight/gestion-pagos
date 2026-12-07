import type { NSCeco } from "../services/sheets";

// Por qué por código y no por nombre: en NetSuite el proyecto de Selka se llama
// "SPP1" (sin el prefijo "Dpto_"), así que ninguna limpieza de texto produce
// "Selka". El código (PROJ-xxx) es estable aunque alguien renombre el proyecto.
// Si NetSuite lo renombra a "Dpto_Selka", esta entrada se puede borrar.
const CECO_NAME_OVERRIDES: Record<string, string> = {
  "PROJ-1041": "Selka",
};

// Nombre de departamento tal como se guarda en la solicitud y se muestra:
// "Dpto_Gestión_de_Talento" → "Gestión de Talento" (prefijo fuera, guiones
// bajos a espacios), salvo los CeCos con override por código.
export const cecoDisplayName = (ceco: Pick<NSCeco, "code" | "nombre">): string =>
  CECO_NAME_OVERRIDES[ceco.code] ?? ceco.nombre.replace(/^Dpto_/, "").replace(/_/g, " ");
