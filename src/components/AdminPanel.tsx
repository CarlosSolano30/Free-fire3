import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Bell,
  BellRing,
  Check,
  CheckCheck,
  Coins,
  CreditCard,
  Eye,
  Globe,
  Lock,
  Mail,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldCheck,
  Sparkles,
  Tag,
  UserCheck,
  X,
} from 'lucide-react';
import type {
  AdminNotificationItem,
  BinancePublicStatus,
  CardGatewayPublicStatus,
  EmailConfigStatus,
  LatamCountryConfig,
  NotificationConfig,
  ProofAnalysisResult,
} from '../types';
import { apiFetch, formatCop, formatOrderAmount } from '../utils/api';
import { formatRelativeTimeEs } from '../utils/celebration';
import { useCurrency } from '../contexts/CurrencyContext';
import { playRechargeSuccessSound, playTone } from '../utils/sound';
import { AdminAnalyticsCoupons } from './AdminAnalyticsCoupons';

interface AdminDashboardData {
  centralOneConfigured?: boolean;
  centralOneBalance?: {
    currency: string;
    availableBalance: number;
    availableBalanceRaw: string;
    heldBalanceRaw: string;
    totalBalanceRaw: string;
  } | null;
  centralOneMaskedKey?: string;
  testMode: boolean;
  adminUsername?: string | null;
  catalogStats?: {
    totalAll: number;
    totalActive: number;
    gamesCount: number;
    giftCardsCount: number;
    brandsCount: number;
  };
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
    provider_name?: string;
    product_type?: string;
    brand?: string;
  }>;
  orders: Array<{
    id: string;
    order_ref: string;
    player_id: string;
    nick_verificado: string;
    product_name: string;
    monto_cop: number;
    currency?: string;
    monto_local?: number | null;
    monto_usdt?: number | null;
    country_code?: string | null;
    customer_email?: string | null;
    costo_proveedor_cop: number;
    metodo_pago: string;
    origen: string;
    estado: string;
    comprobante_url: string | null;
    fallback_doc_or_phone: string | null;
    verification_message?: string | null;
    proof_analysis?: string | ProofAnalysisResult | null;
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
  adminNotifications?: AdminNotificationItem[];
  unreadNotifications?: number;
  notificationConfig?: NotificationConfig;
  emailConfig?: EmailConfigStatus;
  emailSubscribers?: {
    totalUniqueEmails: number;
    discountSubscribers: number;
    newsSubscribers: number;
  };
  emailCampaigns?: Array<{
    id: string;
    category: string;
    title: string;
    subject: string;
    discount_code: string | null;
    discount_pct: number | null;
    recipients_count: number;
    sent_count: number;
    failed_count: number;
    created_at: string;
  }>;
  binanceConfig?: BinancePublicStatus;
  cardConfig?: CardGatewayPublicStatus;
  recentEmails?: Array<{
    order_ref: string;
    recipient_email: string;
    subject: string;
    status: string;
    provider: string;
    error_message?: string | null;
    created_at: string;
  }>;
  currencies?: {
    countries: LatamCountryConfig[];
    rates: Record<string, number>;
    overrides?: Record<string, number>;
    updatedAt: string | null;
  };
}

interface AdminPanelProps {
  adminToken: string | null;
  onSetAdminToken: (token: string | null) => void;
  onCatalogUpdated: () => void;
}

export function AdminPanel({ adminToken, onSetAdminToken, onCatalogUpdated }: AdminPanelProps) {
  const { refreshCurrencies } = useCurrency();
  const [authConfigured, setAuthConfigured] = useState<boolean | null>(null);
  const [configuredUsername, setConfiguredUsername] = useState<string | null>(null);
  const [username, setUsername] = useState('');
  const [passcode, setPasscode] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);

  const [dashboard, setDashboard] = useState<AdminDashboardData | null>(null);
  const [loading, setLoading] = useState(false);
  const [activeTab, setActiveTab] = useState<
    'orders' | 'analytics_coupons' | 'integrations' | 'notifications' | 'skus' | 'logs'
  >('orders');
  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const [priceDrafts, setPriceDrafts] = useState<Record<string, string>>({});
  const [proofPreviewUrl, setProofPreviewUrl] = useState<string | null>(null);
  const [usdRateDraft, setUsdRateDraft] = useState('3500');

  // Notificaciones en vivo (SSE + Browser Notification API + Telegram/Webhook)
  const [notifications, setNotifications] = useState<AdminNotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [liveAlert, setLiveAlert] = useState<AdminNotificationItem | null>(null);
  const [browserNotifPermission, setBrowserNotifPermission] = useState<string>(() =>
    typeof window !== 'undefined' && 'Notification' in window ? Notification.permission : 'unsupported'
  );
  const [telegramTokenDraft, setTelegramTokenDraft] = useState('');
  const [telegramChatIdDraft, setTelegramChatIdDraft] = useState('');
  const [webhookUrlDraft, setWebhookUrlDraft] = useState('');
  const [savingNotifConfig, setSavingNotifConfig] = useState(false);
  const [centralOneKeyDraft, setCentralOneKeyDraft] = useState('');
  const [savingCentralOne, setSavingCentralOne] = useState(false);
  const [autoApproveMaxDraft, setAutoApproveMaxDraft] = useState('250000');
  const [skuSearchDraft, setSkuSearchDraft] = useState('');

  // Config Correo Transaccional (Resend / SMTP)
  const [emailFromDraft, setEmailFromDraft] = useState('BooyahDrop <soporte@booyahdrop.com>');
  const [resendKeyDraft, setResendKeyDraft] = useState('');
  const [smtpHostDraft, setSmtpHostDraft] = useState('');
  const [smtpPortDraft, setSmtpPortDraft] = useState('587');
  const [smtpUserDraft, setSmtpUserDraft] = useState('');
  const [smtpPassDraft, setSmtpPassDraft] = useState('');
  const [smtpSecureDraft, setSmtpSecureDraft] = useState(false);
  const [testEmailToDraft, setTestEmailToDraft] = useState('');
  const [savingEmailConfig, setSavingEmailConfig] = useState(false);

  // Campañas de correo: Descuentos y Novedades
  const [campCategory, setCampCategory] = useState<'discount' | 'news'>('discount');
  const [campTitle, setCampTitle] = useState('');
  const [campSubject, setCampSubject] = useState('');
  const [campMessage, setCampMessage] = useState('');
  const [campCode, setCampCode] = useState('');
  const [campPct, setCampPct] = useState('');
  const [campCtaLabel, setCampCtaLabel] = useState('');
  const [campTestEmail, setCampTestEmail] = useState('');
  const [sendingCampaign, setSendingCampaign] = useState(false);

  // Config Pagos LATAM (Bre-B, Binance Pay / USDT, Tarjetas)
  const [brebKeyDraft, setBrebKeyDraft] = useState('@CSO881');
  const [binancePayIdDraft, setBinancePayIdDraft] = useState('');
  const [binanceNameDraft, setBinanceNameDraft] = useState('BooyahDrop');
  const [binanceTrc20Draft, setBinanceTrc20Draft] = useState('');
  const [binanceBep20Draft, setBinanceBep20Draft] = useState('');
  const [binanceApiKeyDraft, setBinanceApiKeyDraft] = useState('');
  const [binanceApiSecretDraft, setBinanceApiSecretDraft] = useState('');
  const [cardProviderDraft, setCardProviderDraft] = useState('auto');
  const [stripeSecretDraft, setStripeSecretDraft] = useState('');
  const [stripeWebhookDraft, setStripeWebhookDraft] = useState('');
  const [wompiPublicDraft, setWompiPublicDraft] = useState('');
  const [wompiIntegrityDraft, setWompiIntegrityDraft] = useState('');
  const [mpAccessTokenDraft, setMpAccessTokenDraft] = useState('');
  const [savingPaymentConfig, setSavingPaymentConfig] = useState(false);

  // Tasas LATAM
  const [refreshingFx, setRefreshingFx] = useState(false);
  const [fxDrafts, setFxDrafts] = useState<Record<string, string>>({});

  const lastAlertTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    void apiFetch<{ configured: boolean; adminUsername?: string | null }>('/api/admin/auth-status').then(
      (res) => {
        if (res.ok) {
          setAuthConfigured(res.data.configured);
          setConfiguredUsername(res.data.adminUsername || null);
          if (res.data.configured && res.data.adminUsername) {
            setUsername(res.data.adminUsername);
          }
        }
      }
    );
  }, []);

  const loadDashboard = useCallback(
    async (productQuery?: string) => {
      if (!adminToken) return;
      setLoading(true);
      const qVal = (productQuery ?? '').trim();
      const url = qVal
        ? `/api/admin/dashboard?productQ=${encodeURIComponent(qVal)}`
        : '/api/admin/dashboard';
      const res = await apiFetch<AdminDashboardData & { error?: string }>(url, {
        adminToken,
      });
      setLoading(false);
      if (!res.ok) {
        if (res.status === 401) onSetAdminToken(null);
        return;
      }
      setDashboard(res.data);
      setUsdRateDraft(res.data.settings.usd_cop_rate || '3500');
      setAutoApproveMaxDraft(res.data.settings.auto_approve_max_cop || '250000');
      const drafts: Record<string, string> = {};
      for (const p of res.data.products) drafts[p.id] = String(p.precio_venta_cop);
      setPriceDrafts(drafts);

      if (Array.isArray(res.data.adminNotifications)) {
        setNotifications(res.data.adminNotifications);
      }
      if (typeof res.data.unreadNotifications === 'number') {
        setUnreadCount(res.data.unreadNotifications);
      }
      if (res.data.notificationConfig) {
        setTelegramChatIdDraft(res.data.notificationConfig.telegramChatId || '');
        setWebhookUrlDraft(res.data.notificationConfig.webhookUrl || '');
      }
      if (res.data.emailConfig) {
        setEmailFromDraft(res.data.emailConfig.from || 'BooyahDrop <soporte@booyahdrop.com>');
        setSmtpHostDraft(res.data.emailConfig.smtpHost || '');
        setSmtpPortDraft(String(res.data.emailConfig.smtpPort || 587));
        setSmtpUserDraft(res.data.emailConfig.smtpUser || '');
      }
      setBrebKeyDraft(res.data.settings.breb_key || '@CSO881');
      if (res.data.binanceConfig) {
        setBinancePayIdDraft(res.data.binanceConfig.payId || '');
        setBinanceNameDraft(res.data.binanceConfig.accountName || 'BooyahDrop');
        setBinanceTrc20Draft(res.data.binanceConfig.usdtTrc20 || '');
        setBinanceBep20Draft(res.data.binanceConfig.usdtBep20 || '');
      }
      if (res.data.cardConfig) {
        setCardProviderDraft(res.data.cardConfig.preferred || 'auto');
      }
      setWompiPublicDraft(res.data.settings.wompi_public_key || '');
      if (res.data.currencies?.rates) {
        const fxNext: Record<string, string> = {};
        for (const [k, v] of Object.entries(res.data.currencies.rates)) {
          fxNext[k] = String(v);
        }
        setFxDrafts(fxNext);
      }
    },
    [adminToken, onSetAdminToken]
  );

  useEffect(() => {
    if (adminToken) void loadDashboard();
  }, [adminToken, loadDashboard]);

  // Suscripción SSE en tiempo real para pedidos nuevos y comprobantes Bre-B
  useEffect(() => {
    if (!adminToken || typeof EventSource === 'undefined') return;
    const es = new EventSource(`/api/admin/notifications/stream?token=${encodeURIComponent(adminToken)}`);

    es.addEventListener('order_alert', (evt) => {
      try {
        const item = JSON.parse((evt as MessageEvent).data) as AdminNotificationItem;
        playTone('win');
        setNotifications((prev) => [item, ...prev].slice(0, 40));
        setUnreadCount((c) => c + 1);
        setLiveAlert(item);

        if (lastAlertTimerRef.current) clearTimeout(lastAlertTimerRef.current);
        lastAlertTimerRef.current = setTimeout(() => setLiveAlert(null), 12000);

        if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted') {
          try {
            new Notification(item.titulo, { body: item.mensaje });
          } catch {
            // Ignorar si el navegador restringe notificaciones en iframe
          }
        }
        void loadDashboard();
      } catch {
        // Ignorar eventos malformados
      }
    });

    es.onerror = () => {
      // EventSource reintenta automáticamente ante reconexiones del servidor
    };

    return () => {
      if (lastAlertTimerRef.current) clearTimeout(lastAlertTimerRef.current);
      es.close();
    };
  }, [adminToken, loadDashboard]);

  const requestDesktopAlerts = async () => {
    if (typeof window === 'undefined' || !('Notification' in window)) {
      setActionMsg('Tu navegador no soporta notificaciones nativas; las alertas en vivo aquí sí están activas.');
      return;
    }
    try {
      const perm = await Notification.requestPermission();
      setBrowserNotifPermission(perm);
      setActionMsg(
        perm === 'granted'
          ? 'Alertas de escritorio activadas. Recibirás avisos inmediatos por cada pedido.'
          : 'Permiso de navegador no concedido; seguirás viendo y escuchando alertas dentro del panel.'
      );
    } catch {
      setActionMsg('No se pudo solicitar permiso de notificaciones en este visor.');
    }
  };

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    const endpoint = authConfigured ? '/api/admin/login' : '/api/admin/bootstrap';
    const { ok, data } = await apiFetch<{
      ok?: boolean;
      token?: string;
      adminUsername?: string;
      error?: string;
    }>(endpoint, {
      method: 'POST',
      body: JSON.stringify({ username: username.trim(), passcode }),
    });
    if (!ok || !data.token) {
      setAuthError(data.error || 'No se pudo autenticar.');
      playTone('error');
      return;
    }
    setPasscode('');
    setAuthConfigured(true);
    setConfiguredUsername(data.adminUsername || username.trim());
    playTone('success');
    onSetAdminToken(data.token);
  };

  const runOrderAction = async (
    orderRef: string,
    action: 'approve' | 'reject' | 'retry' | 'refund' | 'complete-manual' | 'resend-email'
  ) => {
    if (!adminToken) return;
    setActionMsg(null);
    const { ok, data } = await apiFetch<{
      ok?: boolean;
      estado?: string;
      status?: string;
      recipientEmail?: string | null;
      error?: string;
    }>(`/api/admin/orders/${encodeURIComponent(orderRef)}/${action}`, {
      method: 'POST',
      adminToken,
    });
    if (!ok && data.error) {
      setActionMsg(data.error);
      playTone('error');
    } else if (action === 'resend-email') {
      setActionMsg(
        data.status === 'already_sent'
          ? `La orden ${orderRef} ya había recibido confirmación en ${data.recipientEmail || 'su correo'}.`
          : `Confirmación enviada a ${data.recipientEmail || 'el cliente'} (${orderRef}).`
      );
      playTone('success');
    } else {
      setActionMsg(`Orden ${orderRef} actualizada (${data.estado || action}).`);
      if (data.estado === 'completed') {
        playRechargeSuccessSound();
      } else {
        playTone('success');
      }
      onCatalogUpdated();
    }
    void loadDashboard();
  };

  const handleMarkAllRead = async () => {
    if (!adminToken) return;
    await apiFetch('/api/admin/notifications/read-all', { method: 'POST', adminToken });
    setNotifications((prev) => prev.map((n) => ({ ...n, leida: 1 })));
    setUnreadCount(0);
  };

  const handleSaveNotifConfig = async (sendTest: boolean) => {
    if (!adminToken) return;
    setSavingNotifConfig(true);
    const res = await apiFetch<{ ok?: boolean; config?: NotificationConfig; error?: string }>(
      '/api/admin/notifications/config',
      {
        method: 'POST',
        adminToken,
        body: JSON.stringify({
          telegramBotToken: telegramTokenDraft,
          telegramChatId: telegramChatIdDraft,
          webhookUrl: webhookUrlDraft,
          sendTest,
        }),
      }
    );
    setSavingNotifConfig(false);
    if (!res.ok) {
      setActionMsg(res.data.error || 'No se pudo guardar la configuración de notificaciones.');
      playTone('error');
      return;
    }
    setTelegramTokenDraft('');
    setActionMsg(
      sendTest
        ? 'Configuración guardada y notificación de prueba enviada.'
        : 'Configuración de alertas externas guardada.'
    );
    playTone('success');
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

  const handleSyncCatalog = async () => {
    if (!adminToken) return;
    const { ok, data } = await apiFetch<{ ok?: boolean; message?: string }>('/api/admin/sync-catalog', {
      method: 'POST',
      adminToken,
    });
    setActionMsg(data.message || 'Sincronización ejecutada.');
    if (ok) playTone('success');
    else playTone('error');
    onCatalogUpdated();
    void loadDashboard();
  };

  const handleCentralOneAction = async (payload: {
    apiKey?: string;
    clearKey?: boolean;
    syncCatalog?: boolean;
  }) => {
    if (!adminToken) return;
    setSavingCentralOne(true);
    setActionMsg(null);
    const { ok, data } = await apiFetch<{ ok?: boolean; message?: string; error?: string }>(
      '/api/admin/providers/centralone',
      {
        method: 'POST',
        adminToken,
        body: JSON.stringify(payload),
      }
    );
    setSavingCentralOne(false);
    if (!ok) {
      setActionMsg(data.error || 'No se pudo conectar con Central One Global.');
      playTone('error');
      return;
    }
    if (payload.apiKey) setCentralOneKeyDraft('');
    setActionMsg(data.message || 'Central One Global actualizado.');
    playTone('success');
    onCatalogUpdated();
    void loadDashboard();
  };

  const handleSaveEmailConfig = async (sendTest: boolean) => {
    if (!adminToken) return;
    setSavingEmailConfig(true);
    setActionMsg(null);
    const res = await apiFetch<{
      ok?: boolean;
      emailConfig?: EmailConfigStatus;
      testResult?: { ok: boolean; status: string; error?: string } | null;
      error?: string;
    }>('/api/admin/integrations/email', {
      method: 'POST',
      adminToken,
      body: JSON.stringify({
        emailFrom: emailFromDraft.trim(),
        resendApiKey: resendKeyDraft.trim() || undefined,
        smtpHost: smtpHostDraft.trim(),
        smtpPort: Number(smtpPortDraft || 587),
        smtpUser: smtpUserDraft.trim(),
        smtpPass: smtpPassDraft.trim() || undefined,
        smtpSecure: smtpSecureDraft,
        testEmailTo: sendTest ? testEmailToDraft.trim() : undefined,
      }),
    });
    setSavingEmailConfig(false);
    if (!res.ok) {
      setActionMsg(res.data.error || 'No se pudo guardar la configuración de correo.');
      playTone('error');
      return;
    }
    setResendKeyDraft('');
    setSmtpPassDraft('');
    if (sendTest) {
      if (res.data.testResult?.ok) {
        setActionMsg(`Correo guardado y prueba enviada a ${testEmailToDraft.trim()}.`);
        playTone('success');
      } else {
        setActionMsg(
          `Correo guardado, pero la prueba falló: ${res.data.testResult?.error || 'Revisa tus credenciales SMTP o Resend.'}`
        );
        playTone('error');
      }
    } else {
      setActionMsg('Configuración de correo transaccional guardada.');
      playTone('success');
    }
    void loadDashboard();
  };

  const handleSendEmailCampaign = async (isTest: boolean) => {
    if (!adminToken) return;
    setSendingCampaign(true);
    setActionMsg(null);
    const res = await apiFetch<{
      ok?: boolean;
      isTest?: boolean;
      recipientsCount?: number;
      sentCount?: number;
      failedCount?: number;
      error?: string;
    }>('/api/admin/email-campaigns/send', {
      method: 'POST',
      adminToken,
      body: JSON.stringify({
        category: campCategory,
        title: campTitle.trim(),
        subject: campSubject.trim() || campTitle.trim(),
        message: campMessage.trim(),
        discountCode: campCategory === 'discount' ? campCode.trim() : undefined,
        discountPct: campCategory === 'discount' && campPct.trim() ? Number(campPct) : undefined,
        ctaLabel: campCtaLabel.trim() || undefined,
        testEmailTo: isTest ? campTestEmail.trim() : undefined,
      }),
    });
    setSendingCampaign(false);
    if (!res.ok) {
      setActionMsg(res.data.error || 'No se pudo enviar la campaña por correo.');
      playTone('error');
      return;
    }
    if (isTest) {
      setActionMsg(`Prueba enviada a ${campTestEmail.trim()}.`);
    } else {
      setActionMsg(
        `Campaña enviada: ${res.data.sentCount || 0} de ${res.data.recipientsCount || 0} correos entregados.`
      );
      setCampTitle('');
      setCampSubject('');
      setCampMessage('');
      setCampCode('');
      setCampPct('');
      setCampCtaLabel('');
    }
    playTone('success');
    void loadDashboard();
  };

  const handleSavePaymentIntegrations = async (clearMercadoPago = false) => {
    if (!adminToken) return;
    setSavingPaymentConfig(true);
    setActionMsg(null);
    const res = await apiFetch<{
      ok?: boolean;
      error?: string;
      mpSellerSite?: string | null;
      mpSellerCurrency?: string | null;
    }>('/api/admin/integrations/payments', {
      method: 'POST',
      adminToken,
      body: JSON.stringify({
        brebKey: brebKeyDraft.trim(),
        binancePayId: binancePayIdDraft.trim(),
        binanceAccountName: binanceNameDraft.trim(),
        binanceUsdtTrc20: binanceTrc20Draft.trim(),
        binanceUsdtBep20: binanceBep20Draft.trim(),
        binanceApiKey: binanceApiKeyDraft.trim() || undefined,
        binanceApiSecret: binanceApiSecretDraft.trim() || undefined,
        cardGatewayProvider: cardProviderDraft,
        wompiPublicKey: wompiPublicDraft.trim(),
        wompiIntegritySecret: wompiIntegrityDraft.trim() || undefined,
        stripeSecretKey: stripeSecretDraft.trim() || undefined,
        stripeWebhookSecret: stripeWebhookDraft.trim() || undefined,
        mercadopagoAccessToken: clearMercadoPago ? undefined : mpAccessTokenDraft.trim() || undefined,
        clearMercadoPago,
      }),
    });
    setSavingPaymentConfig(false);
    if (!res.ok) {
      setActionMsg(res.data.error || 'No se pudieron guardar las pasarelas de pago.');
      playTone('error');
      return;
    }
    setBinanceApiKeyDraft('');
    setBinanceApiSecretDraft('');
    setStripeSecretDraft('');
    setStripeWebhookDraft('');
    setWompiIntegrityDraft('');
    setMpAccessTokenDraft('');
    setActionMsg(
      clearMercadoPago
        ? 'Token inválido de Mercado Pago eliminado.'
        : res.data.mpSellerSite
        ? `Métodos guardados. Mercado Pago verificado (${res.data.mpSellerSite} · ${res.data.mpSellerCurrency || 'OK'}).`
        : 'Métodos de pago internacionales (Binance / Tarjetas / Bre-B) actualizados.'
    );
    playTone('success');
    void refreshCurrencies();
    onCatalogUpdated();
    void loadDashboard();
  };

  const handleRefreshLatamFx = async (saveOverrides = false) => {
    if (!adminToken) return;
    setRefreshingFx(true);
    setActionMsg(null);
    const overrides: Record<string, number> = {};
    if (saveOverrides) {
      for (const [cur, raw] of Object.entries(fxDrafts)) {
        const val = Number(raw);
        if (Number.isFinite(val) && val > 0 && cur !== 'USD') {
          overrides[cur] = val;
        }
      }
    }
    const res = await apiFetch<{ ok?: boolean; source?: string; error?: string }>(
      '/api/admin/currencies/refresh',
      {
        method: 'POST',
        adminToken,
        body: JSON.stringify({
          force: true,
          overrides: saveOverrides ? overrides : undefined,
        }),
      }
    );
    setRefreshingFx(false);
    if (!res.ok) {
      setActionMsg(res.data.error || 'No se pudieron actualizar las tasas de cambio LATAM.');
      playTone('error');
      return;
    }
    setActionMsg(
      saveOverrides
        ? 'Tasas manuales y conversión LATAM guardadas.'
        : `Tasas LATAM actualizadas en vivo (${res.data.source || 'FX'}).`
    );
    playTone('success');
    void refreshCurrencies();
    onCatalogUpdated();
    void loadDashboard();
  };

  const handleUpdateSettings = async (patch: Record<string, unknown>) => {
    if (!adminToken) return;
    const res = await apiFetch<{ ok?: boolean; recalculatedCount?: number }>('/api/admin/settings', {
      method: 'POST',
      adminToken,
      body: JSON.stringify(patch),
    });
    setActionMsg(
      typeof res.data?.recalculatedCount === 'number' && res.data.recalculatedCount > 0
        ? `Tasa y precios recalculados en ${res.data.recalculatedCount.toLocaleString('es-CO')} productos.`
        : 'Configuración operativa actualizada.'
    );
    void refreshCurrencies();
    onCatalogUpdated();
    void loadDashboard();
  };

  const handleViewProof = async (proofUrl: string) => {
    if (!adminToken) return;
    try {
      const res = await fetch(proofUrl, { headers: { Authorization: `Bearer ${adminToken}` } });
      if (!res.ok) {
        setActionMsg('No se pudo cargar la vista previa del comprobante.');
        return;
      }
      const blob = await res.blob();
      const objUrl = URL.createObjectURL(blob);
      setProofPreviewUrl(objUrl);
    } catch {
      setActionMsg('No se pudo cargar la vista previa del comprobante.');
    }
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
            <span className="text-xs font-semibold">
              {authConfigured === false
                ? 'Cuenta única de administrador (1 sola vez)'
                : 'Acceso exclusivo del único administrador'}
            </span>
          </div>

          <div>
            <h1 className="font-display text-2xl font-bold text-slate-950 dark:text-white">
              {authConfigured === false
                ? 'Crear único usuario Administrador'
                : 'Panel del Único Administrador'}
            </h1>
            <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
              {authConfigured === false
                ? 'Solo se permite crear 1 usuario administrador en toda la plataforma para aceptar recargas Bre-B y recibir alertas.'
                : `Ingresa con el usuario administrador autorizado${configuredUsername ? ` (${configuredUsername})` : ''} para aprobar recargas y ver alertas.`}
            </p>
          </div>

          <div>
            <label htmlFor="admin-user" className="block text-xs font-semibold mb-1.5">
              Usuario o correo del Administrador
            </label>
            <input
              id="admin-user"
              type="text"
              required
              minLength={3}
              maxLength={64}
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="Ej: admin-booyah o admin@tudominio.com"
              className="min-h-[46px] w-full rounded-xl border border-slate-300 dark:border-white/[0.14] bg-slate-50 dark:bg-[#090B10] px-3.5 text-sm focus:border-orange-500 focus:outline-none"
            />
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
            {authConfigured === false ? 'Crear único administrador y entrar' : 'Ingresar al panel'}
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

  const pendingOrders = dashboard.orders.filter((o) => o.estado === 'pending_verification');
  const pendingManualCount = pendingOrders.length;
  const autoApproveEnabled = dashboard.settings.auto_approve_breb !== '0';

  return (
    <div className="mx-auto max-w-[1240px] px-4 sm:px-6 py-8 sm:py-10 space-y-8">
      {/* Banner de alerta en vivo cuando entra un nuevo pedido */}
      {liveAlert && (
        <div className="rounded-2xl border border-orange-500/60 bg-gradient-to-r from-orange-500/18 via-amber-500/10 to-emerald-500/10 px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-lg">
          <div className="flex items-start sm:items-center gap-3">
            <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-orange-500 text-white shrink-0 animate-pulse">
              <BellRing className="h-5 w-5" />
            </span>
            <div>
              <p className="text-sm font-bold text-slate-950 dark:text-white">{liveAlert.titulo}</p>
              <p className="text-xs text-slate-700 dark:text-slate-300">{liveAlert.mensaje}</p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                setActiveTab('orders');
                setLiveAlert(null);
              }}
              className="min-h-[40px] rounded-xl bg-orange-500 px-4 py-2 text-xs font-semibold text-white hover:bg-orange-600"
            >
              Ver órdenes
            </button>
            <button
              type="button"
              onClick={() => setLiveAlert(null)}
              aria-label="Cerrar alerta"
              className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-xl border border-slate-300 dark:border-white/[0.14]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {/* Cabecera Admin */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="font-display text-2xl sm:text-3xl font-bold text-slate-950 dark:text-white">
              Consola Operativa BooyahDrop
            </h1>
            <span className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
              <UserCheck className="h-3.5 w-3.5" />
              Único Admin: {dashboard.adminUsername || configuredUsername || 'admin'}
            </span>
          </div>
          <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
            Central One Global ({dashboard.testMode ? 'Test' : 'Producción'}:{' '}
            {dashboard.centralOneConfigured ? 'Conectado' : 'Pendiente de API Key'}) · Catálogo activo:{' '}
            {(dashboard.catalogStats?.totalActive ?? dashboard.products.length).toLocaleString('es-CO')} productos
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={requestDesktopAlerts}
            className={`min-h-[42px] inline-flex items-center gap-2 rounded-xl border px-4 py-2 text-xs font-semibold transition-colors ${
              browserNotifPermission === 'granted'
                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-300'
                : 'border-orange-500/40 bg-orange-500/10 text-orange-600 dark:text-orange-300 hover:bg-orange-500/20'
            }`}
          >
            <Bell className="h-4 w-4" />
            {browserNotifPermission === 'granted' ? 'Alertas escritorio activas' : 'Activar alertas navegador'}
          </button>

          <button
            type="button"
            onClick={handleSyncCatalog}
            className="min-h-[42px] inline-flex items-center gap-2 rounded-xl border border-slate-300 dark:border-white/[0.14] px-4 py-2 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-white/[0.05]"
          >
            <RefreshCw className="h-4 w-4 text-blue-500" />
            Sincronizar Catálogo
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
        <div className="rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#11151E] p-5 space-y-2">
          <div>
            <p className="text-[11px] text-slate-500">Saldo Central One Global (Proveedor único)</p>
            <p className="font-mono-num text-xl font-extrabold text-emerald-500 mt-0.5">
              {dashboard.centralOneBalance
                ? `${Number(dashboard.centralOneBalance.availableBalanceRaw).toFixed(2)} ${dashboard.centralOneBalance.currency}`
                : dashboard.centralOneConfigured
                ? 'Error al consultar'
                : 'Sin API Key'}
            </p>
          </div>
          <div className="pt-2 border-t border-slate-100 dark:border-white/[0.06] flex items-center justify-between text-[11px]">
            <span className="text-slate-500">Juegos / Tarjetas</span>
            <span className="font-mono-num font-bold text-slate-800 dark:text-slate-200">
              {dashboard.catalogStats
                ? `${dashboard.catalogStats.gamesCount.toLocaleString('es-CO')} / ${dashboard.catalogStats.giftCardsCount.toLocaleString('es-CO')}`
                : `${dashboard.products.length} SKUs`}
            </span>
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#11151E] p-5 space-y-1.5">
          <p className="text-xs text-slate-500">Auto-entrega Bre-B</p>
          <p
            className={`font-display text-lg font-extrabold ${
              autoApproveEnabled ? 'text-emerald-500' : 'text-amber-500'
            }`}
          >
            {autoApproveEnabled ? 'ACTIVA (sin espera)' : 'PAUSADA (manual)'}
          </p>
          <p className="text-[11px] text-slate-500 font-mono-num">
            Tope auto: {formatCop(Number(autoApproveMaxDraft || 250000))} · Pendientes: {pendingManualCount}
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
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 dark:border-white/[0.08] pb-3">
        {[
          { id: 'orders' as const, label: `Recargas y Órdenes (${dashboard.orders.length})` },
          { id: 'analytics_coupons' as const, label: 'Cupones y Analítica' },
          { id: 'integrations' as const, label: 'Pagos, Correos y Monedas' },
          {
            id: 'notifications' as const,
            label: `Notificaciones${unreadCount > 0 ? ` (${unreadCount} nuevas)` : ''}`,
          },
          {
            id: 'skus' as const,
            label: `Márgenes y Catálogo (${(
              dashboard.catalogStats?.totalActive ?? dashboard.products.length
            ).toLocaleString('es-CO')})`,
          },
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
        <div className="space-y-6">
          {/* Control rápido de auto-entrega sin aprobación manual */}
          <section className="rounded-2xl border border-emerald-500/35 bg-white dark:bg-[#11151E] p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="font-display text-base font-bold text-slate-950 dark:text-white">
                  Auto-entrega automática sin aprobación manual
                </h2>
                <span
                  className={`rounded-lg px-2.5 py-0.5 text-[11px] font-bold ${
                    autoApproveEnabled
                      ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                      : 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
                  }`}
                >
                  {autoApproveEnabled ? 'Activa 24/7' : 'Pausada'}
                </span>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-400 max-w-2xl">
                Cuando está activa, la plataforma analiza cada comprobante Bre-B y aprueba automáticamente si coinciden la llave Bre-B oficial y el precio en COP (dentro del tope). Si no coinciden o falta saldo USD, pasa aquí a revisión manual.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              <div className="flex items-center gap-1.5">
                <label htmlFor="auto-max-cop" className="text-[11px] font-semibold text-slate-500">
                  Tope COP:
                </label>
                <input
                  id="auto-max-cop"
                  type="number"
                  min={1000}
                  step={5000}
                  value={autoApproveMaxDraft}
                  onChange={(e) => setAutoApproveMaxDraft(e.target.value)}
                  className="min-h-[38px] w-28 rounded-xl border border-slate-300 dark:border-white/[0.14] bg-slate-50 dark:bg-[#090B10] px-2.5 text-xs font-mono-num"
                />
                <button
                  type="button"
                  onClick={() =>
                    handleUpdateSettings({ autoApproveMaxCop: Number(autoApproveMaxDraft) })
                  }
                  className="min-h-[38px] rounded-xl border border-slate-300 dark:border-white/[0.14] px-3 py-1.5 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-white/[0.05]"
                >
                  Guardar tope
                </button>
              </div>

              <button
                type="button"
                onClick={() => handleUpdateSettings({ autoApproveBreb: !autoApproveEnabled })}
                className={`min-h-[38px] inline-flex items-center gap-1.5 rounded-xl px-4 py-1.5 text-xs font-semibold text-white transition-colors ${
                  autoApproveEnabled
                    ? 'bg-amber-600 hover:bg-amber-700'
                    : 'bg-emerald-600 hover:bg-emerald-700'
                }`}
              >
                {autoApproveEnabled ? (
                  <>
                    <Pause className="h-3.5 w-3.5" /> Pausar auto-entrega
                  </>
                ) : (
                  <>
                    <Play className="h-3.5 w-3.5" /> Activar auto-entrega
                  </>
                )}
              </button>
            </div>
          </section>

          {pendingOrders.length > 0 && (
            <section className="rounded-2xl border border-amber-500/40 bg-amber-500/5 p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-display text-base font-bold text-slate-950 dark:text-white">
                  Recargas Bre-B esperando revisión ({pendingOrders.length})
                </h2>
                <span className="text-xs font-medium text-amber-600 dark:text-amber-400">
                  Verifica comprobante y acepta para despachar al ID
                </span>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {pendingOrders.map((o) => {
                  let parsedAnalysis: ProofAnalysisResult | null = null;
                  if (o.proof_analysis) {
                    if (typeof o.proof_analysis === 'string') {
                      try {
                        parsedAnalysis = JSON.parse(o.proof_analysis) as ProofAnalysisResult;
                      } catch {
                        parsedAnalysis = null;
                      }
                    } else {
                      parsedAnalysis = o.proof_analysis;
                    }
                  }
                  return (
                  <div
                    key={o.id}
                    className="rounded-xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#11151E] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="space-y-0.5 text-xs">
                      <p className="font-mono-num font-bold text-slate-950 dark:text-white">
                        {o.order_ref} · {formatOrderAmount(o)}
                        {o.country_code ? ` (${o.country_code})` : ''}
                      </p>
                      <p className="text-slate-700 dark:text-slate-300 font-semibold">
                        {o.nick_verificado} (ID <span className="font-mono-num">{o.player_id}</span>)
                      </p>
                      <p className="text-slate-500">
                        {o.product_name}
                        {o.customer_email ? ` · ${o.customer_email}` : ''}
                      </p>
                      {parsedAnalysis && (
                        <p className="text-[11px] text-amber-700 dark:text-amber-300">
                          Análisis: {parsedAnalysis.reason}
                        </p>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      {o.comprobante_url && (
                        <button
                          type="button"
                          onClick={() => handleViewProof(o.comprobante_url!)}
                          className="min-h-[38px] inline-flex items-center gap-1 rounded-lg border border-slate-300 dark:border-white/[0.14] px-3 py-1.5 text-xs font-semibold"
                        >
                          <Eye className="h-3.5 w-3.5" /> Comprobante
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => runOrderAction(o.order_ref, 'approve')}
                        className="min-h-[38px] inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
                      >
                        <Check className="h-3.5 w-3.5" /> Aceptar recarga
                      </button>
                      <button
                        type="button"
                        onClick={() => runOrderAction(o.order_ref, 'reject')}
                        className="min-h-[38px] inline-flex items-center gap-1 rounded-lg bg-red-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-700"
                      >
                        <X className="h-3.5 w-3.5" /> Rechazar
                      </button>
                    </div>
                  </div>
                  );
                })}
              </div>
            </section>
          )}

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
                      <p className="text-slate-500">
                        {o.origen}
                        {o.country_code ? ` · ${o.country_code}` : ''}
                      </p>
                      {o.customer_email && (
                        <p className="text-[10px] text-emerald-600 dark:text-emerald-400 truncate max-w-[160px]">
                          {o.customer_email}
                        </p>
                      )}
                      {o.fallback_doc_or_phone && (
                        <p className="text-[10px] text-blue-500">Doc/Cel: {o.fallback_doc_or_phone}</p>
                      )}
                    </td>
                    <td className="p-3.5 font-mono-num font-semibold">
                      <p>{formatOrderAmount(o)}</p>
                      {o.origen !== 'canje' && (o.currency || 'COP') !== 'COP' && (
                        <p className="text-[10px] font-normal text-slate-500">
                          {formatCop(o.monto_cop)}
                        </p>
                      )}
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
                              onClick={() => runOrderAction(o.order_ref, 'complete-manual')}
                              title="Marcar entregada manualmente sin pasar por Central One"
                              className="min-h-[34px] inline-flex items-center gap-1 rounded-lg border border-emerald-500/45 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-semibold text-emerald-600 dark:text-emerald-400"
                            >
                              <CheckCheck className="h-3.5 w-3.5" /> Entregada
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
                              onClick={() => runOrderAction(o.order_ref, 'complete-manual')}
                              title="Marcar entregada manualmente"
                              className="min-h-[34px] inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white"
                            >
                              <CheckCheck className="h-3.5 w-3.5" /> Marcar entregada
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
                        {o.estado === 'completed' && o.customer_email && (
                          <button
                            type="button"
                            onClick={() => runOrderAction(o.order_ref, 'resend-email')}
                            title={`Enviar confirmación a ${o.customer_email}`}
                            className="min-h-[34px] inline-flex items-center gap-1 rounded-lg border border-slate-300 dark:border-white/[0.14] px-2.5 py-1 text-[11px] font-semibold text-slate-700 dark:text-slate-200 hover:border-orange-500 hover:text-orange-500 whitespace-nowrap"
                          >
                            <Mail className="h-3.5 w-3.5" /> Enviar correo
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Tab Integraciones: Correos, Binance, Tarjetas y Monedas LATAM */}
      {activeTab === 'integrations' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Correos Transaccionales */}
            <section className="lg:col-span-6 rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#11151E] p-5 space-y-4">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-orange-500/15 text-orange-500">
                    <Mail className="h-4 w-4" />
                  </span>
                  <div>
                    <h2 className="font-display text-base font-bold text-slate-950 dark:text-white">
                      Correos de Confirmación de Diamantes
                    </h2>
                    <p className="text-xs text-slate-500">
                      Estado:{' '}
                      <strong className={dashboard.emailConfig?.configured ? 'text-emerald-500' : 'text-amber-500'}>
                        {dashboard.emailConfig?.configured
                          ? `Activo (${dashboard.emailConfig.provider.toUpperCase()})`
                          : 'Sin configurar'}
                      </strong>
                    </p>
                  </div>
                </div>
              </div>

              <div className="space-y-3 text-xs">
                <div>
                  <label htmlFor="email-from" className="block font-semibold mb-1">
                    Remitente (From)
                  </label>
                  <input
                    id="email-from"
                    type="text"
                    value={emailFromDraft}
                    onChange={(e) => setEmailFromDraft(e.target.value)}
                    placeholder="BooyahDrop <soporte@booyahdrop.com>"
                    className="min-h-[40px] w-full rounded-xl border border-slate-300 dark:border-white/[0.14] bg-slate-50 dark:bg-[#090B10] px-3 text-xs focus:border-orange-500 focus:outline-none"
                  />
                </div>

                <div>
                  <label htmlFor="resend-key" className="block font-semibold mb-1">
                    Resend API Key (Opción recomendada){' '}
                    {dashboard.emailConfig?.hasResendKey && (
                      <span className="text-emerald-500 font-normal">(configurada)</span>
                    )}
                  </label>
                  <input
                    id="resend-key"
                    type="password"
                    value={resendKeyDraft}
                    onChange={(e) => setResendKeyDraft(e.target.value)}
                    placeholder="re_xxxxxxxxx (deja vacío para conservar actual)"
                    className="min-h-[40px] w-full rounded-xl border border-slate-300 dark:border-white/[0.14] bg-slate-50 dark:bg-[#090B10] px-3 font-mono-num text-xs focus:border-orange-500 focus:outline-none"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1">
                  <div className="sm:col-span-2">
                    <label htmlFor="smtp-host" className="block font-semibold mb-1">
                      SMTP Host (opcional si usas Gmail/Zoho/Hostinger)
                    </label>
                    <input
                      id="smtp-host"
                      type="text"
                      value={smtpHostDraft}
                      onChange={(e) => setSmtpHostDraft(e.target.value)}
                      placeholder="smtp.zoho.com / smtp.gmail.com"
                      className="min-h-[40px] w-full rounded-xl border border-slate-300 dark:border-white/[0.14] bg-slate-50 dark:bg-[#090B10] px-3 text-xs focus:border-orange-500 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label htmlFor="smtp-port" className="block font-semibold mb-1">
                      Puerto SMTP
                    </label>
                    <input
                      id="smtp-port"
                      type="number"
                      value={smtpPortDraft}
                      onChange={(e) => setSmtpPortDraft(e.target.value)}
                      className="min-h-[40px] w-full rounded-xl border border-slate-300 dark:border-white/[0.14] bg-slate-50 dark:bg-[#090B10] px-3 font-mono-num text-xs focus:border-orange-500 focus:outline-none"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <label htmlFor="smtp-user" className="block font-semibold mb-1">
                      Usuario SMTP
                    </label>
                    <input
                      id="smtp-user"
                      type="text"
                      value={smtpUserDraft}
                      onChange={(e) => setSmtpUserDraft(e.target.value)}
                      placeholder="soporte@booyahdrop.com"
                      className="min-h-[40px] w-full rounded-xl border border-slate-300 dark:border-white/[0.14] bg-slate-50 dark:bg-[#090B10] px-3 text-xs focus:border-orange-500 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label htmlFor="smtp-pass" className="block font-semibold mb-1">
                      Contraseña / App Password{' '}
                      {dashboard.emailConfig?.hasSmtpPass && (
                        <span className="text-emerald-500 font-normal">(guardada)</span>
                      )}
                    </label>
                    <input
                      id="smtp-pass"
                      type="password"
                      value={smtpPassDraft}
                      onChange={(e) => setSmtpPassDraft(e.target.value)}
                      placeholder="••••••••"
                      className="min-h-[40px] w-full rounded-xl border border-slate-300 dark:border-white/[0.14] bg-slate-50 dark:bg-[#090B10] px-3 font-mono-num text-xs focus:border-orange-500 focus:outline-none"
                    />
                  </div>
                </div>

                <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                  <input
                    type="checkbox"
                    checked={smtpSecureDraft}
                    onChange={(e) => setSmtpSecureDraft(e.target.checked)}
                  />
                  Usar SSL/TLS directo (puerto 465)
                </label>

                <div className="pt-2 border-t border-slate-100 dark:border-white/[0.06] space-y-2">
                  <label htmlFor="test-email-to" className="block font-semibold">
                    Correo destino para envío de prueba
                  </label>
                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      id="test-email-to"
                      type="email"
                      value={testEmailToDraft}
                      onChange={(e) => setTestEmailToDraft(e.target.value)}
                      placeholder="tu@correo.com"
                      className="min-h-[40px] flex-1 rounded-xl border border-slate-300 dark:border-white/[0.14] bg-slate-50 dark:bg-[#090B10] px-3 text-xs focus:border-orange-500 focus:outline-none"
                    />
                    <button
                      type="button"
                      disabled={savingEmailConfig}
                      onClick={() => void handleSaveEmailConfig(false)}
                      className="min-h-[40px] rounded-xl border border-slate-300 dark:border-white/[0.14] px-3.5 py-2 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-white/[0.05] disabled:opacity-60"
                    >
                      Guardar correo
                    </button>
                    <button
                      type="button"
                      disabled={savingEmailConfig || !testEmailToDraft.trim()}
                      onClick={() => void handleSaveEmailConfig(true)}
                      className="min-h-[40px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-orange-500 px-3.5 py-2 text-xs font-semibold text-white hover:bg-orange-600 disabled:opacity-50"
                    >
                      <Send className="h-3.5 w-3.5" />
                      Guardar y probar
                    </button>
                  </div>
                </div>
              </div>

              {dashboard.recentEmails && dashboard.recentEmails.length > 0 && (
                <div className="pt-3 border-t border-slate-100 dark:border-white/[0.06] space-y-2">
                  <p className="text-[11px] font-semibold text-slate-500">Últimos envíos registrados</p>
                  <div className="space-y-1.5 max-h-40 overflow-y-auto text-[11px]">
                    {dashboard.recentEmails.map((em, idx) => (
                      <div
                        key={`${em.order_ref}-${idx}`}
                        className="rounded-lg border border-slate-200 dark:border-white/[0.06] px-2.5 py-1.5 space-y-1"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <p className="font-semibold truncate">{em.recipient_email}</p>
                            <p className="text-slate-500 font-mono-num truncate">
                              {em.order_ref} · {em.provider}
                            </p>
                          </div>
                          <span
                            className={`font-semibold shrink-0 ${
                              em.status === 'sent' ? 'text-emerald-500' : 'text-amber-500'
                            }`}
                          >
                            {em.status}
                          </span>
                        </div>
                        {em.error_message && em.status !== 'sent' && (
                          <p className="text-[10px] text-amber-600 dark:text-amber-400 break-words">
                            {em.error_message}
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </section>

            {/* Campañas de Correo: Descuentos y Novedades */}
            <section className="lg:col-span-12 rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#11151E] p-5 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-cyan-500/15 text-cyan-500">
                    {campCategory === 'discount' ? (
                      <Tag className="h-4 w-4" />
                    ) : (
                      <Sparkles className="h-4 w-4" />
                    )}
                  </span>
                  <div>
                    <h2 className="font-display text-base font-bold text-slate-950 dark:text-white">
                      Enviar Descuentos y Novedades por Correo
                    </h2>
                    <p className="text-xs text-slate-500">
                      Notifica promociones, cupones y nuevos lanzamientos a los correos suscritos (con enlace de baja automático).
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-3 text-xs">
                  <span className="rounded-lg border border-slate-200 dark:border-white/[0.08] px-3 py-1.5">
                    Descuentos:{' '}
                    <strong className="font-mono-num text-orange-500">
                      {dashboard.emailSubscribers?.discountSubscribers ?? 0}
                    </strong>
                  </span>
                  <span className="rounded-lg border border-slate-200 dark:border-white/[0.08] px-3 py-1.5">
                    Novedades:{' '}
                    <strong className="font-mono-num text-cyan-500">
                      {dashboard.emailSubscribers?.newsSubscribers ?? 0}
                    </strong>
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
                <div className="lg:col-span-7 space-y-3 text-xs">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setCampCategory('discount')}
                      className={`min-h-[38px] rounded-xl px-4 py-1.5 font-semibold border transition-colors ${
                        campCategory === 'discount'
                          ? 'bg-orange-500 text-white border-orange-500'
                          : 'border-slate-300 dark:border-white/[0.12] text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      Descuento / Promo
                    </button>
                    <button
                      type="button"
                      onClick={() => setCampCategory('news')}
                      className={`min-h-[38px] rounded-xl px-4 py-1.5 font-semibold border transition-colors ${
                        campCategory === 'news'
                          ? 'bg-cyan-600 text-white border-cyan-600'
                          : 'border-slate-300 dark:border-white/[0.12] text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      Novedad / Lanzamiento
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label htmlFor="camp-title" className="block font-semibold mb-1">
                        Título del correo
                      </label>
                      <input
                        id="camp-title"
                        type="text"
                        value={campTitle}
                        onChange={(e) => setCampTitle(e.target.value)}
                        placeholder={
                          campCategory === 'discount'
                            ? 'Ej: ¡15% OFF en Diamantes hoy!'
                            : 'Ej: ¡Ya llegaron las recargas de Roblox!'
                        }
                        className="min-h-[40px] w-full rounded-xl border border-slate-300 dark:border-white/[0.14] bg-slate-50 dark:bg-[#090B10] px-3 text-xs focus:border-orange-500 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label htmlFor="camp-subject" className="block font-semibold mb-1">
                        Asunto en la bandeja
                      </label>
                      <input
                        id="camp-subject"
                        type="text"
                        value={campSubject}
                        onChange={(e) => setCampSubject(e.target.value)}
                        placeholder="Si lo dejas vacío usa el título"
                        className="min-h-[40px] w-full rounded-xl border border-slate-300 dark:border-white/[0.14] bg-slate-50 dark:bg-[#090B10] px-3 text-xs focus:border-orange-500 focus:outline-none"
                      />
                    </div>
                  </div>

                  {campCategory === 'discount' && (
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                      <div>
                        <label htmlFor="camp-pct" className="block font-semibold mb-1">
                          % Descuento (opc.)
                        </label>
                        <input
                          id="camp-pct"
                          type="number"
                          min={1}
                          max={90}
                          value={campPct}
                          onChange={(e) => setCampPct(e.target.value)}
                          placeholder="15"
                          className="min-h-[40px] w-full rounded-xl border border-slate-300 dark:border-white/[0.14] bg-slate-50 dark:bg-[#090B10] px-3 font-mono-num text-xs focus:border-orange-500 focus:outline-none"
                        />
                      </div>
                      <div>
                        <label htmlFor="camp-code" className="block font-semibold mb-1">
                          Código promo (opc.)
                        </label>
                        <input
                          id="camp-code"
                          type="text"
                          value={campCode}
                          onChange={(e) => setCampCode(e.target.value)}
                          placeholder="BOOYAH15"
                          className="min-h-[40px] w-full rounded-xl border border-slate-300 dark:border-white/[0.14] bg-slate-50 dark:bg-[#090B10] px-3 font-mono-num text-xs uppercase focus:border-orange-500 focus:outline-none"
                        />
                      </div>
                      <div>
                        <label htmlFor="camp-cta" className="block font-semibold mb-1">
                          Texto del botón (opc.)
                        </label>
                        <input
                          id="camp-cta"
                          type="text"
                          value={campCtaLabel}
                          onChange={(e) => setCampCtaLabel(e.target.value)}
                          placeholder="Aprovechar descuento"
                          className="min-h-[40px] w-full rounded-xl border border-slate-300 dark:border-white/[0.14] bg-slate-50 dark:bg-[#090B10] px-3 text-xs focus:border-orange-500 focus:outline-none"
                        />
                      </div>
                    </div>
                  )}

                  <div>
                    <label htmlFor="camp-message" className="block font-semibold mb-1">
                      Mensaje para los jugadores
                    </label>
                    <textarea
                      id="camp-message"
                      rows={3}
                      value={campMessage}
                      onChange={(e) => setCampMessage(e.target.value)}
                      placeholder="Escribe el detalle del descuento, fecha límite o todas las novedades del catálogo..."
                      className="w-full rounded-xl border border-slate-300 dark:border-white/[0.14] bg-slate-50 dark:bg-[#090B10] px-3 py-2.5 text-xs focus:border-orange-500 focus:outline-none"
                    />
                  </div>

                  <div className="flex flex-col sm:flex-row gap-2 pt-1">
                    <input
                      type="email"
                      value={campTestEmail}
                      onChange={(e) => setCampTestEmail(e.target.value)}
                      placeholder="Correo para vista previa (opcional)"
                      className="min-h-[40px] flex-1 rounded-xl border border-slate-300 dark:border-white/[0.14] bg-slate-50 dark:bg-[#090B10] px-3 text-xs focus:border-orange-500 focus:outline-none"
                    />
                    <button
                      type="button"
                      disabled={
                        sendingCampaign ||
                        !campTestEmail.trim() ||
                        !campTitle.trim() ||
                        !campMessage.trim()
                      }
                      onClick={() => void handleSendEmailCampaign(true)}
                      className="min-h-[40px] rounded-xl border border-slate-300 dark:border-white/[0.14] px-3.5 py-2 font-semibold hover:bg-slate-50 dark:hover:bg-white/[0.05] disabled:opacity-50"
                    >
                      Enviar prueba
                    </button>
                    <button
                      type="button"
                      disabled={sendingCampaign || !campTitle.trim() || !campMessage.trim()}
                      onClick={() => void handleSendEmailCampaign(false)}
                      className="min-h-[40px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-orange-500 px-4 py-2 font-semibold text-white hover:bg-orange-600 disabled:opacity-50"
                    >
                      <Send className="h-3.5 w-3.5" />
                      {sendingCampaign ? 'Enviando...' : 'Enviar a suscritos'}
                    </button>
                  </div>
                </div>

                <div className="lg:col-span-5 rounded-xl border border-slate-200 dark:border-white/[0.08] p-3.5 space-y-2.5 text-xs">
                  <p className="font-semibold text-slate-900 dark:text-white">
                    Campañas recientes enviadas
                  </p>
                  {!dashboard.emailCampaigns || dashboard.emailCampaigns.length === 0 ? (
                    <p className="text-[11px] text-slate-500 py-4 text-center">
                      Aún no has enviado campañas de descuentos o novedades.
                    </p>
                  ) : (
                    <div className="space-y-2 max-h-56 overflow-y-auto">
                      {dashboard.emailCampaigns.map((c) => (
                        <div
                          key={c.id}
                          className="rounded-lg border border-slate-200 dark:border-white/[0.06] px-3 py-2 space-y-0.5"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <p className="font-semibold truncate">{c.title}</p>
                            <span
                              className={`text-[10px] font-bold uppercase shrink-0 ${
                                c.category === 'discount' ? 'text-orange-500' : 'text-cyan-500'
                              }`}
                            >
                              {c.category === 'discount' ? 'Descuento' : 'Novedad'}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-500 truncate">{c.subject}</p>
                          <p className="text-[10px] font-mono-num text-slate-400">
                            Enviados: {c.sent_count}/{c.recipients_count}
                            {c.failed_count > 0 ? ` · Fallidos: ${c.failed_count}` : ''}
                            {c.discount_code ? ` · ${c.discount_code}` : ''}
                          </p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </section>

            {/* Binance Pay / USDT + Pasarelas de Tarjeta */}
            <section className="lg:col-span-6 rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#11151E] p-5 space-y-4">
              <div className="flex items-center gap-2.5">
                <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-amber-500/15 text-amber-500">
                  <Coins className="h-4 w-4" />
                </span>
                <div>
                  <h2 className="font-display text-base font-bold text-slate-950 dark:text-white">
                    Binance Pay / USDT y Cobros por Tarjetas
                  </h2>
                  <p className="text-xs text-slate-500">
                    Binance:{' '}
                    <strong className={dashboard.binanceConfig?.enabled ? 'text-emerald-500' : 'text-amber-500'}>
                      {dashboard.binanceConfig?.enabled ? 'Activo' : 'Pendiente'}
                    </strong>{' '}
                    · Tarjetas:{' '}
                    <strong className={dashboard.cardConfig?.enabled ? 'text-emerald-500' : 'text-amber-500'}>
                      {dashboard.cardConfig?.enabled ? 'Activo' : 'Pendiente'}
                    </strong>
                  </p>
                </div>
              </div>

              <div className="space-y-3 text-xs">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <div>
                    <label htmlFor="cfg-breb-key" className="block font-semibold mb-1">
                      Llave Bre-B Colombia
                    </label>
                    <input
                      id="cfg-breb-key"
                      type="text"
                      value={brebKeyDraft}
                      onChange={(e) => setBrebKeyDraft(e.target.value)}
                      className="min-h-[38px] w-full rounded-xl border border-slate-300 dark:border-white/[0.14] bg-slate-50 dark:bg-[#090B10] px-3 font-mono-num text-xs"
                    />
                  </div>
                  <div>
                    <label htmlFor="cfg-binance-payid" className="block font-semibold mb-1">
                      Binance Pay ID
                    </label>
                    <input
                      id="cfg-binance-payid"
                      type="text"
                      value={binancePayIdDraft}
                      onChange={(e) => setBinancePayIdDraft(e.target.value)}
                      placeholder="Ej: 512345678"
                      className="min-h-[38px] w-full rounded-xl border border-slate-300 dark:border-white/[0.14] bg-slate-50 dark:bg-[#090B10] px-3 font-mono-num text-xs"
                    />
                  </div>
                  <div>
                    <label htmlFor="cfg-binance-name" className="block font-semibold mb-1">
                      Titular Binance
                    </label>
                    <input
                      id="cfg-binance-name"
                      type="text"
                      value={binanceNameDraft}
                      onChange={(e) => setBinanceNameDraft(e.target.value)}
                      className="min-h-[38px] w-full rounded-xl border border-slate-300 dark:border-white/[0.14] bg-slate-50 dark:bg-[#090B10] px-3 text-xs"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <label htmlFor="cfg-trc20" className="block font-semibold mb-1">
                      Wallet USDT TRC20
                    </label>
                    <input
                      id="cfg-trc20"
                      type="text"
                      value={binanceTrc20Draft}
                      onChange={(e) => setBinanceTrc20Draft(e.target.value)}
                      placeholder="T..."
                      className="min-h-[38px] w-full rounded-xl border border-slate-300 dark:border-white/[0.14] bg-slate-50 dark:bg-[#090B10] px-3 font-mono-num text-xs"
                    />
                  </div>
                  <div>
                    <label htmlFor="cfg-bep20" className="block font-semibold mb-1">
                      Wallet USDT BEP20 (BSC)
                    </label>
                    <input
                      id="cfg-bep20"
                      type="text"
                      value={binanceBep20Draft}
                      onChange={(e) => setBinanceBep20Draft(e.target.value)}
                      placeholder="0x..."
                      className="min-h-[38px] w-full rounded-xl border border-slate-300 dark:border-white/[0.14] bg-slate-50 dark:bg-[#090B10] px-3 font-mono-num text-xs"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <label htmlFor="cfg-bn-key" className="block font-semibold mb-1">
                      Binance Pay Merchant API Key (opc.)
                    </label>
                    <input
                      id="cfg-bn-key"
                      type="password"
                      value={binanceApiKeyDraft}
                      onChange={(e) => setBinanceApiKeyDraft(e.target.value)}
                      placeholder={dashboard.binanceConfig?.apiConfigured ? 'Configurada' : 'Opcional'}
                      className="min-h-[38px] w-full rounded-xl border border-slate-300 dark:border-white/[0.14] bg-slate-50 dark:bg-[#090B10] px-3 font-mono-num text-xs"
                    />
                  </div>
                  <div>
                    <label htmlFor="cfg-bn-sec" className="block font-semibold mb-1">
                      Binance Pay Merchant Secret (opc.)
                    </label>
                    <input
                      id="cfg-bn-sec"
                      type="password"
                      value={binanceApiSecretDraft}
                      onChange={(e) => setBinanceApiSecretDraft(e.target.value)}
                      placeholder="••••••••"
                      className="min-h-[38px] w-full rounded-xl border border-slate-300 dark:border-white/[0.14] bg-slate-50 dark:bg-[#090B10] px-3 font-mono-num text-xs"
                    />
                  </div>
                </div>

                <div className="pt-3 border-t border-slate-100 dark:border-white/[0.06] space-y-2.5">
                  <div className="flex items-center gap-2">
                    <CreditCard className="h-4 w-4 text-blue-500" />
                    <span className="font-semibold">Pasarela de Tarjetas (Crédito / Débito)</span>
                  </div>

                  <div>
                    <label htmlFor="cfg-card-gw" className="block font-semibold mb-1">
                      Pasarela preferida
                    </label>
                    <select
                      id="cfg-card-gw"
                      value={cardProviderDraft}
                      onChange={(e) => setCardProviderDraft(e.target.value)}
                      className="min-h-[38px] w-full rounded-xl border border-slate-300 dark:border-white/[0.14] bg-slate-50 dark:bg-[#090B10] px-3 text-xs"
                    >
                      <option value="auto">Automática (Wompi en COP / MercadoPago o Stripe en LATAM)</option>
                      <option value="stripe">Stripe Checkout (Internacional)</option>
                      <option value="mercadopago">Mercado Pago (LATAM)</option>
                      <option value="wompi">Wompi (Colombia COP)</option>
                    </select>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label htmlFor="cfg-stripe-sk" className="block font-semibold mb-1">
                        Stripe Secret Key{' '}
                        {dashboard.cardConfig?.stripeConfigured && (
                          <span className="text-emerald-500 font-normal">(activa)</span>
                        )}
                      </label>
                      <input
                        id="cfg-stripe-sk"
                        type="password"
                        value={stripeSecretDraft}
                        onChange={(e) => setStripeSecretDraft(e.target.value)}
                        placeholder="sk_live_... / sk_test_..."
                        className="min-h-[38px] w-full rounded-xl border border-slate-300 dark:border-white/[0.14] bg-slate-50 dark:bg-[#090B10] px-3 font-mono-num text-xs"
                      />
                    </div>
                    <div>
                      <label htmlFor="cfg-stripe-wh" className="block font-semibold mb-1">
                        Stripe Webhook Secret (opc.)
                      </label>
                      <input
                        id="cfg-stripe-wh"
                        type="password"
                        value={stripeWebhookDraft}
                        onChange={(e) => setStripeWebhookDraft(e.target.value)}
                        placeholder="whsec_..."
                        className="min-h-[38px] w-full rounded-xl border border-slate-300 dark:border-white/[0.14] bg-slate-50 dark:bg-[#090B10] px-3 font-mono-num text-xs"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label htmlFor="cfg-wompi-pub" className="block font-semibold mb-1">
                        Wompi Public Key{' '}
                        {dashboard.cardConfig?.wompiConfigured && (
                          <span className="text-emerald-500 font-normal">(activa)</span>
                        )}
                      </label>
                      <input
                        id="cfg-wompi-pub"
                        type="text"
                        value={wompiPublicDraft}
                        onChange={(e) => setWompiPublicDraft(e.target.value)}
                        placeholder="pub_prod_..."
                        className="min-h-[38px] w-full rounded-xl border border-slate-300 dark:border-white/[0.14] bg-slate-50 dark:bg-[#090B10] px-3 font-mono-num text-xs"
                      />
                    </div>
                    <div>
                      <label htmlFor="cfg-wompi-int" className="block font-semibold mb-1">
                        Wompi Integrity Secret
                      </label>
                      <input
                        id="cfg-wompi-int"
                        type="password"
                        value={wompiIntegrityDraft}
                        onChange={(e) => setWompiIntegrityDraft(e.target.value)}
                        placeholder="prod_integrity_..."
                        className="min-h-[38px] w-full rounded-xl border border-slate-300 dark:border-white/[0.14] bg-slate-50 dark:bg-[#090B10] px-3 font-mono-num text-xs"
                      />
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <label htmlFor="cfg-mp-tok" className="block font-semibold">
                        Mercado Pago Access Token{' '}
                        {dashboard.cardConfig?.mercadopagoConfigured && (
                          <span className="text-emerald-500 font-normal">(activo)</span>
                        )}
                      </label>
                      {dashboard.cardConfig?.mercadopagoInvalidReason && (
                        <button
                          type="button"
                          disabled={savingPaymentConfig}
                          onClick={() => void handleSavePaymentIntegrations(true)}
                          className="text-[11px] font-semibold text-red-500 underline hover:no-underline"
                        >
                          Limpiar valor inválido
                        </button>
                      )}
                    </div>
                    <input
                      id="cfg-mp-tok"
                      type="password"
                      value={mpAccessTokenDraft}
                      onChange={(e) => setMpAccessTokenDraft(e.target.value)}
                      placeholder="APP_USR-... (NO pegues links https:// ni Public Key)"
                      className="min-h-[38px] w-full rounded-xl border border-slate-300 dark:border-white/[0.14] bg-slate-50 dark:bg-[#090B10] px-3 font-mono-num text-xs"
                    />
                    <p className="text-[11px] text-slate-500">
                      En Mercado Pago Developers → Tu app → Credenciales de producción copia el <strong>Access Token</strong> (empieza por <span className="font-mono-num">APP_USR-</span>).
                    </p>
                    {dashboard.cardConfig?.mercadopagoInvalidReason && (
                      <div className="rounded-lg border border-red-500/35 bg-red-500/10 px-3 py-2 text-[11px] text-red-600 dark:text-red-300">
                        {dashboard.cardConfig.mercadopagoInvalidReason}
                      </div>
                    )}
                  </div>
                </div>

                <button
                  type="button"
                  disabled={savingPaymentConfig}
                  onClick={() => void handleSavePaymentIntegrations()}
                  className="w-full min-h-[42px] rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-60"
                >
                  {savingPaymentConfig
                    ? 'Guardando pasarelas...'
                    : 'Guardar Binance, Tarjetas y Bre-B'}
                </button>
              </div>
            </section>
          </div>

          {/* Tasas LATAM */}
          <section className="rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#11151E] p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-500">
                  <Globe className="h-4 w-4" />
                </span>
                <div>
                  <h2 className="font-display text-base font-bold text-slate-950 dark:text-white">
                    Monedas LATAM y Tasas de Conversión (base USD)
                  </h2>
                  <p className="text-xs text-slate-500">
                    Todos los países escalan automáticamente desde los precios de Colombia garantizando mínimo 12% de margen sobre costo proveedor.
                    {dashboard.currencies?.updatedAt
                      ? ` Última sincronización: ${dashboard.currencies.updatedAt.slice(0, 16).replace('T', ' ')}`
                      : ''}
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap gap-2 shrink-0">
                <button
                  type="button"
                  disabled={refreshingFx}
                  onClick={() => void handleRefreshLatamFx(false)}
                  className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl border border-slate-300 dark:border-white/[0.14] px-3.5 py-2 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-white/[0.05] disabled:opacity-60"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${refreshingFx ? 'animate-spin' : ''}`} />
                  Actualizar tasas en vivo
                </button>
                <button
                  type="button"
                  disabled={refreshingFx}
                  onClick={() => void handleRefreshLatamFx(true)}
                  className="min-h-[40px] rounded-xl bg-orange-500 px-3.5 py-2 text-xs font-semibold text-white hover:bg-orange-600 disabled:opacity-60"
                >
                  Guardar tasas editadas
                </button>
              </div>
            </div>

            {dashboard.currencies?.countries && (
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-2.5">
                {dashboard.currencies.countries
                  .filter((c, idx, arr) => arr.findIndex((x) => x.currency === c.currency) === idx)
                  .map((c) => (
                    <div
                      key={c.currency}
                      className="rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#090B10] p-2.5 space-y-1 text-xs"
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="font-bold text-slate-900 dark:text-white">{c.currency}</span>
                        <span className="text-[10px] text-slate-500 truncate">{c.name}</span>
                      </div>
                      <input
                        type="number"
                        step="any"
                        disabled={c.currency === 'USD'}
                        aria-label={`Tasa USD a ${c.currency}`}
                        value={fxDrafts[c.currency] ?? String(c.fxRate ?? c.defaultRatePerUsd)}
                        onChange={(e) =>
                          setFxDrafts((prev) => ({ ...prev, [c.currency]: e.target.value }))
                        }
                        className="min-h-[34px] w-full rounded-lg border border-slate-300 dark:border-white/[0.14] bg-white dark:bg-[#11151E] px-2 font-mono-num text-xs disabled:opacity-60"
                      />
                    </div>
                  ))}
              </div>
            )}
          </section>
        </div>
      )}

      {/* Tab Notificaciones y Alertas Externas */}
      {activeTab === 'notifications' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-7 rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#11151E] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-display text-base font-bold text-slate-950 dark:text-white">
                Historial de alertas de pedidos
              </h2>
              {unreadCount > 0 && (
                <button
                  type="button"
                  onClick={handleMarkAllRead}
                  className="min-h-[36px] inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-white/[0.14] px-3 py-1 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-white/[0.05]"
                >
                  <CheckCheck className="h-3.5 w-3.5 text-emerald-500" />
                  Marcar todas leídas
                </button>
              )}
            </div>

            {notifications.length === 0 ? (
              <p className="text-xs text-slate-500 py-4">
                Aún no se han registrado pedidos. Apenas un jugador cree un pedido o suba comprobante Bre-B aparecerá aquí en vivo.
              </p>
            ) : (
              <div className="space-y-2.5 max-h-[460px] overflow-y-auto">
                {notifications.map((n) => (
                  <div
                    key={n.id}
                    className={`rounded-xl border px-4 py-3 text-xs space-y-1 ${
                      n.leida === 0
                        ? 'border-orange-500/45 bg-orange-500/10'
                        : 'border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#090B10]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-slate-950 dark:text-white">{n.titulo}</span>
                      <span className="font-mono-num text-[11px] text-slate-500">
                        {formatRelativeTimeEs(n.created_at)}
                      </span>
                    </div>
                    <p className="text-slate-600 dark:text-slate-300">{n.mensaje}</p>
                    {n.order_ref && (
                      <button
                        type="button"
                        onClick={() => setActiveTab('orders')}
                        className="text-[11px] font-semibold text-orange-500 hover:underline"
                      >
                        Ir a aprobar orden {n.order_ref}
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="lg:col-span-5 rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#11151E] p-5 space-y-4">
            <div>
              <h2 className="font-display text-base font-bold text-slate-950 dark:text-white">
                Enviar avisos a Telegram o Webhook
              </h2>
              <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
                Además de las alertas en vivo aquí y en el navegador, puedes conectar un bot de Telegram o un Webhook (Discord, n8n, Zapier) para enterarte al instante en tu celular cuando hagan un pedido.
              </p>
            </div>

            <div className="space-y-3">
              <div>
                <label htmlFor="tg-token" className="block text-xs font-semibold mb-1">
                  Telegram Bot Token{' '}
                  {dashboard.notificationConfig?.telegramConfigured && (
                    <span className="text-emerald-500 font-normal">
                      (configurado: {dashboard.notificationConfig.telegramTokenMasked})
                    </span>
                  )}
                </label>
                <input
                  id="tg-token"
                  type="password"
                  value={telegramTokenDraft}
                  onChange={(e) => setTelegramTokenDraft(e.target.value)}
                  placeholder="123456789:ABCdef... (de @BotFather)"
                  className="min-h-[42px] w-full rounded-xl border border-slate-300 dark:border-white/[0.14] bg-slate-50 dark:bg-[#090B10] px-3 text-xs font-mono-num focus:border-orange-500 focus:outline-none"
                />
              </div>

              <div>
                <label htmlFor="tg-chat" className="block text-xs font-semibold mb-1">
                  Telegram Chat ID
                </label>
                <input
                  id="tg-chat"
                  type="text"
                  value={telegramChatIdDraft}
                  onChange={(e) => setTelegramChatIdDraft(e.target.value)}
                  placeholder="Ej: 987654321"
                  className="min-h-[42px] w-full rounded-xl border border-slate-300 dark:border-white/[0.14] bg-slate-50 dark:bg-[#090B10] px-3 text-xs font-mono-num focus:border-orange-500 focus:outline-none"
                />
              </div>

              <div>
                <label htmlFor="wh-url" className="block text-xs font-semibold mb-1">
                  Webhook URL <span className="text-slate-400 font-normal">(opcional)</span>
                </label>
                <input
                  id="wh-url"
                  type="url"
                  value={webhookUrlDraft}
                  onChange={(e) => setWebhookUrlDraft(e.target.value)}
                  placeholder="https://discord.com/api/webhooks/..."
                  className="min-h-[42px] w-full rounded-xl border border-slate-300 dark:border-white/[0.14] bg-slate-50 dark:bg-[#090B10] px-3 text-xs font-mono-num focus:border-orange-500 focus:outline-none"
                />
              </div>

              <div className="flex flex-wrap gap-2 pt-2">
                <button
                  type="button"
                  disabled={savingNotifConfig}
                  onClick={() => void handleSaveNotifConfig(false)}
                  className="min-h-[42px] flex-1 rounded-xl border border-slate-300 dark:border-white/[0.14] px-3 py-2 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-white/[0.05] disabled:opacity-60"
                >
                  Guardar
                </button>
                <button
                  type="button"
                  disabled={savingNotifConfig}
                  onClick={() => void handleSaveNotifConfig(true)}
                  className="min-h-[42px] flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl bg-orange-500 px-3 py-2 text-xs font-semibold text-white hover:bg-orange-600 disabled:opacity-60"
                >
                  <Send className="h-3.5 w-3.5" />
                  Guardar y probar
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Tab SKUs y Márgenes */}
      {activeTab === 'skus' && (
        <div className="space-y-6">
          <section className="rounded-2xl border border-blue-500/30 bg-white dark:bg-[#11151E] p-5 space-y-4">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-base font-bold text-slate-950 dark:text-white">
                  Conexión API Central One Global (Todos los Juegos y Tarjetas de Regalo)
                </h2>
                <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                  {dashboard.centralOneConfigured
                    ? `API conectada (${dashboard.centralOneMaskedKey || 'configurada en servidor'}) · Saldo disponible: ${
                        dashboard.centralOneBalance
                          ? `${dashboard.centralOneBalance.availableBalanceRaw} ${dashboard.centralOneBalance.currency}`
                          : 'N/D'
                      }${
                        dashboard.catalogStats
                          ? ` · ${dashboard.catalogStats.gamesCount.toLocaleString('es-CO')} juegos y ${dashboard.catalogStats.giftCardsCount.toLocaleString('es-CO')} tarjetas (${dashboard.catalogStats.brandsCount} marcas)`
                          : ''
                      }`
                    : 'Pega tu llave Bearer (co_live_...) para verificar tu cuenta e importar automáticamente todos los juegos y tarjetas de regalo.'}
                </p>
              </div>
              {dashboard.centralOneConfigured && (
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={savingCentralOne}
                    onClick={() => void handleCentralOneAction({ clearKey: true })}
                    className="min-h-[38px] rounded-xl border border-red-500/35 px-3 py-1.5 text-xs font-semibold text-red-500 hover:bg-red-500/10 disabled:opacity-60"
                  >
                    Desconectar llave
                  </button>
                </div>
              )}
            </div>

            <div className="flex flex-col sm:flex-row gap-2.5">
              <input
                type="password"
                value={centralOneKeyDraft}
                onChange={(e) => setCentralOneKeyDraft(e.target.value)}
                placeholder={
                  dashboard.centralOneConfigured
                    ? `Llave activa (${dashboard.centralOneMaskedKey}) — pega otra para reemplazar`
                    : 'Pega tu CENTRALONE_API_KEY (co_live_...)'
                }
                aria-label="Central One Global API Key"
                className="min-h-[42px] flex-1 rounded-xl border border-slate-300 dark:border-white/[0.14] bg-slate-50 dark:bg-[#090B10] px-3.5 text-xs font-mono-num focus:border-blue-500 focus:outline-none"
              />
              <button
                type="button"
                disabled={savingCentralOne || !centralOneKeyDraft.trim()}
                onClick={() => void handleCentralOneAction({ apiKey: centralOneKeyDraft })}
                className="min-h-[42px] rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
              >
                {savingCentralOne ? 'Importando...' : 'Guardar API e Importar Catálogo'}
              </button>
              <button
                type="button"
                disabled={savingCentralOne || !dashboard.centralOneConfigured}
                onClick={() => void handleCentralOneAction({ syncCatalog: true })}
                className="min-h-[42px] rounded-xl bg-orange-500 px-4 py-2 text-xs font-semibold text-white hover:bg-orange-600 disabled:opacity-50"
              >
                {savingCentralOne ? 'Importando...' : 'Importar todo Central One'}
              </button>
            </div>
          </section>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void loadDashboard(skuSearchDraft);
            }}
            className="flex flex-col sm:flex-row gap-2.5"
          >
            <input
              type="search"
              value={skuSearchDraft}
              onChange={(e) => setSkuSearchDraft(e.target.value)}
              placeholder="Buscar producto o marca dentro del catálogo (muestra hasta 200 resultados)..."
              className="min-h-[42px] flex-1 rounded-xl border border-slate-300 dark:border-white/[0.14] bg-white dark:bg-[#11151E] px-3.5 text-xs focus:border-orange-500 focus:outline-none"
            />
            <button
              type="submit"
              className="min-h-[42px] rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700"
            >
              Buscar SKU
            </button>
            {skuSearchDraft && (
              <button
                type="button"
                onClick={() => {
                  setSkuSearchDraft('');
                  void loadDashboard('');
                }}
                className="min-h-[42px] rounded-xl border border-slate-300 dark:border-white/[0.14] px-4 py-2 text-xs font-semibold"
              >
                Limpiar
              </button>
            )}
          </form>

          <div className="rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#11151E] overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 dark:border-white/[0.08] text-slate-500">
                <tr>
                  <th className="p-3.5">Producto / SKU / Proveedor</th>
                  <th className="p-3.5">Costo USD</th>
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
                      <p className="font-mono-num text-[10px] text-slate-500">
                        {p.sku_proveedor} · Central One Global
                        {p.product_type === 'gift_card' ? ' · Tarjeta Regalo' : ''}
                      </p>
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
        </div>
      )}

      {/* Tab Cupones y Analítica */}
      {activeTab === 'analytics_coupons' && adminToken && (
        <AdminAnalyticsCoupons
          adminToken={adminToken}
          onActionMsg={(msg) => setActionMsg(msg)}
        />
      )}

      {/* Tab Logs de Proveedor y Auditoría */}
      {activeTab === 'logs' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#11151E] p-5 space-y-3">
            <h2 className="font-display text-base font-bold">Llamadas a Proveedores (provider_calls)</h2>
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
