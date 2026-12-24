import React, { useState } from "react";

interface Props {
  requestId: string;
  value?: string;
  onSave: (id: string, comprobante: string) => Promise<void>;
}

/**
 * Captura del comprobante en una solicitud ya pagada.
 * Hace falta porque el cruce diario marca pagos que NetSuite no trae con recibo (tarjeta, dólares),
 * y esas solicitudes ya no pasan por "Marcar Pagado", que era el único lugar para llenarlo.
 */
export const ComprobanteEditor: React.FC<Props> = ({ requestId, value, onSave }) => {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const inputId = `comprobante-${requestId}`;

  if (!open) {
    return (
      <div className="flex justify-end">
        <button
          type="button"
          onClick={() => { setText(value ?? ""); setError(""); setOpen(true); }}
          className="text-xs text-jade underline"
        >
          {value ? "Cambiar comprobante" : "Agregar comprobante"}
        </button>
      </div>
    );
  }

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = text.trim();
    if (!clean || saving) return;
    setSaving(true);
    setError("");
    try {
      await onSave(requestId, clean);
      setOpen(false);
    } catch {
      setError("No se pudo guardar. Intenta de nuevo.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={save} className="space-y-1.5 pt-1">
      <label htmlFor={inputId} className="block text-[11px] font-medium text-white/60">
        Comprobante de pago
      </label>
      <input
        id={inputId}
        type="text"
        autoFocus
        value={text}
        disabled={saving}
        onChange={(e) => setText(e.target.value)}
        placeholder="Link o referencia del comprobante"
        className="w-full px-3 py-1.5 rounded-lg text-white text-sm border border-white/20 bg-acero"
      />
      {error && <p role="alert" className="text-xs text-red-300">{error}</p>}
      <div className="flex justify-end gap-2">
        <button type="button" disabled={saving} onClick={() => setOpen(false)} className="px-3 py-1.5 text-xs text-white/80">
          Cancelar
        </button>
        <button
          type="submit"
          disabled={saving || !text.trim()}
          className="px-3 py-1.5 rounded-lg text-xs font-semibold text-white bg-jade disabled:opacity-50"
        >
          {saving ? "Guardando…" : "Guardar"}
        </button>
      </div>
    </form>
  );
};
