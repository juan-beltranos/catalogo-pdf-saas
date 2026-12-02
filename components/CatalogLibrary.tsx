import React, { useState } from "react";
import type { CatalogSummary } from "../types";
interface Props {
  catalogs: CatalogSummary[]; activeCatalogId: string | null; subscriptionActive: boolean;
  onOpen: (id: string) => void; onPreview: (id: string) => Promise<void>;
  onCreate: (name: string) => Promise<boolean>; onDuplicate: (catalog: CatalogSummary) => Promise<boolean>;
  onArchive: (catalog: CatalogSummary) => Promise<boolean>; onRename: (catalog: CatalogSummary, name: string) => Promise<boolean>;
  onDelete: (catalog: CatalogSummary) => Promise<boolean>;
}
export function CatalogLibrary({ catalogs, activeCatalogId, subscriptionActive, onOpen, onPreview, onCreate, onDuplicate, onArchive, onRename, onDelete }: Props) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const run = async (action: () => Promise<unknown>) => { setBusy(true); try { await action(); } finally { setBusy(false); } };
  const button = "rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-semibold disabled:opacity-40";
  return <section className="space-y-5" aria-label="Mis catálogos">
    <p className="text-sm text-slate-500">Cada catálogo tiene sus propios productos, públicos, precios y datos de tienda.</p>
    <form className="flex flex-wrap gap-2" onSubmit={event => { event.preventDefault(); if (name.trim()) void run(async () => { if (await onCreate(name)) setName(""); }); }}>
      <input aria-label="Nombre del nuevo catálogo" maxLength={120} required value={name} onChange={e => setName(e.target.value)} className="rounded-xl border px-3 py-2" placeholder="Nombre del catálogo" />
      <button disabled={busy || !subscriptionActive || !name.trim()} className={button}>Crear catálogo</button>
    </form>
    <div className="grid gap-3 md:grid-cols-2">{catalogs.map(catalog => <article key={catalog.id} className={"rounded-xl border p-4 " + (activeCatalogId === catalog.id ? "border-blue-500 bg-blue-50" : "border-slate-200")}>
      <h3 className="font-bold">{catalog.name}</h3><p className="my-2 text-xs text-slate-500">{catalog.status === "archived" ? "Archivado" : "Activo"}{catalog.readOnly ? " · Solo lectura" : ""}</p>
      <div className="flex flex-wrap gap-2">
        <button className={button} disabled={busy} onClick={() => onOpen(catalog.id)}>Administrar</button>
        <button className={button} disabled={busy} onClick={() => void run(() => onPreview(catalog.id))}>Ver PDF</button>
        <button className={button} disabled={busy || catalog.readOnly} onClick={() => { const next = window.prompt("Nombre del catálogo", catalog.name); if (next?.trim()) void run(() => onRename(catalog, next)); }}>Renombrar</button>
        <button className={button} disabled={busy || !subscriptionActive} onClick={() => void run(() => onDuplicate(catalog))}>Duplicar</button>
        {!catalog.isPrimary && <><button className={button} disabled={busy || catalog.readOnly} onClick={() => void run(() => onArchive(catalog))}>{catalog.status === "archived" ? "Reactivar" : "Archivar"}</button>
        <button className={button} disabled={busy || catalog.readOnly} onClick={() => { if (window.confirm('¿Eliminar el catálogo y sus productos? Esta acción no se puede deshacer.')) void run(() => onDelete(catalog)); }}>Eliminar</button></>}
      </div>
    </article>)}</div>
  </section>;
}
