import React, { useCallback, useEffect, useState } from 'react';
import { MotionConfig } from 'motion/react';
import type {
  BinanceSessionPayload,
  CardCheckoutPayload,
  CatalogFacets,
  CatalogProduct,
  CatalogResponse,
  OrderDetail,
  VipSummaryLite,
} from './types';
import { apiFetch } from './utils/api';
import { playTone, setSoundMuted } from './utils/sound';
import { type AppRoute, LayoutChrome } from './components/LayoutChrome';
import { useSoundPreferences } from './components/SoundCustomizer';
import { useAuth } from './contexts/AuthContext';
import { useCurrency } from './contexts/CurrencyContext';
import { CartProvider } from './contexts/CartContext';
import { FavoritesProvider } from './contexts/FavoritesContext';
import { ToastProvider, useToast } from './contexts/ToastContext';
import { CartDrawer } from './components/CartDrawer';
import { CatalogHome, type CatalogFilterState } from './components/CatalogHome';
import { CheckoutView, PackageDetailView, PaymentTransferView } from './components/PackageAndCheckout';
import { DynamicsHub } from './components/DynamicsHub';
import { OrdersAndResultView, RedeemStoreView } from './components/RedeemAndOrders';
import { SupportLegalView } from './components/SupportLegal';
import { VipLoyaltyView } from './components/VipLoyaltyView';
import { AdminPanel } from './components/AdminPanel';

const PAGE_SIZE = 60;

function WelcomeLoginWatcher({ isMuted }: { isMuted: boolean }) {
  const { showToast } = useToast();

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleWelcome = (evt: Event) => {
      const custom = evt as CustomEvent<{
        displayName?: string;
        email?: string;
        walletBalance?: number;
        isNewAccount?: boolean;
        hasRealEmail?: boolean;
      }>;
      const d = custom.detail || {};
      const name = (d.displayName || 'Jugador').trim();
      const title = d.isNewAccount
        ? `¡Bienvenido a BooyahDrop, ${name}!`
        : `¡Bienvenido de vuelta, ${name}!`;

      const parts: string[] = [];
      if (d.hasRealEmail && d.email) {
        parts.push(`Alertas activas en ${d.email}`);
      } else {
        parts.push('Sesión iniciada correctamente');
      }
      if (typeof d.walletBalance === 'number' && d.walletBalance > 0) {
        parts.push(`${d.walletBalance.toLocaleString('es-CO')} Fichas disponibles`);
      }
      parts.push('recibirás avisos de pedidos, descuentos y novedades.');

      showToast({
        title,
        description: parts.join(' · '),
        variant: 'success',
        durationMs: 5500,
        dedupeKey: 'welcome-login',
      });

      if (!isMuted) {
        playTone('success');
      }
    };

    window.addEventListener('booyahdrop:welcome-login', handleWelcome);
    return () => {
      window.removeEventListener('booyahdrop:welcome-login', handleWelcome);
    };
  }, [showToast, isMuted]);

  return null;
}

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
    mode: 'B' | 'BINANCE' | 'CARD';
    breb?: {
      key: string;
      qrDataUrl: string;
      amountCop: number;
      verificationMessage?: string;
      expiresAt: string;
    };
    binance?: BinanceSessionPayload;
    card?: CardCheckoutPayload;
  } | null>(null);
  const [resultOrderRef, setResultOrderRef] = useState<string | null>(null);

  // Token Admin estrictamente en memoria React (nunca en localStorage)
  const [adminToken, setAdminToken] = useState<string | null>(null);
  const { authReady, authVersion } = useAuth();
  const { selectedCountry } = useCurrency();

  useEffect(() => {
    document.documentElement.classList.toggle('dark', isDark);
  }, [isDark]);

  // Manejar retorno de Stripe / Wompi / Mercado Pago / Binance Pay por query params
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const orderRef = params.get('orderRef')?.trim();
    const paymentReturn = params.get('payment_return')?.trim().toLowerCase();
    const sessionId = params.get('session_id')?.trim() || params.get('id')?.trim() || params.get('payment_id')?.trim();

    if (!orderRef) return;

    const cleanUrl = `${window.location.pathname}${window.location.hash || ''}`;
    window.history.replaceState({}, document.title, cleanUrl);

    setResultOrderRef(orderRef);
    setRoute('result');

    if (paymentReturn && ['stripe', 'wompi', 'mercadopago'].includes(paymentReturn)) {
      void apiFetch(`/api/orders/${encodeURIComponent(orderRef)}/card/confirm`, {
        method: 'POST',
        body: JSON.stringify({
          provider: paymentReturn,
          sessionId: sessionId || undefined,
        }),
      });
    }
  }, []);

  const buildCatalogUrl = useCallback(
    (filters: CatalogFilterState, offset: number) => {
      const qs = new URLSearchParams();
      qs.set('type', filters.type);
      if (filters.cardType && filters.cardType !== 'all') qs.set('cardType', filters.cardType);
      if (filters.brand && filters.brand !== 'Todas') qs.set('brand', filters.brand);
      if (filters.region && filters.region !== 'Todas') qs.set('region', filters.region);
      if (filters.q.trim()) qs.set('q', filters.q.trim());
      if (filters.sort && filters.sort !== 'recommended') qs.set('sort', filters.sort);
      qs.set('country', selectedCountry.code);
      qs.set('currency', selectedCountry.currency);
      qs.set('limit', String(PAGE_SIZE));
      qs.set('offset', String(offset));
      return `/api/catalog?${qs.toString()}`;
    },
    [selectedCountry.code, selectedCountry.currency]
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

  const loadInitialData = useCallback(async () => {
    setLoadingCatalog(true);
    const [catRes, redeemRes, dynRes] = await Promise.all([
      apiFetch<CatalogResponse>(buildCatalogUrl(catalogFilters, 0)),
      apiFetch<CatalogResponse>('/api/catalog?redeemable=1'),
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
  }, [authReady, authVersion, selectedCountry.code]); // eslint-disable-line react-hooks/exhaustive-deps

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
        <FavoritesProvider>
        <CartProvider>
        <WelcomeLoginWatcher isMuted={isMuted} />
        <CartDrawer
          onOrderCreated={(payload) => {
            setActivePayment(payload);
            navigate('transfer');
          }}
          onSelectProduct={(prod) => {
            setSelectedProduct(prod);
            setVerifiedPlayer(null);
            navigate('package');
          }}
        />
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
            mode={activePayment.mode}
            breb={activePayment.breb}
            binance={activePayment.binance}
            card={activePayment.card}
            autoDeliveryEnabled={autoDeliveryEnabled}
            onComplete={(orderRef) => {
              setResultOrderRef(orderRef);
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
              navigate('result');
            }}
          />
        )}

        {(route === 'orders' || route === 'result') && (
          <OrdersAndResultView
            initialOrderRef={route === 'result' ? resultOrderRef : null}
            onGoCatalog={() => navigate('home')}
            onOrderCompleted={() => {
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
            }}
          />
        )}
        </LayoutChrome>
        </CartProvider>
        </FavoritesProvider>
      </ToastProvider>
    </MotionConfig>
  );
}
