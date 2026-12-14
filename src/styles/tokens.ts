/**
 * Design Tokens centralizados — BooyahDrop Colombia
 * Todos los colores, espaciados, radios, sombras y tipografía se definen aquí.
 */

export const DESIGN_TOKENS = {
  colors: {
    dark: {
      canvas: '#090B10',
      surface: '#11151E',
      surfaceElevated: '#171C28',
      border: 'rgba(255, 255, 255, 0.08)',
      borderStrong: 'rgba(255, 255, 255, 0.16)',
      textPrimary: '#F8FAFC',
      textSecondary: '#94A3B8',
      textMuted: '#64748B',
    },
    light: {
      canvas: '#F6F7F9',
      surface: '#FFFFFF',
      surfaceElevated: '#F1F4F8',
      border: 'rgba(15, 23, 42, 0.09)',
      borderStrong: 'rgba(15, 23, 42, 0.18)',
      textPrimary: '#0F172A',
      textSecondary: '#475569',
      textMuted: '#64748B',
    },
    accents: {
      orangePrimary: '#F97316',
      orangeHover: '#EA580C',
      bluePrimary: '#2563EB',
      blueElectric: '#38BDF8',
      success: '#16A34A',
      warning: '#D97706',
      danger: '#DC2626',
    },
  },
  typography: {
    display: "'Bricolage Grotesque', sans-serif",
    body: "'Plus Jakarta Sans', sans-serif",
    mono: "'JetBrains Mono', monospace",
  },
  radii: {
    sm: '8px',
    md: '12px',
    lg: '16px',
    xl: '20px',
  },
  spacing: {
    containerMax: '1200px',
    sectionY: '3.5rem',
    cardPadding: '1.25rem',
    touchMin: '44px',
  },
  shadows: {
    cardDark: '0 10px 30px -12px rgba(0, 0, 0, 0.55)',
    cardLight: '0 8px 24px -10px rgba(15, 23, 42, 0.08)',
  },
  motion: {
    fastMs: 160,
    standardMs: 220,
    easeOutExpo: [0.16, 1, 0.3, 1] as const,
  },
} as const;

export const GENERATED_IMAGES = {
  heroVault: '/src/assets/images/hero_diamond_vault_1797233789579.jpg',
  packDiamonds: '/src/assets/images/pack_diamonds_tier_1797233789957.jpg',
  packBooyah: '/src/assets/images/pack_booyah_pass_1797233790074.jpg',
  raffleTrophy: '/src/assets/images/promo_raffle_trophy_1797233790751.jpg',
} as const;
