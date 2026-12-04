"use client";

import { useEffect, useState } from "react";
import { ChevronDown, ChevronLeft, ChevronRight, FileText, Globe, Loader2, MessageCircle, RefreshCw, Search, ShoppingBag } from "lucide-react";
import { supabase } from "../lib/supabase";
import { orderStatuses, type CatalogOrder, type OrderStatus } from "../lib/orders";
import type { CatalogSummary } from "../types";
import { formatCurrency } from "../constants";

const PAGE_SIZE = 20;
const inputClass = "h-11 w-full min-w-0 rounded-xl border border-slate-200 bg-white px-3 text-base sm:text-sm text-slate-700 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100";
const statusClass: Record<OrderStatus, string> = {
  pending: "bg-amber-50 text-amber-800", confirmed: "bg-blue-50 text-blue-700",
  preparing: "bg-violet-50 text-violet-700", completed: "bg-emerald-50 text-emerald-700", cancelled: "bg-slate-100 text-slate-500",
};
const dateLabel = (value: string) => new Intl.DateTimeFormat("es", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));

export function OrdersManager({ catalogs, activeCatalogId, businessId }: { catalogs: CatalogSummary[]; activeCatalogId: string | null; businessId: string }) {
  const [catalog, setCatalog] = useState(activeCatalogId || "all");
  const [source, setSource] = useState("all");
  const [status, setStatus] = useState("all");
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [showDates, setShowDates] = useState(false);
  const [page, setPage] = useState(1);
  const [orders, setOrders] = useState<CatalogOrder[]>([]);
  const [count, setCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [updating, setUpdating] = useState<string | null>(null);
  const [refresh, setRefresh] = useState(0);

  useEffect(() => { setCatalog(activeCatalogId || "all"); setPage(1); }, [activeCatalogId]);
  useEffect(() => {
    const timer = setTimeout(() => { setQuery(search.trim()); setPage(1); }, 300);
    return () => clearTimeout(timer);
  }, [search]);
  useEffect(() => {
    const controller = new AbortController();
    const load = async () => {
      if (!supabase || !businessId) return;
      setLoading(true); setError("");
      if (from && to && from > to) { setOrders([]); setCount(0); setError("La fecha inicial debe ser anterior a la fecha final."); setLoading(false); return; }
      let request = supabase.from("catalog_orders").select("id,reference,business_id,catalog_id,catalog_name,source,status,created_at,customer_name,customer_phone,customer_address,notes,audience_name,currency,show_prices,items,total", { count: "exact" }).eq("business_id", businessId);
      if (catalog === "deleted") request = request.is("catalog_id", null);
      else if (catalog !== "all") request = request.eq("catalog_id", catalog);
      if (source !== "all") request = request.eq("source", source);
      if (status !== "all") request = request.eq("status", status);
      if (from) request = request.gte("created_at", new Date(`${from}T00:00:00`).toISOString());
      if (to) { const end = new Date(`${to}T00:00:00`); end.setDate(end.getDate() + 1); request = request.lt("created_at", end.toISOString()); }
      const safe = query.replace(/[,%_().\\"']/g, " ").trim();
      if (safe) request = request.or(`customer_name.ilike.%${safe}%,customer_phone.ilike.%${safe}%,reference.ilike.%${safe}%,catalog_name.ilike.%${safe}%`);
      try {
        const result = await request.order("created_at", { ascending: false }).order("id", { ascending: false }).range((page - 1) * PAGE_SIZE, page * PAGE_SIZE - 1).abortSignal(controller.signal);
        if (controller.signal.aborted) return;
        if (result.error) throw result.error;
        setOrders((result.data || []) as CatalogOrder[]); setCount(result.count || 0);
        const lastPage = Math.max(1, Math.ceil((result.count || 0) / PAGE_SIZE));
        if (page > lastPage) setPage(lastPage);
      } catch {
        if (!controller.signal.aborted) { setOrders([]); setCount(0); setError("No pudimos cargar tus pedidos. Revisa tu conexión e intenta actualizar."); }
      } finally { if (!controller.signal.aborted) setLoading(false); }
    };
    void load();
    return () => controller.abort();
  }, [businessId, catalog, source, status, query, from, to, page, refresh]);

  const changeStatus = async (order: CatalogOrder, next: OrderStatus) => {
    if (!supabase || updating) return;
    setUpdating(order.id); setError("");
    try {
      const { error: updateError } = await supabase.from("catalog_orders").update({ status: next }).eq("id", order.id).eq("business_id", businessId).eq("status", order.status).select("id").single();
      if (updateError) throw updateError;
      setOrders(current => current.map(item => item.id === order.id ? { ...item, status: next } : item));
      setRefresh(value => value + 1);
    } catch { setError("No se pudo cambiar el estado. Actualiza el listado e intenta de nuevo."); }
    finally { setUpdating(null); }
  };
  const filtered = catalog !== "all" || source !== "all" || status !== "all" || !!search || !!from || !!to;
  const reset = () => { setCatalog("all"); setSource("all"); setStatus("all"); setSearch(""); setFrom(""); setTo(""); setShowDates(false); setPage(1); };
  const pages = Math.max(1, Math.ceil(count / PAGE_SIZE));

  return <section className="min-w-0 space-y-5">
    <header className="flex flex-wrap items-start justify-between gap-4">
      <div className="flex min-w-0 items-start gap-3"><span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-blue-600 text-white"><ShoppingBag className="h-5 w-5" /></span><div className="min-w-0"><h2 className="text-xl font-bold text-slate-900">Pedidos</h2><p className="mt-1 max-w-lg text-sm text-slate-500">Los pedidos de tus catálogos PDF y digitales, en un solo lugar.</p></div></div>
      <button type="button" onClick={() => setRefresh(value => value + 1)} disabled={loading} className="inline-flex h-11 items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-50"><RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />Actualizar</button>
    </header>
    <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-3">
        <label className="col-span-2 min-w-0 text-xs font-semibold text-slate-500 sm:col-span-1">Catálogo<select aria-label="Catálogo" value={catalog} onChange={e => { setCatalog(e.target.value); setPage(1); }} className={`mt-1.5 ${inputClass}`}><option value="all">Todos los catálogos</option>{catalogs.map(item => <option key={item.id} value={item.id}>{item.name}{item.status === "archived" ? " (Archivado)" : ""}</option>)}<option value="deleted">Catálogos eliminados</option></select></label>
        <label className="min-w-0 text-xs font-semibold text-slate-500">Origen<select aria-label="Origen" value={source} onChange={e => { setSource(e.target.value); setPage(1); }} className={`mt-1.5 ${inputClass}`}><option value="all">PDF y digital</option><option value="pdf">Catálogo PDF</option><option value="digital">Catálogo digital</option></select></label>
        <label className="min-w-0 text-xs font-semibold text-slate-500">Estado<select aria-label="Estado" value={status} onChange={e => { setStatus(e.target.value); setPage(1); }} className={`mt-1.5 ${inputClass}`}><option value="all">Todos los estados</option>{Object.entries(orderStatuses).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
        <label className="col-span-2 min-w-0 text-xs font-semibold text-slate-500 xl:col-span-1">Buscar<div className="relative mt-1.5"><Search className="absolute left-3 top-3.5 h-4 w-4 text-slate-400" /><input type="search" value={search} maxLength={120} onChange={e => setSearch(e.target.value)} placeholder="Cliente, teléfono o pedido" className={`${inputClass} pl-9`} /></div></label>
        <label className={`${showDates ? "block" : "hidden sm:block"} min-w-0 text-xs font-semibold text-slate-500`}> Desde<input type="date" value={from} max={to || undefined} onChange={e => { setFrom(e.target.value); setPage(1); }} className={`mt-1.5 ${inputClass}`} /></label>
        <label className={`${showDates ? "block" : "hidden sm:block"} min-w-0 text-xs font-semibold text-slate-500`}> Hasta<input type="date" value={to} min={from || undefined} onChange={e => { setTo(e.target.value); setPage(1); }} className={`mt-1.5 ${inputClass}`} /></label>
      </div>
      <button type="button" onClick={() => setShowDates(value => !value)} aria-expanded={showDates} className="mt-2 min-h-11 text-xs font-semibold text-blue-600 sm:hidden">{showDates ? "Ocultar fechas" : "Filtrar por fecha"}</button>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3"><p aria-live="polite" className="text-xs text-slate-500">{loading ? "Cargando pedidos…" : `${count} ${count === 1 ? "pedido encontrado" : "pedidos encontrados"}`}{catalog !== "all" && " · Catálogo seleccionado"}</p>{filtered && <button type="button" onClick={reset} className="min-h-9 text-xs font-bold text-blue-600 hover:text-blue-800">Limpiar filtros</button>}</div>
    </div>
    <p className="text-xs leading-5 text-slate-500">Los pedidos se registran antes de abrir WhatsApp y quedan pendientes de tu confirmación. Los PDF deben generarse con el nuevo enlace de pedido.</p>
    {error && <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">{error}</div>}
    {loading && !orders.length ? <div role="status" className="grid place-items-center rounded-2xl border border-slate-200 bg-white p-12"><Loader2 aria-label="Cargando pedidos" className="h-6 w-6 animate-spin text-blue-600" /></div> : !orders.length && !error ? <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-5 py-12 text-center"><ShoppingBag className="mx-auto h-9 w-9 text-slate-300" /><h3 className="mt-4 font-bold text-slate-800">{filtered ? "No hay pedidos con estos filtros" : "Tus próximos pedidos aparecerán aquí"}</h3><p className="mx-auto mt-2 max-w-sm text-sm text-slate-500">{filtered ? "Prueba otro catálogo, origen o rango de fechas." : "Comparte tu catálogo digital o un PDF nuevo. Cuando un cliente registre su pedido, podrás gestionarlo desde aquí."}</p>{filtered && <button onClick={reset} className="mt-4 min-h-11 rounded-xl bg-blue-600 px-4 text-sm font-bold text-white">Ver todos los pedidos</button>}</div> : <div className="space-y-3" aria-busy={loading}>
      {orders.map(order => <article key={order.id} className="min-w-0 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <details className="group">
          <summary className="flex cursor-pointer list-none flex-col gap-3 p-4 marker:content-none hover:bg-slate-50 focus-visible:outline-blue-500 sm:p-5">
            <div className="flex min-w-0 items-start justify-between gap-3"><div className="min-w-0"><p className="break-words text-sm font-bold text-slate-900">{order.customer_name}</p><p className="mt-1 break-all font-mono text-[10px] text-slate-400">{order.reference}</p></div><span className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-bold ${statusClass[order.status]}`}>{orderStatuses[order.status]}</span></div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-xs text-slate-500"><span className="max-w-full break-words font-semibold text-slate-700">{order.catalog_name}{!order.catalog_id && " (Eliminado)"}</span><span className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 font-semibold ${order.source === "pdf" ? "bg-rose-50 text-rose-700" : "bg-sky-50 text-sky-700"}`}>{order.source === "pdf" ? <FileText className="h-3.5 w-3.5" /> : <Globe className="h-3.5 w-3.5" />}{order.source === "pdf" ? "PDF" : "Digital"}</span><time dateTime={order.created_at}>{dateLabel(order.created_at)}</time></div>
            <div className="flex items-center justify-between gap-3 border-t border-slate-100 pt-3"><span className="text-xs text-slate-500">{order.items.reduce((sum, item) => sum + item.quantity, 0)} unidades · <strong className="text-sm text-slate-900">{formatCurrency(Number(order.total), order.currency)} <span className="text-[10px] font-normal">{order.currency}</span></strong></span><span className="inline-flex shrink-0 items-center gap-1 text-xs font-bold text-blue-600">Ver detalle<ChevronDown className="h-4 w-4 transition group-open:rotate-180" /></span></div>
          </summary>
          <div className="space-y-4 border-t border-slate-100 bg-slate-50/60 p-4 sm:p-5">
            <div className="grid gap-4 text-sm sm:grid-cols-2"><div><p className="text-xs font-semibold text-slate-400">Contacto</p><a href={`https://wa.me/${order.customer_phone}`} target="_blank" rel="noopener noreferrer" className="mt-1 inline-flex min-h-9 items-center gap-1.5 font-semibold text-emerald-700"><MessageCircle className="h-4 w-4" />+{order.customer_phone}</a></div><div><p className="text-xs font-semibold text-slate-400">Entrega</p><p className="mt-1 whitespace-pre-wrap break-words text-slate-700">{order.customer_address || "Por acordar con el cliente"}</p></div>{order.audience_name && <div><p className="text-xs font-semibold text-slate-400">Público</p><p className="mt-1 break-words">{order.audience_name}</p></div>}</div>
            <ul className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white px-3">{order.items.map(item => <li key={item.product_id} className="flex items-start justify-between gap-3 py-3"><div className="min-w-0"><p className="break-words text-sm font-semibold">{item.name}</p><p className="mt-1 break-words text-xs text-slate-500">{item.quantity} × {formatCurrency(item.unit_price, order.currency)}{item.sku && ` · ${item.sku}`}</p></div><strong className="shrink-0 text-xs sm:text-sm">{formatCurrency(item.quantity * item.unit_price, order.currency)}</strong></li>)}</ul>
            {order.notes && <div><p className="text-xs font-semibold text-slate-400">Notas del cliente</p><p className="mt-1 whitespace-pre-wrap break-words text-sm text-slate-700">{order.notes}</p></div>}
            <p className="text-[11px] text-slate-400">Productos y precios guardados al registrar el pedido. La disponibilidad y entrega se confirman con el cliente.</p>
          </div>
        </details>
        <div className="flex items-center gap-3 border-t border-slate-100 px-4 py-3 sm:px-5"><label htmlFor={`status-${order.id}`} className="shrink-0 text-xs font-semibold text-slate-500">Estado</label><select id={`status-${order.id}`} aria-label={`Estado de ${order.reference}`} value={order.status} disabled={!!updating || loading} onChange={e => void changeStatus(order, e.target.value as OrderStatus)} className={`${inputClass} max-w-xs`}>{Object.entries(orderStatuses).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>{updating === order.id && <Loader2 className="h-4 w-4 animate-spin text-blue-600" />}</div>
      </article>)}
    </div>}
    {count > 0 && <nav aria-label="Paginación de pedidos" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-3"><span className="text-xs text-slate-500">{(page - 1) * PAGE_SIZE + 1}–{Math.min(page * PAGE_SIZE, count)} de {count} · Página {page} de {pages}</span><div className="flex gap-2"><button aria-label="Página anterior" disabled={loading || page === 1} onClick={() => setPage(value => value - 1)} className="grid h-11 w-11 place-items-center rounded-lg border border-slate-200 disabled:opacity-40"><ChevronLeft className="h-4 w-4" /></button><button aria-label="Página siguiente" disabled={loading || page >= pages} onClick={() => setPage(value => value + 1)} className="grid h-11 w-11 place-items-center rounded-lg border border-slate-200 disabled:opacity-40"><ChevronRight className="h-4 w-4" /></button></div></nav>}
  </section>;
}
