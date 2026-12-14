import confetti from 'canvas-confetti';

const BOOYAH_PALETTE = ['#F97316', '#3B82F6', '#10B981', '#FACC15', '#38BDF8', '#FFFFFF'];

let cachedShapes: confetti.Shape[] | null = null;

function getDiamondShapes(): confetti.Shape[] {
  if (cachedShapes) return cachedShapes;
  const shapes: confetti.Shape[] = ['square', 'circle'];
  try {
    if (typeof confetti.shapeFromPath === 'function') {
      // Cristal diamante estilizado
      const diamond = confetti.shapeFromPath({
        path: 'M 0 -8 L 6 0 L 0 8 L -6 0 Z',
      });
      // Destello estelar de 4 puntas
      const star = confetti.shapeFromPath({
        path: 'M 0 -7 L 2 -2 L 7 0 L 2 2 L 0 7 L -2 2 L -7 0 L -2 -2 Z',
      });
      shapes.push(diamond, diamond, star);
    }
  } catch {
    // Fallback automático a formas estándar si canvas/Path2D no está disponible
  }
  cachedShapes = shapes;
  return shapes;
}

export function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined') return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function getNormalizedOrigin(originEl?: HTMLElement | null): { x: number; y: number } {
  if (originEl && typeof window !== 'undefined') {
    const rect = originEl.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      return {
        x: Math.min(0.92, Math.max(0.08, (rect.left + rect.width / 2) / window.innerWidth)),
        y: Math.min(0.85, Math.max(0.15, (rect.top + rect.height / 2) / window.innerHeight)),
      };
    }
  }
  return { x: 0.5, y: 0.52 };
}

/**
 * Celebración multi-etapa Booyah con cristales de diamante y cañones cruzados
 * al completarse una recarga exitosa.
 */
export function fireDeliveryConfetti(): void {
  if (prefersReducedMotion()) return;
  const shapes = getDiamondShapes();

  // Etapa 1: Ráfaga principal central con cristales
  confetti({
    particleCount: 85,
    spread: 88,
    startVelocity: 48,
    scalar: 1.05,
    ticks: 220,
    origin: { x: 0.5, y: 0.58 },
    colors: BOOYAH_PALETTE,
    shapes,
  });

  // Etapa 2: Cañones laterales cruzados
  setTimeout(() => {
    if (prefersReducedMotion()) return;
    confetti({
      particleCount: 44,
      angle: 58,
      spread: 58,
      startVelocity: 50,
      ticks: 210,
      origin: { x: 0.05, y: 0.68 },
      colors: BOOYAH_PALETTE,
      shapes,
    });
    confetti({
      particleCount: 44,
      angle: 122,
      spread: 58,
      startVelocity: 50,
      ticks: 210,
      origin: { x: 0.95, y: 0.68 },
      colors: BOOYAH_PALETTE,
      shapes,
    });
  }, 160);

  // Etapa 3: Lluvia superior suave de diamantes y destellos
  setTimeout(() => {
    if (prefersReducedMotion()) return;
    confetti({
      particleCount: 48,
      spread: 110,
      startVelocity: 26,
      gravity: 0.72,
      scalar: 0.95,
      ticks: 240,
      origin: { x: 0.5, y: 0.25 },
      colors: ['#38BDF8', '#F97316', '#FACC15', '#10B981'],
      shapes,
    });
  }, 340);
}

/**
 * Ráfaga focalizada + rebote lateral para nuevas entregas detectadas en el feed en vivo.
 */
export function fireFeedArrivalConfetti(originEl?: HTMLElement | null): void {
  if (prefersReducedMotion()) return;
  const shapes = getDiamondShapes();
  const origin = getNormalizedOrigin(originEl);

  confetti({
    particleCount: 52,
    spread: 74,
    startVelocity: 38,
    scalar: 1,
    ticks: 190,
    origin,
    colors: BOOYAH_PALETTE,
    shapes,
  });

  setTimeout(() => {
    if (prefersReducedMotion()) return;
    confetti({
      particleCount: 24,
      angle: 65,
      spread: 48,
      startVelocity: 34,
      scalar: 0.9,
      ticks: 170,
      origin: { x: Math.max(0.06, origin.x - 0.14), y: Math.min(0.86, origin.y + 0.04) },
      colors: BOOYAH_PALETTE,
      shapes,
    });
    confetti({
      particleCount: 24,
      angle: 115,
      spread: 48,
      startVelocity: 34,
      scalar: 0.9,
      ticks: 170,
      origin: { x: Math.min(0.94, origin.x + 0.14), y: Math.min(0.86, origin.y + 0.04) },
      colors: BOOYAH_PALETTE,
      shapes,
    });
  }, 140);
}

/**
 * Destello táctil enfocado sobre una tarjeta del feed al hacer clic.
 */
export function fireCardSparkConfetti(originEl?: HTMLElement | null): void {
  if (prefersReducedMotion()) return;
  const shapes = getDiamondShapes();
  const origin = getNormalizedOrigin(originEl);

  confetti({
    particleCount: 36,
    spread: 62,
    startVelocity: 30,
    scalar: 0.92,
    ticks: 150,
    origin,
    colors: BOOYAH_PALETTE,
    shapes,
  });
}

export function formatRelativeTimeEs(isoDate: string): string {
  const ts = new Date(isoDate).getTime();
  if (!Number.isFinite(ts)) return 'Reciente';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 45) return 'Justo ahora';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `Hace ${diffMin} min`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `Hace ${diffHr} h`;
  const diffDays = Math.floor(diffHr / 24);
  return `Hace ${diffDays} d`;
}
