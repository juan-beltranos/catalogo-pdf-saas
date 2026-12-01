import React, { useState } from "react";
import type { PriceAudience } from "../types";
import { audienceColumn } from "../helper/audiencePrices";
export function PriceAudienceManager({ audiences, onSave }: { audiences: PriceAudience[]; onSave: (audience: PriceAudience, remove?: boolean) => Promise<boolean> }) {
 const [name, setName] = useState("");
 const [editing, setEditing] = useState<string | null>(null);
 const [busy, setBusy] = useState(false);
 const [error, setError] = useState("");
 const save = async () => {
  if (busy) return;
  if (audienceColumn(name) === 'publico_' || audiences.some(a => a.id !== editing && audienceColumn(a.name) === audienceColumn(name))) { setError("Escribe un nombre válido y diferente a los existentes."); return; }
  setBusy(true); setError("");
  try { if (await onSave({ id: editing || crypto.randomUUID(), name: name.trim() })) { setName(""); setEditing(null); } else setError("No se pudo guardar. Revisa el mensaje de sincronización."); }
  catch { setError("No se pudo guardar el público. Intenta nuevamente."); } finally { setBusy(false); }
 };
 const remove = async (audience: PriceAudience) => {
  if (!window.confirm('¿Eliminar "' + audience.name + '" y sus precios de todos los productos? Sus enlaces dejarán de estar disponibles.')) return;
  setBusy(true); setError("");
  try { if (!await onSave(audience, true)) setError("No se pudo eliminar el público."); else if (editing === audience.id) { setEditing(null); setName(""); } }
  catch { setError("No se pudo eliminar. Intenta nuevamente."); } finally { setBusy(false); }
 };
 return <details className="rounded-2xl border border-blue-100 bg-blue-50/40 p-4">
  <summary className="cursor-pointer font-semibold text-blue-900">Públicos y precios personalizados ({audiences.length})</summary>
  <p className="my-3 text-xs text-slate-600">Crea tantos públicos como necesites. Define sus precios al editar cada producto o en Excel. Sin precio personalizado se usa el precio general.</p>
  <div className="space-y-2">{audiences.map(a => <div key={a.id} className="flex flex-wrap items-center gap-2 rounded-xl bg-white p-3 text-sm"><span className="w-full min-w-0 break-words sm:w-auto sm:flex-1">{a.name}<code className="block break-all text-[11px] text-slate-400">{audienceColumn(a.name)}</code></span><button type="button" disabled={busy} onClick={() => { setEditing(a.id); setName(a.name); }} className="rounded-lg border px-3 py-2">Renombrar</button><button type="button" disabled={busy} onClick={() => void remove(a)} className="rounded-lg border px-3 py-2 text-red-600">Eliminar</button></div>)}</div>
  <div className="mt-3 flex flex-wrap gap-2"><input aria-label="Nombre del público" value={name} disabled={busy} onChange={e => setName(e.target.value)} placeholder="Ej. Público revendedores" className="w-full min-w-0 rounded-xl border px-3 py-2 text-sm sm:w-auto sm:flex-1"/><button type="button" disabled={busy || !name.trim()} onClick={() => void save()} className="rounded-xl bg-blue-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{busy ? "Guardando…" : editing ? "Guardar nombre" : "Crear público"}</button>{editing && <button type="button" disabled={busy} onClick={() => { setEditing(null); setName(""); }} className="px-2 text-sm">Cancelar</button>}</div>
  {error && <p role="alert" className="mt-2 text-sm text-red-600">{error}</p>}
 </details>;
}
