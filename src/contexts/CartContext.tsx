import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { CatalogProduct } from '../types';

export interface CartItem {
  key: string;
  product: CatalogProduct;
  quantity: number;
  playerId?: string;
  nickVerificado?: string;
  targetPayload?: Record<string, string>;
}

interface CartContextValue {
  items: CartItem[];
  totalItems: number;
  totalCop: number;
  totalUsdt: number;
  isOpen: boolean;
  openCart: () => void;
  closeCart: () => void;
  toggleCart: () => void;
  addItem: (
    product: CatalogProduct,
    options?: {
      quantity?: number;
      playerId?: string;
      nickVerificado?: string;
      targetPayload?: Record<string, string>;
    }
  ) => void;
  updateQuantity: (key: string, nextQty: number) => void;
  removeItem: (key: string) => void;
  clearCart: () => void;
}

const STORAGE_KEY = 'booyahdrop_cart_v1';
const MAX_QTY_PER_ITEM = 5;
const MAX_TOTAL_ITEMS = 10;

const CartContext = createContext<CartContextValue | null>(null);

function buildCartItemKey(product: CatalogProduct, playerId?: string): string {
  const cleanPid = (playerId || '').trim();
  return cleanPid ? `${product.id}::${cleanPid}` : product.id;
}

function loadInitialCart(): CartItem[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (entry): entry is CartItem =>
          Boolean(entry) &&
          typeof entry === 'object' &&
          typeof (entry as CartItem).key === 'string' &&
          Boolean((entry as CartItem).product?.id) &&
          typeof (entry as CartItem).quantity === 'number' &&
          (entry as CartItem).quantity > 0
      )
      .slice(0, MAX_TOTAL_ITEMS);
  } catch {
    return [];
  }
}

export function CartProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = useState<CartItem[]>(loadInitialCart);
  const [isOpen, setIsOpen] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
    } catch {
      // Ignorar si localStorage no está disponible
    }
  }, [items]);

  const openCart = useCallback(() => setIsOpen(true), []);
  const closeCart = useCallback(() => setIsOpen(false), []);
  const toggleCart = useCallback(() => setIsOpen((v) => !v), []);

  const addItem = useCallback(
    (
      product: CatalogProduct,
      options?: {
        quantity?: number;
        playerId?: string;
        nickVerificado?: string;
        targetPayload?: Record<string, string>;
      }
    ) => {
      const qtyToAdd = Math.max(1, Math.min(MAX_QTY_PER_ITEM, Math.round(options?.quantity ?? 1)));
      const key = buildCartItemKey(product, options?.playerId);

      setItems((prev) => {
        const currentTotal = prev.reduce((sum, item) => sum + item.quantity, 0);
        if (currentTotal >= MAX_TOTAL_ITEMS) return prev;

        const existingIdx = prev.findIndex((i) => i.key === key);
        if (existingIdx >= 0) {
          const copy = [...prev];
          const existing = copy[existingIdx];
          const allowed = Math.min(
            MAX_QTY_PER_ITEM,
            existing.quantity + Math.min(qtyToAdd, MAX_TOTAL_ITEMS - currentTotal)
          );
          copy[existingIdx] = {
            ...existing,
            product,
            quantity: allowed,
            playerId: options?.playerId ?? existing.playerId,
            nickVerificado: options?.nickVerificado ?? existing.nickVerificado,
            targetPayload: options?.targetPayload ?? existing.targetPayload,
          };
          return copy;
        }

        const safeQty = Math.min(qtyToAdd, MAX_TOTAL_ITEMS - currentTotal);
        return [
          ...prev,
          {
            key,
            product,
            quantity: safeQty,
            playerId: options?.playerId,
            nickVerificado: options?.nickVerificado,
            targetPayload: options?.targetPayload,
          },
        ];
      });
    },
    []
  );

  const updateQuantity = useCallback((key: string, nextQty: number) => {
    setItems((prev) => {
      if (nextQty <= 0) {
        return prev.filter((i) => i.key !== key);
      }
      const clamped = Math.min(MAX_QTY_PER_ITEM, Math.round(nextQty));
      const otherTotal = prev.reduce((sum, i) => (i.key === key ? sum : sum + i.quantity), 0);
      const allowed = Math.max(1, Math.min(clamped, MAX_TOTAL_ITEMS - otherTotal));
      return prev.map((i) => (i.key === key ? { ...i, quantity: allowed } : i));
    });
  }, []);

  const removeItem = useCallback((key: string) => {
    setItems((prev) => prev.filter((i) => i.key !== key));
  }, []);

  const clearCart = useCallback(() => {
    setItems([]);
  }, []);

  const totals = useMemo(() => {
    let totalItems = 0;
    let totalCop = 0;
    let totalUsdt = 0;
    for (const item of items) {
      totalItems += item.quantity;
      totalCop += Number(item.product.precio_venta_cop || 0) * item.quantity;
      const unitUsdt =
        typeof item.product.precio_usdt === 'number' && item.product.precio_usdt > 0
          ? item.product.precio_usdt
          : Number(item.product.precio_venta_cop || 0) / 3500;
      totalUsdt += unitUsdt * item.quantity;
    }
    return {
      totalItems,
      totalCop,
      totalUsdt: Number(totalUsdt.toFixed(2)),
    };
  }, [items]);

  const value = useMemo(
    () => ({
      items,
      totalItems: totals.totalItems,
      totalCop: totals.totalCop,
      totalUsdt: totals.totalUsdt,
      isOpen,
      openCart,
      closeCart,
      toggleCart,
      addItem,
      updateQuantity,
      removeItem,
      clearCart,
    }),
    [items, totals, isOpen, openCart, closeCart, toggleCart, addItem, updateQuantity, removeItem, clearCart]
  );

  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
}

export function useCart(): CartContextValue {
  const ctx = useContext(CartContext);
  if (!ctx) {
    throw new Error('useCart debe utilizarse dentro de CartProvider');
  }
  return ctx;
}
