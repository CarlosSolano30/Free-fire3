import React, { useState } from 'react';
import { motion } from 'motion/react';
import { Coins, Crown, Gamepad2, History, ShoppingBag, ShoppingCart, SlidersHorizontal, Volume2, VolumeX, Sun, Moon } from 'lucide-react';
import { useCart } from '../contexts/CartContext';
import { playTone } from '../utils/sound';
import { SoundCustomizer } from './SoundCustomizer';
import { SupportChatWidget } from './SupportChatWidget';

export type AppRoute =
  | 'home'
  | 'package'
  | 'checkout'
  | 'transfer'
  | 'dynamics'
  | 'vip'
  | 'redeem'
  | 'orders'
  | 'result'
  | 'about'
  | 'support'
  | 'contact'
  | 'admin';

interface LayoutChromeProps {
  currentRoute: AppRoute;
  onNavigate: (route: AppRoute) => void;
  isDark: boolean;
  onToggleTheme: () => void;
  isMuted: boolean;
  onToggleMute: () => void;
  children: React.ReactNode;
}

export class AppErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean; message: string }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, message: error.message || 'Ocurrió un error inesperado.' };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="mx-auto max-w-xl px-6 py-16 text-center">
          <h2 className="text-2xl font-bold text-slate-900 dark:text-slate-100">
            Algo salió mal en esta vista
          </h2>
          <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">{this.state.message}</p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="mt-6 min-h-[44px] rounded-xl bg-orange-500 px-6 py-2.5 text-sm font-semibold text-white hover:bg-orange-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-500"
          >
            Recargar página
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

export function LayoutChrome({
  currentRoute,
  onNavigate,
  isDark,
  onToggleTheme,
  isMuted,
  onToggleMute,
  children,
}: LayoutChromeProps) {
  const [soundModalOpen, setSoundModalOpen] = useState(false);
  const { totalItems: cartCount, openCart } = useCart();

  const navLinks: Array<{ route: AppRoute; label: string; featured?: boolean }> = [
    { route: 'home', label: 'Catálogo' },
    { route: 'dynamics', label: 'Dinámicas' },
    { route: 'vip', label: 'Club VIP' },
    { route: 'redeem', label: 'Canje' },
    { route: 'orders', label: 'Historial ID', featured: true },
    { route: 'about', label: 'Sobre nosotros' },
    { route: 'support', label: 'Soporte' },
  ];

  const handleNav = (route: AppRoute) => {
    playTone('click');
    onNavigate(route);
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#F6F7F9] text-slate-900 dark:bg-[#090B10] dark:text-slate-100 transition-colors duration-200 pb-20 md:pb-0">
      {/* Top Bar Contract: 3 zonas exactas separadas por gap-8 */}
      <header className="sticky top-0 z-30 border-b border-slate-200/80 dark:border-white/[0.08] bg-white/90 dark:bg-[#090B10]/90 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-[1200px] items-center justify-between gap-8 px-4 sm:px-6">
          {/* Zona 1: Brand wordmark único */}
          <button
            type="button"
            onClick={() => handleNav('home')}
            className="font-display text-xl font-extrabold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-500"
          >
            Booyah<span className="text-orange-500">Drop</span>
          </button>

          {/* Zona 2: Links limpios de una sola línea (con acceso directo destacado a Historial ID y Sobre nosotros) */}
          <nav aria-label="Navegación principal" className="hidden md:flex items-center gap-5 text-sm font-medium">
            {navLinks.map((item) => {
              const active =
                currentRoute === item.route ||
                (item.route === 'home' && ['package', 'checkout', 'transfer'].includes(currentRoute)) ||
                (item.route === 'orders' && currentRoute === 'result');

              if (item.featured) {
                return (
                  <button
                    key={item.route}
                    type="button"
                    onClick={() => handleNav(item.route)}
                    className={`min-h-[36px] inline-flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-semibold whitespace-nowrap shrink-0 transition-all focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-500 ${
                      active
                        ? 'bg-orange-500 text-white shadow-sm'
                        : 'border border-orange-500/40 bg-orange-500/10 text-orange-600 dark:text-orange-300 hover:bg-orange-500/20'
                    }`}
                  >
                    <History className="h-3.5 w-3.5 shrink-0" />
                    <span>{item.label}</span>
                  </button>
                );
              }

              return (
                <button
                  key={item.route}
                  type="button"
                  onClick={() => handleNav(item.route)}
                  className={`whitespace-nowrap shrink-0 py-1 transition-colors border-b-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-500 ${
                    active
                      ? 'border-orange-500 text-slate-950 dark:text-white font-semibold'
                      : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>

          {/* Zona 3: Carrito + acción primaria */}
          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                playTone('click');
                openCart();
              }}
              aria-label={`Abrir carrito (${cartCount} artículos)`}
              className="relative min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-xl border border-slate-200 dark:border-white/[0.12] bg-slate-50/80 dark:bg-white/[0.04] text-slate-700 dark:text-slate-200 hover:border-orange-500/60 hover:text-orange-500 transition-colors shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-500"
            >
              <ShoppingCart className="h-4 w-4" />
              {cartCount > 0 && (
                <motion.span
                  key={cartCount}
                  initial={{ scale: 0.6 }}
                  animate={{ scale: 1 }}
                  transition={{ type: 'spring', stiffness: 520, damping: 22 }}
                  className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-orange-500 text-white text-[10px] font-mono-num font-bold flex items-center justify-center shadow-sm"
                >
                  {cartCount}
                </motion.span>
              )}
            </button>

            <button
              type="button"
              onClick={() => handleNav('admin')}
              className="min-h-[40px] rounded-xl bg-orange-500 px-4 py-2 text-xs font-semibold text-white hover:bg-orange-600 active:scale-[0.98] transition-all whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-500"
            >
              Panel Admin
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1">
        <AppErrorBoundary>{children}</AppErrorBoundary>
      </main>

      {/* Asistente de ayuda flotante */}
      <SupportChatWidget />

      {/* Footer sobrio con controles de accesibilidad (Tema / Sonido) y enlaces legales */}
      <footer className="border-t border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#0D1017] mt-16">
        <div className="mx-auto max-w-[1200px] px-4 sm:px-6 py-10">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-6">
            <div>
              <p className="font-display text-lg font-bold text-slate-900 dark:text-white">
                BooyahDrop Latinoamérica
              </p>
              <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
                Recargas y Tarjetas Digitales · Bre-B Colombia, Binance Pay / USDT y Tarjetas · Contacto:{' '}
                <a
                  href="mailto:soporte@booyahdrop.com"
                  className="font-mono-num font-semibold text-orange-500 hover:underline"
                >
                  soporte@booyahdrop.com
                </a>
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={onToggleTheme}
                aria-label={isDark ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro'}
                className="min-h-[44px] inline-flex items-center gap-2 rounded-xl border border-slate-200 dark:border-white/[0.1] px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/[0.05] transition-colors whitespace-nowrap shrink-0"
              >
                {isDark ? <Sun className="h-4 w-4 text-orange-400" /> : <Moon className="h-4 w-4 text-blue-600" />}
                {isDark ? 'Modo claro' : 'Modo oscuro'}
              </button>

              <button
                type="button"
                onClick={onToggleMute}
                aria-label={isMuted ? 'Activar sonidos' : 'Silenciar sonidos'}
                className="min-h-[44px] inline-flex items-center gap-2 rounded-xl border border-slate-200 dark:border-white/[0.1] px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/[0.05] transition-colors whitespace-nowrap shrink-0"
              >
                {isMuted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4 text-blue-500" />}
                {isMuted ? 'Sonido silenciado' : 'Sonido activo'}
              </button>

              <button
                type="button"
                onClick={() => {
                  playTone('click');
                  setSoundModalOpen((v) => !v);
                }}
                aria-expanded={soundModalOpen}
                className="min-h-[44px] inline-flex items-center gap-2 rounded-xl border border-slate-200 dark:border-white/[0.1] px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-300 hover:border-orange-500/60 hover:text-orange-500 transition-colors whitespace-nowrap shrink-0"
              >
                <SlidersHorizontal className="h-4 w-4 text-orange-500" />
                Personalizar audio
              </button>
            </div>
          </div>

          {soundModalOpen && (
            <div className="mt-6">
              <SoundCustomizer onClose={() => setSoundModalOpen(false)} />
            </div>
          )}

          <div className="mt-8 pt-6 border-t border-slate-200 dark:border-white/[0.06] flex flex-wrap items-center justify-between gap-4 text-xs text-slate-600 dark:text-slate-400">
            <div className="flex flex-wrap items-center gap-5">
              <button type="button" onClick={() => handleNav('vip')} className="hover:text-orange-500 transition-colors font-semibold">
                Club VIP
              </button>
              <button type="button" onClick={() => handleNav('about')} className="hover:text-orange-500 transition-colors font-semibold">
                Sobre nosotros
              </button>
              <button type="button" onClick={() => handleNav('orders')} className="hover:text-orange-500 transition-colors font-semibold">
                Consultar historial por ID
              </button>
              <button type="button" onClick={() => handleNav('support')} className="hover:text-orange-500 transition-colors">
                Términos y Reembolsos
              </button>
              <button type="button" onClick={() => handleNav('support')} className="hover:text-orange-500 transition-colors">
                Reglamento del Sorteo
              </button>
              <button type="button" onClick={() => handleNav('contact')} className="hover:text-orange-500 transition-colors font-semibold">
                Contacto
              </button>
            </div>
            <p>
              © {new Date().getFullYear()} BooyahDrop Colombia ·{' '}
              <a
                href="mailto:soporte@booyahdrop.com"
                className="font-mono-num text-orange-500 hover:underline"
              >
                soporte@booyahdrop.com
              </a>
            </p>
          </div>
        </div>
      </footer>

      {/* Barra de navegación inferior móvil fija con indicador animado y carrito */}
      <nav
        aria-label="Navegación móvil"
        className="md:hidden fixed bottom-0 left-0 right-0 z-40 border-t border-slate-200 dark:border-white/[0.08] bg-white/95 dark:bg-[#0D1017]/95 backdrop-blur-md pb-[env(safe-area-inset-bottom)]"
      >
        <div className="grid grid-cols-6 h-16 items-center">
          {[
            { id: 'home', route: 'home' as AppRoute, label: 'Catálogo', Icon: ShoppingBag },
            { id: 'dynamics', route: 'dynamics' as AppRoute, label: 'Dinámicas', Icon: Gamepad2 },
            { id: 'vip', route: 'vip' as AppRoute, label: 'VIP', Icon: Crown },
            { id: 'redeem', route: 'redeem' as AppRoute, label: 'Canje', Icon: Coins },
            { id: 'orders', route: 'orders' as AppRoute, label: 'Historial', Icon: History },
            { id: 'cart', route: null, label: 'Carrito', Icon: ShoppingCart },
          ].map(({ id, route, label, Icon }) => {
            const active =
              route !== null &&
              (currentRoute === route ||
                (route === 'home' && ['package', 'checkout', 'transfer'].includes(currentRoute)) ||
                (route === 'orders' && currentRoute === 'result'));
            const isCart = id === 'cart';

            return (
              <button
                key={id}
                type="button"
                onClick={() => {
                  if (isCart) {
                    playTone('click');
                    openCart();
                  } else if (route) {
                    handleNav(route);
                  }
                }}
                aria-label={isCart ? `Abrir carrito (${cartCount} artículos)` : label}
                className={`relative min-h-[44px] h-full flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium transition-colors ${
                  active
                    ? 'text-orange-500 font-bold'
                    : isCart && cartCount > 0
                    ? 'text-orange-500 font-semibold'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="mobile-nav-active-pill"
                    transition={{ type: 'spring', stiffness: 460, damping: 32 }}
                    className="absolute top-0 left-2 right-2 h-0.5 rounded-full bg-orange-500"
                  />
                )}
                <motion.span
                  animate={{ scale: active ? 1.08 : 1 }}
                  transition={{ type: 'spring', stiffness: 450, damping: 24 }}
                  className="relative"
                >
                  <Icon className="h-5 w-5" />
                  {isCart && cartCount > 0 && (
                    <motion.span
                      key={cartCount}
                      initial={{ scale: 0.6 }}
                      animate={{ scale: 1 }}
                      transition={{ type: 'spring', stiffness: 520, damping: 20 }}
                      className="absolute -top-1.5 -right-2 min-w-[16px] h-[16px] px-1 rounded-full bg-orange-500 text-white text-[9px] font-mono-num font-bold flex items-center justify-center"
                    >
                      {cartCount}
                    </motion.span>
                  )}
                </motion.span>
                <span className="truncate max-w-full px-1">{label}</span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
