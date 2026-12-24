import type { FinanceNote } from "../data/mockData";

/** Las observaciones llegan de la hoja como un JSON con el historial; las muy antiguas son texto suelto. */
export function leerNotas(raw: string | null | undefined): FinanceNote[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) return parsed.filter((n) => n && typeof n.text === "string" && n.text);
  } catch {
    // No es JSON: nota antigua en texto.
  }
  return [{ text: raw, timestamp: "", user: "Nota anterior" }];
}

export function fechaNota(iso: string): string {
  const d = new Date(iso);
  return iso && !isNaN(d.getTime())
    ? d.toLocaleString("es-MX", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })
    : "";
}
