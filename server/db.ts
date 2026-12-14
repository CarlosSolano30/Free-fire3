import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { ulid } from 'ulid';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const DB_PATH = path.join(DATA_DIR, 'booyahdrop.db');

if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

export const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

export function roundCopToThousands(value: number): number {
  return Math.max(1000, Math.round(value / 1000) * 1000);
}

export function calculateSellingPriceCop(costCop: number, marginPct: number): number {
  const safeCost = Math.max(500, costCop);
  const rawPrice = safeCost * (1 + marginPct / 100);
  return roundCopToThousands(rawPrice);
}

export function computeActualMarginPct(costCop: number, sellCop: number): number {
  if (costCop <= 0) return 0;
  return Number((((sellCop - costCop) / costCop) * 100).toFixed(2));
}

export function getUsdCopRate(): number {
  const row = db.prepare(`SELECT value FROM app_settings WHERE key = 'usd_cop_rate'`).get() as
    | { value: string }
    | undefined;
  const envVal = Number(process.env.USD_COP_RATE || 4250);
  return row ? Number(row.value) || envVal : envVal;
}

export function getDefaultMarginPct(): number {
  const row = db.prepare(`SELECT value FROM app_settings WHERE key = 'default_margin_pct'`).get() as
    | { value: string }
    | undefined;
  const envVal = Number(process.env.DEFAULT_MARGIN_PCT || 20);
  return row ? Number(row.value) || envVal : envVal;
}

export function initDatabase() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS admin_credentials (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      password_hash TEXT NOT NULL,
      salt TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS products (
      id TEXT PRIMARY KEY,
      nombre TEXT NOT NULL,
      diamantes INTEGER NOT NULL DEFAULT 0,
      region TEXT NOT NULL,
      costo_proveedor_usdt REAL NOT NULL DEFAULT 0,
      costo_proveedor_cop INTEGER NOT NULL,
      precio_venta_cop INTEGER NOT NULL,
      margen_pct REAL NOT NULL,
      activo INTEGER NOT NULL DEFAULT 1,
      sku_proveedor TEXT NOT NULL UNIQUE,
      provider_product_id TEXT NOT NULL,
      redemption_coins INTEGER,
      image_key TEXT NOT NULL DEFAULT 'diamonds',
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS orders (
      id TEXT PRIMARY KEY,
      order_ref TEXT NOT NULL UNIQUE,
      user_id TEXT NOT NULL,
      player_id TEXT NOT NULL,
      nick_verificado TEXT NOT NULL,
      product_id TEXT NOT NULL REFERENCES products(id),
      monto_cop INTEGER NOT NULL,
      metodo_pago TEXT NOT NULL,
      origen TEXT NOT NULL,
      estado TEXT NOT NULL,
      payment_id TEXT,
      comprobante_url TEXT,
      fallback_doc_or_phone TEXT,
      customer_email TEXT,
      customer_whatsapp TEXT,
      client_ip TEXT,
      provider_order_id TEXT,
      discount_pct INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS price_history (
      id TEXT PRIMARY KEY,
      product_id TEXT NOT NULL REFERENCES products(id),
      costo_anterior INTEGER NOT NULL,
      costo_nuevo INTEGER NOT NULL,
      fecha TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS provider_calls (
      id TEXT PRIMARY KEY,
      order_id TEXT,
      request TEXT NOT NULL,
      response TEXT NOT NULL,
      http_status INTEGER NOT NULL,
      intento INTEGER NOT NULL DEFAULT 1,
      fecha TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS wallets (
      user_id TEXT PRIMARY KEY,
      saldo INTEGER NOT NULL DEFAULT 0 CHECK (saldo >= 0),
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS coins_ledger (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES wallets(user_id),
      delta INTEGER NOT NULL CHECK (delta != 0),
      motivo TEXT NOT NULL,
      referencia_id TEXT NOT NULL,
      saldo_resultante INTEGER NOT NULL CHECK (saldo_resultante >= 0),
      fecha TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS game_sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      juego TEXT NOT NULL,
      nonce TEXT NOT NULL UNIQUE,
      semilla TEXT NOT NULL,
      resultado TEXT NOT NULL,
      premio INTEGER NOT NULL DEFAULT 0,
      claimed INTEGER NOT NULL DEFAULT 0,
      fecha TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS game_cooldowns (
      user_id TEXT NOT NULL,
      juego TEXT NOT NULL,
      disponible_desde TEXT NOT NULL,
      PRIMARY KEY (user_id, juego)
    );

    CREATE TABLE IF NOT EXISTS raffles (
      id TEXT PRIMARY KEY,
      titulo TEXT NOT NULL,
      premio_product_id TEXT NOT NULL REFERENCES products(id),
      ticket_amount_cop INTEGER NOT NULL DEFAULT 10000,
      fecha_sorteo TEXT NOT NULL,
      estado TEXT NOT NULL,
      semilla_publica TEXT NOT NULL,
      ganador_user_id TEXT
    );

    CREATE TABLE IF NOT EXISTS raffle_tickets (
      id TEXT PRIMARY KEY,
      raffle_id TEXT NOT NULL REFERENCES raffles(id),
      user_id TEXT NOT NULL,
      order_id TEXT,
      source TEXT NOT NULL DEFAULT 'compra',
      fecha TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS missions (
      id TEXT PRIMARY KEY,
      titulo TEXT NOT NULL,
      descripcion TEXT NOT NULL,
      tipo TEXT NOT NULL,
      meta INTEGER NOT NULL,
      recompensa_fichas INTEGER NOT NULL,
      action_url TEXT,
      activa INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS mission_progress (
      user_id TEXT NOT NULL,
      mission_id TEXT NOT NULL REFERENCES missions(id),
      progreso INTEGER NOT NULL DEFAULT 0,
      completada INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (user_id, mission_id)
    );

    CREATE TABLE IF NOT EXISTS social_claims (
      mission_id TEXT NOT NULL,
      proof_key TEXT NOT NULL,
      user_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY (mission_id, proof_key)
    );

    CREATE TABLE IF NOT EXISTS mission_link_visits (
      user_id TEXT NOT NULL,
      mission_id TEXT NOT NULL,
      visit_token TEXT NOT NULL,
      opened_at TEXT NOT NULL,
      PRIMARY KEY (user_id, mission_id)
    );

    CREATE TABLE IF NOT EXISTS streaks (
      user_id TEXT PRIMARY KEY,
      dias_consecutivos INTEGER NOT NULL DEFAULT 0,
      ultimo_dia TEXT
    );

    CREATE TABLE IF NOT EXISTS prize_budget (
      periodo TEXT PRIMARY KEY,
      fichas_emitidas INTEGER NOT NULL DEFAULT 0,
      fichas_canjeadas INTEGER NOT NULL DEFAULT 0,
      tope_pct_ventas REAL NOT NULL DEFAULT 10.0,
      pausado_manual INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS audit_log (
      id TEXT PRIMARY KEY,
      actor TEXT NOT NULL,
      accion TEXT NOT NULL,
      entidad TEXT NOT NULL,
      detalle TEXT NOT NULL,
      fecha TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS user_discounts (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      pct INTEGER NOT NULL,
      used INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );
  `);

  const now = new Date().toISOString();

  // Default settings
  const defaultSettings: Array<[string, string]> = [
    ['usd_cop_rate', String(process.env.USD_COP_RATE || 4250)],
    ['default_margin_pct', String(process.env.DEFAULT_MARGIN_PCT || 20)],
    ['payment_gateway', String(process.env.PAYMENT_GATEWAY_PROVIDER || 'wompi')],
    ['breb_key', String(process.env.BREB_KEY || '@CSO881')],
    ['dynamics_paused', '0'],
    ['coin_value_cop', '2'], // 1 Ficha ≈ 2 COP de presupuesto de premios
    ['min_redeem_coins', '1500'], // Mínimo de canje en Fichas (evita canje fácil con solo misiones)
  ];
  const insertSetting = db.prepare(
    `INSERT OR IGNORE INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)`
  );
  for (const [k, v] of defaultSettings) {
    insertSetting.run(k, v, now);
  }

  try {
    db.exec(`ALTER TABLE products ADD COLUMN custom_price_locked INTEGER NOT NULL DEFAULT 0;`);
  } catch {
    // Columna ya existente
  }

  try {
    db.exec(`ALTER TABLE missions ADD COLUMN action_url TEXT;`);
  } catch {
    // Columna ya existente
  }

  // Catálogo actualizado con los precios solicitados en COP y Membresía Semanal Lite
  const rate = getUsdCopRate();
  const margin = getDefaultMarginPct();
  const catalogV2Applied = db
    .prepare(`SELECT value FROM app_settings WHERE key = 'catalog_v2_applied'`)
    .get() as { value: string } | undefined;

  if (!catalogV2Applied) {
    const targetCatalog: Array<{
      id: string;
      nombre: string;
      diamantes: number;
      region: string;
      usdt: number;
      sku: string;
      providerProductId: string;
      redeemCoins: number | null;
      imageKey: string;
      targetCop: number | null;
    }> = [
      {
        id: 'ff-semanal-lite-co',
        nombre: 'Membresía Semanal Lite',
        diamantes: 100,
        region: 'Colombia',
        usdt: 0.42,
        sku: '70cfc30e-9e4f-48b5-b9bd-aa51ee751024',
        providerProductId: '997dfcae-e36b-41c8-b57f-1449120e278c',
        redeemCoins: 1500,
        imageKey: 'booyah',
        targetCop: 2000,
      },
      {
        id: 'ff-110-co',
        nombre: '110 Diamantes Free Fire',
        diamantes: 110,
        region: 'Colombia',
        usdt: 0.75,
        sku: '528241c6-90ab-426d-a197-2f7b4d60b39f',
        providerProductId: '997dfcae-e36b-41c8-b57f-1449120e278c',
        redeemCoins: 2400,
        imageKey: 'diamonds',
        targetCop: 3000,
      },
      {
        id: 'ff-semanal-co',
        nombre: 'Membresía Semanal',
        diamantes: 450,
        region: 'Colombia',
        usdt: 1.63,
        sku: '14950c00-c65b-4e5c-b48c-04e63864b504',
        providerProductId: '997dfcae-e36b-41c8-b57f-1449120e278c',
        redeemCoins: 4200,
        imageKey: 'booyah',
        targetCop: 5500,
      },
      {
        id: 'ff-341-co',
        nombre: '341 Diamantes Free Fire',
        diamantes: 341,
        region: 'Colombia',
        usdt: 2.24,
        sku: 'c20dcd4c-7f79-4b2c-bdac-ab6e4a9094c6',
        providerProductId: '997dfcae-e36b-41c8-b57f-1449120e278c',
        redeemCoins: 7000,
        imageKey: 'diamonds',
        targetCop: 9000,
      },
      {
        id: 'ff-booyah-co',
        nombre: 'Pase Booyah',
        diamantes: 0,
        region: 'Colombia',
        usdt: 2.1,
        sku: '102e6646-d6f9-438e-a7ba-cfa2ae253dc0',
        providerProductId: '997dfcae-e36b-41c8-b57f-1449120e278c',
        redeemCoins: 5200,
        imageKey: 'booyah',
        targetCop: null,
      },
      {
        id: 'ff-572-co',
        nombre: '572 Diamantes Free Fire',
        diamantes: 572,
        region: 'Colombia',
        usdt: 3.65,
        sku: 'da2cebe6-1c6e-4d5e-86d6-12c04aa2890a',
        providerProductId: '997dfcae-e36b-41c8-b57f-1449120e278c',
        redeemCoins: 11000,
        imageKey: 'diamonds',
        targetCop: 14000,
      },
      {
        id: 'ff-1166-co',
        nombre: '1.166 Diamantes Free Fire',
        diamantes: 1166,
        region: 'Colombia',
        usdt: 6.99,
        sku: '044d65fb-5ad9-4814-94e0-ba18054fd52d',
        providerProductId: '997dfcae-e36b-41c8-b57f-1449120e278c',
        redeemCoins: 22000,
        imageKey: 'diamonds',
        targetCop: 30000,
      },
      {
        id: 'ff-mensual-latam',
        nombre: 'Membresía Mensual',
        diamantes: 2600,
        region: 'LATAM',
        usdt: 7.35,
        sku: '55369ee7-bccf-46e5-95ff-397c65ee8295',
        providerProductId: '997dfcae-e36b-41c8-b57f-1449120e278c',
        redeemCoins: 24000,
        imageKey: 'booyah',
        targetCop: 32000,
      },
      {
        id: 'ff-2398-latam',
        nombre: '2.398 Diamantes Free Fire',
        diamantes: 2398,
        region: 'LATAM',
        usdt: 13.82,
        sku: '1066f967-dd60-41c1-81f7-177ae9d61b61',
        providerProductId: '997dfcae-e36b-41c8-b57f-1449120e278c',
        redeemCoins: 44000,
        imageKey: 'diamonds',
        targetCop: 59000,
      },
      {
        id: 'ff-6160-latam',
        nombre: '6.160 Diamantes Free Fire',
        diamantes: 6160,
        region: 'LATAM',
        usdt: 35.2,
        sku: 'acbb69b7-f172-4ac6-abef-57557fc1fda0',
        providerProductId: '997dfcae-e36b-41c8-b57f-1449120e278c',
        redeemCoins: null,
        imageKey: 'diamonds',
        targetCop: 130000,
      },
    ];

    // Desactivar SKU anterior si existía para evitar duplicado con Membresía Semanal Lite
    db.prepare(`UPDATE products SET activo = 0 WHERE id = 'ff2-semanal-basica-latam'`).run();

    const upsertProduct = db.prepare(`
      INSERT INTO products (
        id, nombre, diamantes, region, costo_proveedor_usdt, costo_proveedor_cop,
        precio_venta_cop, margen_pct, activo, sku_proveedor, provider_product_id,
        redemption_coins, image_key, custom_price_locked, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        nombre = excluded.nombre,
        diamantes = excluded.diamantes,
        region = excluded.region,
        costo_proveedor_usdt = excluded.costo_proveedor_usdt,
        costo_proveedor_cop = excluded.costo_proveedor_cop,
        precio_venta_cop = excluded.precio_venta_cop,
        margen_pct = excluded.margen_pct,
        activo = excluded.activo,
        sku_proveedor = excluded.sku_proveedor,
        provider_product_id = excluded.provider_product_id,
        redemption_coins = excluded.redemption_coins,
        image_key = excluded.image_key,
        custom_price_locked = excluded.custom_price_locked,
        updated_at = excluded.updated_at
    `);

    for (const p of targetCatalog) {
      const costoCop = Math.round(p.usdt * rate);
      const precioVentaCop = p.targetCop ?? calculateSellingPriceCop(costoCop, margin);
      const actualMargin = computeActualMarginPct(costoCop, precioVentaCop);
      const isCustom = p.targetCop !== null ? 1 : 0;
      const activo = isCustom === 1 ? 1 : actualMargin >= 12 ? 1 : 0;

      upsertProduct.run(
        p.id,
        p.nombre,
        p.diamantes,
        p.region,
        p.usdt,
        costoCop,
        precioVentaCop,
        actualMargin,
        activo,
        p.sku,
        p.providerProductId,
        p.redeemCoins,
        p.imageKey,
        isCustom,
        now
      );
    }

    db.prepare(
      `INSERT OR REPLACE INTO app_settings (key, value, updated_at) VALUES ('catalog_v2_applied', '1', ?)`
    ).run(now);
  }

  // Seed & Migrate Missions (TikTok + retos avanzados)
  const missionsV2Applied = db
    .prepare(`SELECT value FROM app_settings WHERE key = 'missions_v2_applied'`)
    .get() as { value: string } | undefined;

  if (!missionsV2Applied) {
    const tiktokUrl = 'https://www.tiktok.com/@free.fire.diamon7?_r=1&_t=ZS-9CDS3eEoxwi';
    // Desactivar antigua misión de Instagram
    db.prepare(`UPDATE missions SET activa = 0 WHERE id = 'm-follow-ig'`).run();

    const upsertMission = db.prepare(`
      INSERT INTO missions (id, titulo, descripcion, tipo, meta, recompensa_fichas, action_url, activa)
      VALUES (?, ?, ?, ?, ?, ?, ?, 1)
      ON CONFLICT(id) DO UPDATE SET
        titulo = excluded.titulo,
        descripcion = excluded.descripcion,
        tipo = excluded.tipo,
        meta = excluded.meta,
        recompensa_fichas = excluded.recompensa_fichas,
        action_url = excluded.action_url,
        activa = 1
    `);

    const missionCatalog: Array<[string, string, string, string, number, number, string | null]> = [
      [
        'm-follow-tiktok',
        'Seguir en TikTok (@free.fire.diamon7)',
        'Abre el enlace oficial, sigue a @free.fire.diamon7 y verifica tu @usuario o enlace de perfil TikTok.',
        'follow_tiktok',
        1,
        80,
        tiktokUrl,
      ],
      [
        'm-tiktok-engage',
        'Comenta tu ID en TikTok',
        'Abre el perfil oficial, dale me gusta y comenta tu ID de Free Fire en el último video de @free.fire.diamon7.',
        'tiktok_engage',
        1,
        100,
        tiktokUrl,
      ],
      [
        'm-invite-friend',
        'Invita a un Amigo Jugador',
        'Registra el ID de Free Fire de tu amigo referido (7 a 14 dígitos, único por campaña).',
        'invite_friend',
        1,
        45,
        null,
      ],
      [
        'm-raffle-entry',
        'Participa en el Sorteo Semanal',
        'Registra al menos 1 ticket (gratis o por compra) en el sorteo semanal activo.',
        'raffle_entry',
        1,
        25,
        null,
      ],
      [
        'm-streak-5',
        'Racha de 5 Días Seguidos',
        'Reclama tu racha diaria durante 5 días consecutivos sin interrupciones.',
        'streak_5',
        5,
        75,
        null,
      ],
      [
        'm-trivia-master',
        'Maestro de Trivia (3 Rondas)',
        'Completa 3 rondas perfectas (3/3 respuestas correctas a tiempo) en Trivia Free Fire.',
        'trivia_wins',
        3,
        65,
        null,
      ],
      [
        'm-memory-pro',
        'Mente Táctica (3 Tableros)',
        'Supera 3 veces Memoria Táctica (16 cartas) en 14 movimientos o menos antes del límite.',
        'memory_wins',
        3,
        70,
        null,
      ],
      [
        'm-first-buy',
        'Primera Recarga Verificada',
        'Completa tu primera compra entregada de diamantes o membresía.',
        'first_purchase',
        1,
        50,
        null,
      ],
      [
        'm-three-buys',
        'Escuadra Activa (3 Recargas)',
        'Acumula 3 recargas entregadas con éxito en la plataforma.',
        'three_purchases',
        3,
        150,
        null,
      ],
      [
        'm-five-buys',
        'Veterano Heroico (5 Recargas)',
        'Alcanza 5 recargas entregadas para desbloquear el bono mayor de Fichas.',
        'five_purchases',
        5,
        280,
        null,
      ],
    ];

    for (const row of missionCatalog) {
      upsertMission.run(...row);
    }

    db.prepare(
      `INSERT OR REPLACE INTO app_settings (key, value, updated_at) VALUES ('missions_v2_applied', '1', ?)`
    ).run(now);
  }

  // Migración v3: mayor recompensa en Fichas y verificación de enlace oficial para TikTok (@free.fire.diamon7)
  const missionsV3Applied = db
    .prepare(`SELECT value FROM app_settings WHERE key = 'missions_v3_applied'`)
    .get() as { value: string } | undefined;

  if (!missionsV3Applied) {
    const tiktokUrl = 'https://www.tiktok.com/@free.fire.diamon7?_r=1&_t=ZS-9CDS3eEoxwi';
    db.prepare(
      `UPDATE missions SET
        titulo = 'Seguir en TikTok (@free.fire.diamon7)',
        descripcion = 'Abre el enlace oficial, sigue a @free.fire.diamon7 y verifica tu @usuario o enlace de perfil TikTok.',
        recompensa_fichas = 80,
        action_url = ?,
        activa = 1
       WHERE id = 'm-follow-tiktok'`
    ).run(tiktokUrl);

    db.prepare(
      `UPDATE missions SET
        titulo = 'Comenta tu ID en TikTok',
        descripcion = 'Abre el perfil oficial, dale me gusta y comenta tu ID de Free Fire en el último video de @free.fire.diamon7.',
        recompensa_fichas = 100,
        action_url = ?,
        activa = 1
       WHERE id = 'm-tiktok-engage'`
    ).run(tiktokUrl);

    db.prepare(
      `INSERT OR REPLACE INTO app_settings (key, value, updated_at) VALUES ('missions_v3_applied', '1', ?)`
    ).run(now);
  }

  // Migración v4: subir costo de canje (mín. 1.500 Fichas) y equilibrar recompensas para evitar farm gratuito
  const economyV4Applied = db
    .prepare(`SELECT value FROM app_settings WHERE key = 'economy_v4_applied'`)
    .get() as { value: string } | undefined;

  if (!economyV4Applied) {
    db.prepare(`INSERT OR REPLACE INTO app_settings (key, value, updated_at) VALUES ('min_redeem_coins', '1500', ?)`).run(now);
    db.prepare(`INSERT OR REPLACE INTO app_settings (key, value, updated_at) VALUES ('coin_value_cop', '2', ?)`).run(now);

    const redeemUpdates: Array<[string, number]> = [
      ['ff-semanal-lite-co', 1500],
      ['ff-110-co', 2400],
      ['ff-semanal-co', 4200],
      ['ff-booyah-co', 5200],
      ['ff-341-co', 7000],
      ['ff-572-co', 11000],
      ['ff-1166-co', 22000],
      ['ff-mensual-latam', 24000],
      ['ff-2398-latam', 44000],
    ];
    const updateRedeem = db.prepare(`UPDATE products SET redemption_coins = ?, updated_at = ? WHERE id = ?`);
    for (const [id, coins] of redeemUpdates) {
      updateRedeem.run(coins, now, id);
    }

    const missionRebalance: Array<[string, string, number]> = [
      ['m-follow-tiktok', 'Abre el enlace oficial, sigue a @free.fire.diamon7 y verifica tu @usuario o enlace de perfil TikTok.', 60],
      ['m-tiktok-engage', 'Abre el perfil oficial, dale me gusta y comenta tu ID de Free Fire en el último video de @free.fire.diamon7.', 80],
      ['m-invite-friend', 'Registra el ID de Free Fire de tu amigo referido (7 a 14 dígitos, único por campaña).', 35],
      ['m-raffle-entry', 'Registra al menos 1 ticket (gratis o por compra) en el sorteo semanal activo.', 15],
      ['m-streak-5', 'Reclama tu racha diaria durante 5 días consecutivos sin interrupciones.', 50],
      ['m-trivia-master', 'Completa 3 rondas perfectas (5/5 respuestas correctas en 22s) en Trivia Experta.', 60],
      ['m-memory-pro', 'Supera 3 veces Memoria 5x4 (20 cartas) en 16 movimientos o menos dentro de 38s.', 65],
      ['m-first-buy', 'Completa tu primera compra entregada de diamantes o membresía.', 100],
      ['m-three-buys', 'Acumula 3 recargas entregadas con éxito en la plataforma.', 300],
      ['m-five-buys', 'Alcanza 5 recargas entregadas para desbloquear el bono mayor de Fichas.', 600],
    ];
    const updateMission = db.prepare(`UPDATE missions SET descripcion = ?, recompensa_fichas = ? WHERE id = ?`);
    for (const [id, desc, reward] of missionRebalance) {
      updateMission.run(desc, reward, id);
    }

    db.prepare(
      `INSERT OR REPLACE INTO app_settings (key, value, updated_at) VALUES ('economy_v4_applied', '1', ?)`
    ).run(now);
  }

  // Seed Active Weekly Raffle
  const existingRaffles = (db.prepare(`SELECT COUNT(*) as cnt FROM raffles`).get() as { cnt: number }).cnt;
  if (existingRaffles === 0) {
    const drawDate = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
    const publicSeed = `BD-SEED-${ulid().slice(0, 12)}`;
    db.prepare(`
      INSERT INTO raffles (id, titulo, premio_product_id, ticket_amount_cop, fecha_sorteo, estado, semilla_publica, ganador_user_id)
      VALUES (?, ?, ?, ?, ?, 'activo', ?, NULL)
    `).run('raffle-weekly-01', 'Gran Sorteo Semanal Colombia — 1.166 Diamantes', 'ff-1166-co', 10000, drawDate, publicSeed);
  }

  // Seed current month Prize Budget
  const periodo = currentPeriodKey();
  db.prepare(`
    INSERT OR IGNORE INTO prize_budget (periodo, fichas_emitidas, fichas_canjeadas, tope_pct_ventas, pausado_manual)
    VALUES (?, 0, 0, 10.0, 0)
  `).run(periodo);
}

export function currentPeriodKey(): string {
  const d = new Date();
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

export function ensureWallet(userId: string): { user_id: string; saldo: number } {
  const now = new Date().toISOString();
  db.prepare(`INSERT OR IGNORE INTO wallets (user_id, saldo, updated_at) VALUES (?, 0, ?)`).run(userId, now);
  return db.prepare(`SELECT user_id, saldo FROM wallets WHERE user_id = ?`).get(userId) as {
    user_id: string;
    saldo: number;
  };
}

/**
 * Doble entrada obligatoria para Fichas. Nunca edita saldo manualmente fuera del ledger.
 */
export function appendCoinsLedger(params: {
  userId: string;
  delta: number;
  motivo: string;
  referenciaId: string;
}): { ok: boolean; saldoResultante: number; duplicate?: boolean; error?: string } {
  if (params.delta === 0) {
    const w = ensureWallet(params.userId);
    return { ok: true, saldoResultante: w.saldo };
  }

  const now = new Date().toISOString();
  const tx = db.prepare('BEGIN IMMEDIATE');
  tx.run();
  try {
    db.prepare(`INSERT OR IGNORE INTO wallets (user_id, saldo, updated_at) VALUES (?, 0, ?)`).run(
      params.userId,
      now
    );

    const existing = db
      .prepare(
        `SELECT id, saldo_resultante FROM coins_ledger WHERE user_id = ? AND motivo = ? AND referencia_id = ?`
      )
      .get(params.userId, params.motivo, params.referenciaId) as
      | { id: string; saldo_resultante: number }
      | undefined;

    if (existing) {
      db.exec('COMMIT');
      return { ok: true, saldoResultante: existing.saldo_resultante, duplicate: true };
    }

    const wallet = db.prepare(`SELECT saldo FROM wallets WHERE user_id = ?`).get(params.userId) as {
      saldo: number;
    };
    const nextBalance = wallet.saldo + params.delta;
    if (nextBalance < 0) {
      db.exec('ROLLBACK');
      return { ok: false, saldoResultante: wallet.saldo, error: 'Saldo de fichas insuficiente' };
    }

    db.prepare(`UPDATE wallets SET saldo = ?, updated_at = ? WHERE user_id = ?`).run(
      nextBalance,
      now,
      params.userId
    );
    db.prepare(
      `INSERT INTO coins_ledger (id, user_id, delta, motivo, referencia_id, saldo_resultante, fecha) VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(ulid(), params.userId, params.delta, params.motivo, params.referenciaId, nextBalance, now);

    // Actualizar presupuesto del periodo
    const periodo = currentPeriodKey();
    db.prepare(
      `INSERT OR IGNORE INTO prize_budget (periodo, fichas_emitidas, fichas_canjeadas, tope_pct_ventas, pausado_manual) VALUES (?, 0, 0, 10.0, 0)`
    ).run(periodo);
    if (params.delta > 0) {
      db.prepare(`UPDATE prize_budget SET fichas_emitidas = fichas_emitidas + ? WHERE periodo = ?`).run(
        params.delta,
        periodo
      );
    } else {
      db.prepare(`UPDATE prize_budget SET fichas_canjeadas = fichas_canjeadas + ? WHERE periodo = ?`).run(
        Math.abs(params.delta),
        periodo
      );
    }

    db.exec('COMMIT');
    return { ok: true, saldoResultante: nextBalance };
  } catch (err) {
    db.exec('ROLLBACK');
    return {
      ok: false,
      saldoResultante: 0,
      error: err instanceof Error ? err.message : 'Error de ledger',
    };
  }
}

export function recordAuditLog(actor: string, accion: string, entidad: string, detalle: unknown) {
  db.prepare(
    `INSERT INTO audit_log (id, actor, accion, entidad, detalle, fecha) VALUES (?, ?, ?, ?, ?, ?)`
  ).run(ulid(), actor, accion, entidad, JSON.stringify(detalle), new Date().toISOString());
}
