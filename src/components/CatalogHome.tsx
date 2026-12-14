import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { ArrowRight, CheckCircle2, Gem, PartyPopper, Radio, ShieldCheck, Sparkles, Zap } from 'lucide-react';
import type { CatalogProduct, RecentDelivery } from '../types';
import { GENERATED_IMAGES } from '../styles/tokens';
import { formatCop } from '../utils/api';
import {
  fireCardSparkConfetti,
  fireDeliveryConfetti,
  fireFeedArrivalConfetti,
  formatRelativeTimeEs,
} from '../utils/celebration';
import { playTone } from '../utils/sound';

interface CatalogHomeProps {
  products: CatalogProduct[];
  loading: boolean;
  deliveries: RecentDelivery[];
  onSelectProduct: (product: CatalogProduct) => void;
  onGoDynamics: () => void;
}

export function CatalogHome({
  products,
  loading,
  deliveries,
  onSelectProduct,
  onGoDynamics,
}: CatalogHomeProps) {
  const [regionFilter, setRegionFilter] = useState<'Todas' | 'Colombia' | 'LATAM'>('Todas');
  const [feedFilter, setFeedFilter] = useState<'todas' | 'compra' | 'canje'>('todas');
  const [imgErrors, setImgErrors] = useState<Record<string, boolean>>({});
  const [highlightedRef, setHighlightedRef] = useState<string | null>(null);
  const [recentBanner, setRecentBanner] = useState<RecentDelivery | null>(null);
  const [, setTimeTick] = useState(0);
  const seenRefsRef = useRef<Set<string> | null>(null);
  const feedContainerRef = useRef<HTMLElement | null>(null);

  // Refresca etiquetas relativas ("Justo ahora" -> "Hace 1 min") cada 15s
  useEffect(() => {
    const timer = setInterval(() => setTimeTick((t) => t + 1), 15000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (deliveries.length === 0) return;

    const currentRefs = new Set(deliveries.map((d) => d.ref));
    if (seenRefsRef.current === null) {
      seenRefsRef.current = currentRefs;
      const latest = deliveries[0];
      const ageMs = Date.now() - new Date(latest.fecha).getTime();
      if (Number.isFinite(ageMs) && ageMs >= 0 && ageMs < 45_000) {
        setHighlightedRef(latest.ref);
        setRecentBanner(latest);
        fireFeedArrivalConfetti(feedContainerRef.current);
      }
      return;
    }

    const newlyArrived = deliveries.find((d) => !seenRefsRef.current?.has(d.ref));
    seenRefsRef.current = currentRefs;

    if (newlyArrived) {
      setHighlightedRef(newlyArrived.ref);
      setRecentBanner(newlyArrived);
      playTone('win');
      fireDeliveryConfetti();
    }
  }, [deliveries]);

  useEffect(() => {
    if (!highlightedRef) return;
    const timer = setTimeout(() => {
      setHighlightedRef(null);
      setRecentBanner(null);
    }, 9000);
    return () => clearTimeout(timer);
  }, [highlightedRef]);

  const filteredProducts =
    regionFilter === 'Todas'
      ? products
      : products.filter((p) => p.region.toLowerCase() === regionFilter.toLowerCase());

  const filteredDeliveries =
    feedFilter === 'todas'
      ? deliveries
      : deliveries.filter((d) => (feedFilter === 'canje' ? d.origen === 'canje' : d.origen !== 'canje'));

  const scrollToCatalog = () => {
    playTone('click');
    const el = document.getElementById('catalogo-paquetes');
    el?.scrollIntoView({ behavior: 'smooth' });
  };

  const triggerFeedCelebration = (delivery: RecentDelivery, e: React.MouseEvent<HTMLElement>) => {
    playTone('win');
    setHighlightedRef(delivery.ref);
    setRecentBanner(delivery);
    fireCardSparkConfetti(e.currentTarget);
  };

  const triggerLatestGrandCelebration = () => {
    if (deliveries.length === 0) return;
    const latest = deliveries[0];
    playTone('win');
    setHighlightedRef(latest.ref);
    setRecentBanner(latest);
    fireDeliveryConfetti();
  };

  return (
    <div className="mx-auto max-w-[1200px] px-4 sm:px-6 py-8 sm:py-12 space-y-12">
      {/* Hero Storefront: 2 columnas equilibradas con items-stretch */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
        <div className="lg:col-span-6 flex flex-col justify-center space-y-5">
          <p className="text-xs font-medium text-blue-600 dark:text-blue-400">
            Free Fire Colombia y LATAM · Pago en COP
          </p>
          <h1 className="font-display text-4xl sm:text-5xl font-extrabold tracking-tight text-slate-950 dark:text-white text-balance leading-[1.08]">
            Diamantes Free Fire directo a tu ID en segundos
          </h1>
          <p className="text-base text-slate-600 dark:text-slate-300 leading-relaxed max-w-xl">
            Verifica tu nick real antes de pagar, cancela con QR Bre-B al instante y acumula Fichas
            canjeables por más diamantes y boletas de sorteo semanal.
          </p>
          <div className="flex flex-wrap items-center gap-3 pt-2">
            <button
              type="button"
              onClick={scrollToCatalog}
              className="min-h-[48px] inline-flex items-center gap-2 rounded-xl bg-orange-500 px-6 py-3 text-sm font-semibold text-white hover:bg-orange-600 active:scale-[0.98] transition-all whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-500"
            >
              Ver paquetes en COP
              <ArrowRight className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => {
                playTone('click');
                onGoDynamics();
              }}
              className="min-h-[48px] inline-flex items-center gap-2 rounded-xl border border-slate-300 dark:border-white/[0.14] bg-white dark:bg-[#11151E] px-5 py-3 text-sm font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-[#171C28] transition-colors whitespace-nowrap shrink-0"
            >
              Ruleta y minijuegos
            </button>
          </div>
        </div>

        <div className="lg:col-span-6 relative rounded-2xl overflow-hidden border border-slate-200 dark:border-white/[0.08] bg-[#11151E] min-h-[260px]">
          {!imgErrors.hero ? (
            <img
              src={GENERATED_IMAGES.heroVault}
              alt="Cristales de diamantes Free Fire sobre piedra volcánica"
              referrerPolicy="no-referrer"
              onError={() => setImgErrors((prev) => ({ ...prev, hero: true }))}
              className="h-full w-full object-cover"
            />
          ) : (
            <div className="h-full w-full min-h-[280px] bg-gradient-to-br from-slate-900 via-[#11151E] to-blue-950 flex items-center justify-center p-8">
              <Sparkles className="h-14 w-14 text-orange-500" />
            </div>
          )}
          <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/25 to-transparent flex items-end p-6">
            <div className="text-white">
              <p className="text-xs font-medium text-blue-300">Orquestación directa por ID</p>
              <p className="font-display text-xl font-bold mt-0.5">
                Sin contraseñas · Confirmación instantánea por Bre-B
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Franja de 4 pilares en fila completa debajo del Hero */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-4 border-y border-slate-200 dark:border-white/[0.08] py-5">
        <div className="flex items-start gap-3">
          <CheckCircle2 className="h-5 w-5 text-blue-500 shrink-0 mt-0.5" />
          <div>
            <p className="text-sm font-semibold text-slate-900 dark:text-white">Validación real de Nick</p>
            <p className="text-xs text-slate-600 dark:text-slate-400">Confirmas tu nombre antes de pagar</p>
          </div>
        </div>
        <div className="flex items-start gap-3">
          <Zap className="h-5 w-5 text-orange-500 shrink-0 mt-0.5" />
          <div>
            <p className="text-sm font-semibold text-slate-900 dark:text-white">Pago directo Bre-B</p>
            <p className="text-xs text-slate-600 dark:text-slate-400">QR y llave oficial @CSO881</p>
          </div>
        </div>
        <div className="flex items-start gap-3">
          <ShieldCheck className="h-5 w-5 text-blue-500 shrink-0 mt-0.5" />
          <div>
            <p className="text-sm font-semibold text-slate-900 dark:text-white">Precios en pesos COP</p>
            <p className="text-xs text-slate-600 dark:text-slate-400">Redondeados a miles sin sorpresas</p>
          </div>
        </div>
        <div className="flex items-start gap-3">
          <Sparkles className="h-5 w-5 text-orange-500 shrink-0 mt-0.5" />
          <div>
            <p className="text-sm font-semibold text-slate-900 dark:text-white">Fichas por cada recarga</p>
            <p className="text-xs text-slate-600 dark:text-slate-400">Canjea paquetes y suma boletas</p>
          </div>
        </div>
      </section>

      {/* Feed en vivo de últimas entregas reales desde DB con celebración confeti */}
      <section
        ref={feedContainerRef}
        aria-label="Últimas entregas"
        className="relative overflow-hidden rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#11151E] px-5 py-5 space-y-4"
      >
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="relative flex h-2.5 w-2.5 shrink-0" aria-hidden="true">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
              <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-emerald-500" />
            </span>
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              Últimas entregas completadas
            </h2>
            <span className="text-xs text-slate-400 dark:text-slate-500" aria-hidden="true">·</span>
            <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-600 dark:text-emerald-400">
              <Radio className="h-3.5 w-3.5" />
              Feed en vivo
            </span>
            {deliveries.length > 0 && (
              <>
                <span className="text-xs text-slate-400 dark:text-slate-500" aria-hidden="true">·</span>
                <span className="text-xs font-mono-num text-slate-500 dark:text-slate-400">
                  {deliveries.length} despachos verificados
                </span>
              </>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div
              role="tablist"
              aria-label="Filtrar entregas"
              className="inline-flex items-center gap-1 rounded-lg bg-slate-100 dark:bg-[#171C28] p-1"
            >
              {(
                [
                  { id: 'todas', label: 'Todas' },
                  { id: 'compra', label: 'Compras' },
                  { id: 'canje', label: 'Canjes' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={feedFilter === tab.id}
                  onClick={() => {
                    playTone('click');
                    setFeedFilter(tab.id);
                  }}
                  className={`min-h-[32px] rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors whitespace-nowrap shrink-0 ${
                    feedFilter === tab.id
                      ? 'bg-white dark:bg-[#090B10] text-slate-950 dark:text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {deliveries.length > 0 && (
              <button
                type="button"
                onClick={triggerLatestGrandCelebration}
                className="min-h-[36px] inline-flex items-center gap-1.5 rounded-lg border border-orange-500/35 bg-orange-500/10 px-3 py-1.5 text-[11px] font-semibold text-orange-600 dark:text-orange-300 hover:bg-orange-500/20 active:scale-[0.98] transition-all whitespace-nowrap shrink-0"
              >
                <PartyPopper className="h-3.5 w-3.5" />
                Celebrar última
              </button>
            )}
          </div>
        </div>

        <AnimatePresence>
          {recentBanner && (
            <motion.div
              key={recentBanner.ref}
              initial={{ opacity: 0, y: -12, scale: 0.97 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -10, scale: 0.97 }}
              transition={{ type: 'spring', stiffness: 360, damping: 24 }}
              className="relative overflow-hidden flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-500/45 bg-gradient-to-r from-emerald-500/15 via-orange-500/10 to-blue-500/15 px-4 py-3 text-xs"
            >
              {/* Barrido luminoso de celebración (solo transform) */}
              <motion.div
                aria-hidden="true"
                initial={{ x: '-120%' }}
                animate={{ x: '240%' }}
                transition={{ duration: 1.5, ease: [0.16, 1, 0.3, 1], repeat: 1, repeatDelay: 0.8 }}
                className="pointer-events-none absolute inset-y-0 left-0 w-1/3 bg-gradient-to-r from-transparent via-white/25 to-transparent -skew-x-12"
              />

              <div className="relative flex items-center gap-2.5 font-semibold text-slate-900 dark:text-white">
                <motion.span
                  initial={{ rotate: -18, scale: 0.7 }}
                  animate={{ rotate: [0, -10, 10, 0], scale: 1 }}
                  transition={{ duration: 0.55 }}
                  className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-orange-500/20 text-orange-500 shrink-0"
                >
                  <Gem className="h-4 w-4" />
                </motion.span>
                <span>
                  ¡Booyah entregado!{' '}
                  <span className="text-emerald-600 dark:text-emerald-400">{recentBanner.nick}</span> recibió{' '}
                  <span className="text-orange-500">{recentBanner.producto}</span>
                </span>
              </div>

              <div className="relative flex items-center gap-2 font-mono-num text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                <span>Ref #{recentBanner.ref}</span>
                <span aria-hidden="true">·</span>
                <span>{formatRelativeTimeEs(recentBanner.fecha)}</span>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {filteredDeliveries.length === 0 ? (
          <div className="flex items-center justify-between gap-4 rounded-xl border border-dashed border-slate-200 dark:border-white/[0.1] bg-slate-50/70 dark:bg-[#090B10]/60 px-4 py-3 text-xs text-slate-600 dark:text-slate-400">
            <span>
              {deliveries.length === 0
                ? 'Monitoreando entregas en vivo. Selecciona un paquete para realizar la primera recarga del día.'
                : 'No hay despachos recientes bajo este filtro. Cambia a Todas para ver todo el historial.'}
            </span>
            <span className="font-mono-num text-emerald-600 dark:text-emerald-400 font-semibold shrink-0">
              {deliveries.length === 0 ? 'En espera' : 'Sin coincidencias'}
            </span>
          </div>
        ) : (
          <div className="flex gap-3.5 overflow-x-auto pb-1.5 snap-x snap-mandatory">
            <AnimatePresence initial={false} mode="popLayout">
              {filteredDeliveries.map((d, idx) => {
                const isFresh = highlightedRef === d.ref;
                const isLatest = idx === 0;
                return (
                  <motion.button
                    key={`${d.ref}-${d.fecha}`}
                    type="button"
                    layout
                    onClick={(e) => triggerFeedCelebration(d, e)}
                    initial={{ opacity: 0, y: -14, scale: 0.94 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, scale: 0.9 }}
                    whileHover={{ y: -3 }}
                    whileTap={{ scale: 0.98 }}
                    transition={{ type: 'spring', stiffness: 320, damping: 24 }}
                    className={`relative snap-start shrink-0 min-w-[260px] text-left rounded-xl border px-4 py-3.5 text-xs transition-colors overflow-hidden ${
                      isFresh
                        ? 'border-emerald-500/65 bg-gradient-to-br from-emerald-500/15 via-orange-500/10 to-white dark:to-[#171C28] shadow-sm'
                        : isLatest
                        ? 'border-orange-500/40 bg-slate-50 dark:bg-[#171C28]'
                        : 'border-slate-200 dark:border-white/[0.06] bg-slate-50 dark:bg-[#171C28] hover:border-blue-500/40'
                    }`}
                  >
                    {isFresh && (
                      <>
                        <motion.div
                          aria-hidden="true"
                          initial={{ x: '-120%' }}
                          animate={{ x: '240%' }}
                          transition={{ duration: 1.4, ease: [0.16, 1, 0.3, 1], repeat: Infinity, repeatDelay: 1.6 }}
                          className="pointer-events-none absolute inset-y-0 left-0 w-1/2 bg-gradient-to-r from-transparent via-white/15 to-transparent -skew-x-12"
                        />
                        <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true">
                          {[
                            { x: 18, y: -14, color: 'bg-orange-400' },
                            { x: 96, y: -12, color: 'bg-sky-400' },
                            { x: 168, y: -16, color: 'bg-emerald-400' },
                            { x: 224, y: -10, color: 'bg-yellow-400' },
                            { x: 64, y: 24, color: 'bg-orange-500' },
                            { x: 190, y: 22, color: 'bg-blue-400' },
                          ].map((p, pIdx) => (
                            <motion.span
                              key={pIdx}
                              initial={{ opacity: 0, y: 12, scale: 0.4, rotate: 0 }}
                              animate={{
                                opacity: [0, 1, 0],
                                y: p.y,
                                scale: [0.5, 1.25, 0.5],
                                rotate: [0, 90, 180],
                              }}
                              transition={{
                                duration: 1.5,
                                repeat: Infinity,
                                repeatDelay: 0.5,
                                delay: pIdx * 0.14,
                              }}
                              style={{ left: p.x }}
                              className={`absolute top-4 h-1.5 w-1.5 rotate-45 ${p.color}`}
                            />
                          ))}
                        </div>
                      </>
                    )}

                    <div className="relative flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 font-semibold text-slate-950 dark:text-white">
                        <CheckCircle2
                          className={`h-3.5 w-3.5 shrink-0 ${
                            isFresh || isLatest ? 'text-emerald-500' : 'text-blue-500'
                          }`}
                        />
                        {d.nick}
                      </span>
                      <span className="font-mono-num text-[11px] text-slate-500 dark:text-slate-400">
                        {formatRelativeTimeEs(d.fecha)}
                      </span>
                    </div>

                    <div className="relative mt-1.5 flex items-center justify-between gap-2">
                      <p className="font-semibold text-orange-500 truncate">{d.producto}</p>
                      {typeof d.diamantes === 'number' && d.diamantes > 0 && (
                        <span className="inline-flex items-center gap-1 font-mono-num text-[11px] font-bold text-sky-600 dark:text-sky-400 shrink-0">
                          <Gem className="h-3 w-3" />
                          {d.diamantes.toLocaleString('es-CO')}
                        </span>
                      )}
                    </div>

                    <p className="relative text-slate-500 dark:text-slate-400 mt-1 font-mono-num">
                      Ref #{d.ref} · {d.region} · {d.origen === 'canje' ? 'Canje' : 'Compra'}
                    </p>
                  </motion.button>
                );
              })}
            </AnimatePresence>
          </div>
        )}
      </section>

      {/* Catálogo por región */}
      <section id="catalogo-paquetes" className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <h2 className="font-display text-2xl sm:text-3xl font-bold text-slate-950 dark:text-white">
              Catálogo de Diamantes y Pases
            </h2>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
              Precios actualizados en pesos colombianos (COP). Elige tu región y verifica tu ID.
            </p>
          </div>

          {/* Segmented filter buttons */}
          <div
            role="tablist"
            aria-label="Filtrar por región"
            className="inline-flex items-center gap-1 rounded-xl bg-slate-200/70 dark:bg-[#171C28] p-1 self-start"
          >
            {(['Todas', 'Colombia', 'LATAM'] as const).map((region) => (
              <button
                key={region}
                type="button"
                role="tab"
                aria-selected={regionFilter === region}
                onClick={() => {
                  playTone('click');
                  setRegionFilter(region);
                }}
                className={`min-h-[38px] rounded-lg px-4 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  regionFilter === region
                    ? 'bg-white dark:bg-orange-500 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {region}
              </button>
            ))}
          </div>
        </div>

        {loading ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
            {[1, 2, 3, 4, 5, 6].map((idx) => (
              <div
                key={idx}
                className="rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#11151E] p-5 space-y-4 animate-pulse"
              >
                <div className="aspect-[4/3] rounded-xl bg-slate-200 dark:bg-white/[0.06]" />
                <div className="h-5 w-2/3 rounded bg-slate-200 dark:bg-white/[0.06]" />
                <div className="h-4 w-1/2 rounded bg-slate-200 dark:bg-white/[0.06]" />
                <div className="h-11 w-full rounded-xl bg-slate-200 dark:bg-white/[0.06]" />
              </div>
            ))}
          </div>
        ) : filteredProducts.length === 0 ? (
          <div className="rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#11151E] p-10 text-center">
            <p className="text-base font-semibold text-slate-900 dark:text-white">
              No hay paquetes activos para esta región
            </p>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
              Cambia el filtro a Todas o vuelve en unos minutos.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
            {filteredProducts.map((product) => {
              const imgSrc =
                product.image_key === 'booyah'
                  ? GENERATED_IMAGES.packBooyah
                  : GENERATED_IMAGES.packDiamonds;
              return (
                <motion.article
                  key={product.id}
                  whileHover={{ y: -2 }}
                  transition={{ duration: 0.18 }}
                  className="flex flex-col rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#11151E] overflow-hidden"
                >
                  <div className="aspect-[4/3] bg-[#0E121A] overflow-hidden">
                    {!imgErrors[product.id] ? (
                      <img
                        src={imgSrc}
                        alt={product.nombre}
                        referrerPolicy="no-referrer"
                        onError={() => setImgErrors((prev) => ({ ...prev, [product.id]: true }))}
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <div className="h-full w-full flex items-center justify-center bg-gradient-to-br from-slate-900 to-blue-950">
                        <Sparkles className="h-10 w-10 text-blue-400" />
                      </div>
                    )}
                  </div>

                  <div className="flex flex-1 flex-col justify-between p-5 space-y-4">
                    <div>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {product.region}
                        {product.diamantes > 0 ? ` · ${product.diamantes.toLocaleString('es-CO')} Diamantes` : ' · Membresía / Pase'}
                      </p>
                      <h3 className="mt-1 font-display text-lg font-bold text-slate-950 dark:text-white">
                        {product.nombre}
                      </h3>
                    </div>

                    <div className="flex items-end justify-between gap-3 pt-2 border-t border-slate-100 dark:border-white/[0.06]">
                      <div>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">Precio final</p>
                        <p className="font-mono-num text-xl font-bold text-slate-950 dark:text-white">
                          {formatCop(product.precio_venta_cop)}
                        </p>
                      </div>

                      <button
                        type="button"
                        onClick={() => {
                          playTone('click');
                          onSelectProduct(product);
                        }}
                        className="min-h-[44px] rounded-xl bg-orange-500 px-4 py-2 text-xs font-semibold text-white hover:bg-orange-600 active:scale-[0.98] transition-all whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-500"
                      >
                        Recargar
                      </button>
                    </div>
                  </div>
                </motion.article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
