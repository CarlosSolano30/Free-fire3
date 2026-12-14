import React, { useCallback, useEffect, useState } from 'react';
import { Check, Eye, Lock, Pause, Play, RefreshCw, RotateCcw, ShieldCheck, X } from 'lucide-react';
import { apiFetch, formatCop } from '../utils/api';
import { playTone } from '../utils/sound';

interface AdminDashboardData {
  recargazoConfigured: boolean;
  recargazoBalance: { balance: number; balanceRaw: string; currency: string } | null;
  testMode: boolean;
  products: Array<{
    id: string;
    nombre: string;
    region: string;
    costo_proveedor_usdt: number;
    costo_proveedor_cop: number;
    precio_venta_cop: number;
    margen_pct: number;
    activo: number;
    sku_proveedor: string;
  }>;
  orders: Array<{
    id: string;
    order_ref: string;
    player_id: string;
    nick_verificado: string;
    product_name: string;
    monto_cop: number;
    costo_proveedor_cop: number;
    metodo_pago: string;
    origen: string;
    estado: string;
    comprobante_url: string | null;
    fallback_doc_or_phone: string | null;
    provider_order_id: string | null;
    created_at: string;
  }>;
  priceHistory: Array<{
    id: string;
    product_name: string;
    costo_anterior: number;
    costo_nuevo: number;
    fecha: string;
  }>;
  providerCalls: Array<{
    id: string;
    order_id: string | null;
    http_status: number;
    intento: number;
    request: string;
    response: string;
    fecha: string;
  }>;
  auditLog: Array<{
    id: string;
    actor: string;
    accion: string;
    entidad: string;
    detalle: string;
    fecha: string;
  }>;
  settings: Record<string, string>;
  budget: {
    periodo: string;
    ventasCop: number;
    fichasEmitidas: number;
    fichasCanjeadas: number;
    valorPremiosCop: number;
    topePctVentas: number;
    limiteCop: number;
    pausadoManual: boolean;
    pausadoPorPresupuesto: boolean;
    dinamicasActivas: boolean;
  };
}

interface AdminPanelProps {
  adminToken: string | null;
  onSetAdminToken: (token: string | null) => void;
  onCatalogUpdated: () => void;
}

export function AdminPanel({ adminToken, onSetAdminToken, onCatalogUpdated }: AdminPanelProps) {
  const [authConfigured, setAuthConfigured] = useState<boolean | null>(null);
  const [passcode, setPasscode] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);

  const [dashboard, setDashboard] = useState<AdminDashboardData | null>(null);
  const [loading, setLoading] = useState(false);
  const [activeTab, setActiveTab] = useState<'orders' | 'skus' | 'logs'>('orders');
  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const [priceDrafts, setPriceDrafts] = useState<Record<string, string>>({});
  const [proofPreviewUrl, setProofPreviewUrl] = useState<string | null>(null);
  const [usdRateDraft, setUsdRateDraft] = useState('4250');

  useEffect(() => {
    void apiFetch<{ configured: boolean }>('/api/admin/auth-status').then((res) => {
      if (res.ok) setAuthConfigured(res.data.configured);
    });
  }, []);

  const loadDashboard = useCallback(async () => {
    if (!adminToken) return;
    setLoading(true);
    const res = await apiFetch<AdminDashboardData & { error?: string }>('/api/admin/dashboard', {
      adminToken,
    });
    setLoading(false);
    if (!res.ok) {
      if (res.status === 401) onSetAdminToken(null);
      return;
    }
    setDashboard(res.data);
    setUsdRateDraft(res.data.settings.usd_cop_rate || '4250');
    const drafts: Record<string, string> = {};
    for (const p of res.data.products) drafts[p.id] = String(p.precio_venta_cop);
    setPriceDrafts(drafts);
  }, [adminToken, onSetAdminToken]);

  useEffect(() => {
    if (adminToken) void loadDashboard();
  }, [adminToken, loadDashboard]);

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    const endpoint = authConfigured ? '/api/admin/login' : '/api/admin/bootstrap';
    const { ok, data } = await apiFetch<{ ok?: boolean; token?: string; error?: string }>(endpoint, {
      method: 'POST',
      body: JSON.stringify({ passcode }),
    });
    if (!ok || !data.token) {
      setAuthError(data.error || 'No se pudo autenticar.');
      playTone('error');
      return;
    }
    setPasscode('');
    setAuthConfigured(true);
    playTone('success');
    onSetAdminToken(data.token);
  };

  const runOrderAction = async (orderRef: string, action: 'approve' | 'reject' | 'retry' | 'refund') => {
    if (!adminToken) return;
    setActionMsg(null);
    const { ok, data } = await apiFetch<{ ok?: boolean; estado?: string; error?: string }>(
      `/api/admin/orders/${encodeURIComponent(orderRef)}/${action}`,
      { method: 'POST', adminToken }
    );
    if (!ok && data.error) {
      setActionMsg(data.error);
      playTone('error');
    } else {
      setActionMsg(`Orden ${orderRef} actualizada (${data.estado || action}).`);
      playTone('success');
    }
    void loadDashboard();
  };

  const handleUpdateSkuPrice = async (productId: string) => {
    if (!adminToken) return;
    const raw = Number(priceDrafts[productId]);
    const { ok, data } = await apiFetch<{
      ok?: boolean;
      autoInactivated?: boolean;
      margenPct?: number;
      error?: string;
    }>(`/api/admin/products/${encodeURIComponent(productId)}`, {
      method: 'PATCH',
      adminToken,
      body: JSON.stringify({ precioVentaCop: raw }),
    });
    if (!ok) {
      setActionMsg(data.error || 'No se pudo actualizar el precio.');
      playTone('error');
      return;
    }
    setActionMsg(
      data.autoInactivated
        ? `Precio actualizado. Margen (${data.margenPct}%) cayó bajo 12% y el SKU se inactivó automáticamente.`
        : `Precio actualizado. Margen real: ${data.margenPct}%.`
    );
    playTone('success');
    onCatalogUpdated();
    void loadDashboard();
  };

  const handleSyncRecargazo = async () => {
    if (!adminToken) return;
    const { data } = await apiFetch<{ message?: string }>('/api/admin/sync-catalog', {
      method: 'POST',
      adminToken,
    });
    setActionMsg(data.message || 'Sincronización ejecutada.');
    onCatalogUpdated();
    void loadDashboard();
  };

  const handleUpdateSettings = async (patch: Record<string, unknown>) => {
    if (!adminToken) return;
    await apiFetch('/api/admin/settings', {
      method: 'POST',
      adminToken,
      body: JSON.stringify(patch),
    });
    setActionMsg('Configuración operativa actualizada.');
    onCatalogUpdated();
    void loadDashboard();
  };

  const handleViewProof = async (proofUrl: string) => {
    if (!adminToken) return;
    const res = await fetch(proofUrl, { headers: { Authorization: `Bearer ${adminToken}` } });
    if (!res.ok) {
      setActionMsg('No se pudo cargar la vista previa del comprobante.');
      return;
    }
    const blob = await res.blob();
    const objUrl = URL.createObjectURL(blob);
    setProofPreviewUrl(objUrl);
  };

  if (!adminToken) {
    return (
      <div className="mx-auto max-w-[460px] px-4 py-16">
        <form
          onSubmit={handleAuthSubmit}
          className="rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#11151E] p-7 space-y-5"
        >
          <div className="flex items-center gap-2.5 text-orange-500">
            <Lock className="h-5 w-5" />
            <span className="text-xs font-semibold">Acceso protegido por rol</span>
          </div>

          <div>
            <h1 className="font-display text-2xl font-bold text-slate-950 dark:text-white">
              {authConfigured === false
                ? 'Configurar clave inicial de Administrador'
                : 'Panel de Administración'}
            </h1>
            <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
              {authConfigured === false
                ? 'Define tu contraseña de administrador (mínimo 6 caracteres) o configura ADMIN_PASSCODE en las variables del servidor.'
                : 'Ingresa tu contraseña de administrador para gestionar órdenes, comprobantes Bre-B y márgenes.'}
            </p>
          </div>

          <div>
            <label htmlFor="admin-pass" className="block text-xs font-semibold mb-1.5">
              Contraseña de Administrador
            </label>
            <input
              id="admin-pass"
              type="password"
              required
              minLength={6}
              value={passcode}
              onChange={(e) => setPasscode(e.target.value)}
              placeholder="••••••••"
              className="min-h-[46px] w-full rounded-xl border border-slate-300 dark:border-white/[0.14] bg-slate-50 dark:bg-[#090B10] px-3.5 text-sm focus:border-orange-500 focus:outline-none"
            />
          </div>

          {authError && (
            <p role="alert" className="text-xs text-red-600 dark:text-red-400">
              {authError}
            </p>
          )}

          <button
            type="submit"
            className="w-full min-h-[46px] rounded-xl bg-orange-500 px-5 py-2.5 text-sm font-semibold text-white hover:bg-orange-600 transition-colors"
          >
            {authConfigured === false ? 'Crear clave y entrar' : 'Ingresar al panel'}
          </button>
        </form>
      </div>
    );
  }

  if (loading || !dashboard) {
    return (
      <div className="mx-auto max-w-[1200px] px-4 sm:px-6 py-10 space-y-6 animate-pulse">
        <div className="h-24 rounded-2xl bg-slate-200 dark:bg-white/[0.06]" />
        <div className="h-96 rounded-2xl bg-slate-200 dark:bg-white/[0.06]" />
      </div>
    );
  }

  const pendingManualCount = dashboard.orders.filter((o) => o.estado === 'pending_verification').length;

  return (
    <div className="mx-auto max-w-[1240px] px-4 sm:px-6 py-8 sm:py-10 space-y-8">
      {/* Cabecera Admin */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-slate-950 dark:text-white">
            Consola Operativa BooyahDrop
          </h1>
          <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
            Orquestador Recargazo ({dashboard.testMode ? 'Modo Test Activo' : 'Modo Producción'}) ·{' '}
            {dashboard.recargazoConfigured
              ? 'RECARGAZO_API_KEY conectada'
              : 'RECARGAZO_API_KEY pendiente en entorno'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={handleSyncRecargazo}
            className="min-h-[42px] inline-flex items-center gap-2 rounded-xl border border-slate-300 dark:border-white/[0.14] px-4 py-2 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-white/[0.05]"
          >
            <RefreshCw className="h-4 w-4 text-blue-500" />
            Sincronizar Recargazo
          </button>

          <button
            type="button"
            onClick={() => handleUpdateSettings({ pausadoManual: !dashboard.budget.pausadoManual })}
            className={`min-h-[42px] inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold text-white ${
              dashboard.budget.dinamicasActivas
                ? 'bg-amber-600 hover:bg-amber-700'
                : 'bg-emerald-600 hover:bg-emerald-700'
            }`}
          >
            {dashboard.budget.dinamicasActivas ? (
              <>
                <Pause className="h-4 w-4" /> Pausar Dinámicas
              </>
            ) : (
              <>
                <Play className="h-4 w-4" /> Reanudar Dinámicas
              </>
            )}
          </button>

          <button
            type="button"
            onClick={() => onSetAdminToken(null)}
            className="min-h-[42px] rounded-xl border border-slate-300 dark:border-white/[0.14] px-4 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300"
          >
            Cerrar sesión
          </button>
        </div>
      </div>

      {/* KPIs tabulares */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#11151E] p-5">
          <p className="text-xs text-slate-500">Saldo en Recargazo</p>
          <p className="font-mono-num text-2xl font-extrabold text-slate-950 dark:text-white mt-1">
            {dashboard.recargazoBalance
              ? `${dashboard.recargazoBalance.balanceRaw} ${dashboard.recargazoBalance.currency}`
              : 'Sin conexión'}
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#11151E] p-5">
          <p className="text-xs text-slate-500">Comprobantes por aprobar</p>
          <p className="font-mono-num text-2xl font-extrabold text-orange-500 mt-1">
            {pendingManualCount}
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#11151E] p-5">
          <p className="text-xs text-slate-500">
            Presupuesto de Premios ({dashboard.budget.topePctVentas}% ventas)
          </p>
          <p className="font-mono-num text-xl font-extrabold text-slate-950 dark:text-white mt-1">
            {formatCop(dashboard.budget.valorPremiosCop)} / {formatCop(dashboard.budget.limiteCop)}
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5">
            {dashboard.budget.dinamicasActivas ? 'Dinámicas activas' : 'Dinámicas pausadas'}
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#11151E] p-5 space-y-2">
          <p className="text-xs text-slate-500">Pago Bre-B y Tasa USD/COP</p>
          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold text-orange-500">Solo Bre-B (@CSO881)</span>
            <input
              type="number"
              aria-label="Tasa USD COP"
              value={usdRateDraft}
              onChange={(e) => setUsdRateDraft(e.target.value)}
              className="min-h-[38px] w-20 rounded-lg border border-slate-300 dark:border-white/[0.14] bg-slate-50 dark:bg-[#090B10] px-2 text-xs font-mono-num"
            />
            <button
              type="button"
              onClick={() => handleUpdateSettings({ usdCopRate: Number(usdRateDraft) })}
              className="min-h-[38px] rounded-lg bg-blue-600 px-2.5 text-xs font-semibold text-white"
            >
              OK
            </button>
          </div>
        </div>
      </div>

      {actionMsg && (
        <div className="rounded-xl border border-blue-500/30 bg-blue-500/10 px-4 py-3 text-xs font-semibold text-blue-700 dark:text-blue-300 flex items-center justify-between">
          <span>{actionMsg}</span>
          <button type="button" onClick={() => setActionMsg(null)} aria-label="Cerrar aviso">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Tabs de administración */}
      <div className="flex items-center gap-2 border-b border-slate-200 dark:border-white/[0.08] pb-3">
        {[
          { id: 'orders' as const, label: `Órdenes (${dashboard.orders.length})` },
          { id: 'skus' as const, label: `Márgenes y Catálogo (${dashboard.products.length})` },
          { id: 'logs' as const, label: 'Llamadas Proveedor & Auditoría' },
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setActiveTab(t.id)}
            className={`min-h-[40px] rounded-xl px-4 py-2 text-xs font-semibold transition-colors ${
              activeTab === t.id
                ? 'bg-orange-500 text-white'
                : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-white/[0.05]'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Tab Órdenes */}
      {activeTab === 'orders' && (
        <div className="rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#11151E] overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 dark:border-white/[0.08] text-slate-500">
              <tr>
                <th className="p-3.5">Referencia</th>
                <th className="p-3.5">Jugador</th>
                <th className="p-3.5">Paquete</th>
                <th className="p-3.5">Pago / Origen</th>
                <th className="p-3.5">Monto</th>
                <th className="p-3.5">Estado</th>
                <th className="p-3.5">Acciones</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-white/[0.06]">
              {dashboard.orders.map((o) => (
                <tr key={o.id} className="hover:bg-slate-50 dark:hover:bg-white/[0.02]">
                  <td className="p-3.5 font-mono-num font-semibold">
                    {o.order_ref}
                    {o.provider_order_id && (
                      <p className="text-[10px] text-slate-500">Prov: {o.provider_order_id.slice(0, 8)}</p>
                    )}
                  </td>
                  <td className="p-3.5">
                    <p className="font-semibold">{o.nick_verificado}</p>
                    <p className="font-mono-num text-slate-500">{o.player_id}</p>
                  </td>
                  <td className="p-3.5">{o.product_name}</td>
                  <td className="p-3.5">
                    <p>{o.metodo_pago}</p>
                    <p className="text-slate-500">{o.origen}</p>
                    {o.fallback_doc_or_phone && (
                      <p className="text-[10px] text-blue-500">Doc/Cel: {o.fallback_doc_or_phone}</p>
                    )}
                  </td>
                  <td className="p-3.5 font-mono-num font-semibold">
                    {o.origen === 'canje' ? 'Canje' : formatCop(o.monto_cop)}
                  </td>
                  <td className="p-3.5 font-semibold">
                    <span
                      className={
                        o.estado === 'completed'
                          ? 'text-emerald-500'
                          : o.estado === 'pending_verification' || o.estado === 'manual_review'
                          ? 'text-amber-500'
                          : o.estado === 'failed' || o.estado === 'refunded'
                          ? 'text-red-500'
                          : 'text-blue-500'
                      }
                    >
                      {o.estado}
                    </span>
                  </td>
                  <td className="p-3.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {o.comprobante_url && (
                        <button
                          type="button"
                          onClick={() => handleViewProof(o.comprobante_url!)}
                          className="min-h-[34px] inline-flex items-center gap-1 rounded-lg border border-slate-300 dark:border-white/[0.14] px-2.5 py-1 text-[11px] font-semibold"
                        >
                          <Eye className="h-3.5 w-3.5" /> Ver
                        </button>
                      )}
                      {o.estado === 'pending_verification' && (
                        <>
                          <button
                            type="button"
                            onClick={() => runOrderAction(o.order_ref, 'approve')}
                            className="min-h-[34px] inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white"
                          >
                            <Check className="h-3.5 w-3.5" /> Aprobar
                          </button>
                          <button
                            type="button"
                            onClick={() => runOrderAction(o.order_ref, 'reject')}
                            className="min-h-[34px] inline-flex items-center gap-1 rounded-lg bg-red-600 px-2.5 py-1 text-[11px] font-semibold text-white"
                          >
                            <X className="h-3.5 w-3.5" /> Rechazar
                          </button>
                        </>
                      )}
                      {(o.estado === 'manual_review' || o.estado === 'failed') && (
                        <>
                          <button
                            type="button"
                            onClick={() => runOrderAction(o.order_ref, 'retry')}
                            className="min-h-[34px] inline-flex items-center gap-1 rounded-lg bg-blue-600 px-2.5 py-1 text-[11px] font-semibold text-white"
                          >
                            <RotateCcw className="h-3.5 w-3.5" /> Reintentar
                          </button>
                          <button
                            type="button"
                            onClick={() => runOrderAction(o.order_ref, 'refund')}
                            className="min-h-[34px] rounded-lg border border-red-500/40 px-2.5 py-1 text-[11px] font-semibold text-red-500"
                          >
                            Reembolsar
                          </button>
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Tab SKUs y Márgenes */}
      {activeTab === 'skus' && (
        <div className="rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#11151E] overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 dark:border-white/[0.08] text-slate-500">
              <tr>
                <th className="p-3.5">Paquete / SKU</th>
                <th className="p-3.5">Costo USDT</th>
                <th className="p-3.5">Costo COP</th>
                <th className="p-3.5">Precio Venta COP</th>
                <th className="p-3.5">Margen Real</th>
                <th className="p-3.5">Estado</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-white/[0.06]">
              {dashboard.products.map((p) => (
                <tr key={p.id}>
                  <td className="p-3.5">
                    <p className="font-semibold">{p.nombre}</p>
                    <p className="font-mono-num text-[10px] text-slate-500">{p.sku_proveedor}</p>
                  </td>
                  <td className="p-3.5 font-mono-num">${p.costo_proveedor_usdt.toFixed(2)}</td>
                  <td className="p-3.5 font-mono-num">{formatCop(p.costo_proveedor_cop)}</td>
                  <td className="p-3.5">
                    <div className="flex items-center gap-2">
                      <input
                        type="number"
                        step={500}
                        aria-label={`Precio COP para ${p.nombre}`}
                        value={priceDrafts[p.id] ?? String(p.precio_venta_cop)}
                        onChange={(e) =>
                          setPriceDrafts((prev) => ({ ...prev, [p.id]: e.target.value }))
                        }
                        className="min-h-[36px] w-28 rounded-lg border border-slate-300 dark:border-white/[0.14] bg-slate-50 dark:bg-[#090B10] px-2.5 font-mono-num"
                      />
                      <button
                        type="button"
                        onClick={() => handleUpdateSkuPrice(p.id)}
                        className="min-h-[36px] rounded-lg bg-orange-500 px-3 text-[11px] font-semibold text-white hover:bg-orange-600"
                      >
                        Guardar
                      </button>
                    </div>
                  </td>
                  <td
                    className={`p-3.5 font-mono-num font-bold ${
                      p.margen_pct < 12 ? 'text-red-500' : 'text-emerald-500'
                    }`}
                  >
                    {p.margen_pct.toFixed(2)}%
                  </td>
                  <td className="p-3.5 font-semibold">
                    {p.activo === 1 ? (
                      <span className="inline-flex items-center gap-1 text-emerald-500">
                        <ShieldCheck className="h-4 w-4" /> Activo
                      </span>
                    ) : (
                      <span className="text-red-500">Inactivo (margen &lt; 12%)</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Tab Logs de Proveedor y Auditoría */}
      {activeTab === 'logs' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#11151E] p-5 space-y-3">
            <h2 className="font-display text-base font-bold">Llamadas a Recargazo (provider_calls)</h2>
            <div className="space-y-2 max-h-96 overflow-y-auto text-[11px] font-mono-num">
              {dashboard.providerCalls.length === 0 ? (
                <p className="text-slate-500">Sin llamadas registradas aún.</p>
              ) : (
                dashboard.providerCalls.map((c) => (
                  <div key={c.id} className="rounded-xl border border-slate-200 dark:border-white/[0.06] p-3 space-y-1">
                    <p className="font-semibold">
                      HTTP {c.http_status} · Intento #{c.intento} · {c.fecha.slice(0, 19)}
                    </p>
                    <p className="text-slate-500 break-all">Req: {c.request}</p>
                    <p className="text-slate-400 break-all">Res: {c.response.slice(0, 260)}</p>
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#11151E] p-5 space-y-3">
            <h2 className="font-display text-base font-bold">Bitácora de Auditoría (audit_log)</h2>
            <div className="space-y-2 max-h-96 overflow-y-auto text-[11px] font-mono-num">
              {dashboard.auditLog.map((a) => (
                <div key={a.id} className="rounded-xl border border-slate-200 dark:border-white/[0.06] p-3 space-y-1">
                  <p className="font-semibold text-orange-500">
                    {a.accion} · {a.actor}
                  </p>
                  <p className="text-slate-400 break-all">{a.detalle}</p>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Modal de vista previa de comprobante */}
      {proofPreviewUrl && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="max-w-xl w-full rounded-2xl bg-white dark:bg-[#11151E] p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-lg font-bold">Comprobante Modo B</h3>
              <button
                type="button"
                onClick={() => {
                  URL.revokeObjectURL(proofPreviewUrl);
                  setProofPreviewUrl(null);
                }}
                className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-xl border border-slate-300 dark:border-white/[0.14]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <img src={proofPreviewUrl} alt="Comprobante de transferencia" className="max-h-[70vh] w-full object-contain rounded-xl" />
          </div>
        </div>
      )}
    </div>
  );
}
