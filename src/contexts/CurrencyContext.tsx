import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type {
  CatalogProduct,
  CurrenciesResponse,
  LatamCountryConfig,
  PaymentMethodsStatus,
} from '../types';
import { apiFetch, formatCurrencyAmount } from '../utils/api';

const COUNTRY_STORAGE_KEY = 'booyahdrop_country_v1';

const FALLBACK_COUNTRIES: LatamCountryConfig[] = [
  {
    code: 'CO',
    name: 'Colombia',
    currency: 'COP',
    symbol: '$',
    locale: 'es-CO',
    defaultRatePerUsd: 3500,
    fxRate: 3500,
    roundingStep: 100,
    decimals: 0,
    supportsBreb: true,
  },
  {
    code: 'MX',
    name: 'México',
    currency: 'MXN',
    symbol: 'MX$',
    locale: 'es-MX',
    defaultRatePerUsd: 20.2,
    fxRate: 20.2,
    roundingStep: 1,
    decimals: 0,
    supportsBreb: false,
  },
  {
    code: 'PE',
    name: 'Perú',
    currency: 'PEN',
    symbol: 'S/',
    locale: 'es-PE',
    defaultRatePerUsd: 3.75,
    fxRate: 3.75,
    roundingStep: 0.5,
    decimals: 2,
    supportsBreb: false,
  },
  {
    code: 'CL',
    name: 'Chile',
    currency: 'CLP',
    symbol: 'CLP$',
    locale: 'es-CL',
    defaultRatePerUsd: 960,
    fxRate: 960,
    roundingStep: 100,
    decimals: 0,
    supportsBreb: false,
  },
  {
    code: 'AR',
    name: 'Argentina',
    currency: 'ARS',
    symbol: 'ARS$',
    locale: 'es-AR',
    defaultRatePerUsd: 1150,
    fxRate: 1150,
    roundingStep: 50,
    decimals: 0,
    supportsBreb: false,
  },
  {
    code: 'EC',
    name: 'Ecuador',
    currency: 'USD',
    symbol: 'US$',
    locale: 'es-EC',
    defaultRatePerUsd: 1,
    fxRate: 1,
    roundingStep: 0.05,
    decimals: 2,
    supportsBreb: false,
  },
];

const DEFAULT_PAYMENT_METHODS: PaymentMethodsStatus = {
  breb: true,
  binance: {
    enabled: false,
    apiConfigured: false,
    manualConfigured: false,
    payId: '',
    accountName: 'BooyahDrop',
    usdtTrc20: '',
    usdtBep20: '',
  },
  card: {
    enabled: false,
    preferred: 'auto',
    stripeConfigured: false,
    wompiConfigured: false,
    mercadopagoConfigured: false,
  },
};

interface CurrencyContextValue {
  countries: LatamCountryConfig[];
  selectedCountry: LatamCountryConfig;
  setCountryCode: (code: string) => void;
  paymentMethods: PaymentMethodsStatus;
  refreshCurrencies: () => Promise<void>;
  formatProductPrice: (product: CatalogProduct) => string;
  formatLocal: (amount: number, currencyOverride?: string) => string;
  estimateLocalFromCop: (copAmount: number) => { amountLocal: number; amountUsdt: number; currency: string };
}

const CurrencyContext = createContext<CurrencyContextValue | null>(null);

export function CurrencyProvider({ children }: { children: React.ReactNode }) {
  const [countries, setCountries] = useState<LatamCountryConfig[]>(FALLBACK_COUNTRIES);
  const [rates, setRates] = useState<Record<string, number>>({ COP: 3500, USD: 1 });
  const [paymentMethods, setPaymentMethods] = useState<PaymentMethodsStatus>(DEFAULT_PAYMENT_METHODS);
  const [countryCode, setCountryCodeState] = useState<string>(() => {
    if (typeof window === 'undefined') return 'CO';
    try {
      return window.localStorage.getItem(COUNTRY_STORAGE_KEY) || 'CO';
    } catch {
      return 'CO';
    }
  });

  const refreshCurrencies = useCallback(async () => {
    const res = await apiFetch<CurrenciesResponse>('/api/currencies');
    if (res.ok && Array.isArray(res.data.countries) && res.data.countries.length > 0) {
      setCountries(res.data.countries);
      if (res.data.rates) setRates(res.data.rates);
      if (res.data.paymentMethods) setPaymentMethods(res.data.paymentMethods);
    }
  }, []);

  useEffect(() => {
    void refreshCurrencies();
  }, [refreshCurrencies]);

  const setCountryCode = useCallback((code: string) => {
    const upper = code.trim().toUpperCase() || 'CO';
    setCountryCodeState(upper);
    try {
      window.localStorage.setItem(COUNTRY_STORAGE_KEY, upper);
    } catch {
      // Ignorar si localStorage no está disponible
    }
  }, []);

  const selectedCountry = useMemo(() => {
    return countries.find((c) => c.code === countryCode) || countries[0] || FALLBACK_COUNTRIES[0];
  }, [countries, countryCode]);

  const formatLocal = useCallback(
    (amount: number, currencyOverride?: string) => {
      const cur = (currencyOverride || selectedCountry.currency).toUpperCase();
      return formatCurrencyAmount(amount, cur, cur === selectedCountry.currency ? selectedCountry.locale : undefined);
    },
    [selectedCountry]
  );

  const estimateLocalFromCop = useCallback(
    (copAmount: number) => {
      const copPerUsd = Math.max(100, rates.COP || 3500);
      const baseUsd = copAmount / copPerUsd;
      const amountUsdt = Number(Math.max(0.1, Math.ceil(baseUsd * 100) / 100).toFixed(2));
      if (selectedCountry.currency === 'COP') {
        return { amountLocal: copAmount, amountUsdt, currency: 'COP' };
      }
      const fx =
        selectedCountry.currency === 'USD'
          ? 1
          : selectedCountry.fxRate || rates[selectedCountry.currency] || selectedCountry.defaultRatePerUsd;
      const step = selectedCountry.roundingStep || 1;
      const rounded = Number(
        (Math.ceil((baseUsd * fx) / step) * step).toFixed(selectedCountry.decimals)
      );
      return { amountLocal: rounded, amountUsdt, currency: selectedCountry.currency };
    },
    [rates, selectedCountry]
  );

  const formatProductPrice = useCallback(
    (product: CatalogProduct) => {
      if (
        typeof product.precio_local === 'number' &&
        product.currency &&
        product.currency.toUpperCase() === selectedCountry.currency
      ) {
        return formatLocal(product.precio_local, product.currency);
      }
      const est = estimateLocalFromCop(product.precio_venta_cop);
      return formatLocal(est.amountLocal, est.currency);
    },
    [estimateLocalFromCop, formatLocal, selectedCountry.currency]
  );

  return (
    <CurrencyContext.Provider
      value={{
        countries,
        selectedCountry,
        setCountryCode,
        paymentMethods,
        refreshCurrencies,
        formatProductPrice,
        formatLocal,
        estimateLocalFromCop,
      }}
    >
      {children}
    </CurrencyContext.Provider>
  );
}

export function useCurrency(): CurrencyContextValue {
  const ctx = useContext(CurrencyContext);
  if (!ctx) {
    throw new Error('useCurrency debe usarse dentro de CurrencyProvider');
  }
  return ctx;
}
