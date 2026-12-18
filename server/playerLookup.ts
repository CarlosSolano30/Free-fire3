import { db } from './db.ts';

export interface PlayerLookupResult {
  valid: boolean;
  found: boolean;
  playerId: string;
  playerName: string | null;
  nickLookupMode: 'verified' | 'manual';
  region: string;
  source: string;
  lookupMessage?: string;
}

const CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const SESSION_TTL_MS = 25 * 60 * 1000;
const BACKOFF_TTL_MS = 90 * 1000;

const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

interface SmileSession {
  cookies: string;
  csrf: string;
  pid: string;
  checkUrl: string;
  fetchedAt: number;
}

const smileSessions = new Map<string, SmileSession>();
const smileInFlight = new Map<string, Promise<SmileSession | null>>();
const smileBackoffUntil = new Map<string, number>();
const playerLookupInFlight = new Map<string, Promise<PlayerLookupResult>>();

function isPlaceholderNick(nick: string | null | undefined): boolean {
  if (!nick) return true;
  const trimmed = nick.trim();
  if (!trimmed) return true;
  if (/^Jugador\s*#?\d*$/i.test(trimmed)) return true;
  if (/^Comprador Digital$/i.test(trimmed)) return true;
  if (/^[^·]+·\s*\S+$/.test(trimmed)) return true;
  return false;
}

function makeCacheKey(brand: string, playerId: string, zoneId = ''): string {
  const b = brand.trim().toLowerCase() || 'free fire';
  const pid = playerId.trim();
  const z = zoneId.trim();
  return z ? `${b}::${pid}::${z}` : `${b}::${pid}`;
}

export function getCachedPlayerNickname(
  brand: string,
  playerId: string,
  zoneId = ''
): { nickname: string; source: string } | null {
  const normBrand = brand.trim() || 'Free Fire';
  const isFreeFire = normBrand.toLowerCase() === 'free fire';

  try {
    const cacheKey = makeCacheKey(normBrand, playerId, zoneId);
    const cached = db
      .prepare(`SELECT nickname, source, updated_at FROM player_nick_cache WHERE cache_key = ? LIMIT 1`)
      .get(cacheKey) as { nickname: string; source: string; updated_at: string } | undefined;
    if (cached?.nickname && !isPlaceholderNick(cached.nickname)) {
      const age = Date.now() - new Date(cached.updated_at).getTime();
      if (Number.isFinite(age) && age < CACHE_TTL_MS) {
        return { nickname: cached.nickname, source: cached.source };
      }
    }

    if (isFreeFire) {
      const acct = db
        .prepare(
          `SELECT favorite_nick, display_name FROM user_accounts
           WHERE (player_id = ? OR favorite_player_id = ?) LIMIT 1`
        )
        .get(playerId, playerId) as { favorite_nick: string; display_name: string } | undefined;
      if (acct?.favorite_nick && !isPlaceholderNick(acct.favorite_nick)) {
        return { nickname: acct.favorite_nick.trim(), source: 'account' };
      }
      if (acct?.display_name && !isPlaceholderNick(acct.display_name)) {
        return { nickname: acct.display_name.trim(), source: 'account' };
      }
    }

    const orderRow = db
      .prepare(
        `SELECT o.nick_verificado FROM orders o
         LEFT JOIN products p ON p.id = o.product_id
         WHERE o.player_id = ?
           AND o.nick_verificado != ''
           AND (? = '' OR LOWER(COALESCE(p.brand, 'Free Fire')) = LOWER(?))
         ORDER BY o.updated_at DESC LIMIT 5`
      )
      .all(playerId, isFreeFire ? 'Free Fire' : normBrand, isFreeFire ? 'Free Fire' : normBrand) as Array<{
      nick_verificado: string;
    }>;
    for (const row of orderRow) {
      if (row.nick_verificado && !isPlaceholderNick(row.nick_verificado)) {
        return { nickname: row.nick_verificado.trim(), source: 'orders' };
      }
    }
  } catch {
    return null;
  }

  return null;
}

export function saveCachedPlayerNickname(
  brand: string,
  playerId: string,
  nickname: string,
  source: string,
  zoneId = ''
): void {
  const cleanNick = nickname.trim().slice(0, 80);
  if (!cleanNick || isPlaceholderNick(cleanNick)) return;
  try {
    const cacheKey = makeCacheKey(brand, playerId, zoneId);
    db.prepare(
      `INSERT INTO player_nick_cache (cache_key, brand, player_id, zone_id, nickname, source, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(cache_key) DO UPDATE SET
         nickname = excluded.nickname,
         source = excluded.source,
         updated_at = excluded.updated_at`
    ).run(cacheKey, brand.trim() || 'Free Fire', playerId.trim(), zoneId.trim(), cleanNick, source, new Date().toISOString());
  } catch {
    // No bloquear por fallo de caché
  }
}

async function getSmileSession(
  country: 'mx' | 'br',
  slug: 'freefire' | 'mobilelegends'
): Promise<SmileSession | null> {
  const key = `${country}:${slug}`;
  const backoff = smileBackoffUntil.get(key) || 0;
  if (Date.now() < backoff) return null;

  const existing = smileSessions.get(key);
  if (existing && Date.now() - existing.fetchedAt < SESSION_TTL_MS) {
    return existing;
  }

  const running = smileInFlight.get(key);
  if (running) return running;

  const task = (async (): Promise<SmileSession | null> => {
    const pageUrl = `https://www.smile.one/${country}/merchant/${slug}`;
    try {
      const res = await fetch(pageUrl, {
        headers: {
          'User-Agent': BROWSER_UA,
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': country === 'br' ? 'pt-BR,pt;q=0.9,en;q=0.8' : 'es-MX,es;q=0.9,en;q=0.8',
        },
        signal: AbortSignal.timeout(7000),
      });

      if (res.status === 429 || res.status === 403) {
        smileBackoffUntil.set(key, Date.now() + BACKOFF_TTL_MS);
        return null;
      }
      if (!res.ok) return null;

      const setCookies =
        typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
      const cookies = setCookies.map((c) => c.split(';')[0]).filter(Boolean).join('; ');
      const html = await res.text();
      if (/Access denied|Just a moment|cf-browser-verification/i.test(html)) {
        smileBackoffUntil.set(key, Date.now() + BACKOFF_TTL_MS);
        return null;
      }

      const csrf =
        html.match(/name="_csrf"\s+value="([^"]+)"/i)?.[1] ||
        html.match(/name="csrf-token"\s+content="([^"]+)"/i)?.[1] ||
        '';
      const pid =
        html.match(/productid\s*=\s*['"]([^'"]+)['"]/i)?.[1] ||
        (slug === 'freefire' ? '20586' : '180');
      const checkUrl =
        html.match(/js_nickname_url\s*=\s*['"]([^'"]+)['"]/i)?.[1] ||
        html.match(/js_checkrole_url\s*=\s*['"]([^'"]+)['"]/i)?.[1] ||
        `${pageUrl}/checkrole`;

      if (!csrf || !cookies) return null;

      const session: SmileSession = {
        cookies,
        csrf,
        pid,
        checkUrl,
        fetchedAt: Date.now(),
      };
      smileSessions.set(key, session);
      return session;
    } catch {
      return null;
    } finally {
      smileInFlight.delete(key);
    }
  })();

  smileInFlight.set(key, task);
  return task;
}

async function querySmileFreeFire(
  country: 'mx' | 'br',
  playerId: string,
  allowRetry = true
): Promise<{ status: 'found'; nickname: string } | { status: 'invalid' } | { status: 'unavailable' }> {
  const session = await getSmileSession(country, 'freefire');
  if (!session) return { status: 'unavailable' };

  const referer = `https://www.smile.one/${country}/merchant/freefire`;
  try {
    const res = await fetch(session.checkUrl, {
      method: 'POST',
      headers: {
        'User-Agent': BROWSER_UA,
        'Content-Type': 'application/x-www-form-urlencoded',
        'X-Requested-With': 'XMLHttpRequest',
        Accept: 'application/json, text/javascript, */*; q=0.01',
        Cookie: session.cookies,
        Origin: 'https://www.smile.one',
        Referer: referer,
      },
      body: new URLSearchParams({
        uid: playerId,
        pid: session.pid,
        checkrole: '1',
        pay_methond: '',
        channel_method: '',
        _csrf: session.csrf,
      }).toString(),
      signal: AbortSignal.timeout(7000),
    });

    if (res.status === 429 || res.status === 403) {
      smileSessions.delete(`${country}:freefire`);
      const retryAfterSec = Number(res.headers.get('retry-after') || 0);
      const backoffMs =
        Number.isFinite(retryAfterSec) && retryAfterSec > 0
          ? Math.min(300_000, Math.max(30_000, retryAfterSec * 1000))
          : BACKOFF_TTL_MS;
      smileBackoffUntil.set(`${country}:freefire`, Date.now() + backoffMs);
      return { status: 'unavailable' };
    }

    const text = await res.text();
    let parsed: { code?: number; nickname?: string; username?: string; info?: string } | null = null;
    try {
      parsed = JSON.parse(text) as { code?: number; nickname?: string; username?: string; info?: string };
    } catch {
      smileSessions.delete(`${country}:freefire`);
      if (allowRetry) {
        return querySmileFreeFire(country, playerId, false);
      }
      return { status: 'unavailable' };
    }

    const nick = (parsed?.nickname || parsed?.username || '').trim();
    if (parsed?.code === 200 && nick && !isPlaceholderNick(nick)) {
      return { status: 'found', nickname: nick };
    }
    if (parsed?.code === 201) {
      return { status: 'invalid' };
    }
    return { status: 'unavailable' };
  } catch {
    return { status: 'unavailable' };
  }
}

async function querySmileMobileLegends(
  playerId: string,
  zoneId: string
): Promise<string | null> {
  const session = await getSmileSession('mx', 'mobilelegends');
  if (!session) return null;

  try {
    const res = await fetch(session.checkUrl, {
      method: 'POST',
      headers: {
        'User-Agent': BROWSER_UA,
        'Content-Type': 'application/x-www-form-urlencoded',
        'X-Requested-With': 'XMLHttpRequest',
        Accept: 'application/json, text/javascript, */*; q=0.01',
        Cookie: session.cookies,
        Origin: 'https://www.smile.one',
        Referer: 'https://www.smile.one/mx/merchant/mobilelegends',
      },
      body: new URLSearchParams({
        user_id: playerId,
        zone_id: zoneId,
        pid: session.pid,
        checkrole: '1',
        _csrf: session.csrf,
      }).toString(),
      signal: AbortSignal.timeout(7000),
    });

    if (!res.ok) return null;
    const data = (await res.json().catch(() => null)) as {
      code?: number;
      username?: string;
      nickname?: string;
      rolename?: string;
    } | null;
    const nick = (data?.username || data?.nickname || data?.rolename || '').trim();
    if (data?.code === 200 && nick && !isPlaceholderNick(nick)) {
      return nick;
    }
    return null;
  } catch {
    return null;
  }
}

async function queryRobloxPlayer(identifier: string): Promise<string | null> {
  const clean = identifier.trim();
  if (!clean) return null;

  try {
    if (/^\d{1,20}$/.test(clean)) {
      const res = await fetch(`https://users.roblox.com/v1/users/${encodeURIComponent(clean)}`, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) return null;
      const data = (await res.json()) as { name?: string; displayName?: string };
      if (!data?.name) return null;
      return data.displayName && data.displayName !== data.name
        ? `${data.displayName} (@${data.name})`
        : data.name;
    }

    const res = await fetch('https://users.roblox.com/v1/usernames/users', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ usernames: [clean], excludeBannedUsers: false }),
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      data?: Array<{ id?: number; name?: string; displayName?: string }>;
    };
    const user = data?.data?.[0];
    if (!user?.name) return null;
    return user.displayName && user.displayName !== user.name
      ? `${user.displayName} (@${user.name})`
      : user.name;
  } catch {
    return null;
  }
}

export async function lookupFreeFireNickname(playerId: string): Promise<PlayerLookupResult> {
  const cleanId = playerId.replace(/\D+/g, '').trim();
  const cached = getCachedPlayerNickname('Free Fire', cleanId);
  if (cached) {
    return {
      valid: true,
      found: true,
      playerId: cleanId,
      playerName: cached.nickname,
      nickLookupMode: 'verified',
      region: 'LATAM',
      source: cached.source,
    };
  }

  const inflightKey = `ff:${cleanId}`;
  const existing = playerLookupInFlight.get(inflightKey);
  if (existing) return existing;

  const task = (async (): Promise<PlayerLookupResult> => {
    try {
      const mx = await querySmileFreeFire('mx', cleanId);
      if (mx.status === 'found') {
        saveCachedPlayerNickname('Free Fire', cleanId, mx.nickname, 'smile_mx');
        return {
          valid: true,
          found: true,
          playerId: cleanId,
          playerName: mx.nickname,
          nickLookupMode: 'verified',
          region: 'LATAM',
          source: 'smile_mx',
        };
      }

      const br = await querySmileFreeFire('br', cleanId);
      if (br.status === 'found') {
        saveCachedPlayerNickname('Free Fire', cleanId, br.nickname, 'smile_br');
        return {
          valid: true,
          found: true,
          playerId: cleanId,
          playerName: br.nickname,
          nickLookupMode: 'verified',
          region: 'BR',
          source: 'smile_br',
        };
      }

      const wasInvalid = mx.status === 'invalid' || br.status === 'invalid';
      return {
        valid: true,
        found: false,
        playerId: cleanId,
        playerName: `Jugador #${cleanId.slice(-4)}`,
        nickLookupMode: 'manual',
        region: 'LATAM',
        source: 'fallback',
        lookupMessage: wasInvalid
          ? 'No encontramos el nick automático para este ID en LATAM/BR. Verifica los dígitos o escribe el nombre manualmente.'
          : 'Consulta automática temporalmente ocupada; puedes confirmar el nombre manualmente.',
      };
    } finally {
      playerLookupInFlight.delete(inflightKey);
    }
  })();

  playerLookupInFlight.set(inflightKey, task);
  return task;
}

export async function lookupGamePlayer(params: {
  brand?: string;
  playerId: string;
  zoneId?: string;
}): Promise<PlayerLookupResult> {
  const brand = (params.brand || 'Free Fire').trim();
  const lowerBrand = brand.toLowerCase();
  const cleanPlayerId = params.playerId.trim();
  const cleanZoneId = (params.zoneId || '').trim();

  if (lowerBrand === 'free fire') {
    return lookupFreeFireNickname(cleanPlayerId);
  }

  const cached = getCachedPlayerNickname(brand, cleanPlayerId, cleanZoneId);
  if (cached) {
    return {
      valid: true,
      found: true,
      playerId: cleanPlayerId,
      playerName: cached.nickname,
      nickLookupMode: 'verified',
      region: 'Global',
      source: cached.source,
    };
  }

  const inflightKey = makeCacheKey(brand, cleanPlayerId, cleanZoneId);
  const existing = playerLookupInFlight.get(inflightKey);
  if (existing) return existing;

  const task = (async (): Promise<PlayerLookupResult> => {
    try {
      if (lowerBrand.includes('roblox')) {
        const robloxNick = await queryRobloxPlayer(cleanPlayerId);
        if (robloxNick) {
          saveCachedPlayerNickname(brand, cleanPlayerId, robloxNick, 'roblox_api');
          return {
            valid: true,
            found: true,
            playerId: cleanPlayerId,
            playerName: robloxNick,
            nickLookupMode: 'verified',
            region: 'Global',
            source: 'roblox_api',
          };
        }
      }

      if (lowerBrand.includes('mobile legends') && cleanZoneId) {
        const mlNick = await querySmileMobileLegends(cleanPlayerId, cleanZoneId);
        if (mlNick) {
          saveCachedPlayerNickname(brand, cleanPlayerId, mlNick, 'smile_mlbb', cleanZoneId);
          return {
            valid: true,
            found: true,
            playerId: cleanPlayerId,
            playerName: mlNick,
            nickLookupMode: 'verified',
            region: 'Global',
            source: 'smile_mlbb',
          };
        }
      }

      return {
        valid: true,
        found: false,
        playerId: cleanPlayerId,
        playerName: null,
        nickLookupMode: 'manual',
        region: 'Global',
        source: 'manual',
      };
    } finally {
      playerLookupInFlight.delete(inflightKey);
    }
  })();

  playerLookupInFlight.set(inflightKey, task);
  return task;
}
