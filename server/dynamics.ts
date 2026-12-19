import crypto from 'node:crypto';
import { ulid } from 'ulid';
import { getSessionSecret } from './auth.ts';
import {
  appendCoinsLedger,
  currentPeriodKey,
  db,
  ensureWallet,
  getUserNotificationEmail,
  recordAuditLog,
} from './db.ts';
import {
  deliverOrderToProvider,
  incrementMissionProgress,
  updateMissionProgress,
} from './orchestrator.ts';
import { sendDiscountAwardedEmail } from './emailNotifier.ts';
import { computeDiscountedRedeemCoins, getUserVipStats, resolveUserPlayerTarget } from './vip.ts';

const DAILY_COIN_CAP_FROM_GAMES = 80;
const MINIGAME_COOLDOWN_MINUTES = 30;

function getEffectiveDailyGameCap(userId: string): number {
  const tier = getUserVipStats(userId).currentTier;
  return DAILY_COIN_CAP_FROM_GAMES + (tier.extraDailyGameCap || 0);
}

export interface BudgetStatus {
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
}

export function getBudgetStatus(): BudgetStatus {
  const periodo = currentPeriodKey();
  db.prepare(
    `INSERT OR IGNORE INTO prize_budget (periodo, fichas_emitidas, fichas_canjeadas, tope_pct_ventas, pausado_manual) VALUES (?, 0, 0, 10.0, 0)`
  ).run(periodo);

  const budget = db.prepare(`SELECT * FROM prize_budget WHERE periodo = ?`).get(periodo) as {
    periodo: string;
    fichas_emitidas: number;
    fichas_canjeadas: number;
    tope_pct_ventas: number;
    pausado_manual: number;
  };

  const monthPrefix = `${periodo}-%`;
  const salesRow = db
    .prepare(
      `SELECT COALESCE(SUM(monto_cop), 0) as total FROM orders WHERE origen = 'compra' AND estado = 'completed' AND created_at LIKE ?`
    )
    .get(monthPrefix) as { total: number };

  const coinValueSetting = db
    .prepare(`SELECT value FROM app_settings WHERE key = 'coin_value_cop'`)
    .get() as { value: string } | undefined;
  const coinValueCop = Number(coinValueSetting?.value || 2);

  const valorPremiosCop = budget.fichas_emitidas * coinValueCop;
  // Con ventas iniciales = 0, otorgamos una bolsa base promocional de 150.000 COP;
  // si hay ventas registradas, el tope es exactamente tope_pct_ventas % de las ventas (10% por defecto).
  const ventasCop = salesRow.total;
  const limiteCop =
    ventasCop > 0
      ? Math.round((ventasCop * budget.tope_pct_ventas) / 100)
      : Math.round(150000 * (budget.tope_pct_ventas / 10));

  const pausadoPorPresupuesto = valorPremiosCop >= limiteCop;
  const pausadoManual = budget.pausado_manual === 1;

  return {
    periodo,
    ventasCop,
    fichasEmitidas: budget.fichas_emitidas,
    fichasCanjeadas: budget.fichas_canjeadas,
    valorPremiosCop,
    topePctVentas: budget.tope_pct_ventas,
    limiteCop,
    pausadoManual,
    pausadoPorPresupuesto,
    dinamicasActivas: !pausadoManual && !pausadoPorPresupuesto,
  };
}

function getDailyGameCoins(userId: string): number {
  const today = new Date().toISOString().slice(0, 10);
  const row = db
    .prepare(
      `SELECT COALESCE(SUM(delta), 0) as total FROM coins_ledger WHERE user_id = ? AND delta > 0 AND motivo LIKE 'game_%' AND fecha LIKE ?`
    )
    .get(userId, `${today}%`) as { total: number };
  return row.total;
}

function getCooldownUntil(userId: string, juego: string): string | null {
  const row = db
    .prepare(`SELECT disponible_desde FROM game_cooldowns WHERE user_id = ? AND juego = ?`)
    .get(userId, juego) as { disponible_desde: string } | undefined;
  if (!row) return null;
  if (new Date(row.disponible_desde).getTime() > Date.now()) {
    return row.disponible_desde;
  }
  return null;
}

function setCooldown(userId: string, juego: string, minutes: number) {
  const until = new Date(Date.now() + minutes * 60 * 1000).toISOString();
  db.prepare(
    `INSERT INTO game_cooldowns (user_id, juego, disponible_desde) VALUES (?, ?, ?)
     ON CONFLICT(user_id, juego) DO UPDATE SET disponible_desde = excluded.disponible_desde`
  ).run(userId, juego, until);
  return until;
}

function signServerSeed(nonce: string, payload: unknown): string {
  return crypto
    .createHmac('sha256', getSessionSecret())
    .update(`${nonce}:${JSON.stringify(payload)}`)
    .digest('hex');
}

export const ROULETTE_SEGMENTS = [
  { id: 'seg-0', label: 'Sigue intentando', type: 'nothing', value: 0, weight: 96 },
  { id: 'seg-10', label: '+10 Fichas', type: 'coins', value: 10, weight: 55 },
  { id: 'seg-20', label: '+20 Fichas', type: 'coins', value: 20, weight: 30 },
  { id: 'seg-disc', label: '5% Descuento', type: 'discount', value: 5, weight: 12 },
  { id: 'seg-40', label: '+40 Fichas', type: 'coins', value: 40, weight: 6 },
  { id: 'seg-110d', label: '110 Diamantes', type: 'diamonds', value: 110, weight: 1 },
] as const;

export async function spinDailyRoulette(userId: string, playerId?: string) {
  const budget = getBudgetStatus();
  if (!budget.dinamicasActivas) {
    return {
      ok: false,
      error: 'Las dinámicas están pausadas automáticamente por límite de presupuesto del periodo.',
    };
  }

  const cooldown = getCooldownUntil(userId, 'roulette');
  if (cooldown) {
    return {
      ok: false,
      cooldownUntil: cooldown,
      error: 'Ya usaste tu giro gratis diario. Vuelve en 24 horas.',
    };
  }

  // Ponderado en el servidor
  const totalWeight = ROULETTE_SEGMENTS.reduce((sum, s) => sum + s.weight, 0);
  const roll = crypto.randomInt(0, totalWeight);
  let acc = 0;
  let selectedIndex = 0;
  for (let i = 0; i < ROULETTE_SEGMENTS.length; i++) {
    acc += ROULETTE_SEGMENTS[i].weight;
    if (roll < acc) {
      selectedIndex = i;
      break;
    }
  }
  const prize = ROULETTE_SEGMENTS[selectedIndex];
  const nonce = ulid();
  const semilla = signServerSeed(nonce, { userId, prizeId: prize.id, roll });
  const now = new Date().toISOString();

  let coinsAwarded = 0;
  let prizeOrderRef: string | null = null;

  if (prize.type === 'coins') {
    const vipTier = getUserVipStats(userId).currentTier;
    const boostedValue = Math.round(prize.value * (1 + vipTier.activityBonusPct / 100));
    const remainingCap = Math.max(0, getEffectiveDailyGameCap(userId) - getDailyGameCoins(userId));
    coinsAwarded = Math.min(boostedValue, remainingCap);
    if (coinsAwarded > 0) {
      appendCoinsLedger({
        userId,
        delta: coinsAwarded,
        motivo: 'game_roulette',
        referenciaId: nonce,
      });
    }
  } else if (prize.type === 'discount') {
    db.prepare(
      `INSERT INTO user_discounts (id, user_id, pct, used, created_at) VALUES (?, ?, ?, 0, ?)`
    ).run(ulid(), userId, prize.value, now);
    void sendDiscountAwardedEmail({
      userId,
      discountPct: prize.value,
      sourceLabel: 'Ruleta Diaria BooyahDrop',
    });
  } else if (prize.type === 'diamonds') {
    const target = resolveUserPlayerTarget(userId, playerId);
    // Crea una orden real de canje si el usuario tiene ID de jugador
    const prod = db.prepare(`SELECT * FROM products WHERE id = 'ff-110-co'`).get() as
      | { id: string }
      | undefined;
    if (prod && target) {
      prizeOrderRef = `BD-ROU-${ulid()}`;
      db.prepare(
        `INSERT INTO orders (id, order_ref, user_id, player_id, nick_verificado, product_id, monto_cop, metodo_pago, origen, estado, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 0, 'fichas_canje', 'canje', 'paid', ?, ?)`
      ).run(ulid(), prizeOrderRef, userId, target.playerId, target.nick || 'Ganador Ruleta', prod.id, now, now);
      await deliverOrderToProvider(prizeOrderRef, 'roulette_prize');
    }
  }

  db.prepare(
    `INSERT INTO game_sessions (id, user_id, juego, nonce, semilla, resultado, premio, claimed, fecha)
     VALUES (?, ?, 'roulette', ?, ?, ?, ?, 1, ?)`
  ).run(ulid(), userId, nonce, semilla, JSON.stringify({ selectedIndex, prize }), coinsAwarded, now);

  const nextAvailable = setCooldown(userId, 'roulette', 24 * 60);

  return {
    ok: true,
    selectedIndex,
    prize,
    coinsAwarded,
    prizeOrderRef,
    nonce,
    semilla,
    cooldownUntil: nextAvailable,
    walletBalance: ensureWallet(userId).saldo,
  };
}

// Banco de preguntas Free Fire verificadas en servidor (rondas de 5 preguntas contrarreloj)
const TRIVIA_BANK = [
  {
    id: 'q1',
    question: '¿Cuál es el mapa clásico original de Free Fire lanzado en 2017?',
    options: ['Bermuda', 'Purgatorio', 'Kalahari', 'Alpine'],
    correctIndex: 0,
  },
  {
    id: 'q2',
    question: '¿Qué personaje posee la habilidad activa "Zona de Ritmo" (cura y velocidad)?',
    options: ['Kelly', 'Alok', 'Hayato', 'Moco'],
    correctIndex: 1,
  },
  {
    id: 'q3',
    question: '¿Cuántos jugadores caen en una partida estándar de Battle Royale en Free Fire?',
    options: ['30', '50', '80', '100'],
    correctIndex: 1,
  },
  {
    id: 'q4',
    question: '¿Qué objeto se despliega para generar cobertura instantánea en combate?',
    options: ['Granada cegadora', 'Pared Gloo', 'Granada de humo', 'Mina terrestre'],
    correctIndex: 1,
  },
  {
    id: 'q5',
    question: '¿Qué palabra aparece al quedar en el puesto #1 de una partida?',
    options: ['Victory', 'Booyah!', 'Champion', 'Ace'],
    correctIndex: 1,
  },
  {
    id: 'q6',
    question: '¿Qué habilidad pasiva aumenta la penetración de armadura cuando baja tu vida?',
    options: ['Bushido (Hayato)', 'Sprint (Kelly)', 'Ojo de Hacker (Moco)', 'Curación (Olivia)'],
    correctIndex: 0,
  },
  {
    id: 'q7',
    question: '¿Cuántas rondas necesita ganar un equipo para llevarse una partida estándar de Duelo de Escuadras?',
    options: ['3 rondas', '4 rondas', '5 rondas', '7 rondas'],
    correctIndex: 1,
  },
  {
    id: 'q8',
    question: '¿Cuál de estas armas es un rifle de francotirador de cerrojo exclusivo de Airdrop/tienda?',
    options: ['MP40', 'AWM', 'SCAR', 'M1014'],
    correctIndex: 1,
  },
  {
    id: 'q9',
    question: '¿Qué mascota genera automáticamente Paredes Gloo cuando tienes pocas en el inventario?',
    options: ['Falco', 'Ottero', 'Sr. Waggor', 'Panda'],
    correctIndex: 2,
  },
  {
    id: 'q10',
    question: '¿Qué rango va inmediatamente arriba de Diamante IV en Clasificatoria?',
    options: ['Platino I', 'Heroico', 'Maestro', 'Gran Maestro'],
    correctIndex: 1,
  },
  {
    id: 'q11',
    question: '¿Qué mapa de Free Fire está ambientado principalmente en un desierto con refinería y submarino?',
    options: ['NextTerra', 'Purgatorio', 'Kalahari', 'Bermuda Remasterizado'],
    correctIndex: 2,
  },
  {
    id: 'q12',
    question: '¿Qué personaje se transforma en arbusto para camuflarse durante el combate?',
    options: ['Wukong', 'Skyler', 'Chrono', 'Dimitri'],
    correctIndex: 0,
  },
  {
    id: 'q13',
    question: '¿Qué subfusil destaca por su altísima cadencia de fuego a corta distancia sin mira?',
    options: ['M14', 'Woodpecker', 'MP40', 'SKS'],
    correctIndex: 2,
  },
  {
    id: 'q14',
    question: '¿Qué personaje lanza una onda sónica que destruye Paredes Gloo al instante?',
    options: ['Skyler', 'Maxim', 'Ford', 'Kla'],
    correctIndex: 0,
  },
  {
    id: 'q15',
    question: '¿Qué habilidad activa crea una zona curativa que también revive aliados derribados?',
    options: ['Dimitri', 'Alok', 'Chrono', 'Tatsuya'],
    correctIndex: 0,
  },
  {
    id: 'q16',
    question: '¿Qué accesorio de arma aumenta el alcance efectivo y el daño a distancia en rifles?',
    options: ['Culata', 'Bocacha', 'Bípode', 'Cargador doble'],
    correctIndex: 1,
  },
  {
    id: 'q17',
    question: '¿Qué personaje ejecuta dos impulsos rápidos hacia adelante con "Disparo Rebelde"?',
    options: ['Tatsuya', 'Joseph', 'Kenta', 'Homer'],
    correctIndex: 0,
  },
  {
    id: 'q18',
    question: '¿Qué mascota aumenta la velocidad de planeo y descenso al lanzarte en paracaídas?',
    options: ['Falco', 'Rocky', 'Moony', 'Finn'],
    correctIndex: 0,
  },
];

function shuffleCrypto<T>(items: T[]): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = crypto.randomInt(0, i + 1);
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

export function startServerGameSession(userId: string, juego: 'memory' | 'scratch' | 'trivia') {
  const budget = getBudgetStatus();
  if (!budget.dinamicasActivas) {
    return {
      ok: false,
      error: 'Minijuegos pausados temporalmente por presupuesto de premios.',
    };
  }

  const cooldown = getCooldownUntil(userId, juego);
  if (cooldown) {
    return {
      ok: false,
      cooldownUntil: cooldown,
      error: `Juego en cooldown. Espera ${MINIGAME_COOLDOWN_MINUTES} minutos entre partidas.`,
    };
  }

  const nonce = ulid();
  const now = new Date().toISOString();

  if (juego === 'scratch') {
    // Tablero 3x3 con 4 minas (-1) y 5 premios ocultos: el jugador raspa 3 casillas y debe esquivar las 4 minas (11.9% prob.)
    const baseGrid = [-1, -1, -1, -1, 6, 6, 10, 14, 25];
    const grid = shuffleCrypto(baseGrid);
    const payload = { grid, maxPicks: 3 };
    const semilla = signServerSeed(nonce, payload);
    db.prepare(
      `INSERT INTO game_sessions (id, user_id, juego, nonce, semilla, resultado, premio, claimed, fecha)
       VALUES (?, ?, 'scratch', ?, ?, ?, 0, 0, ?)`
    ).run(ulid(), userId, nonce, semilla, JSON.stringify(payload), now);

    return { ok: true, juego, nonce, semilla, clientChallenge: { tiles: 9, maxPicks: 3, minesCount: 4 } };
  }

  if (juego === 'trivia') {
    const selected = shuffleCrypto(TRIVIA_BANK).slice(0, 5);
    const timeLimitSec = 22;
    const expiresAt = Date.now() + (timeLimitSec + 2) * 1000;
    const payload = {
      questionIds: selected.map((q) => q.id),
      correctIndices: selected.map((q) => q.correctIndex),
      expiresAt,
      perfectReward: 25,
    };
    const semilla = signServerSeed(nonce, payload);
    db.prepare(
      `INSERT INTO game_sessions (id, user_id, juego, nonce, semilla, resultado, premio, claimed, fecha)
       VALUES (?, ?, 'trivia', ?, ?, ?, 25, 0, ?)`
    ).run(ulid(), userId, nonce, semilla, JSON.stringify(payload), now);

    return {
      ok: true,
      juego,
      nonce,
      semilla,
      clientChallenge: {
        timeLimitSec,
        questions: selected.map((q) => ({
          id: q.id,
          question: q.question,
          options: q.options,
        })),
      },
    };
  }

  // Memory: 10 parejas (20 cartas mezcladas en servidor), límite de 38s y <= 16 movimientos para victoria
  const symbols = ['DIAMOND', 'BOOYAH', 'GLOO', 'ALOK', 'SKULL', 'CROWN', 'AWM', 'KATANA', 'BOTAS', 'ESCUDO'];
  const deck = shuffleCrypto([...symbols, ...symbols]);
  const timeLimitSec = 38;
  const expiresAt = Date.now() + (timeLimitSec + 2) * 1000;
  const payload = { deck, expiresAt, targetMoves: 16, maxMoves: 20, maxReward: 30 };
  const semilla = signServerSeed(nonce, payload);
  db.prepare(
    `INSERT INTO game_sessions (id, user_id, juego, nonce, semilla, resultado, premio, claimed, fecha)
     VALUES (?, ?, 'memory', ?, ?, ?, 30, 0, ?)`
  ).run(ulid(), userId, nonce, semilla, JSON.stringify(payload), now);

  return {
    ok: true,
    juego,
    nonce,
    semilla,
    clientChallenge: { deck, timeLimitSec, targetMoves: 16, maxMoves: 20 },
  };
}

export function resolveServerGameSession(
  userId: string,
  nonce: string,
  submission: { answerIndex?: number; answers?: number[]; moves?: number; indices?: number[] }
) {
  const session = db
    .prepare(`SELECT * FROM game_sessions WHERE nonce = ? AND user_id = ?`)
    .get(nonce, userId) as
    | {
        id: string;
        juego: string;
        semilla: string;
        resultado: string;
        premio: number;
        claimed: number;
      }
    | undefined;

  if (!session) {
    return { ok: false, error: 'Sesión de juego inválida o expirada.' };
  }
  if (session.claimed === 1) {
    return { ok: false, error: 'Esta partida ya fue cobrada.' };
  }

  const parsed = JSON.parse(session.resultado) as Record<string, unknown>;
  let earned = 0;
  let won = false;
  let detail: Record<string, unknown> = {};

  if (session.juego === 'scratch') {
    const grid = Array.isArray(parsed.grid) ? (parsed.grid as number[]) : [];
    const rawIndices = Array.isArray(submission.indices) ? submission.indices : [];
    const uniqueIndices = Array.from(
      new Set(rawIndices.filter((n) => Number.isInteger(n) && n >= 0 && n < grid.length))
    );

    if (uniqueIndices.length !== 3) {
      return { ok: false, error: 'Debes seleccionar exactamente 3 casillas distintas para raspar.' };
    }

    const pickedValues = uniqueIndices.map((idx) => Number(grid[idx]));
    const hitMine = pickedValues.some((v) => v < 0);
    if (!hitMine) {
      earned = pickedValues.reduce((acc, v) => acc + v, 0);
      won = earned > 0;
    } else {
      earned = 0;
      won = false;
    }
    detail = { grid, pickedIndices: uniqueIndices, hitMine, amount: earned };
  } else if (session.juego === 'trivia') {
    const correctIndices = Array.isArray(parsed.correctIndices) ? (parsed.correctIndices as number[]) : [];
    const expiresAt = Number(parsed.expiresAt || 0);
    const expired = expiresAt > 0 && Date.now() > expiresAt;
    const answers = Array.isArray(submission.answers)
      ? submission.answers
      : submission.answerIndex !== undefined
      ? [submission.answerIndex]
      : [];

    if (expired) {
      won = false;
      earned = 0;
      detail = { expired: true, correctIndices, correctCount: 0, won: false };
    } else {
      let correctCount = 0;
      for (let i = 0; i < correctIndices.length; i++) {
        if (answers[i] === correctIndices[i]) correctCount++;
      }
      if (correctCount === correctIndices.length && correctIndices.length > 0) {
        won = true;
        earned = Number(parsed.perfectReward || 25);
        incrementMissionProgress(userId, 'm-trivia-master', 1);
      } else {
        won = false;
        earned = 0;
      }
      detail = { expired: false, correctIndices, correctCount, total: correctIndices.length, won };
    }
  } else if (session.juego === 'memory') {
    const expiresAt = Number(parsed.expiresAt || 0);
    const expired = expiresAt > 0 && Date.now() > expiresAt;
    const moves = Number(submission.moves || 999);

    if (expired || !Number.isFinite(moves) || moves < 10) {
      won = false;
      earned = 0;
      detail = { moves, expired, won: false };
    } else if (moves <= 16) {
      won = true;
      earned = Number(parsed.maxReward || 30);
      incrementMissionProgress(userId, 'm-memory-pro', 1);
      detail = { moves, expired: false, won: true };
    } else if (moves <= 20) {
      won = false;
      earned = 8;
      detail = { moves, expired: false, won: false };
    } else {
      won = false;
      earned = 0;
      detail = { moves, expired: false, won: false };
    }
  }

  const vipTier = getUserVipStats(userId).currentTier;
  const boostedEarned =
    earned > 0 ? Math.round(earned * (1 + vipTier.activityBonusPct / 100)) : 0;
  const remainingCap = Math.max(0, getEffectiveDailyGameCap(userId) - getDailyGameCoins(userId));
  const finalCoins = Math.min(boostedEarned, remainingCap);

  db.prepare(`UPDATE game_sessions SET claimed = 1, premio = ? WHERE id = ?`).run(
    finalCoins,
    session.id
  );

  if (finalCoins > 0) {
    appendCoinsLedger({
      userId,
      delta: finalCoins,
      motivo: `game_${session.juego}`,
      referenciaId: nonce,
    });
  }

  const cooldownUntil = setCooldown(userId, session.juego, MINIGAME_COOLDOWN_MINUTES);

  return {
    ok: true,
    won,
    coinsAwarded: finalCoins,
    capReached: earned > finalCoins,
    detail,
    semilla: session.semilla,
    cooldownUntil,
    walletBalance: ensureWallet(userId).saldo,
  };
}

export function claimDailyStreak(userId: string) {
  const budget = getBudgetStatus();
  if (!budget.dinamicasActivas) {
    return { ok: false, error: 'Dinámicas pausadas temporalmente por presupuesto de premios.' };
  }

  const today = new Date().toISOString().slice(0, 10);
  const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

  const row = db.prepare(`SELECT * FROM streaks WHERE user_id = ?`).get(userId) as
    | { user_id: string; dias_consecutivos: number; ultimo_dia: string | null }
    | undefined;

  if (row?.ultimo_dia === today) {
    return {
      ok: false,
      diasConsecutivos: row.dias_consecutivos,
      error: 'Ya reclamaste tu racha de hoy.',
    };
  }

  const vipTier = getUserVipStats(userId).currentTier;
  const nextDays = row?.ultimo_dia === yesterday ? Math.min(7, row.dias_consecutivos + 1) : 1;
  const multipliers = [1, 1.2, 1.4, 1.6, 1.8, 2.0, 2.5];
  const mult = multipliers[nextDays - 1] ?? 1;
  const baseReward = Math.round(10 * mult);
  const reward = Math.round(baseReward * (1 + vipTier.activityBonusPct / 100));

  db.prepare(
    `INSERT INTO streaks (user_id, dias_consecutivos, ultimo_dia) VALUES (?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET dias_consecutivos = excluded.dias_consecutivos, ultimo_dia = excluded.ultimo_dia`
  ).run(userId, nextDays, today);

  const ledger = appendCoinsLedger({
    userId,
    delta: reward,
    motivo: 'daily_streak',
    referenciaId: `${userId}_${today}`,
  });

  updateMissionProgress(userId, 'm-streak-5', Math.min(5, nextDays));

  return {
    ok: true,
    diasConsecutivos: nextDays,
    multiplicador: mult,
    coinsAwarded: reward,
    walletBalance: ledger.saldoResultante,
  };
}

export function redeemCoinsForOrder(params: {
  userId: string;
  productId: string;
  playerId: string;
  nickVerificado: string;
}): Promise<{ ok: boolean; orderRef?: string; estado?: string; error?: string; walletBalance?: number }> {
  return (async () => {
    const product = db.prepare(`SELECT * FROM products WHERE id = ? AND activo = 1`).get(params.productId) as
      | { id: string; nombre: string; redemption_coins: number | null }
      | undefined;

    if (!product || !product.redemption_coins) {
      return { ok: false, error: 'Este paquete no está habilitado para canje con Fichas.' };
    }

    const minSetting = db
      .prepare(`SELECT value FROM app_settings WHERE key = 'min_redeem_coins'`)
      .get() as { value: string } | undefined;
    const minRedeem = Number(minSetting?.value || 1500);

    if (product.redemption_coins < minRedeem) {
      return { ok: false, error: `El mínimo de canje es ${minRedeem} Fichas.` };
    }

    const vipTier = getUserVipStats(params.userId).currentTier;
    const finalRedeemCoins = computeDiscountedRedeemCoins(
      product.redemption_coins,
      vipTier.redeemDiscountPct
    );

    const orderRef = `BD-CNJ-${ulid()}`;
    const ledger = appendCoinsLedger({
      userId: params.userId,
      delta: -finalRedeemCoins,
      motivo: vipTier.redeemDiscountPct > 0 ? `redeem_package_vip_${vipTier.id}` : 'redeem_package',
      referenciaId: orderRef,
    });

    if (!ledger.ok) {
      return {
        ok: false,
        error: ledger.error || 'No tienes suficientes Fichas.',
        walletBalance: ledger.saldoResultante,
      };
    }

    const now = new Date().toISOString();
    const customerEmail = getUserNotificationEmail(params.userId);
    db.prepare(
      `INSERT INTO orders (
        id, order_ref, user_id, player_id, nick_verificado, product_id, monto_cop,
        metodo_pago, origen, estado, customer_email, discount_pct, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, 0, 'fichas_canje', 'canje', 'paid', ?, ?, ?, ?)`
    ).run(
      ulid(),
      orderRef,
      params.userId,
      params.playerId,
      params.nickVerificado,
      product.id,
      customerEmail,
      vipTier.redeemDiscountPct,
      now,
      now
    );

    const delivery = await deliverOrderToProvider(orderRef, params.userId);
    recordAuditLog(params.userId, 'coins_redeem', 'orders', {
      orderRef,
      baseCoins: product.redemption_coins,
      coinsSpent: finalRedeemCoins,
      vipDiscountPct: vipTier.redeemDiscountPct,
      delivery,
    });

    return {
      ok: true,
      orderRef,
      estado: delivery.estado,
      walletBalance: ledger.saldoResultante,
    };
  })();
}
