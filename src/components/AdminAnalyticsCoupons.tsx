import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { motion } from 'motion/react';
import {
  BarChart3,
  Check,
  Copy,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Tag,
  Trash2,
} from 'lucide-react';
import type { AdminAnalyticsSummary, AdminCouponRecord } from '../types';
import { apiFetch, formatCop } from '../utils/api';
import { copyToClipboard } from '../utils/clipboard';
import { playTone } from '../utils/sound';

interface AdminAnalyticsCouponsProps {
  adminToken: string;
  onActionMsg: (msg: string) => void;
}

export function AdminAnalyticsCoupons({ adminToken, onActionMsg }: AdminAnalyticsCouponsProps) {
  const [days, setDays] = useState<7 | 14 | 30>(14);
  const [analytics, setAnalytics] = useState<AdminAnalyticsSummary | null>(null);
  const [coupons, setCoupons] = useState<AdminCouponRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [hoveredDay, setHoveredDay] = useState<string | null>(null);

  // Formulario de nuevo cupón
  const [code, setCode] = useState('');
  const [description, setDescription] = useState('');
  const [discountType, setDiscountType] = useState<'pct' | 'fixed'>('pct');
  const [discountValue, setDiscountValue] = useState('10');
  const [minOrderCop, setMinOrderCop] = useState('0');
  const [maxUses, setMaxUses] = useState('');
  const [expiresAt, setExpiresAt] = useState('');
  const [creating, setCreating] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    const headers = { Authorization: `Bearer ${adminToken}` };
    const [anRes, cpRes] = await Promise.all([
      apiFetch<AdminAnalyticsSummary>(`/api/admin/analytics?days=${days}`, { headers }),
      apiFetch<{ coupons: AdminCouponRecord[] }>('/api/admin/coupons', { headers }),
    ]);
    if (anRes.ok) setAnalytics(anRes.data);
    if (cpRes.ok && Array.isArray(cpRes.data.coupons)) setCoupons(cpRes.data.coupons);
    setLoading(false);
  }, [adminToken, days]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const maxDailyRevenue = useMemo(() => {
    if (!analytics?.daily.length) return 1;
    return Math.max(1000, ...analytics.daily.map((d) => d.revenueCop));
  }, [analytics?.daily]);

  const totalMethodRevenue = useMemo(() => {
    if (!analytics?.byMethod.length) return 1;
    return Math.max(1, analytics.byMethod.reduce((s, m) => s + m.revenueCop, 0));
  }, [analytics?.byMethod]);

  const handleCreateCoupon = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setCreating(true);
    const { ok, data } = await apiFetch<{ ok?: boolean; coupon?: AdminCouponRecord; error?: string }>(
      '/api/admin/coupons',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({
          code: code.trim().toUpperCase(),
          description: description.trim(),
          discountType,
          discountValue: Number(discountValue) || 0,
          minOrderCop: Number(minOrderCop) || 0,
          maxUses: maxUses.trim() === '' ? null : Number(maxUses),
          expiresAt: expiresAt.trim() === '' ? null : `${expiresAt}T23:59:59.000Z`,
        }),
      }
    );
    setCreating(false);
    if (!ok || !data.coupon) {
      setFormError(data.error || 'No se pudo crear el cupón.');
      playTone('error');
      return;
    }
    setCoupons((prev) => [data.coupon!, ...prev]);
    setCode('');
    setDescription('');
    setDiscountValue(discountType === 'pct' ? '10' : '2000');
    setMinOrderCop('0');
    setMaxUses('');
    setExpiresAt('');
    playTone('success');
    onActionMsg(`Cupón ${data.coupon.code} creado y activo.`);
  };

  const handleToggleCoupon = async (coupon: AdminCouponRecord) => {
    const nextActive = coupon.active !== 1;
    const { ok } = await apiFetch<{ ok: boolean }>(`/api/admin/coupons/${encodeURIComponent(coupon.id)}`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ active: nextActive }),
    });
    if (ok) {
      setCoupons((prev) =>
        prev.map((c) => (c.id === coupon.id ? { ...c, active: nextActive ? 1 : 0 } : c))
      );
      playTone('click');
      onActionMsg(`Cupón ${coupon.code} ${nextActive ? 'activado' : 'pausado'}.`);
    }
  };

  const handleDeleteCoupon = async (coupon: AdminCouponRecord) => {
    const { ok } = await apiFetch<{ ok: boolean }>(`/api/admin/coupons/${encodeURIComponent(coupon.id)}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    if (ok) {
      setCoupons((prev) => prev.filter((c) => c.id !== coupon.id));
      playTone('click');
      onActionMsg(`Cupón ${coupon.code} eliminado.`);
    }
  };

  const handleCopyCode = async (coupon: AdminCouponRecord) => {
    const ok = await copyToClipboard(coupon.code);
    if (ok) {
      setCopiedId(coupon.id);
      playTone('success');
      window.setTimeout(() => setCopiedId((curr) => (curr === coupon.id ? null : curr)), 1800);
    }
  };

  return (
    <div className="space-y-6">
      {/* Sección de Analítica */}
      <section className="rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#11151E] p-5 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-orange-500/15 text-orange-500">
              <BarChart3 className="h-4 w-4" />
            </span>
            <div>
              <h2 className="font-display text-base font-bold text-slate-950 dark:text-white">
                Resumen de ingresos y ventas
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Pedidos pagados o completados en los últimos {days} días
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            {([7, 14, 30] as const).map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => setDays(d)}
                className={`min-h-[34px] rounded-lg px-3 text-xs font-semibold transition-colors ${
                  days === d
                    ? 'bg-orange-500 text-white'
                    : 'border border-slate-200 dark:border-white/[0.12] text-slate-600 dark:text-slate-300 hover:border-orange-500/50'
                }`}
              >
                {d}d
              </button>
            ))}
            <button
              type="button"
              onClick={() => void loadData()}
              aria-label="Actualizar analítica"
              className="min-h-[34px] min-w-[34px] inline-flex items-center justify-center rounded-lg border border-slate-200 dark:border-white/[0.12] text-slate-500 hover:text-orange-500"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {/* KPIs */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50/70 dark:bg-[#0B0E16] p-3.5 space-y-1">
            <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">Ingresos totales</p>
            <p className="font-mono-num text-lg sm:text-xl font-extrabold text-slate-950 dark:text-white">
              {formatCop(analytics?.totals.revenueCop || 0)}
            </p>
          </div>
          <div className="rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50/70 dark:bg-[#0B0E16] p-3.5 space-y-1">
            <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">Compras completadas</p>
            <p className="font-mono-num text-lg sm:text-xl font-extrabold text-emerald-600 dark:text-emerald-400">
              {analytics?.totals.completedOrders || 0}
              <span className="ml-1.5 text-[11px] font-medium text-slate-400">
                ({analytics?.totals.pendingOrders || 0} pend.)
              </span>
            </p>
          </div>
          <div className="rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50/70 dark:bg-[#0B0E16] p-3.5 space-y-1">
            <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">Ticket promedio</p>
            <p className="font-mono-num text-lg sm:text-xl font-extrabold text-slate-950 dark:text-white">
              {formatCop(analytics?.totals.avgTicketCop || 0)}
            </p>
          </div>
          <div className="rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50/70 dark:bg-[#0B0E16] p-3.5 space-y-1">
            <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">Ahorro en cupones</p>
            <p className="font-mono-num text-lg sm:text-xl font-extrabold text-orange-500">
              {formatCop(analytics?.totals.couponDiscountCop || 0)}
              <span className="ml-1.5 text-[11px] font-medium text-slate-400">
                ({analytics?.totals.couponOrders || 0} usos)
              </span>
            </p>
          </div>
        </div>

        {/* Gráfica de barras diaria */}
        <div className="space-y-2">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span className="font-semibold">Ingresos diarios (últimos {days} días)</span>
            {hoveredDay && analytics?.daily && (
              <span className="font-mono-num font-semibold text-orange-500">
                {(() => {
                  const found = analytics.daily.find((d) => d.date === hoveredDay);
                  return found ? `${found.label}: ${formatCop(found.revenueCop)} (${found.orders} pedidos)` : '';
                })()}
              </span>
            )}
          </div>
          <div className="rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50/50 dark:bg-[#0B0E16] px-3 pt-6 pb-3">
            <div className="h-40 flex items-end gap-1.5 sm:gap-2">
              {(analytics?.daily || []).map((day, idx) => {
                const heightPct = day.revenueCop > 0 ? Math.max(8, (day.revenueCop / maxDailyRevenue) * 100) : 2;
                const isHovered = hoveredDay === day.date;
                return (
                  <div
                    key={day.date}
                    className="flex-1 flex flex-col items-center justify-end h-full gap-1.5 min-w-0"
                    onMouseEnter={() => setHoveredDay(day.date)}
                    onMouseLeave={() => setHoveredDay(null)}
                  >
                    <motion.div
                      initial={{ scaleY: 0 }}
                      animate={{ scaleY: 1 }}
                      transition={{ duration: 0.35, delay: Math.min(idx * 0.02, 0.25) }}
                      style={{ height: `${heightPct}%`, transformOrigin: 'bottom' }}
                      className={`w-full rounded-t-md transition-colors ${
                        day.revenueCop > 0
                          ? isHovered
                            ? 'bg-orange-400'
                            : 'bg-orange-500'
                          : 'bg-slate-200 dark:bg-white/[0.08]'
                      }`}
                      title={`${day.label}: ${formatCop(day.revenueCop)} · ${day.orders} pedidos`}
                    />
                    {(days <= 14 || idx % 3 === 0 || idx === (analytics?.daily.length || 0) - 1) ? (
                      <span className="text-[9px] font-mono-num text-slate-400 truncate max-w-full">
                        {day.label}
                      </span>
                    ) : (
                      <span className="text-[9px] opacity-0">·</span>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Desglose por método + Top productos */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="rounded-xl border border-slate-200 dark:border-white/[0.08] p-4 space-y-3">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Ventas por método de pago
            </h3>
            {!analytics?.byMethod.length ? (
              <p className="text-xs text-slate-500">Aún no hay ventas completadas registradas.</p>
            ) : (
              <div className="space-y-2.5">
                {analytics.byMethod.map((m) => {
                  const pct = Math.round((m.revenueCop / totalMethodRevenue) * 100);
                  return (
                    <div key={m.method} className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold text-slate-800 dark:text-slate-200">
                          {m.label} ({m.orders})
                        </span>
                        <span className="font-mono-num font-bold text-slate-950 dark:text-white">
                          {formatCop(m.revenueCop)} · {pct}%
                        </span>
                      </div>
                      <div className="h-2 rounded-full bg-slate-100 dark:bg-white/[0.08] overflow-hidden">
                        <motion.div
                          initial={{ width: 0 }}
                          animate={{ width: `${Math.max(4, pct)}%` }}
                          transition={{ duration: 0.45 }}
                          className="h-full rounded-full bg-blue-500"
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-white/[0.08] p-4 space-y-3">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Top 5 productos más vendidos
            </h3>
            {!analytics?.topProducts.length ? (
              <p className="text-xs text-slate-500">Aún no hay ventas completadas registradas.</p>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-white/[0.06]">
                {analytics.topProducts.map((p, idx) => (
                  <div key={`${p.productName}-${idx}`} className="py-2 flex items-center justify-between gap-2 text-xs">
                    <div className="min-w-0 flex items-center gap-2">
                      <span className="font-mono-num text-[11px] font-bold text-orange-500 w-4">
                        #{idx + 1}
                      </span>
                      <span className="font-semibold text-slate-800 dark:text-slate-200 truncate">
                        {p.productName}
                      </span>
                    </div>
                    <span className="font-mono-num text-slate-600 dark:text-slate-300 shrink-0">
                      {p.orders} · {formatCop(p.revenueCop)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Sección de Cupones */}
      <section className="rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#11151E] p-5 space-y-5">
        <div className="flex items-center gap-2.5">
          <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-500">
            <Tag className="h-4 w-4" />
          </span>
          <div>
            <h2 className="font-display text-base font-bold text-slate-950 dark:text-white">
              Cupones de descuento ({coupons.length})
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Crea códigos para aplicar en el carrito y la pantalla de pago (se validan en el servidor).
            </p>
          </div>
        </div>

        <form onSubmit={(e) => void handleCreateCoupon(e)} className="rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50/70 dark:bg-[#0B0E16] p-4 space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            <div className="space-y-1">
              <label className="font-semibold text-slate-700 dark:text-slate-300">Código</label>
              <input
                type="text"
                required
                placeholder="BOOYAH10"
                value={code}
                onChange={(e) => setCode(e.target.value.toUpperCase())}
                className="min-h-[38px] w-full rounded-lg border border-slate-300 dark:border-white/[0.14] bg-white dark:bg-[#090B10] px-3 font-mono-num uppercase focus:border-orange-500 focus:outline-none"
              />
            </div>

            <div className="space-y-1">
              <label className="font-semibold text-slate-700 dark:text-slate-300">Tipo</label>
              <select
                value={discountType}
                onChange={(e) => {
                  const next = e.target.value === 'fixed' ? 'fixed' : 'pct';
                  setDiscountType(next);
                  setDiscountValue(next === 'pct' ? '10' : '2000');
                }}
                className="min-h-[38px] w-full rounded-lg border border-slate-300 dark:border-white/[0.14] bg-white dark:bg-[#090B10] px-3 focus:border-orange-500 focus:outline-none"
              >
                <option value="pct">Porcentaje (%)</option>
                <option value="fixed">Monto fijo (COP)</option>
              </select>
            </div>

            <div className="space-y-1">
              <label className="font-semibold text-slate-700 dark:text-slate-300">
                {discountType === 'pct' ? 'Porcentaje (1–50%)' : 'Descuento COP'}
              </label>
              <input
                type="number"
                required
                min={discountType === 'pct' ? 1 : 500}
                max={discountType === 'pct' ? 50 : 200000}
                value={discountValue}
                onChange={(e) => setDiscountValue(e.target.value)}
                className="min-h-[38px] w-full rounded-lg border border-slate-300 dark:border-white/[0.14] bg-white dark:bg-[#090B10] px-3 font-mono-num focus:border-orange-500 focus:outline-none"
              />
            </div>

            <div className="space-y-1">
              <label className="font-semibold text-slate-700 dark:text-slate-300">Compra mínima COP</label>
              <input
                type="number"
                min={0}
                value={minOrderCop}
                onChange={(e) => setMinOrderCop(e.target.value)}
                className="min-h-[38px] w-full rounded-lg border border-slate-300 dark:border-white/[0.14] bg-white dark:bg-[#090B10] px-3 font-mono-num focus:border-orange-500 focus:outline-none"
              />
            </div>

            <div className="space-y-1">
              <label className="font-semibold text-slate-700 dark:text-slate-300">Límite de usos (opcional)</label>
              <input
                type="number"
                min={1}
                placeholder="Ilimitado"
                value={maxUses}
                onChange={(e) => setMaxUses(e.target.value)}
                className="min-h-[38px] w-full rounded-lg border border-slate-300 dark:border-white/[0.14] bg-white dark:bg-[#090B10] px-3 font-mono-num focus:border-orange-500 focus:outline-none"
              />
            </div>

            <div className="space-y-1">
              <label className="font-semibold text-slate-700 dark:text-slate-300">Vence el (opcional)</label>
              <input
                type="date"
                value={expiresAt}
                onChange={(e) => setExpiresAt(e.target.value)}
                className="min-h-[38px] w-full rounded-lg border border-slate-300 dark:border-white/[0.14] bg-white dark:bg-[#090B10] px-3 font-mono-num focus:border-orange-500 focus:outline-none"
              />
            </div>

            <div className="space-y-1 sm:col-span-2">
              <label className="font-semibold text-slate-700 dark:text-slate-300">Descripción corta</label>
              <input
                type="text"
                placeholder="Promo fin de semana Free Fire"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                className="min-h-[38px] w-full rounded-lg border border-slate-300 dark:border-white/[0.14] bg-white dark:bg-[#090B10] px-3 focus:border-orange-500 focus:outline-none"
              />
            </div>
          </div>

          {formError && <p className="text-xs font-medium text-red-500">{formError}</p>}

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={creating}
              className="min-h-[38px] inline-flex items-center gap-1.5 rounded-xl bg-orange-500 px-4 text-xs font-bold text-white hover:bg-orange-600 disabled:opacity-60 transition-colors"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>{creating ? 'Creando...' : 'Crear cupón'}</span>
            </button>
          </div>
        </form>

        {/* Lista de cupones */}
        {coupons.length === 0 ? (
          <p className="text-xs text-slate-500 py-4 text-center">
            No has creado cupones todavía. Crea el primero arriba para promocionarlo en tus redes o correos.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-white/[0.08] text-[11px] uppercase tracking-wider text-slate-500">
                  <th className="py-2 pr-3">Código</th>
                  <th className="py-2 pr-3">Beneficio</th>
                  <th className="py-2 pr-3">Usos</th>
                  <th className="py-2 pr-3">Mínimo / Vence</th>
                  <th className="py-2 pr-3">Estado</th>
                  <th className="py-2 text-right">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-white/[0.06]">
                {coupons.map((c) => {
                  const expired = c.expires_at ? new Date(c.expires_at).getTime() < Date.now() : false;
                  return (
                    <tr key={c.id} className="align-middle">
                      <td className="py-2.5 pr-3">
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono-num font-bold text-slate-950 dark:text-white">
                            {c.code}
                          </span>
                          <button
                            type="button"
                            onClick={() => void handleCopyCode(c)}
                            aria-label={`Copiar ${c.code}`}
                            className="text-slate-400 hover:text-orange-500"
                          >
                            {copiedId === c.id ? (
                              <Check className="h-3.5 w-3.5 text-emerald-500" />
                            ) : (
                              <Copy className="h-3.5 w-3.5" />
                            )}
                          </button>
                        </div>
                        {c.description && (
                          <p className="text-[11px] text-slate-500 truncate max-w-[200px]">{c.description}</p>
                        )}
                      </td>
                      <td className="py-2.5 pr-3 font-mono-num font-semibold text-emerald-600 dark:text-emerald-400">
                        {c.discount_type === 'pct'
                          ? `${c.discount_value}% OFF`
                          : `-${formatCop(c.discount_value)}`}
                      </td>
                      <td className="py-2.5 pr-3 font-mono-num">
                        {c.used_count} / {c.max_uses ?? '∞'}
                      </td>
                      <td className="py-2.5 pr-3 text-slate-500">
                        <div>{c.min_order_cop > 0 ? `Mín. ${formatCop(c.min_order_cop)}` : 'Sin mínimo'}</div>
                        <div className="text-[10px]">
                          {c.expires_at ? `Vence ${c.expires_at.slice(0, 10)}` : 'Sin vencimiento'}
                        </div>
                      </td>
                      <td className="py-2.5 pr-3">
                        <span
                          className={`inline-flex rounded px-2 py-0.5 text-[10px] font-bold ${
                            expired
                              ? 'bg-red-500/15 text-red-500'
                              : c.active === 1
                              ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                              : 'bg-slate-200 dark:bg-white/[0.1] text-slate-500'
                          }`}
                        >
                          {expired ? 'Vencido' : c.active === 1 ? 'Activo' : 'Pausado'}
                        </span>
                      </td>
                      <td className="py-2.5 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => void handleToggleCoupon(c)}
                          aria-label={c.active === 1 ? `Pausar ${c.code}` : `Activar ${c.code}`}
                          className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 dark:border-white/[0.12] text-slate-600 dark:text-slate-300 hover:border-orange-500 mr-1.5"
                        >
                          {c.active === 1 ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteCoupon(c)}
                          aria-label={`Eliminar ${c.code}`}
                          className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 dark:border-white/[0.12] text-slate-500 hover:border-red-500 hover:text-red-500"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
