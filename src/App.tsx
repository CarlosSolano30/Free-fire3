import React, { useCallback, useEffect, useState } from 'react';
import { MotionConfig } from 'motion/react';
import type {
  CatalogFacets,
  CatalogProduct,
  CatalogResponse,
  OrderDetail,
  RecentDelivery,
  RechargeRankingResponse,
  VipSummaryLite,
} from './types';
import { apiFetch } from './utils/api';
import { playTone, setSoundMuted } from './utils/sound';
import { type AppRoute, LayoutChrome } from './components/LayoutChrome';
import { useSoundPreferences } from './components/SoundCustomizer';
import { useAuth } from './contexts/AuthContext';
import { ToastProvider } from './contexts/ToastContext';
import { CatalogHome, type CatalogFilterState } from './components/CatalogHome';
import { CheckoutView, PackageDetailView, PaymentTransferView } from './components/PackageAndCheckout';
import { DynamicsHub } from './components/DynamicsHub';
import { OrdersAndResultView, RedeemStoreView } from './components/RedeemAndOrders';
import { SupportLegalView } from './components/SupportLegal';
import { VipLoyaltyView } from './components/VipLoyaltyView';
import { AdminPanel } from './components/AdminPanel';

const PAGE_SIZE = 60;

export default function App() {
  const [route, setRoute] = useState<AppRoute>('home');
  const [isDark, setIsDark] = useState(true);
  const soundPrefs = useSoundPreferences();
  const isMuted = soundPrefs.muted;

  const [catalogFilters, setCatalogFilters] = useState<CatalogFilterState>({
    type: 'all',
    cardType: 'all',
    brand: 'Todas',
    region: 'Todas',
    q: '',
    sort: 'recommended',
  });
  const [products, setProducts] = useState<CatalogProduct[]>([]);
  const [catalogTotal, setCatalogTotal] = useState(0);
  const [catalogFacets, setCatalogFacets] = useState<CatalogFacets | null>(null);
  const [autoDeliveryEnabled, setAutoDeliveryEnabled] = useState(true);
  const [redeemProducts, setRedeemProducts] = useState<CatalogProduct[]>([]);
  const [loadingCatalog, setLoadingCatalog] = useState(true);
  const [loadingMoreCatalog, setLoadingMoreCatalog] = useState(false);

  const [deliveries, setDeliveries] = useState<RecentDelivery[]>([]);
  const [rankingData, setRankingData] = useState<RechargeRankingResponse | null>(null);
  const [activeDiscountPct, setActiveDiscountPct] = useState(0);
  const [vipSummary, setVipSummary] = useState<VipSummaryLite | null>(null);

  // Flujo de compra activo
  const [selectedProduct, setSelectedProduct] = useState<CatalogProduct | null>(null);
  const [verifiedPlayer, setVerifiedPlayer] = useState<{
    playerId: string;
    nick: string;
    targetPayload?: Record<string, string>;
  } | null>(null);
  const [activePayment, setActivePayment] = useState<{
    order: OrderDetail;
    mode: 'B';
    breb?: {
      key: string;
      qrDataUrl: string;
      amountCop: number;
      verificationMessage?: string;
      expiresAt: string;
    };
  } | null>(null);
  const [resultOrderRef, setResultOrderRef] = useState<string | null>(null);

  // Token Admin estrictamente en memoria React (nunca en localStorage)
  const [adminToken, setAdminToken] = useState<string | null>(null);
  const { authReady, authVersion } = useAuth();

  useEffect(() => {
    document.documentElement.classList.toggle('dark', isDark);
  }, [isDark]);

  const buildCatalogUrl = useCallback(
    (filters: CatalogFilterState, offset: number) => {
      const qs = new URLSearchParams();
      qs.set('type', filters.type);
      if (filters.cardType && filters.cardType !== 'all') qs.set('cardType', filters.cardType);
      if (filters.brand && filters.brand !== 'Todas') qs.set('brand', filters.brand);
      if (filters.region && filters.region !== 'Todas') qs.set('region', filters.region);
      if (filters.q.trim()) qs.set('q', filters.q.trim());
      if (filters.sort && filters.sort !== 'recommended') qs.set('sort', filters.sort);
      qs.set('limit', String(PAGE_SIZE));
      qs.set('offset', String(offset));
      return `/api/catalog?${qs.toString()}`;
    },
    []
  );

  const fetchCatalogPage = useCallback(
    async (filters: CatalogFilterState, offset: number, append: boolean) => {
      if (append) {
        setLoadingMoreCatalog(true);
      } else {
        setLoadingCatalog(true);
      }

      const catRes = await apiFetch<CatalogResponse>(buildCatalogUrl(filters, offset));
      if (catRes.ok) {
        const nextList = catRes.data.products || [];
        setProducts((prev) => (append ? [...prev, ...nextList] : nextList));
        setCatalogTotal(catRes.data.total ?? nextList.length);
        if (catRes.data.facets) {
          setCatalogFacets(catRes.data.facets);
        }
        if (typeof catRes.data.config?.autoDeliveryEnabled === 'boolean') {
          setAutoDeliveryEnabled(catRes.data.config.autoDeliveryEnabled);
        }
      }

      if (append) {
        setLoadingMoreCatalog(false);
      } else {
        setLoadingCatalog(false);
      }
      return catRes.ok || catRes.status !== 0;
    },
    [buildCatalogUrl]
  );

  const refreshLiveFeeds = useCallback(async () => {
    const [feedRes, rankRes] = await Promise.all([
      apiFetch<{ deliveries: RecentDelivery[] }>('/api/recent-deliveries'),
      apiFetch<RechargeRankingResponse>('/api/rankings/top-recharges'),
    ]);
    if (feedRes.ok) {
      setDeliveries(feedRes.data.deliveries || []);
    }
    if (rankRes.ok) {
      setRankingData(rankRes.data);
    }
  }, []);

  const loadInitialData = useCallback(async () => {
    setLoadingCatalog(true);
    const [catRes, redeemRes, feedRes, rankRes, dynRes] = await Promise.all([
      apiFetch<CatalogResponse>(buildCatalogUrl(catalogFilters, 0)),
      apiFetch<CatalogResponse>('/api/catalog?redeemable=1'),
      apiFetch<{ deliveries: RecentDelivery[] }>('/api/recent-deliveries'),
      apiFetch<RechargeRankingResponse>('/api/rankings/top-recharges'),
      apiFetch<{ activeDiscountPct?: number; vipSummary?: VipSummaryLite }>('/api/dynamics/overview'),
    ]);

    if (catRes.ok) {
      const nextList = catRes.data.products || [];
      setProducts(nextList);
      setCatalogTotal(catRes.data.total ?? nextList.length);
      if (catRes.data.facets) {
        setCatalogFacets(catRes.data.facets);
      }
      if (typeof catRes.data.config?.autoDeliveryEnabled === 'boolean') {
        setAutoDeliveryEnabled(catRes.data.config.autoDeliveryEnabled);
      }
    }
    if (redeemRes.ok) {
      setRedeemProducts(redeemRes.data.products || []);
    }
    if (feedRes.ok) {
      setDeliveries(feedRes.data.deliveries || []);
    }
    if (rankRes.ok) {
      setRankingData(rankRes.data);
    }
    if (dynRes.ok) {
      setActiveDiscountPct(dynRes.data.activeDiscountPct || 0);
      if (dynRes.data.vipSummary) {
        setVipSummary(dynRes.data.vipSummary);
      }
    }
    setLoadingCatalog(false);
    return catRes.ok || catRes.status !== 0;
  }, [buildCatalogUrl, catalogFilters]);

  const refreshVipAndDiscounts = useCallback(async () => {
    const dynRes = await apiFetch<{ activeDiscountPct?: number; vipSummary?: VipSummaryLite }>(
      '/api/dynamics/overview'
    );
    if (dynRes.ok) {
      setActiveDiscountPct(dynRes.data.activeDiscountPct || 0);
      if (dynRes.data.vipSummary) {
        setVipSummary(dynRes.data.vipSummary);
      }
    }
  }, []);

  useEffect(() => {
    if (!authReady) return;
    let cancelled = false;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    void loadInitialData().then((loaded) => {
      if (!cancelled && !loaded) {
        retryTimer = setTimeout(() => {
          if (!cancelled) void loadInitialData();
        }, 1200);
      }
    });
    return () => {
      cancelled = true;
      if (retryTimer) clearTimeout(retryTimer);
    };
  }, [authReady, authVersion]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleChangeCatalogFilters = useCallback(
    (next: CatalogFilterState) => {
      setCatalogFilters(next);
      void fetchCatalogPage(next, 0, false);
    },
    [fetchCatalogPage]
  );

  const handleLoadMoreCatalog = useCallback(() => {
    if (loadingMoreCatalog || products.length >= catalogTotal) return;
    void fetchCatalogPage(catalogFilters, products.length, true);
  }, [catalogFilters, catalogTotal, fetchCatalogPage, loadingMoreCatalog, products.length]);

  useEffect(() => {
    if (route === 'home' && authReady) {
      void refreshLiveFeeds();
    }
    const intervalMs = route === 'home' ? 6000 : 12000;
    const interval = setInterval(() => {
      void refreshLiveFeeds();
    }, intervalMs);
    const onFocus = () => void refreshLiveFeeds();
    window.addEventListener('focus', onFocus);

    let es: EventSource | null = null;
    if (typeof EventSource !== 'undefined') {
      es = new EventSource('/api/live-board/stream');
      es.addEventListener('live_board_update', () => {
        void refreshLiveFeeds();
        void refreshVipAndDiscounts();
      });
    }

    return () => {
      clearInterval(interval);
      window.removeEventListener('focus', onFocus);
      if (es) es.close();
    };
  }, [authReady, refreshLiveFeeds, refreshVipAndDiscounts, route]);

  const navigate = (next: AppRoute) => {
    setRoute(next);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleToggleMute = () => {
    const next = !isMuted;
    setSoundMuted(next);
    if (!next) {
      playTone('success');
    }
  };

  return (
    <MotionConfig reducedMotion="user">
      <ToastProvider>
        <LayoutChrome
          currentRoute={route}
          onNavigate={navigate}
          isDark={isDark}
          onToggleTheme={() => setIsDark((d) => !d)}
          isMuted={isMuted}
          onToggleMute={handleToggleMute}
        >
        {route === 'home' && (
          <CatalogHome
            products={products}
            total={catalogTotal}
            facets={catalogFacets}
            filters={catalogFilters}
            onChangeFilters={handleChangeCatalogFilters}
            onLoadMore={handleLoadMoreCatalog}
            loading={loadingCatalog}
            loadingMore={loadingMoreCatalog}
            autoDeliveryEnabled={autoDeliveryEnabled}
            deliveries={deliveries}
            rankingData={rankingData}
            vipSummary={vipSummary}
            onSelectProduct={(prod) => {
              setSelectedProduct(prod);
              setVerifiedPlayer(null);
              navigate('package');
            }}
            onGoDynamics={() => navigate('dynamics')}
            onGoVip={() => navigate('vip')}
            onGoOrdersLookup={() => navigate('orders')}
          />
        )}

        {route === 'package' && selectedProduct && (
          <PackageDetailView
            product={selectedProduct}
            onBack={() => navigate('home')}
            onContinueToCheckout={(playerId, nick, targetPayload) => {
              setVerifiedPlayer({ playerId, nick, targetPayload });
              navigate('checkout');
            }}
          />
        )}

        {route === 'checkout' && selectedProduct && verifiedPlayer && (
          <CheckoutView
            product={selectedProduct}
            playerId={verifiedPlayer.playerId}
            nickVerificado={verifiedPlayer.nick}
            targetPayload={verifiedPlayer.targetPayload}
            activeDiscountPct={activeDiscountPct}
            vipSummary={vipSummary}
            onBack={() => navigate('package')}
            onOrderCreated={(payload) => {
              setActivePayment(payload);
              navigate('transfer');
            }}
          />
        )}

        {route === 'transfer' && activePayment && (
          <PaymentTransferView
            order={activePayment.order}
            breb={activePayment.breb}
            autoDeliveryEnabled={autoDeliveryEnabled}
            onComplete={(orderRef) => {
              setResultOrderRef(orderRef);
              void refreshLiveFeeds();
              void refreshVipAndDiscounts();
              navigate('result');
            }}
          />
        )}

        {route === 'dynamics' && (
          <DynamicsHub
            onGoCatalog={() => navigate('home')}
            onGoRedeem={() => navigate('redeem')}
            onGoVip={() => navigate('vip')}
            onGoSupportRaffle={() => navigate('support')}
          />
        )}

        {route === 'vip' && (
          <VipLoyaltyView
            onGoCatalog={() => navigate('home')}
            onGoRedeem={() => navigate('redeem')}
            onGoDynamics={() => navigate('dynamics')}
            onVipUpdated={() => void refreshVipAndDiscounts()}
          />
        )}

        {route === 'redeem' && (
          <RedeemStoreView
            products={redeemProducts.length > 0 ? redeemProducts : products}
            onRedeemed={(orderRef) => {
              setResultOrderRef(orderRef);
              void refreshLiveFeeds();
              navigate('result');
            }}
          />
        )}

        {(route === 'orders' || route === 'result') && (
          <OrdersAndResultView
            initialOrderRef={route === 'result' ? resultOrderRef : null}
            onGoCatalog={() => navigate('home')}
            onOrderCompleted={() => {
              void refreshLiveFeeds();
              void refreshVipAndDiscounts();
            }}
          />
        )}

        {(route === 'support' || route === 'about' || route === 'contact') && (
          <SupportLegalView
            initialTab={
              route === 'about'
                ? 'sobre_nosotros'
                : route === 'contact'
                ? 'contacto'
                : 'faq'
            }
          />
        )}

        {route === 'admin' && (
          <AdminPanel
            adminToken={adminToken}
            onSetAdminToken={setAdminToken}
            onCatalogUpdated={() => {
              void loadInitialData();
              void refreshLiveFeeds();
            }}
          />
        )}
        </LayoutChrome>
      </ToastProvider>
    </MotionConfig>
  );
}
