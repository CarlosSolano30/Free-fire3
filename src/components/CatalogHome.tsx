import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowDownAZ,
  ArrowDownNarrowWide,
  ArrowRight,
  ArrowUpDown,
  ArrowUpWideNarrow,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Crown,
  Flame,
  Gamepad2,
  Gem,
  Gift,
  Globe,
  History,
  LayoutGrid,
  List,
  Medal,
  PartyPopper,
  Radio,
  Search,
  ShieldCheck,
  Sparkles,
  Trophy,
  X,
  Zap,
} from 'lucide-react';
import type {
  CatalogCardCategory,
  CatalogFacets,
  CatalogProduct,
  CatalogSortOption,
  RecentDelivery,
  RechargeRankingResponse,
  VipSummaryLite,
} from '../types';
import { GENERATED_IMAGES } from '../styles/tokens';
import { formatCop } from '../utils/api';
import {
  fireCardSparkConfetti,
  fireDeliveryConfetti,
  fireFeedArrivalConfetti,
  formatRelativeTimeEs,
} from '../utils/celebration';
import { playRechargeSuccessSound, playTone } from '../utils/sound';
import { useToast } from '../contexts/ToastContext';
import { AccountSyncBanner } from './AccountSyncBanner';

export interface CatalogFilterState {
  type: 'all' | 'game_topup' | 'gift_card';
  cardType: CatalogCardCategory;
  brand: string;
  region: string;
  q: string;
  sort: CatalogSortOption;
}

interface CatalogHomeProps {
  products: CatalogProduct[];
  total: number;
  facets: CatalogFacets | null;
  filters: CatalogFilterState;
  onChangeFilters: (next: CatalogFilterState) => void;
  onLoadMore: () => void;
  loading: boolean;
  loadingMore: boolean;
  autoDeliveryEnabled: boolean;
  deliveries: RecentDelivery[];
  rankingData: RechargeRankingResponse | null;
  vipSummary?: VipSummaryLite | null;
  onSelectProduct: (product: CatalogProduct) => void;
  onGoDynamics: () => void;
  onGoVip?: () => void;
  onGoOrdersLookup: () => void;
}

function brandArtworkGradient(brand?: string, isGiftCard?: boolean): string {
  switch ((brand || '').toLowerCase()) {
    case 'steam':
      return 'from-slate-900 via-indigo-950 to-sky-900';
    case 'netflix':
      return 'from-zinc-950 via-red-950 to-rose-900';
    case 'roblox':
      return 'from-slate-900 via-zinc-800 to-cyan-900';
    case 'playstation':
      return 'from-blue-950 via-indigo-900 to-sky-800';
    case 'xbox':
      return 'from-emerald-950 via-green-900 to-teal-900';
    case 'google play':
      return 'from-slate-900 via-teal-950 to-amber-900';
    case 'mobile legends':
      return 'from-indigo-950 via-blue-950 to-amber-900';
    case 'pubg mobile':
      return 'from-stone-950 via-amber-950 to-orange-900';
    case 'valorant':
      return 'from-zinc-950 via-rose-950 to-red-900';
    case 'call of duty':
      return 'from-neutral-950 via-slate-900 to-orange-950';
    case 'genshin impact':
      return 'from-indigo-950 via-sky-950 to-teal-900';
    case 'brawl stars':
      return 'from-amber-950 via-orange-900 to-yellow-900';
    default:
      return isGiftCard
        ? 'from-slate-900 via-orange-950 to-amber-900'
        : 'from-slate-950 via-blue-950 to-indigo-950';
  }
}

export function CatalogHome({
  products,
  total,
  facets,
  filters,
  onChangeFilters,
  onLoadMore,
  loading,
  loadingMore,
  autoDeliveryEnabled,
  deliveries,
  rankingData,
  vipSummary,
  onSelectProduct,
  onGoDynamics,
  onGoVip,
  onGoOrdersLookup,
}: CatalogHomeProps) {
  const { showToast } = useToast();
  const [searchDraft, setSearchDraft] = useState(filters.q);
  const [feedFilter, setFeedFilter] = useState<'todas' | 'compra' | 'canje'>('todas');
  const [viewMode, setViewMode] = useState<'grid' | 'list'>(() => {
    if (typeof window === 'undefined') return 'grid';
    try {
      return window.localStorage.getItem('booyahdrop_catalog_view_v2') === 'list' ? 'list' : 'grid';
    } catch {
      return 'grid';
    }
  });
  const [expandedBrands, setExpandedBrands] = useState<Record<string, boolean>>({});
  const [imgErrors, setImgErrors] = useState<Record<string, boolean>>({});
  const [showAllBrands, setShowAllBrands] = useState(false);
  const [highlightedRef, setHighlightedRef] = useState<string | null>(null);
  const [recentBanner, setRecentBanner] = useState<RecentDelivery | null>(null);
  const [, setTimeTick] = useState(0);
  const seenRefsRef = useRef<Set<string> | null>(null);
  const feedContainerRef = useRef<HTMLElement | null>(null);
  const filtersRef = useRef(filters);
  filtersRef.current = filters;

  const notifyFilter = (title: string, description?: string) => {
    showToast({
      title,
      description,
      variant: 'info',
      durationMs: 2200,
      dedupeKey: 'catalog-filter',
    });
  };

  const changeViewMode = (mode: 'grid' | 'list') => {
    if (mode === viewMode) return;
    playTone('click');
    setViewMode(mode);
    try {
      window.localStorage.setItem('booyahdrop_catalog_view_v2', mode);
    } catch {
      // Ignorar si localStorage no está disponible
    }
    notifyFilter(
      mode === 'list' ? 'Vista de lista compacta activada' : 'Vista mini-tarjetas activada'
    );
  };

  useEffect(() => {
    setSearchDraft(filters.q);
  }, [filters.q]);

  useEffect(() => {
    if (searchDraft === filtersRef.current.q) return;
    const timer = setTimeout(() => {
      onChangeFilters({
        ...filtersRef.current,
        q: searchDraft,
      });
    }, 280);
    return () => clearTimeout(timer);
  }, [searchDraft, onChangeFilters]);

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
      playRechargeSuccessSound();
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

  // Agrupar marcas de facetas filtradas según pestaña activa (Todos / Juegos / Tarjetas de Regalo)
  const availableBrands = useMemo(() => {
    if (!facets?.brands) return [];
    const map = new Map<string, number>();
    for (const entry of facets.brands) {
      if (filters.type !== 'all' && entry.product_type !== filters.type) continue;
      map.set(entry.brand, (map.get(entry.brand) || 0) + entry.count);
    }
    return Array.from(map.entries())
      .map(([brand, count]) => ({ brand, count }))
      .sort((a, b) => {
        if (a.brand === 'Free Fire' && b.brand !== 'Free Fire') return -1;
        if (b.brand === 'Free Fire' && a.brand !== 'Free Fire') return 1;
        return b.count - a.count || a.brand.localeCompare(b.brand);
      });
  }, [facets?.brands, filters.type]);

  const availableRegions = useMemo(() => {
    return facets?.regions || [
      { region: 'Colombia', count: 0 },
      { region: 'LATAM', count: 0 },
    ];
  }, [facets?.regions]);

  // Agrupar productos renderizados por Juego/Marca y luego organizar por Región
  const groupedCatalog = useMemo(() => {
    const regionPriority = (region: string): number => {
      switch (region.toLowerCase()) {
        case 'colombia':
          return 0;
        case 'latam':
          return 1;
        case 'global':
          return 2;
        case 'usa':
          return 3;
        case 'méxico':
        case 'mexico':
          return 4;
        case 'brasil':
          return 5;
        case 'europa':
          return 6;
        default:
          return 10;
      }
    };

    const groupMap = new Map<
      string,
      {
        brand: string;
        productType: string;
        items: CatalogProduct[];
        regions: string[];
      }
    >();

    for (const prod of products) {
      const brandName = (prod.brand || (prod.product_type === 'gift_card' ? 'Tarjetas Digitales' : 'Otros Juegos')).trim();
      let existing = groupMap.get(brandName);
      if (!existing) {
        existing = {
          brand: brandName,
          productType: prod.product_type || 'game_topup',
          items: [],
          regions: [],
        };
        groupMap.set(brandName, existing);
      }
      existing.items.push(prod);
      if (prod.region && !existing.regions.includes(prod.region)) {
        existing.regions.push(prod.region);
      }
    }

    const groups = Array.from(groupMap.values());
    for (const g of groups) {
      g.regions.sort((a, b) => regionPriority(a) - regionPriority(b) || a.localeCompare(b));
      if (filters.sort === 'recommended') {
        g.items.sort(
          (a, b) =>
            regionPriority(a.region) - regionPriority(b.region) ||
            a.region.localeCompare(b.region) ||
            a.precio_venta_cop - b.precio_venta_cop
        );
      }
    }
    return groups;
  }, [products, filters.sort]);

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
    playRechargeSuccessSound();
    setHighlightedRef(delivery.ref);
    setRecentBanner(delivery);
    fireCardSparkConfetti(e.currentTarget);
  };

  const triggerLatestGrandCelebration = () => {
    if (deliveries.length === 0) return;
    const latest = deliveries[0];
    playRechargeSuccessSound();
    setHighlightedRef(latest.ref);
    setRecentBanner(latest);
    fireDeliveryConfetti();
  };

  const rankingRows = rankingData?.ranking || [];
  const rankingStats = rankingData?.stats || { totalOrders: 0, totalDiamonds: 0, uniquePlayers: 0 };
  const hasMore = products.length < total;
  const activeFilterCount =
    (filters.type !== 'all' ? 1 : 0) +
    (filters.cardType !== 'all' ? 1 : 0) +
    (filters.brand !== 'Todas' ? 1 : 0) +
    (filters.region !== 'Todas' ? 1 : 0) +
    (filters.q.trim() ? 1 : 0) +
    (filters.sort !== 'recommended' ? 1 : 0);

  const sortOptions: Array<{
    id: CatalogSortOption;
    label: string;
    shortLabel: string;
    icon: React.ReactNode;
  }> = [
    { id: 'recommended', label: 'Recomendados', shortLabel: 'Recomendados', icon: <ArrowUpDown className="h-3.5 w-3.5" /> },
    { id: 'popular', label: 'Más populares', shortLabel: 'Populares', icon: <Flame className="h-3.5 w-3.5" /> },
    { id: 'price_asc', label: 'Precio: menor a mayor', shortLabel: 'Menor precio', icon: <ArrowDownNarrowWide className="h-3.5 w-3.5" /> },
    { id: 'price_desc', label: 'Precio: mayor a menor', shortLabel: 'Mayor precio', icon: <ArrowUpWideNarrow className="h-3.5 w-3.5" /> },
    { id: 'name_asc', label: 'Nombre A–Z', shortLabel: 'A–Z', icon: <ArrowDownAZ className="h-3.5 w-3.5" /> },
  ];

  const cardTypeOptions: Array<{ id: CatalogCardCategory; label: string; count?: number }> = [
    { id: 'gaming', label: 'Gaming y Consolas', count: facets?.cardTypes?.gaming },
    { id: 'stores', label: 'Tiendas y Apps', count: facets?.cardTypes?.stores },
    { id: 'streaming', label: 'Streaming y Social', count: facets?.cardTypes?.streaming },
    { id: 'prepaid', label: 'Pagos y Prepago', count: facets?.cardTypes?.prepaid },
  ];

  const activeSortLabel = sortOptions.find((opt) => opt.id === filters.sort)?.label || 'Recomendados';

  return (
    <div className="mx-auto max-w-[1200px] px-4 sm:px-6 py-5 sm:py-7 space-y-6">
      {/* Hero Storefront compacto y equilibrado */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        <div className="lg:col-span-7 flex flex-col justify-center space-y-3">
          <p className="text-xs font-medium text-blue-600 dark:text-blue-400">
            Free Fire, Juegos Globales y Tarjetas Digitales · Pago en COP
          </p>
          <h1 className="font-display text-3xl sm:text-4xl font-extrabold tracking-tight text-slate-950 dark:text-white text-balance leading-[1.1]">
            Diamantes, Juegos y Tarjetas de Regalo al instante
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed max-w-xl">
            Recarga Free Fire y decenas de juegos por ID o compra pines Steam, Roblox, Netflix,
            PlayStation, Xbox y Google Play pagando en pesos colombianos por Bre-B.
          </p>
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="button"
              onClick={scrollToCatalog}
              className="min-h-[42px] inline-flex items-center gap-1.5 rounded-xl bg-orange-500 px-4 py-2 text-xs sm:text-sm font-semibold text-white hover:bg-orange-600 active:scale-[0.98] transition-all whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-500"
            >
              Explorar catálogo
              <ArrowRight className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => {
                playTone('click');
                onGoOrdersLookup();
              }}
              className="min-h-[42px] inline-flex items-center gap-1.5 rounded-xl border border-orange-500/40 bg-orange-500/10 px-3.5 py-2 text-xs sm:text-sm font-semibold text-orange-600 dark:text-orange-300 hover:bg-orange-500/20 transition-colors whitespace-nowrap shrink-0"
            >
              <History className="h-3.5 w-3.5" />
              Historial por ID
            </button>
            <button
              type="button"
              onClick={() => {
                playTone('click');
                onGoDynamics();
              }}
              className="min-h-[42px] inline-flex items-center gap-1.5 rounded-xl border border-slate-300 dark:border-white/[0.14] bg-white dark:bg-[#11151E] px-3.5 py-2 text-xs sm:text-sm font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-[#171C28] transition-colors whitespace-nowrap shrink-0"
            >
              Ruleta y minijuegos
            </button>
            {onGoVip && (
              <button
                type="button"
                onClick={() => {
                  playTone('click');
                  onGoVip();
                }}
                className="min-h-[42px] inline-flex items-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3.5 py-2 text-xs sm:text-sm font-semibold text-amber-700 dark:text-amber-300 hover:bg-amber-500/20 transition-colors whitespace-nowrap shrink-0"
              >
                <Crown className="h-3.5 w-3.5" />
                {vipSummary
                  ? `Club VIP · ${vipSummary.tierName}${vipSummary.claimableCount > 0 ? ` (${vipSummary.claimableCount})` : ''}`
                  : 'Club VIP'}
              </button>
            )}
          </div>
        </div>

        <div className="lg:col-span-5 relative rounded-2xl overflow-hidden border border-slate-200 dark:border-white/[0.08] bg-[#11151E] min-h-[190px] lg:max-h-[250px]">
          {!imgErrors.hero ? (
            <img
              src={GENERATED_IMAGES.heroVault}
              alt="Cristales de diamantes Free Fire sobre piedra volcánica"
              referrerPolicy="no-referrer"
              onError={() => setImgErrors((prev) => ({ ...prev, hero: true }))}
              className="h-full w-full object-cover"
            />
          ) : (
            <div className="h-full w-full min-h-[190px] bg-gradient-to-br from-slate-900 via-[#11151E] to-blue-950 flex items-center justify-center p-6">
              <Sparkles className="h-10 w-10 text-orange-500" />
            </div>
          )}
          <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/25 to-transparent flex items-end p-4">
            <div className="text-white">
              <p className="text-[11px] font-medium text-blue-300">
                {autoDeliveryEnabled ? 'Acreditación automática 24/7' : 'Orquestación directa por ID'}
              </p>
              <p className="font-display text-base sm:text-lg font-bold mt-0.5">
                Sin contraseñas · Despacho directo por Bre-B
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Franja compacta de 4 pilares */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-3 border-y border-slate-200 dark:border-white/[0.08] py-3.5">
        <div className="flex items-start gap-2.5">
          <CheckCircle2 className="h-4 w-4 text-blue-500 shrink-0 mt-0.5" />
          <div>
            <p className="text-xs font-semibold text-slate-900 dark:text-white">Validación real por ID</p>
            <p className="text-[11px] text-slate-600 dark:text-slate-400">Confirmas tu cuenta antes de pagar</p>
          </div>
        </div>
        <div className="flex items-start gap-2.5">
          <Zap className="h-4 w-4 text-orange-500 shrink-0 mt-0.5" />
          <div>
            <p className="text-xs font-semibold text-slate-900 dark:text-white">
              {autoDeliveryEnabled ? 'Auto-entrega inmediata' : 'Pago directo Bre-B'}
            </p>
            <p className="text-[11px] text-slate-600 dark:text-slate-400">
              {autoDeliveryEnabled
                ? 'Acreditación automática al verificar'
                : 'QR y llave oficial @CSO881'}
            </p>
          </div>
        </div>
        <div className="flex items-start gap-2.5">
          <ShieldCheck className="h-4 w-4 text-blue-500 shrink-0 mt-0.5" />
          <div>
            <p className="text-xs font-semibold text-slate-900 dark:text-white">Precios en pesos COP</p>
            <p className="text-[11px] text-slate-600 dark:text-slate-400">Precios competitivos sin sorpresas</p>
          </div>
        </div>
        <div className="flex items-start gap-2.5">
          <Sparkles className="h-4 w-4 text-orange-500 shrink-0 mt-0.5" />
          <div>
            <p className="text-xs font-semibold text-slate-900 dark:text-white">Fichas por cada recarga</p>
            <p className="text-[11px] text-slate-600 dark:text-slate-400">Canjea paquetes y suma boletas</p>
          </div>
        </div>
      </section>

      <AccountSyncBanner compact />

      {/* Feed en vivo de últimas entregas reales desde DB */}
      <section
        ref={feedContainerRef}
        aria-label="Últimas entregas"
        className="relative overflow-hidden rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#11151E] px-4 py-3.5 space-y-3"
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

      {/* Ranking público en vivo de recargas */}
      <section
        aria-label="Ranking en vivo de recargas"
        className="rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#11151E] p-4 sm:p-5 space-y-3.5"
      >
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="inline-flex h-8 w-8 items-center justify-center rounded-xl bg-amber-500/15 text-amber-500">
                <Trophy className="h-4 w-4" />
              </span>
              <h2 className="font-display text-lg sm:text-xl font-bold text-slate-950 dark:text-white">
                Ranking en vivo de Recargas
              </h2>
              <span className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500/12 px-2.5 py-1 text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                Actualizado en vivo
              </span>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              Top jugadores verificados por diamantes y recargas acreditadas en la plataforma. Se actualiza automáticamente con cada entrega.
            </p>
          </div>

          <div className="grid grid-cols-3 gap-2.5 shrink-0">
            <div className="rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#090B10] px-3.5 py-2 text-center">
              <p className="text-[10px] text-slate-500">Recargas totales</p>
              <p className="font-mono-num text-sm font-extrabold text-slate-950 dark:text-white">
                {rankingStats.totalOrders.toLocaleString('es-CO')}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#090B10] px-3.5 py-2 text-center">
              <p className="text-[10px] text-slate-500">Diamantes enviados</p>
              <p className="font-mono-num text-sm font-extrabold text-sky-600 dark:text-sky-400">
                {rankingStats.totalDiamonds.toLocaleString('es-CO')}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#090B10] px-3.5 py-2 text-center">
              <p className="text-[10px] text-slate-500">Jugadores</p>
              <p className="font-mono-num text-sm font-extrabold text-orange-500">
                {rankingStats.uniquePlayers.toLocaleString('es-CO')}
              </p>
            </div>
          </div>
        </div>

        {rankingRows.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-200 dark:border-white/[0.1] bg-slate-50/70 dark:bg-[#090B10]/60 px-5 py-6 text-center space-y-2">
            <p className="text-sm font-semibold text-slate-900 dark:text-white">
              Tabla de posiciones abierta · Sé el #1 del ranking hoy
            </p>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              Apenas se apruebe y acredite la primera recarga, aparecerá aquí automáticamente en tiempo real.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {rankingRows.map((item) => {
              const isTop1 = item.rank === 1;
              const isTop2 = item.rank === 2;
              const isTop3 = item.rank === 3;
              return (
                <div
                  key={`${item.rank}-${item.playerIdMasked}`}
                  className={`flex items-center justify-between gap-3 rounded-xl border px-4 py-3 transition-colors ${
                    isTop1
                      ? 'border-amber-500/45 bg-gradient-to-r from-amber-500/12 to-orange-500/5'
                      : isTop2
                      ? 'border-slate-300 dark:border-slate-500/35 bg-slate-50 dark:bg-[#171C28]'
                      : isTop3
                      ? 'border-orange-700/30 bg-orange-500/5'
                      : 'border-slate-200 dark:border-white/[0.06] bg-slate-50/60 dark:bg-[#171C28]/60'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span
                      className={`inline-flex h-9 w-9 items-center justify-center rounded-xl font-mono-num text-xs font-extrabold shrink-0 ${
                        isTop1
                          ? 'bg-amber-500 text-slate-950'
                          : isTop2
                          ? 'bg-slate-300 dark:bg-slate-600 text-slate-950 dark:text-white'
                          : isTop3
                          ? 'bg-orange-600 text-white'
                          : 'bg-slate-200 dark:bg-white/[0.08] text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      {isTop1 ? <Crown className="h-4 w-4" /> : isTop2 || isTop3 ? <Medal className="h-4 w-4" /> : `#${item.rank}`}
                    </span>
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-slate-950 dark:text-white truncate">
                        {item.nick}
                      </p>
                      <p className="text-[11px] font-mono-num text-slate-500 dark:text-slate-400">
                        ID {item.playerIdMasked} · {item.totalRecargas}{' '}
                        {item.totalRecargas === 1 ? 'recarga' : 'recargas'} · {formatRelativeTimeEs(item.ultimaRecarga)}
                      </p>
                    </div>
                  </div>

                  <div className="text-right shrink-0">
                    {item.totalDiamantes > 0 ? (
                      <>
                        <p className="inline-flex items-center gap-1 font-mono-num text-sm font-extrabold text-sky-600 dark:text-sky-400">
                          <Gem className="h-3.5 w-3.5" />
                          {item.totalDiamantes.toLocaleString('es-CO')}
                        </p>
                        <p className="text-[10px] text-slate-500">Diamantes</p>
                      </>
                    ) : (
                      <>
                        <p className="font-mono-num text-sm font-extrabold text-emerald-600 dark:text-emerald-400">
                          {item.totalRecargas} {item.totalRecargas === 1 ? 'recarga' : 'recargas'}
                        </p>
                        <p className="text-[10px] text-slate-500">{item.brand || 'Completada'}</p>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Catálogo compacto y organizado por juegos y regiones */}
      <section id="catalogo-paquetes" className="space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-xl sm:text-2xl font-bold text-slate-950 dark:text-white">
              Catálogo Organizado de Juegos y Tarjetas
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              Vista compacta agrupada por juego y región en pesos colombianos (COP).
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 self-start">
            <div
              role="tablist"
              aria-label="Filtrar por tipo de producto"
              className="inline-flex items-center gap-1 rounded-xl bg-slate-200/70 dark:bg-[#171C28] p-1"
            >
              {(
                [
                  { id: 'all', label: 'Todos', count: facets?.counts.all },
                  { id: 'game_topup', label: 'Juegos', count: facets?.counts.game_topup },
                  { id: 'gift_card', label: 'Tarjetas', count: facets?.counts.gift_card },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={filters.type === tab.id}
                  onClick={() => {
                    playTone('click');
                    onChangeFilters({
                      ...filters,
                      type: tab.id,
                      cardType: tab.id === 'game_topup' ? 'all' : filters.cardType,
                      brand: 'Todas',
                    });
                    notifyFilter(`Categoría: ${tab.label}`);
                  }}
                  className={`min-h-[34px] inline-flex items-center gap-1 rounded-lg px-3 py-1 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                    filters.type === tab.id
                      ? 'bg-white dark:bg-blue-600 text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <span>{tab.label}</span>
                  {typeof tab.count === 'number' && tab.count > 0 && (
                    <span className="font-mono-num text-[10px] opacity-80">
                      ({tab.count.toLocaleString('es-CO')})
                    </span>
                  )}
                </button>
              ))}
            </div>

            <div
              role="group"
              aria-label="Cambiar vista del catálogo"
              className="inline-flex items-center gap-1 rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-200/70 dark:bg-[#171C28] p-1"
            >
              <button
                type="button"
                aria-label="Vista en mini tarjetas"
                aria-pressed={viewMode === 'grid'}
                onClick={() => changeViewMode('grid')}
                className={`min-h-[34px] inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-500 ${
                  viewMode === 'grid'
                    ? 'bg-white dark:bg-[#090B10] text-orange-600 dark:text-orange-400 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <LayoutGrid className="h-3.5 w-3.5" />
                <span>Mini</span>
              </button>
              <button
                type="button"
                aria-label="Vista en lista compacta"
                aria-pressed={viewMode === 'list'}
                onClick={() => changeViewMode('list')}
                className={`min-h-[34px] inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-500 ${
                  viewMode === 'list'
                    ? 'bg-white dark:bg-[#090B10] text-orange-600 dark:text-orange-400 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <List className="h-3.5 w-3.5" />
                <span>Lista</span>
              </button>
            </div>
          </div>
        </div>

        {/* Barra compacta de búsqueda y filtros por Juego, Región y Orden */}
        <div className="rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#11151E] p-3.5 space-y-2.5">
          <div className="grid grid-cols-1 md:grid-cols-12 gap-2">
            <div className="md:col-span-5 relative">
              <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                aria-label="Buscar juego, tarjeta de regalo o SKU"
                placeholder="Buscar Free Fire, Mobile Legends, Roblox, Steam..."
                value={searchDraft}
                onChange={(e) => setSearchDraft(e.target.value)}
                className="min-h-[38px] w-full rounded-xl border border-slate-300 dark:border-white/[0.12] bg-slate-50 dark:bg-[#090B10] pl-9 pr-8 text-xs text-slate-900 dark:text-white focus:border-orange-500 focus:outline-none"
              />
              {searchDraft && (
                <button
                  type="button"
                  aria-label="Limpiar búsqueda"
                  onClick={() => setSearchDraft('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 dark:hover:text-white"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            <div className="md:col-span-3">
              <select
                aria-label="Filtrar por juego o marca de tarjeta"
                value={filters.brand}
                onChange={(e) => {
                  const nextBrand = e.target.value;
                  playTone('click');
                  onChangeFilters({ ...filters, brand: nextBrand });
                  notifyFilter(
                    nextBrand === 'Todas' ? 'Mostrando todas las marcas' : `Marca: ${nextBrand}`
                  );
                }}
                className="min-h-[38px] w-full rounded-xl border border-slate-300 dark:border-white/[0.12] bg-slate-50 dark:bg-[#090B10] px-3 text-xs font-semibold text-slate-900 dark:text-white focus:border-orange-500 focus:outline-none"
              >
                <option value="Todas">
                  Todos los juegos/marcas ({availableBrands.length})
                </option>
                {availableBrands.map((b) => (
                  <option key={b.brand} value={b.brand}>
                    {b.brand} ({b.count.toLocaleString('es-CO')})
                  </option>
                ))}
              </select>
            </div>

            <div className="md:col-span-2">
              <select
                aria-label="Filtrar por región"
                value={filters.region}
                onChange={(e) => {
                  const nextRegion = e.target.value;
                  playTone('click');
                  onChangeFilters({ ...filters, region: nextRegion });
                  notifyFilter(
                    nextRegion === 'Todas' ? 'Todas las regiones' : `Región: ${nextRegion}`
                  );
                }}
                className="min-h-[38px] w-full rounded-xl border border-slate-300 dark:border-white/[0.12] bg-slate-50 dark:bg-[#090B10] px-3 text-xs font-semibold text-slate-900 dark:text-white focus:border-orange-500 focus:outline-none"
              >
                <option value="Todas">Todas las regiones</option>
                {availableRegions.map((r) => (
                  <option key={r.region} value={r.region}>
                    {r.region} {r.count > 0 ? `(${r.count.toLocaleString('es-CO')})` : ''}
                  </option>
                ))}
              </select>
            </div>

            <div className="md:col-span-2">
              <select
                aria-label="Ordenar catálogo"
                value={filters.sort}
                onChange={(e) => {
                  const nextSort = e.target.value as CatalogSortOption;
                  const label = sortOptions.find((o) => o.id === nextSort)?.label || nextSort;
                  playTone('click');
                  onChangeFilters({ ...filters, sort: nextSort });
                  notifyFilter(`Orden: ${label}`);
                }}
                className="min-h-[38px] w-full rounded-xl border border-slate-300 dark:border-white/[0.12] bg-slate-50 dark:bg-[#090B10] px-3 text-xs font-semibold text-slate-900 dark:text-white focus:border-orange-500 focus:outline-none"
              >
                {sortOptions.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    Orden: {opt.shortLabel}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Fila compacta de accesos rápidos: Región, Tipo de tarjeta y Directorio */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-white/[0.06]">
            {availableRegions.length > 0 && (
              <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 max-w-full">
                <Globe className="h-3.5 w-3.5 text-blue-500 shrink-0" />
                <button
                  type="button"
                  aria-pressed={filters.region === 'Todas'}
                  onClick={() => {
                    playTone('click');
                    onChangeFilters({ ...filters, region: 'Todas' });
                    notifyFilter('Todas las regiones');
                  }}
                  className={`min-h-[28px] rounded-md px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap shrink-0 transition-colors ${
                    filters.region === 'Todas'
                      ? 'bg-blue-600 text-white'
                      : 'bg-slate-100 dark:bg-[#171C28] text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-white/[0.1]'
                  }`}
                >
                  Todas
                </button>
                {availableRegions.slice(0, 8).map((r) => {
                  const active = filters.region.toLowerCase() === r.region.toLowerCase();
                  return (
                    <button
                      key={r.region}
                      type="button"
                      aria-pressed={active}
                      onClick={() => {
                        playTone('click');
                        const nextRegion = active ? 'Todas' : r.region;
                        onChangeFilters({
                          ...filters,
                          region: nextRegion,
                        });
                        notifyFilter(
                          nextRegion === 'Todas' ? 'Todas las regiones' : `Región: ${nextRegion}`
                        );
                      }}
                      className={`min-h-[28px] inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap shrink-0 transition-colors ${
                        active
                          ? 'bg-blue-600 text-white'
                          : 'bg-slate-100 dark:bg-[#171C28] text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-white/[0.1]'
                      }`}
                    >
                      <span>{r.region}</span>
                      {r.count > 0 && (
                        <span className="font-mono-num text-[10px] opacity-75">
                          {r.count.toLocaleString('es-CO')}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}

            {filters.type !== 'game_topup' && (
              <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 max-w-full">
                <Gift className="h-3.5 w-3.5 text-amber-500 shrink-0" />
                {cardTypeOptions.map((ct) => {
                  const active = filters.cardType === ct.id;
                  return (
                    <button
                      key={ct.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => {
                        playTone('click');
                        const nextCardType = active ? 'all' : ct.id;
                        onChangeFilters({
                          ...filters,
                          type: nextCardType !== 'all' ? 'gift_card' : filters.type,
                          cardType: nextCardType,
                          brand: 'Todas',
                        });
                        notifyFilter(
                          nextCardType === 'all'
                            ? 'Filtro de tarjeta desactivado'
                            : `Tipo de tarjeta: ${ct.label}`
                        );
                      }}
                      className={`min-h-[28px] inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap shrink-0 transition-colors ${
                        active
                          ? 'bg-amber-500 text-slate-950'
                          : 'bg-slate-100 dark:bg-[#171C28] text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-white/[0.1]'
                      }`}
                    >
                      <span>{ct.label}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Accesos rápidos de Juegos y Marcas */}
          {availableBrands.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 whitespace-nowrap shrink-0">
                  Juegos:
                </span>
                <button
                  type="button"
                  onClick={() => {
                    playTone('click');
                    onChangeFilters({ ...filters, brand: 'Todas' });
                    notifyFilter('Mostrando todas las marcas');
                  }}
                  className={`min-h-[28px] rounded-md px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap shrink-0 transition-colors ${
                    filters.brand === 'Todas'
                      ? 'bg-orange-500 text-white'
                      : 'bg-slate-100 dark:bg-[#171C28] text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-white/[0.1]'
                  }`}
                >
                  Todas ({availableBrands.length})
                </button>
                {availableBrands.slice(0, 10).map((b) => (
                  <button
                    key={b.brand}
                    type="button"
                    onClick={() => {
                      playTone('click');
                      const nextBrand =
                        filters.brand.toLowerCase() === b.brand.toLowerCase() ? 'Todas' : b.brand;
                      onChangeFilters({
                        ...filters,
                        brand: nextBrand,
                      });
                      notifyFilter(
                        nextBrand === 'Todas' ? 'Mostrando todas las marcas' : `Juego/Marca: ${nextBrand}`
                      );
                    }}
                    className={`min-h-[28px] inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap shrink-0 transition-colors ${
                      filters.brand.toLowerCase() === b.brand.toLowerCase()
                        ? 'bg-orange-500 text-white'
                        : 'bg-slate-100 dark:bg-[#171C28] text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-white/[0.1]'
                    }`}
                  >
                    <span>{b.brand}</span>
                    <span className="font-mono-num text-[10px] opacity-75">{b.count}</span>
                  </button>
                ))}
                {availableBrands.length > 10 && (
                  <button
                    type="button"
                    onClick={() => {
                      playTone('click');
                      setShowAllBrands((v) => !v);
                    }}
                    className="min-h-[28px] inline-flex items-center gap-1 rounded-md border border-slate-200 dark:border-white/[0.12] px-2 py-0.5 text-[11px] font-semibold text-slate-700 dark:text-slate-300 hover:border-orange-500/50 whitespace-nowrap shrink-0"
                  >
                    <span>{showAllBrands ? 'Ocultar' : `Más (${availableBrands.length})`}</span>
                    {showAllBrands ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
                  </button>
                )}
              </div>

              {showAllBrands && availableBrands.length > 10 && (
                <div className="rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#090B10] p-2.5 max-h-48 overflow-y-auto grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 lg:grid-cols-6 gap-1.5">
                  {availableBrands.map((b) => {
                    const active = filters.brand.toLowerCase() === b.brand.toLowerCase();
                    return (
                      <button
                        key={`dir-${b.brand}`}
                        type="button"
                        onClick={() => {
                          playTone('click');
                          const nextBrand = active ? 'Todas' : b.brand;
                          onChangeFilters({ ...filters, brand: nextBrand });
                          setShowAllBrands(false);
                          notifyFilter(
                            nextBrand === 'Todas' ? 'Mostrando todas las marcas' : `Juego/Marca: ${nextBrand}`
                          );
                        }}
                        className={`flex items-center justify-between gap-1.5 rounded-lg px-2 py-1 text-[11px] font-medium text-left transition-colors ${
                          active
                            ? 'bg-orange-500 text-white font-semibold'
                            : 'bg-white dark:bg-[#11151E] border border-slate-200/80 dark:border-white/[0.06] text-slate-700 dark:text-slate-300 hover:border-orange-500/50'
                        }`}
                      >
                        <span className="truncate">{b.brand}</span>
                        <span className="font-mono-num text-[10px] opacity-75 shrink-0">{b.count}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400 pt-1.5 border-t border-slate-100 dark:border-white/[0.06]">
            <span className="font-mono-num">
              {products.length.toLocaleString('es-CO')} de {total.toLocaleString('es-CO')} productos ·{' '}
              {groupedCatalog.length} {groupedCatalog.length === 1 ? 'juego/marca' : 'juegos/marcas'} ·{' '}
              {activeSortLabel}
            </span>
            {activeFilterCount > 0 && (
              <button
                type="button"
                onClick={() => {
                  playTone('click');
                  setSearchDraft('');
                  onChangeFilters({
                    type: 'all',
                    cardType: 'all',
                    brand: 'Todas',
                    region: 'Todas',
                    q: '',
                    sort: 'recommended',
                  });
                  notifyFilter('Filtros restablecidos');
                }}
                className="font-semibold text-orange-500 hover:underline whitespace-nowrap shrink-0"
              >
                Limpiar filtros ({activeFilterCount})
              </button>
            )}
          </div>
        </div>

        {loading ? (
          viewMode === 'list' ? (
            <div className="space-y-1.5">
              {[1, 2, 3, 4, 5, 6].map((idx) => (
                <div
                  key={idx}
                  className="h-11 rounded-lg border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#11151E] animate-pulse"
                />
              ))}
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-2">
              {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((idx) => (
                <div
                  key={idx}
                  className="rounded-lg border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#11151E] p-2 space-y-2 animate-pulse"
                >
                  <div className="flex items-center gap-1.5">
                    <div className="h-6 w-6 rounded-md bg-slate-200 dark:bg-white/[0.06]" />
                    <div className="h-2.5 w-16 rounded bg-slate-200 dark:bg-white/[0.06]" />
                  </div>
                  <div className="h-3 w-full rounded bg-slate-200 dark:bg-white/[0.06]" />
                  <div className="h-6 w-full rounded bg-slate-200 dark:bg-white/[0.06]" />
                </div>
              ))}
            </div>
          )
        ) : products.length === 0 ? (
          <div className="rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#11151E] p-8 text-center space-y-2.5">
            <p className="text-sm font-semibold text-slate-900 dark:text-white">
              No encontramos productos con esos filtros
            </p>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              Prueba buscando otro juego, seleccionando otra región o limpiando los filtros activos.
            </p>
            {activeFilterCount > 0 && (
              <button
                type="button"
                onClick={() => {
                  playTone('click');
                  setSearchDraft('');
                  onChangeFilters({
                    type: 'all',
                    cardType: 'all',
                    brand: 'Todas',
                    region: 'Todas',
                    q: '',
                    sort: 'recommended',
                  });
                  notifyFilter('Filtros restablecidos');
                }}
                className="min-h-[38px] rounded-xl bg-orange-500 px-4 py-1.5 text-xs font-semibold text-white hover:bg-orange-600"
              >
                Ver todo el catálogo
              </button>
            )}
          </div>
        ) : (
          <AnimatePresence mode="wait">
            <motion.div
              key={`${viewMode}-${filters.type}-${filters.cardType}-${filters.brand}-${filters.region}-${filters.sort}-${filters.q}`}
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.16 }}
              className="space-y-4"
            >
              {groupedCatalog.map((group) => {
                const isGroupGiftCard = group.productType === 'gift_card';
                const isGroupFreeFire = group.brand.toLowerCase() === 'free fire';
                const focusedOnThisBrand =
                  filters.brand.toLowerCase() === group.brand.toLowerCase();
                const isMultiBrandBrowse =
                  groupedCatalog.length > 1 && filters.brand === 'Todas' && !filters.q.trim();
                const previewCap = viewMode === 'list' ? 8 : 12;
                const isExpanded =
                  !isMultiBrandBrowse || Boolean(expandedBrands[group.brand]);
                const visibleItems = isExpanded
                  ? group.items
                  : group.items.slice(0, previewCap);
                const hiddenCount = Math.max(0, group.items.length - visibleItems.length);

                // Agrupar los ítems visibles por Región para mantener orden visual claro
                const regionBuckets: Array<{ region: string; items: CatalogProduct[] }> = [];
                const regionMap = new Map<string, CatalogProduct[]>();
                for (const item of visibleItems) {
                  const reg = item.region || 'Global';
                  let arr = regionMap.get(reg);
                  if (!arr) {
                    arr = [];
                    regionMap.set(reg, arr);
                    regionBuckets.push({ region: reg, items: arr });
                  }
                  arr.push(item);
                }
                const showRegionSubheaders =
                  filters.region === 'Todas' && regionBuckets.length > 1;

                return (
                  <section
                    key={group.brand}
                    aria-label={`${group.brand} por región`}
                    className="rounded-xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#11151E] p-3 space-y-2.5"
                  >
                    {/* Cabecera compacta por Juego / Marca + Regiones disponibles */}
                    <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-100 dark:border-white/[0.06]">
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className={`inline-flex h-7 w-7 items-center justify-center rounded-lg bg-gradient-to-br ${brandArtworkGradient(
                            group.brand,
                            isGroupGiftCard
                          )} text-white shrink-0`}
                        >
                          {isGroupGiftCard ? (
                            <Gift className="h-3.5 w-3.5 text-amber-300" />
                          ) : isGroupFreeFire ? (
                            <Gem className="h-3.5 w-3.5 text-sky-300" />
                          ) : (
                            <Gamepad2 className="h-3.5 w-3.5 text-sky-300" />
                          )}
                        </span>
                        <div className="min-w-0 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                          <h3 className="font-display text-sm font-bold text-slate-950 dark:text-white truncate">
                            {group.brand}
                          </h3>
                          <span className="font-mono-num text-[11px] text-slate-500 dark:text-slate-400">
                            {group.items.length} {group.items.length === 1 ? 'paquete' : 'paquetes'}
                          </span>
                          <span className="hidden sm:inline text-[11px] text-slate-400 dark:text-slate-500 truncate">
                            · {group.regions.slice(0, 4).join(' · ')}
                            {group.regions.length > 4 ? ` (+${group.regions.length - 4})` : ''}
                          </span>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-1 shrink-0">
                        {group.regions.length > 1 &&
                          filters.region === 'Todas' &&
                          group.regions.slice(0, 3).map((reg) => (
                            <button
                              key={`${group.brand}-${reg}`}
                              type="button"
                              onClick={() => {
                                playTone('click');
                                onChangeFilters({
                                  ...filters,
                                  brand: group.brand,
                                  region: reg,
                                });
                                notifyFilter(`${group.brand} · ${reg}`);
                              }}
                              className="min-h-[26px] rounded-md border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#090B10] px-2 py-0.5 text-[10px] font-semibold text-slate-600 dark:text-slate-300 hover:border-blue-500/50 hover:text-blue-500 transition-colors whitespace-nowrap"
                            >
                              {reg}
                            </button>
                          ))}

                        {isMultiBrandBrowse && group.items.length > previewCap && (
                          <button
                            type="button"
                            onClick={() => {
                              playTone('click');
                              setExpandedBrands((prev) => ({
                                ...prev,
                                [group.brand]: !prev[group.brand],
                              }));
                            }}
                            className="min-h-[26px] rounded-md border border-slate-200 dark:border-white/[0.12] px-2 py-0.5 text-[10px] font-semibold text-slate-700 dark:text-slate-300 hover:border-orange-500/50 whitespace-nowrap"
                          >
                            {isExpanded ? 'Minimizar' : `+${hiddenCount} más`}
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => {
                            playTone('click');
                            const nextBrand = focusedOnThisBrand ? 'Todas' : group.brand;
                            onChangeFilters({ ...filters, brand: nextBrand });
                            notifyFilter(
                              nextBrand === 'Todas'
                                ? 'Mostrando todos los juegos y marcas'
                                : `Mostrando solo ${group.brand}`
                            );
                          }}
                          className="min-h-[26px] rounded-md border border-orange-500/35 bg-orange-500/10 px-2 py-0.5 text-[10px] font-semibold text-orange-600 dark:text-orange-300 hover:bg-orange-500/20 transition-colors whitespace-nowrap"
                        >
                          {focusedOnThisBrand ? 'Ver todos' : `Solo ${group.brand}`}
                        </button>
                      </div>
                    </div>

                    <div className="space-y-2.5">
                      {regionBuckets.map((bucket) => (
                        <div key={`${group.brand}-${bucket.region}`} className="space-y-1.5">
                          {showRegionSubheaders && (
                            <div className="flex items-center justify-between text-[11px] font-semibold text-slate-500 dark:text-slate-400 px-0.5">
                              <span>
                                {bucket.region} · {bucket.items.length}{' '}
                                {bucket.items.length === 1 ? 'opción' : 'opciones'}
                              </span>
                            </div>
                          )}

                          {viewMode === 'list' ? (
                            <div className="divide-y divide-slate-100 dark:divide-white/[0.05]">
                              {bucket.items.map((product) => {
                                const isGiftCard =
                                  product.product_type === 'gift_card' ||
                                  product.image_key === 'giftcard';
                                const isFreeFire =
                                  (product.brand || 'Free Fire').toLowerCase() === 'free fire';
                                const imgSrc =
                                  product.image_key === 'booyah'
                                    ? GENERATED_IMAGES.packBooyah
                                    : GENERATED_IMAGES.packDiamonds;
                                return (
                                  <article
                                    key={product.id}
                                    onClick={() => {
                                      playTone('click');
                                      onSelectProduct(product);
                                    }}
                                    className="group cursor-pointer flex items-center justify-between gap-2 py-1.5 px-1.5 rounded-lg hover:bg-slate-50 dark:hover:bg-white/[0.03] transition-colors"
                                  >
                                    <div className="flex items-center gap-2 min-w-0 flex-1">
                                      <div className="h-7 w-7 rounded-md bg-[#0E121A] overflow-hidden shrink-0">
                                        {isGiftCard || !isFreeFire ? (
                                          <div
                                            className={`h-full w-full flex items-center justify-center bg-gradient-to-br ${brandArtworkGradient(
                                              product.brand,
                                              isGiftCard
                                            )} text-white`}
                                          >
                                            {isGiftCard ? (
                                              <Gift className="h-3.5 w-3.5 text-amber-300" />
                                            ) : (
                                              <Gamepad2 className="h-3.5 w-3.5 text-sky-300" />
                                            )}
                                          </div>
                                        ) : !imgErrors[product.id] ? (
                                          <img
                                            src={imgSrc}
                                            alt={product.nombre}
                                            referrerPolicy="no-referrer"
                                            onError={() =>
                                              setImgErrors((prev) => ({
                                                ...prev,
                                                [product.id]: true,
                                              }))
                                            }
                                            className="h-full w-full object-cover"
                                          />
                                        ) : (
                                          <div className="h-full w-full flex items-center justify-center bg-slate-900">
                                            <Sparkles className="h-3.5 w-3.5 text-blue-400" />
                                          </div>
                                        )}
                                      </div>

                                      <div className="min-w-0 flex-1">
                                        <h4 className="text-xs font-semibold text-slate-950 dark:text-white group-hover:text-orange-500 transition-colors truncate">
                                          {product.nombre}
                                        </h4>
                                        <p className="text-[10px] text-slate-500 dark:text-slate-400 flex items-center gap-1 truncate">
                                          <span className="font-medium text-blue-600 dark:text-blue-400">
                                            {product.region}
                                          </span>
                                          <span aria-hidden="true">·</span>
                                          {product.diamantes > 0 && !isGiftCard ? (
                                            <span className="font-mono-num">
                                              {product.diamantes.toLocaleString('es-CO')} diamantes
                                            </span>
                                          ) : (
                                            <span>{isGiftCard ? 'PIN' : 'Directo ID'}</span>
                                          )}
                                        </p>
                                      </div>
                                    </div>

                                    <div className="flex items-center gap-2 shrink-0">
                                      <span className="font-mono-num text-xs font-extrabold text-slate-950 dark:text-white tabular-nums">
                                        {formatCop(product.precio_venta_cop)}
                                      </span>
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          playTone('click');
                                          onSelectProduct(product);
                                        }}
                                        className="min-h-[28px] inline-flex items-center gap-1 rounded-md bg-orange-500 px-2.5 py-1 text-[10px] font-semibold text-white hover:bg-orange-600 transition-colors whitespace-nowrap shrink-0"
                                      >
                                        <span>{isGiftCard ? 'Comprar' : 'Recargar'}</span>
                                      </button>
                                    </div>
                                  </article>
                                );
                              })}
                            </div>
                          ) : (
                            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-2">
                              {bucket.items.map((product) => {
                                const isGiftCard =
                                  product.product_type === 'gift_card' ||
                                  product.image_key === 'giftcard';
                                const isFreeFire =
                                  (product.brand || 'Free Fire').toLowerCase() === 'free fire';
                                const imgSrc =
                                  product.image_key === 'booyah'
                                    ? GENERATED_IMAGES.packBooyah
                                    : GENERATED_IMAGES.packDiamonds;
                                return (
                                  <button
                                    key={product.id}
                                    type="button"
                                    onClick={() => {
                                      playTone('click');
                                      onSelectProduct(product);
                                    }}
                                    className="group text-left flex flex-col justify-between rounded-lg border border-slate-200/90 dark:border-white/[0.08] bg-slate-50/70 dark:bg-[#0B0E16] p-2 hover:border-orange-500/60 hover:bg-white dark:hover:bg-[#141925] active:scale-[0.98] transition-all focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-500"
                                  >
                                    <div className="space-y-1.5">
                                      <div className="flex items-center gap-1.5">
                                        <div className="h-6 w-6 rounded-md bg-[#0E121A] overflow-hidden shrink-0">
                                          {isGiftCard || !isFreeFire ? (
                                            <div
                                              className={`h-full w-full flex items-center justify-center bg-gradient-to-br ${brandArtworkGradient(
                                                product.brand,
                                                isGiftCard
                                              )} text-white`}
                                            >
                                              {isGiftCard ? (
                                                <Gift className="h-3.5 w-3.5 text-amber-300" />
                                              ) : (
                                                <Gamepad2 className="h-3.5 w-3.5 text-sky-300" />
                                              )}
                                            </div>
                                          ) : !imgErrors[product.id] ? (
                                            <img
                                              src={imgSrc}
                                              alt={product.nombre}
                                              referrerPolicy="no-referrer"
                                              onError={() =>
                                                setImgErrors((prev) => ({
                                                  ...prev,
                                                  [product.id]: true,
                                                }))
                                              }
                                              className="h-full w-full object-cover"
                                            />
                                          ) : (
                                            <div className="h-full w-full flex items-center justify-center bg-slate-900">
                                              <Sparkles className="h-3 w-3 text-blue-400" />
                                            </div>
                                          )}
                                        </div>

                                        <p className="text-[10px] text-slate-500 dark:text-slate-400 truncate leading-tight">
                                          <span className="font-medium text-blue-600 dark:text-blue-400">
                                            {product.region}
                                          </span>
                                          {product.diamantes > 0 && !isGiftCard
                                            ? ` · ${product.diamantes.toLocaleString('es-CO')}D`
                                            : isGiftCard
                                            ? ' · PIN'
                                            : ''}
                                        </p>
                                      </div>

                                      <h4 className="text-[11px] font-semibold leading-tight text-slate-950 dark:text-white group-hover:text-orange-500 transition-colors line-clamp-2 min-h-[1.75rem]">
                                        {product.nombre}
                                      </h4>
                                    </div>

                                    <div className="mt-1.5 pt-1.5 border-t border-slate-200/70 dark:border-white/[0.06] flex items-center justify-between gap-1">
                                      <span className="font-mono-num text-xs font-extrabold text-slate-950 dark:text-white tabular-nums truncate">
                                        {formatCop(product.precio_venta_cop)}
                                      </span>
                                      <span className="rounded bg-orange-500/12 px-1.5 py-0.5 text-[10px] font-bold text-orange-600 dark:text-orange-400 group-hover:bg-orange-500 group-hover:text-white transition-colors whitespace-nowrap shrink-0">
                                        {isGiftCard ? 'Comprar' : 'Recargar'}
                                      </span>
                                    </div>
                                  </button>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  </section>
                );
              })}
            </motion.div>
          </AnimatePresence>
        )}

        {hasMore && !loading && (
          <div className="flex flex-col items-center gap-2 pt-2">
            <button
              type="button"
              disabled={loadingMore}
              onClick={() => {
                playTone('click');
                onLoadMore();
              }}
              className="min-h-[44px] inline-flex items-center gap-2 rounded-xl border border-orange-500/45 bg-orange-500/10 px-6 py-2 text-xs sm:text-sm font-semibold text-orange-600 dark:text-orange-300 hover:bg-orange-500/20 disabled:opacity-60 transition-colors"
            >
              {loadingMore
                ? 'Cargando más productos...'
                : `Cargar más productos (${(total - products.length).toLocaleString('es-CO')} restantes)`}
            </button>
          </div>
        )}
      </section>
    </div>
  );
}
