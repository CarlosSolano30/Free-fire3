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
  Heart,
  History,
  LayoutGrid,
  List,
  Search,
  ShieldCheck,
  ShoppingCart,
  Sparkles,
  Tag,
  X,
  Zap,
} from 'lucide-react';
import type {
  CatalogCardCategory,
  CatalogFacets,
  CatalogProduct,
  CatalogSortOption,
  VipSummaryLite,
} from '../types';
import { GENERATED_IMAGES } from '../styles/tokens';
import { playTone } from '../utils/sound';
import { useCart } from '../contexts/CartContext';
import { useCurrency } from '../contexts/CurrencyContext';
import { useFavorites } from '../contexts/FavoritesContext';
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
  vipSummary,
  onSelectProduct,
  onGoDynamics,
  onGoVip,
  onGoOrdersLookup,
}: CatalogHomeProps) {
  const { showToast } = useToast();
  const { addItem } = useCart();
  const { isFavorite, toggleFavorite, favoritesCount } = useFavorites();
  const { countries, selectedCountry, setCountryCode, formatProductPrice, estimateLocalFromCop, formatLocal } = useCurrency();
  const [onlyFavorites, setOnlyFavorites] = useState(false);
  const [onlyOffers, setOnlyOffers] = useState(false);

  const handleToggleFavorite = (e: React.MouseEvent, product: CatalogProduct) => {
    e.stopPropagation();
    const added = toggleFavorite(product.id);
    playTone(added ? 'success' : 'click');
    showToast({
      title: added ? 'Guardado en favoritos' : 'Quitado de favoritos',
      description: product.nombre,
      variant: added ? 'success' : 'info',
      durationMs: 2000,
      dedupeKey: `fav-${product.id}`,
    });
  };

  const offerCount = useMemo(
    () =>
      products.filter(
        (p) => typeof p.previous_price_cop === 'number' && p.previous_price_cop > p.precio_venta_cop
      ).length,
    [products]
  );

  const visibleProducts = useMemo(() => {
    return products.filter((p) => {
      if (onlyFavorites && !isFavorite(p.id)) return false;
      if (onlyOffers && !(typeof p.previous_price_cop === 'number' && p.previous_price_cop > p.precio_venta_cop)) {
        return false;
      }
      return true;
    });
  }, [products, onlyFavorites, onlyOffers, isFavorite]);

  const handleQuickAddCart = (e: React.MouseEvent, product: CatalogProduct) => {
    e.stopPropagation();
    addItem(product, { quantity: 1 });
    playTone('success');
    showToast({
      title: 'Agregado al carrito',
      description: product.nombre,
      variant: 'success',
      durationMs: 2200,
      dedupeKey: `cart-${product.id}`,
    });
  };
  const [searchDraft, setSearchDraft] = useState(filters.q);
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

    for (const prod of visibleProducts) {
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
  }, [visibleProducts, filters.sort]);

  const scrollToCatalog = () => {
    playTone('click');
    const el = document.getElementById('catalogo-paquetes');
    el?.scrollIntoView({ behavior: 'smooth' });
  };

  const hasMore = products.length < total;
  const activeFilterCount =
    (filters.type !== 'all' ? 1 : 0) +
    (filters.cardType !== 'all' ? 1 : 0) +
    (filters.brand !== 'Todas' ? 1 : 0) +
    (filters.region !== 'Todas' ? 1 : 0) +
    (filters.q.trim() ? 1 : 0) +
    (filters.sort !== 'recommended' ? 1 : 0) +
    (onlyFavorites ? 1 : 0) +
    (onlyOffers ? 1 : 0);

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
            Free Fire, Juegos Globales y Tarjetas Digitales · Precios en {selectedCountry.name} ({selectedCountry.currency})
          </p>
          <h1 className="font-display text-3xl sm:text-4xl font-extrabold tracking-tight text-slate-950 dark:text-white text-balance leading-[1.1]">
            Diamantes, Juegos y Tarjetas de Regalo al instante
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed max-w-xl">
            Recarga en toda Latinoamérica en tu moneda local ({selectedCountry.currency}) pagando con
            Tarjeta Crédito/Débito, Binance Pay / USDT o Bre-B Colombia, con confirmación automática a tu correo.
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
              Bre-B, Binance y Tarjetas
            </p>
            <p className="text-[11px] text-slate-600 dark:text-slate-400">
              {selectedCountry.supportsBreb
                ? 'Bre-B @CSO881, Binance USDT y Tarjeta'
                : 'Binance Pay / USDT y Tarjeta internacional'}
            </p>
          </div>
        </div>
        <div className="flex items-start gap-2.5">
          <ShieldCheck className="h-4 w-4 text-blue-500 shrink-0 mt-0.5" />
          <div>
            <p className="text-xs font-semibold text-slate-900 dark:text-white">
              Precios en {selectedCountry.currency} ({selectedCountry.name})
            </p>
            <p className="text-[11px] text-slate-600 dark:text-slate-400">Conversión justa sin sorpresas</p>
          </div>
        </div>
        <div className="flex items-start gap-2.5">
          <Sparkles className="h-4 w-4 text-orange-500 shrink-0 mt-0.5" />
          <div>
            <p className="text-xs font-semibold text-slate-900 dark:text-white">Alerta directa al correo</p>
            <p className="text-[11px] text-slate-600 dark:text-slate-400">Confirmación al acreditarse y Fichas</p>
          </div>
        </div>
      </section>

      <AccountSyncBanner compact />

      {/* Catálogo compacto y organizado por juegos y regiones */}
      <section id="catalogo-paquetes" className="space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-xl sm:text-2xl font-bold text-slate-950 dark:text-white">
              Catálogo Organizado de Juegos y Tarjetas
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              Vista compacta en <span className="font-semibold text-slate-900 dark:text-white">{selectedCountry.name} ({selectedCountry.currency})</span> · Selecciona tu país para ver tu moneda local.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 self-start">
            <label htmlFor="country-currency-select" className="sr-only">
              País y moneda local
            </label>
            <select
              id="country-currency-select"
              aria-label="Seleccionar país y moneda local"
              value={selectedCountry.code}
              onChange={(e) => {
                const nextCode = e.target.value;
                const found = countries.find((c) => c.code === nextCode);
                playTone('click');
                setCountryCode(nextCode);
                if (found) {
                  notifyFilter(`Precios en ${found.name} (${found.currency})`);
                }
              }}
              className="min-h-[38px] rounded-xl border border-orange-500/45 bg-orange-500/10 px-3 py-1 text-xs font-semibold text-orange-700 dark:text-orange-300 focus:border-orange-500 focus:outline-none"
            >
              {countries.map((c) => (
                <option key={c.code} value={c.code} className="bg-white dark:bg-[#11151E] text-slate-900 dark:text-white">
                  {c.name} · {c.currency}
                </option>
              ))}
            </select>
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
              ).map((tab) => {
                const isSelected = filters.type === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={isSelected}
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
                    className={`relative min-h-[34px] inline-flex items-center gap-1 rounded-lg px-3 py-1 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                      isSelected
                        ? 'text-slate-900 dark:text-white'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {isSelected && (
                      <motion.span
                        layoutId="catalog-category-tab-pill"
                        transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                        aria-hidden="true"
                        className="absolute inset-0 rounded-lg bg-white dark:bg-blue-600 shadow-sm"
                      />
                    )}
                    <span className="relative z-10">{tab.label}</span>
                    {typeof tab.count === 'number' && tab.count > 0 && (
                      <span className="relative z-10 font-mono-num text-[10px] opacity-80">
                        ({tab.count.toLocaleString('es-CO')})
                      </span>
                    )}
                  </button>
                );
              })}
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
                className={`relative min-h-[34px] inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-500 ${
                  viewMode === 'grid'
                    ? 'text-orange-600 dark:text-orange-400'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {viewMode === 'grid' && (
                  <motion.span
                    layoutId="catalog-view-mode-pill"
                    transition={{ type: 'spring', stiffness: 480, damping: 34 }}
                    aria-hidden="true"
                    className="absolute inset-0 rounded-lg bg-white dark:bg-[#090B10] shadow-sm"
                  />
                )}
                <LayoutGrid className="relative z-10 h-3.5 w-3.5" />
                <span className="relative z-10">Mini</span>
              </button>
              <button
                type="button"
                aria-label="Vista en lista compacta"
                aria-pressed={viewMode === 'list'}
                onClick={() => changeViewMode('list')}
                className={`relative min-h-[34px] inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-500 ${
                  viewMode === 'list'
                    ? 'text-orange-600 dark:text-orange-400'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {viewMode === 'list' && (
                  <motion.span
                    layoutId="catalog-view-mode-pill"
                    transition={{ type: 'spring', stiffness: 480, damping: 34 }}
                    aria-hidden="true"
                    className="absolute inset-0 rounded-lg bg-white dark:bg-[#090B10] shadow-sm"
                  />
                )}
                <List className="relative z-10 h-3.5 w-3.5" />
                <span className="relative z-10">Lista</span>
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

              <AnimatePresence initial={false}>
                {showAllBrands && availableBrands.length > 10 && (
                  <motion.div
                    initial={{ opacity: 0, y: -6, scale: 0.99 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: -6, scale: 0.99 }}
                    transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                    className="rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#090B10] p-2.5 max-h-48 overflow-y-auto grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 lg:grid-cols-6 gap-1.5"
                  >
                    {availableBrands.map((b) => {
                      const active = filters.brand.toLowerCase() === b.brand.toLowerCase();
                      return (
                        <motion.button
                          key={`dir-${b.brand}`}
                          type="button"
                          whileHover={{ y: -1 }}
                          whileTap={{ scale: 0.97 }}
                          transition={{ type: 'spring', stiffness: 500, damping: 30 }}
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
                        </motion.button>
                      );
                    })}
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400 pt-1.5 border-t border-slate-100 dark:border-white/[0.06]">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                aria-pressed={onlyFavorites}
                onClick={() => {
                  playTone('click');
                  setOnlyFavorites((v) => !v);
                  notifyFilter(
                    !onlyFavorites ? 'Mostrando tus favoritos' : 'Filtro de favoritos desactivado'
                  );
                }}
                className={`min-h-[28px] inline-flex items-center gap-1 rounded-md border px-2.5 py-0.5 text-[11px] font-semibold transition-colors ${
                  onlyFavorites
                    ? 'border-rose-500 bg-rose-500 text-white'
                    : 'border-slate-200 dark:border-white/[0.12] bg-slate-50 dark:bg-[#171C28] text-slate-700 dark:text-slate-300 hover:border-rose-500/50 hover:text-rose-500'
                }`}
              >
                <Heart className={`h-3 w-3 ${onlyFavorites ? 'fill-current' : ''}`} />
                <span>Favoritos</span>
                {favoritesCount > 0 && (
                  <span className="font-mono-num text-[10px] opacity-85">{favoritesCount}</span>
                )}
              </button>

              <button
                type="button"
                aria-pressed={onlyOffers}
                onClick={() => {
                  playTone('click');
                  setOnlyOffers((v) => !v);
                  notifyFilter(
                    !onlyOffers ? 'Mostrando productos en oferta' : 'Filtro de ofertas desactivado'
                  );
                }}
                className={`min-h-[28px] inline-flex items-center gap-1 rounded-md border px-2.5 py-0.5 text-[11px] font-semibold transition-colors ${
                  onlyOffers
                    ? 'border-emerald-500 bg-emerald-500 text-white'
                    : 'border-slate-200 dark:border-white/[0.12] bg-slate-50 dark:bg-[#171C28] text-slate-700 dark:text-slate-300 hover:border-emerald-500/50 hover:text-emerald-500'
                }`}
              >
                <Tag className="h-3 w-3" />
                <span>Ofertas</span>
                {offerCount > 0 && (
                  <span className="font-mono-num text-[10px] opacity-85">{offerCount}</span>
                )}
              </button>

              <span className="font-mono-num">
                {visibleProducts.length.toLocaleString('es-CO')} de {total.toLocaleString('es-CO')} productos ·{' '}
                {groupedCatalog.length} {groupedCatalog.length === 1 ? 'juego/marca' : 'juegos/marcas'} ·{' '}
                {activeSortLabel}
              </span>
            </div>
            {activeFilterCount > 0 && (
              <button
                type="button"
                onClick={() => {
                  playTone('click');
                  setSearchDraft('');
                  setOnlyFavorites(false);
                  setOnlyOffers(false);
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
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
              className="space-y-4"
            >
              {groupedCatalog.map((group, groupIdx) => {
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
                  <motion.section
                    key={group.brand}
                    aria-label={`${group.brand} por región`}
                    initial={{ opacity: 0, y: 12 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{
                      duration: 0.28,
                      delay: Math.min(groupIdx * 0.045, 0.18),
                      ease: [0.22, 1, 0.36, 1],
                    }}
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
                              {bucket.items.map((product, itemIdx) => {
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
                                  <motion.article
                                    key={product.id}
                                    initial={{ opacity: 0, x: -6 }}
                                    animate={{ opacity: 1, x: 0 }}
                                    whileHover={{ x: 3 }}
                                    whileTap={{ scale: 0.99 }}
                                    transition={{
                                      opacity: {
                                        duration: 0.2,
                                        delay: Math.min(itemIdx * 0.02, 0.14),
                                      },
                                      x: { type: 'spring', stiffness: 420, damping: 30 },
                                      scale: { type: 'spring', stiffness: 500, damping: 32 },
                                    }}
                                    onClick={() => {
                                      playTone('click');
                                      onSelectProduct(product);
                                    }}
                                    className="group cursor-pointer flex items-center justify-between gap-2 py-1.5 px-1.5 rounded-lg hover:bg-slate-50 dark:hover:bg-white/[0.04] transition-colors"
                                  >
                                    <div className="flex items-center gap-2 min-w-0 flex-1">
                                      <div className="h-7 w-7 rounded-md bg-[#0E121A] overflow-hidden shrink-0 transition-transform duration-200 ease-out group-hover:scale-110">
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

                                    <div className="flex items-center gap-1.5 shrink-0">
                                      {typeof product.previous_price_cop === 'number' &&
                                        product.previous_price_cop > product.precio_venta_cop && (
                                          <div className="hidden sm:flex items-center gap-1">
                                            <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-bold font-mono-num text-emerald-600 dark:text-emerald-400">
                                              -{Math.max(1, Math.round(((product.previous_price_cop - product.precio_venta_cop) / product.previous_price_cop) * 100))}%
                                            </span>
                                            <span className="font-mono-num text-[10px] line-through text-slate-400">
                                              {formatLocal(estimateLocalFromCop(product.previous_price_cop).amountLocal, selectedCountry.currency)}
                                            </span>
                                          </div>
                                        )}
                                      <span className="font-mono-num text-xs font-extrabold text-slate-950 dark:text-white tabular-nums">
                                        {formatProductPrice(product)}
                                      </span>
                                      <button
                                        type="button"
                                        title={isFavorite(product.id) ? 'Quitar de favoritos' : 'Guardar en favoritos'}
                                        aria-label={isFavorite(product.id) ? `Quitar ${product.nombre} de favoritos` : `Guardar ${product.nombre} en favoritos`}
                                        onClick={(e) => handleToggleFavorite(e, product)}
                                        className={`min-h-[28px] min-w-[28px] inline-flex items-center justify-center rounded-md border transition-colors shrink-0 ${
                                          isFavorite(product.id)
                                            ? 'border-rose-500/50 bg-rose-500/10 text-rose-500'
                                            : 'border-slate-200 dark:border-white/[0.12] bg-white dark:bg-[#11151E] text-slate-500 dark:text-slate-300 hover:border-rose-500/60 hover:text-rose-500'
                                        }`}
                                      >
                                        <Heart className={`h-3.5 w-3.5 ${isFavorite(product.id) ? 'fill-current' : ''}`} />
                                      </button>
                                      <button
                                        type="button"
                                        title="Agregar al carrito"
                                        aria-label={`Agregar ${product.nombre} al carrito`}
                                        onClick={(e) => handleQuickAddCart(e, product)}
                                        className="min-h-[28px] min-w-[28px] inline-flex items-center justify-center rounded-md border border-slate-200 dark:border-white/[0.12] bg-white dark:bg-[#11151E] text-slate-600 dark:text-slate-300 hover:border-orange-500 hover:text-orange-500 transition-colors shrink-0"
                                      >
                                        <ShoppingCart className="h-3.5 w-3.5" />
                                      </button>
                                      <motion.button
                                        type="button"
                                        whileHover={{ scale: 1.04 }}
                                        whileTap={{ scale: 0.95 }}
                                        transition={{ type: 'spring', stiffness: 520, damping: 28 }}
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          playTone('click');
                                          onSelectProduct(product);
                                        }}
                                        className="min-h-[28px] inline-flex items-center gap-1 rounded-md bg-orange-500 px-2.5 py-1 text-[10px] font-semibold text-white hover:bg-orange-600 transition-colors whitespace-nowrap shrink-0"
                                      >
                                        <span>{isGiftCard ? 'Comprar' : 'Recargar'}</span>
                                      </motion.button>
                                    </div>
                                  </motion.article>
                                );
                              })}
                            </div>
                          ) : (
                            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-2">
                              {bucket.items.map((product, itemIdx) => {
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
                                  <motion.button
                                    key={product.id}
                                    type="button"
                                    initial={{ opacity: 0, y: 10, scale: 0.97 }}
                                    animate={{ opacity: 1, y: 0, scale: 1 }}
                                    whileHover={{ y: -3, scale: 1.018 }}
                                    whileTap={{ scale: 0.97 }}
                                    transition={{
                                      opacity: {
                                        duration: 0.22,
                                        delay: Math.min(itemIdx * 0.022, 0.16),
                                        ease: [0.22, 1, 0.36, 1],
                                      },
                                      y: { type: 'spring', stiffness: 420, damping: 28 },
                                      scale: { type: 'spring', stiffness: 460, damping: 28 },
                                    }}
                                    onClick={() => {
                                      playTone('click');
                                      onSelectProduct(product);
                                    }}
                                    className="group text-left flex flex-col justify-between rounded-lg border border-slate-200/90 dark:border-white/[0.08] bg-slate-50/70 dark:bg-[#0B0E16] p-2 hover:border-orange-500/65 hover:bg-white dark:hover:bg-[#141925] hover:shadow-md hover:shadow-orange-500/10 dark:hover:shadow-black/35 transition-[background-color,border-color,box-shadow] duration-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-500"
                                  >
                                    <div className="space-y-1.5">
                                      <div className="flex items-center gap-1.5">
                                        <div className="h-6 w-6 rounded-md bg-[#0E121A] overflow-hidden shrink-0 transition-transform duration-200 ease-out group-hover:scale-110">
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

                                        <p className="text-[10px] text-slate-500 dark:text-slate-400 truncate leading-tight flex-1">
                                          <span className="font-medium text-blue-600 dark:text-blue-400">
                                            {product.region}
                                          </span>
                                          {product.diamantes > 0 && !isGiftCard
                                            ? ` · ${product.diamantes.toLocaleString('es-CO')}D`
                                            : isGiftCard
                                            ? ' · PIN'
                                            : ''}
                                        </p>
                                        <span
                                          role="button"
                                          tabIndex={0}
                                          title={isFavorite(product.id) ? 'Quitar de favoritos' : 'Guardar en favoritos'}
                                          aria-label={isFavorite(product.id) ? `Quitar ${product.nombre} de favoritos` : `Guardar ${product.nombre} en favoritos`}
                                          onClick={(e) => handleToggleFavorite(e, product)}
                                          onKeyDown={(e) => {
                                            if (e.key === 'Enter' || e.key === ' ') {
                                              e.preventDefault();
                                              handleToggleFavorite(e as unknown as React.MouseEvent, product);
                                            }
                                          }}
                                          className={`inline-flex h-5 w-5 items-center justify-center rounded transition-colors shrink-0 ${
                                            isFavorite(product.id)
                                              ? 'text-rose-500'
                                              : 'text-slate-400 hover:text-rose-500'
                                          }`}
                                        >
                                          <Heart className={`h-3 w-3 ${isFavorite(product.id) ? 'fill-current' : ''}`} />
                                        </span>
                                      </div>

                                      <h4 className="text-[11px] font-semibold leading-tight text-slate-950 dark:text-white group-hover:text-orange-500 transition-colors line-clamp-2 min-h-[1.75rem]">
                                        {product.nombre}
                                      </h4>
                                    </div>

                                    {typeof product.previous_price_cop === 'number' &&
                                      product.previous_price_cop > product.precio_venta_cop && (
                                        <div className="mt-1 flex items-center gap-1">
                                          <span className="rounded bg-emerald-500/15 px-1 py-0.5 text-[9px] font-bold font-mono-num text-emerald-600 dark:text-emerald-400">
                                            -{Math.max(1, Math.round(((product.previous_price_cop - product.precio_venta_cop) / product.previous_price_cop) * 100))}%
                                          </span>
                                          <span className="font-mono-num text-[9px] line-through text-slate-400 truncate">
                                            {formatLocal(estimateLocalFromCop(product.previous_price_cop).amountLocal, selectedCountry.currency)}
                                          </span>
                                        </div>
                                      )}

                                    <div className="mt-1.5 pt-1.5 border-t border-slate-200/70 dark:border-white/[0.06] flex items-center justify-between gap-1">
                                      <span className="font-mono-num text-xs font-extrabold text-slate-950 dark:text-white tabular-nums truncate">
                                        {formatProductPrice(product)}
                                      </span>
                                      <div className="flex items-center gap-1 shrink-0">
                                        <span
                                          role="button"
                                          tabIndex={0}
                                          title="Agregar al carrito"
                                          aria-label={`Agregar ${product.nombre} al carrito`}
                                          onClick={(e) => handleQuickAddCart(e, product)}
                                          onKeyDown={(e) => {
                                            if (e.key === 'Enter' || e.key === ' ') {
                                              e.preventDefault();
                                              handleQuickAddCart(e as unknown as React.MouseEvent, product);
                                            }
                                          }}
                                          className="inline-flex h-5 w-5 items-center justify-center rounded border border-slate-200 dark:border-white/[0.12] text-slate-500 dark:text-slate-300 hover:border-orange-500 hover:text-orange-500 hover:bg-orange-500/10 transition-colors"
                                        >
                                          <ShoppingCart className="h-3 w-3" />
                                        </span>
                                        <span className="rounded bg-orange-500/12 px-1.5 py-0.5 text-[10px] font-bold text-orange-600 dark:text-orange-400 group-hover:bg-orange-500 group-hover:text-white transition-colors duration-200 whitespace-nowrap shrink-0">
                                          {isGiftCard ? 'Comprar' : 'Recargar'}
                                        </span>
                                      </div>
                                    </div>
                                  </motion.button>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  </motion.section>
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
