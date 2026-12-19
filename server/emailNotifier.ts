import nodemailer from 'nodemailer';
import { ulid } from 'ulid';
import {
  db,
  getGoogleProfileByUserId,
  getOrCreateEmailPreferences,
  getUserNotificationEmail,
  listCampaignRecipients,
} from './db.ts';
import { formatLocalMoney } from './currencies.ts';

function readSetting(key: string): string {
  try {
    const row = db.prepare(`SELECT value FROM app_settings WHERE key = ?`).get(key) as
      | { value: string }
      | undefined;
    return String(row?.value || '').trim();
  } catch {
    return '';
  }
}

export interface EmailServiceConfig {
  provider: 'resend' | 'smtp' | 'none';
  configured: boolean;
  from: string;
  resendApiKey: string;
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
  smtpUser: string;
  smtpPass: string;
}

export function getEmailServiceConfig(): EmailServiceConfig {
  const resendApiKey = process.env.RESEND_API_KEY?.trim() || readSetting('resend_api_key');
  const smtpHost = process.env.SMTP_HOST?.trim() || readSetting('smtp_host');
  const smtpPortRaw = Number(process.env.SMTP_PORT || readSetting('smtp_port') || 587);
  const smtpPort = Number.isFinite(smtpPortRaw) && smtpPortRaw > 0 ? smtpPortRaw : 587;
  const smtpSecureEnv = process.env.SMTP_SECURE?.trim() || readSetting('smtp_secure');
  const smtpSecure = smtpSecureEnv ? smtpSecureEnv === 'true' || smtpSecureEnv === '1' : smtpPort === 465;
  const smtpUser = process.env.SMTP_USER?.trim() || readSetting('smtp_user');
  const smtpPass = process.env.SMTP_PASS?.trim() || readSetting('smtp_pass');
  const from =
    process.env.EMAIL_FROM?.trim() ||
    readSetting('email_from') ||
    (smtpUser && smtpUser.includes('@')
      ? `BooyahDrop <${smtpUser}>`
      : 'BooyahDrop <soporte@booyahdrop.com>');

  if (resendApiKey) {
    return {
      provider: 'resend',
      configured: true,
      from,
      resendApiKey,
      smtpHost,
      smtpPort,
      smtpSecure,
      smtpUser,
      smtpPass,
    };
  }

  if (smtpHost && smtpUser && smtpPass) {
    return {
      provider: 'smtp',
      configured: true,
      from,
      resendApiKey: '',
      smtpHost,
      smtpPort,
      smtpSecure,
      smtpUser,
      smtpPass,
    };
  }

  return {
    provider: 'none',
    configured: false,
    from,
    resendApiKey: '',
    smtpHost,
    smtpPort,
    smtpSecure,
    smtpUser,
    smtpPass,
  };
}

export function getEmailConfigPublicStatus() {
  const cfg = getEmailServiceConfig();
  return {
    configured: cfg.configured,
    provider: cfg.provider,
    from: cfg.from,
    smtpHost: cfg.smtpHost,
    smtpPort: cfg.smtpPort,
    smtpUser: cfg.smtpUser,
    hasResendKey: Boolean(cfg.resendApiKey),
    hasSmtpPass: Boolean(cfg.smtpPass),
  };
}

export function saveEmailSettings(input: {
  emailFrom?: string;
  resendApiKey?: string;
  smtpHost?: string;
  smtpPort?: number;
  smtpUser?: string;
  smtpPass?: string;
  smtpSecure?: boolean;
}) {
  const now = new Date().toISOString();
  const upsert = db.prepare(
    `INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
  );

  if (input.emailFrom !== undefined) upsert.run('email_from', input.emailFrom.trim(), now);
  if (input.resendApiKey !== undefined && input.resendApiKey !== '***') {
    upsert.run('resend_api_key', input.resendApiKey.trim(), now);
  }
  if (input.smtpHost !== undefined) upsert.run('smtp_host', input.smtpHost.trim(), now);
  if (input.smtpPort !== undefined && Number.isFinite(input.smtpPort)) {
    upsert.run('smtp_port', String(input.smtpPort), now);
  }
  if (input.smtpUser !== undefined) upsert.run('smtp_user', input.smtpUser.trim(), now);
  if (input.smtpPass !== undefined && input.smtpPass !== '***') {
    upsert.run('smtp_pass', input.smtpPass.trim(), now);
  }
  if (input.smtpSecure !== undefined) {
    upsert.run('smtp_secure', input.smtpSecure ? '1' : '0', now);
  }
}

export function isRealDeliverableEmail(email?: string | null): email is string {
  if (!email) return false;
  const trimmed = email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(trimmed)) return false;
  if (trimmed.endsWith('@booyahdrop.local')) return false;
  return true;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function recordEmailNotification(params: {
  orderRef: string;
  recipientEmail: string;
  subject: string;
  status: 'sent' | 'failed' | 'not_configured';
  provider: string;
  errorMessage?: string | null;
}) {
  try {
    db.prepare(
      `INSERT INTO email_notifications (id, order_ref, recipient_email, subject, status, provider, error_message, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      ulid(),
      params.orderRef,
      params.recipientEmail,
      params.subject,
      params.status,
      params.provider,
      params.errorMessage || null,
      new Date().toISOString()
    );
  } catch (err) {
    console.warn('No se pudo registrar log de notificación por correo:', err);
  }
}

export async function sendRawTransactionalEmail(params: {
  to: string;
  subject: string;
  html: string;
  text: string;
  orderRef?: string;
}): Promise<{ ok: boolean; status: 'sent' | 'failed' | 'not_configured'; provider: string; error?: string }> {
  const cfg = getEmailServiceConfig();
  const orderRef = params.orderRef || 'SYSTEM';

  if (!isRealDeliverableEmail(params.to)) {
    return {
      ok: false,
      status: 'failed',
      provider: cfg.provider,
      error: 'Correo de destinatario inválido.',
    };
  }

  if (!cfg.configured) {
    recordEmailNotification({
      orderRef,
      recipientEmail: params.to,
      subject: params.subject,
      status: 'not_configured',
      provider: 'none',
      errorMessage: 'Falta configurar RESEND_API_KEY o SMTP en el panel Admin / entorno.',
    });
    return {
      ok: false,
      status: 'not_configured',
      provider: 'none',
      error: 'Servicio de correo aún no configurado (RESEND_API_KEY o SMTP).',
    };
  }

  try {
    if (cfg.provider === 'resend') {
      const resp = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${cfg.resendApiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: cfg.from,
          to: [params.to],
          subject: params.subject,
          html: params.html,
          text: params.text,
        }),
      });
      if (!resp.ok) {
        const errBody = await resp.text().catch(() => '');
        const msg = `Resend HTTP ${resp.status}: ${errBody.slice(0, 180)}`;
        recordEmailNotification({
          orderRef,
          recipientEmail: params.to,
          subject: params.subject,
          status: 'failed',
          provider: 'resend',
          errorMessage: msg,
        });
        return { ok: false, status: 'failed', provider: 'resend', error: msg };
      }

      recordEmailNotification({
        orderRef,
        recipientEmail: params.to,
        subject: params.subject,
        status: 'sent',
        provider: 'resend',
      });
      return { ok: true, status: 'sent', provider: 'resend' };
    }

    const transporter = nodemailer.createTransport({
      host: cfg.smtpHost,
      port: cfg.smtpPort,
      secure: cfg.smtpSecure,
      auth: {
        user: cfg.smtpUser,
        pass: cfg.smtpPass,
      },
    });

    await transporter.sendMail({
      from: cfg.from,
      to: params.to,
      subject: params.subject,
      html: params.html,
      text: params.text,
    });

    recordEmailNotification({
      orderRef,
      recipientEmail: params.to,
      subject: params.subject,
      status: 'sent',
      provider: 'smtp',
    });
    return { ok: true, status: 'sent', provider: 'smtp' };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Error enviando correo';
    recordEmailNotification({
      orderRef,
      recipientEmail: params.to,
      subject: params.subject,
      status: 'failed',
      provider: cfg.provider,
      errorMessage: msg,
    });
    return { ok: false, status: 'failed', provider: cfg.provider, error: msg };
  }
}

function formatPaymentMethodLabel(metodoPago?: string, origen?: string): string {
  if (origen === 'canje') {
    return metodoPago === 'vip_premio' ? 'Premio Club VIP' : 'Canje de Fichas';
  }
  switch ((metodoPago || '').toLowerCase()) {
    case 'card_checkout':
      return 'Tarjeta Crédito / Débito';
    case 'binance_pay':
      return 'Binance Pay / USDT';
    case 'breb_manual':
      return 'Bre-B (@CSO881)';
    default:
      return metodoPago || 'Compra directa';
  }
}

export async function sendOrderDeliveredEmail(params: {
  orderRef: string;
  userId: string;
  customerEmail?: string | null;
  productName: string;
  diamantes: number;
  playerId: string;
  nickVerificado: string;
  montoCop: number;
  currency?: string;
  montoLocal?: number;
  metodoPago?: string;
  origen?: string;
  deliveredAt?: string;
  deliveredCodes?: string[];
}): Promise<{ ok: boolean; status: string; recipientEmail: string | null; error?: string }> {
  let targetEmail = isRealDeliverableEmail(params.customerEmail)
    ? params.customerEmail.trim().toLowerCase()
    : '';

  if (!targetEmail) {
    const resolvedFromAccount = getUserNotificationEmail(params.userId);
    if (isRealDeliverableEmail(resolvedFromAccount)) {
      targetEmail = resolvedFromAccount.trim().toLowerCase();
      try {
        db.prepare(
          `UPDATE orders SET customer_email = ?
           WHERE order_ref = ? AND (customer_email IS NULL OR TRIM(customer_email) = '')`
        ).run(targetEmail, params.orderRef);
      } catch (err) {
        console.warn('No se pudo vincular correo a la orden:', err);
      }
    }
  }

  if (!targetEmail) {
    return { ok: false, status: 'no_recipient', recipientEmail: null };
  }

  // Idempotencia: no reenviar si ya se envió correo para esta misma orden
  const alreadySent = db
    .prepare(
      `SELECT id FROM email_notifications WHERE order_ref = ? AND status = 'sent' LIMIT 1`
    )
    .get(params.orderRef);
  if (alreadySent) {
    return { ok: true, status: 'already_sent', recipientEmail: targetEmail };
  }

  const googleProfile = params.userId.startsWith('fb_')
    ? getGoogleProfileByUserId(params.userId)
    : null;
  const recipientDisplayName = googleProfile?.display_name?.trim() || '';

  const hasCodes = Array.isArray(params.deliveredCodes) && params.deliveredCodes.length > 0;
  const currency = (params.currency || 'COP').toUpperCase();
  const displayAmount =
    params.origen === 'canje'
      ? params.metodoPago === 'vip_premio'
        ? 'Premio Club VIP'
        : 'Canje de Fichas'
      : params.montoLocal && params.montoLocal > 0
      ? formatLocalMoney(params.montoLocal, currency)
      : params.montoCop > 0
      ? formatLocalMoney(params.montoCop, 'COP')
      : 'Completado';

  const methodLabel = formatPaymentMethodLabel(params.metodoPago, params.origen);
  const formattedDate = (() => {
    try {
      const dt = params.deliveredAt ? new Date(params.deliveredAt) : new Date();
      return dt.toLocaleString('es-CO', {
        dateStyle: 'medium',
        timeStyle: 'short',
      });
    } catch {
      return new Date().toISOString().slice(0, 16).replace('T', ' ');
    }
  })();

  const subject =
    params.diamantes > 0
      ? `¡Tus ${params.diamantes.toLocaleString('es-CO')} Diamantes ya llegaron! — ${params.orderRef}`
      : `¡Tu pedido ${params.productName} fue entregado! — ${params.orderRef}`;

  const codesHtml = hasCodes
    ? `<div style="margin:18px 0;padding:14px;border-radius:10px;background:#0f172a;border:1px solid #334155;">
         <p style="margin:0 0 8px 0;font-size:12px;color:#94a3b8;text-transform:uppercase;letter-spacing:0.06em;">Código(s) / PIN(es) Entregados</p>
         ${params
           .deliveredCodes!.map(
             (c) =>
               `<div style="font-family:monospace;font-size:15px;font-weight:700;color:#22c55e;padding:6px 0;">${escapeHtml(c)}</div>`
           )
           .join('')}
       </div>`
    : '';

  const showTarget =
    params.playerId &&
    params.playerId !== 'TARJETA-REGALO' &&
    params.playerId !== 'GIFTCARD';

  const targetHtml = showTarget
    ? `<tr><td style="padding:6px 0;color:#94a3b8;font-size:13px;">Jugador / ID</td><td style="padding:6px 0;color:#f8fafc;font-weight:700;text-align:right;font-size:13px;">${escapeHtml(
        params.nickVerificado || 'Jugador'
      )} (ID: ${escapeHtml(params.playerId)})</td></tr>`
    : '';

  const greetingHtml = recipientDisplayName
    ? `Hola <strong>${escapeHtml(recipientDisplayName)}</strong>, confirmamos la entrega exitosa de tu pedido.`
    : 'Confirmamos la entrega exitosa de tu pedido. Ya puedes verificar tu saldo directamente en tu juego o cuenta.';

  const html = `
    <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;background:#090b10;color:#f8fafc;padding:28px 16px;">
      <div style="max-width:520px;margin:0 auto;background:#111622;border:1px solid #1e293b;border-radius:16px;padding:24px;">
        <div style="font-size:12px;font-weight:700;letter-spacing:0.12em;color:#f97316;text-transform:uppercase;">BooyahDrop · Entrega Completada</div>
        <h1 style="margin:8px 0 6px 0;font-size:20px;color:#ffffff;">¡Tu recarga ya fue acreditada!</h1>
        <p style="margin:0 0 18px 0;font-size:14px;color:#cbd5e1;line-height:1.5;">
          ${greetingHtml}
        </p>

        <table style="width:100%;border-collapse:collapse;border-top:1px solid #1e293b;border-bottom:1px solid #1e293b;">
          <tr><td style="padding:8px 0;color:#94a3b8;font-size:13px;">Referencia</td><td style="padding:8px 0;color:#f8fafc;font-family:monospace;text-align:right;font-size:13px;">${escapeHtml(
            params.orderRef
          )}</td></tr>
          <tr><td style="padding:6px 0;color:#94a3b8;font-size:13px;">Producto</td><td style="padding:6px 0;color:#f8fafc;font-weight:700;text-align:right;font-size:13px;">${escapeHtml(
            params.productName
          )}</td></tr>
          ${targetHtml}
          <tr><td style="padding:6px 0;color:#94a3b8;font-size:13px;">Método</td><td style="padding:6px 0;color:#cbd5e1;text-align:right;font-size:13px;">${escapeHtml(
            methodLabel
          )}</td></tr>
          <tr><td style="padding:6px 0;color:#94a3b8;font-size:13px;">Fecha</td><td style="padding:6px 0;color:#cbd5e1;text-align:right;font-size:13px;">${escapeHtml(
            formattedDate
          )}</td></tr>
          <tr><td style="padding:6px 0 10px 0;color:#94a3b8;font-size:13px;">Total</td><td style="padding:6px 0 10px 0;color:#22c55e;font-weight:700;text-align:right;font-size:13px;">${escapeHtml(
            displayAmount
          )}</td></tr>
        </table>

        ${codesHtml}

        <p style="margin:18px 0 0 0;font-size:12px;color:#94a3b8;line-height:1.5;">
          ¿Necesitas ayuda con esta orden? Escríbenos a <a href="mailto:soporte@booyahdrop.com" style="color:#f97316;">soporte@booyahdrop.com</a> indicando la referencia <strong>${escapeHtml(
            params.orderRef
          )}</strong>.
        </p>
      </div>
    </div>
  `;

  const text = [
    'BOOYAHDROP - ENTREGA COMPLETADA',
    recipientDisplayName ? `Hola ${recipientDisplayName},` : '',
    `Referencia: ${params.orderRef}`,
    `Producto: ${params.productName}`,
    showTarget ? `Jugador: ${params.nickVerificado} (ID: ${params.playerId})` : '',
    `Método: ${methodLabel}`,
    `Fecha: ${formattedDate}`,
    `Total: ${displayAmount}`,
    hasCodes ? `Códigos: ${params.deliveredCodes!.join(', ')}` : '',
    'Soporte: soporte@booyahdrop.com',
  ]
    .filter(Boolean)
    .join('\n');

  const res = await sendRawTransactionalEmail({
    to: targetEmail,
    subject,
    html,
    text,
    orderRef: params.orderRef,
  });

  return {
    ok: res.ok,
    status: res.status,
    recipientEmail: targetEmail,
    error: res.error,
  };
}

export async function notifyOrderCompletedByRef(
  orderRef: string,
  explicitEmail?: string | null
): Promise<{ ok: boolean; status: string; recipientEmail: string | null; error?: string }> {
  const row = db
    .prepare(
      `SELECT o.order_ref, o.user_id, o.player_id, o.nick_verificado, o.monto_cop, o.currency, o.monto_local,
              o.metodo_pago, o.origen, o.estado, o.customer_email, o.delivered_codes, o.updated_at,
              p.nombre as product_name, p.diamantes
       FROM orders o
       JOIN products p ON p.id = o.product_id
       WHERE o.order_ref = ?`
    )
    .get(orderRef) as
    | {
        order_ref: string;
        user_id: string;
        player_id: string;
        nick_verificado: string;
        monto_cop: number;
        currency?: string;
        monto_local?: number;
        metodo_pago?: string;
        origen?: string;
        estado: string;
        customer_email: string | null;
        delivered_codes: string | null;
        updated_at: string;
        product_name: string;
        diamantes: number;
      }
    | undefined;

  if (!row) {
    return { ok: false, status: 'not_found', recipientEmail: null, error: 'Orden no encontrada.' };
  }
  if (row.estado !== 'completed') {
    return {
      ok: false,
      status: 'not_completed',
      recipientEmail: null,
      error: 'La orden aún no figura como completada.',
    };
  }

  let parsedCodes: string[] | undefined;
  if (row.delivered_codes) {
    try {
      const arr = JSON.parse(row.delivered_codes) as unknown;
      if (Array.isArray(arr)) {
        parsedCodes = arr.map((x) => String(x || '').trim()).filter(Boolean);
      }
    } catch {
      parsedCodes = undefined;
    }
  }

  const chosenEmail = isRealDeliverableEmail(explicitEmail)
    ? explicitEmail.trim().toLowerCase()
    : row.customer_email;

  return sendOrderDeliveredEmail({
    orderRef: row.order_ref,
    userId: row.user_id,
    customerEmail: chosenEmail,
    productName: row.product_name,
    diamantes: Number(row.diamantes || 0),
    playerId: row.player_id,
    nickVerificado: row.nick_verificado,
    montoCop: Number(row.monto_cop || 0),
    currency: row.currency,
    montoLocal: row.monto_local,
    metodoPago: row.metodo_pago,
    origen: row.origen,
    deliveredAt: row.updated_at,
    deliveredCodes: parsedCodes,
  });
}

export async function sendPendingOrderEmailsForUser(userId: string): Promise<number> {
  const email = getUserNotificationEmail(userId);
  if (!isRealDeliverableEmail(email)) return 0;

  const pendingOrders = db
    .prepare(
      `SELECT o.order_ref
       FROM orders o
       WHERE o.user_id = ?
         AND o.estado = 'completed'
         AND NOT EXISTS (
           SELECT 1 FROM email_notifications en
           WHERE en.order_ref = o.order_ref
         )
       ORDER BY o.updated_at DESC
       LIMIT 5`
    )
    .all(userId) as Array<{ order_ref: string }>;

  let sentCount = 0;
  for (const item of pendingOrders) {
    const res = await notifyOrderCompletedByRef(item.order_ref, email);
    if (res.ok) sentCount += 1;
  }
  return sentCount;
}

function sanitizeSafeUrl(raw?: string | null): string {
  const val = String(raw || '').trim();
  if (!val) return '';
  if (val.startsWith('/') && !val.startsWith('//')) return val;
  try {
    const parsed = new URL(val);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
  } catch {
    return '';
  }
  return '';
}

function resolveAppBaseUrl(override?: string | null): string {
  const candidate = String(override || process.env.APP_URL || '').trim().replace(/\/+$/, '');
  if (!candidate) return '';
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.origin;
    }
  } catch {
    return '';
  }
  return '';
}

function buildUnsubscribeFooterHtml(params: {
  appBaseUrl: string;
  unsubscribeToken: string;
  category: 'all' | 'discounts' | 'news' | 'welcome';
  label: string;
}): string {
  if (!params.appBaseUrl || !params.unsubscribeToken) {
    return `<p style="margin:18px 0 0 0;font-size:11px;color:#64748b;line-height:1.5;">
      Puedes gestionar tus preferencias de correo en cualquier momento desde tu perfil en BooyahDrop.
    </p>`;
  }
  const url = `${params.appBaseUrl}/api/email-preferences/unsubscribe?token=${encodeURIComponent(
    params.unsubscribeToken
  )}&category=${encodeURIComponent(params.category)}`;
  return `<p style="margin:18px 0 0 0;font-size:11px;color:#64748b;line-height:1.5;">
    Puedes cambiar tus alertas desde tu perfil en BooyahDrop o
    <a href="${escapeHtml(url)}" style="color:#94a3b8;text-decoration:underline;">${escapeHtml(params.label)}</a>.
  </p>`;
}

export async function sendWelcomeEmail(params: {
  userId: string;
  email?: string | null;
  displayName?: string | null;
  isNewAccount?: boolean;
  walletBalance?: number;
  appBaseUrl?: string | null;
}): Promise<{ ok: boolean; status: string; recipientEmail: string | null; error?: string }> {
  const targetEmail = isRealDeliverableEmail(params.email)
    ? params.email.trim().toLowerCase()
    : getUserNotificationEmail(params.userId);

  if (!isRealDeliverableEmail(targetEmail)) {
    return { ok: false, status: 'no_recipient', recipientEmail: null };
  }

  const prefs = getOrCreateEmailPreferences(params.userId, targetEmail);
  if (prefs.welcome_opt_in === 0) {
    return { ok: false, status: 'opted_out', recipientEmail: targetEmail };
  }

  // Cooldown de 12h para evitar correos repetidos al recargar o cambiar de pestaña
  if (!params.isNewAccount) {
    const twelveHoursAgo = new Date(Date.now() - 12 * 60 * 60 * 1000).toISOString();
    const recent = db
      .prepare(
        `SELECT id FROM email_notifications
         WHERE recipient_email = ?
           AND order_ref LIKE 'WELCOME-%'
           AND created_at >= ?
         LIMIT 1`
      )
      .get(targetEmail, twelveHoursAgo);
    if (recent) {
      return { ok: true, status: 'cooldown_skipped', recipientEmail: targetEmail };
    }
  } else {
    const alreadyWelcomed = db
      .prepare(
        `SELECT id FROM email_notifications
         WHERE recipient_email = ? AND order_ref LIKE 'WELCOME-NEW-%'
         LIMIT 1`
      )
      .get(targetEmail);
    if (alreadyWelcomed) {
      return { ok: true, status: 'already_sent', recipientEmail: targetEmail };
    }
  }

  const cleanName = (params.displayName || targetEmail.split('@')[0] || 'Jugador').trim().slice(0, 80);
  const fichas = Math.max(0, Math.floor(Number(params.walletBalance || 0)));
  const baseUrl = resolveAppBaseUrl(params.appBaseUrl);
  const subject = params.isNewAccount
    ? `¡Bienvenido a BooyahDrop, ${cleanName}! Tus alertas están activas`
    : `¡Qué bueno verte de nuevo, ${cleanName}! Sesión iniciada en BooyahDrop`;
  const heading = params.isNewAccount
    ? `¡Bienvenido a la escuadra, ${escapeHtml(cleanName)}!`
    : `¡Hola de nuevo, ${escapeHtml(cleanName)}!`;
  const intro = params.isNewAccount
    ? 'Tu cuenta ya quedó vinculada correctamente. Desde ahora este correo recibirá todas tus confirmaciones y beneficios.'
    : 'Detectamos un nuevo inicio de sesión en tu cuenta de BooyahDrop. Tu saldo, historial de pedidos y preferencias están sincronizados.';

  const ctaHtml = baseUrl
    ? `<div style="margin:22px 0 8px 0;">
         <a href="${escapeHtml(baseUrl)}" style="display:inline-block;background:#f97316;color:#ffffff;font-weight:700;font-size:13px;text-decoration:none;padding:12px 20px;border-radius:10px;">Ir a BooyahDrop</a>
       </div>`
    : '';

  const html = `
    <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;background:#090b10;color:#f8fafc;padding:28px 16px;">
      <div style="max-width:520px;margin:0 auto;background:#111622;border:1px solid #1e293b;border-radius:16px;padding:24px;">
        <div style="font-size:12px;font-weight:700;letter-spacing:0.12em;color:#f97316;text-transform:uppercase;">BooyahDrop · Bienvenida</div>
        <h1 style="margin:8px 0 8px 0;font-size:21px;color:#ffffff;">${heading}</h1>
        <p style="margin:0 0 16px 0;font-size:14px;color:#cbd5e1;line-height:1.55;">
          ${intro}
        </p>

        <div style="background:#0f172a;border:1px solid #1e293b;border-radius:12px;padding:14px 16px;margin-bottom:16px;">
          <table style="width:100%;border-collapse:collapse;">
            <tr>
              <td style="padding:4px 0;color:#94a3b8;font-size:13px;">Correo activo</td>
              <td style="padding:4px 0;color:#f8fafc;font-weight:700;text-align:right;font-size:13px;">${escapeHtml(targetEmail)}</td>
            </tr>
            <tr>
              <td style="padding:4px 0;color:#94a3b8;font-size:13px;">Fichas acumuladas</td>
              <td style="padding:4px 0;color:#f97316;font-weight:700;text-align:right;font-size:13px;">${fichas.toLocaleString('es-CO')} Fichas</td>
            </tr>
          </table>
        </div>

        <p style="margin:0 0 8px 0;font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:0.08em;color:#94a3b8;">Alertas activadas en este correo</p>
        <ul style="margin:0;padding-left:18px;color:#cbd5e1;font-size:13px;line-height:1.7;">
          <li>Confirmación instantánea cuando lleguen tus diamantes o códigos.</li>
          <li>Descuentos exclusivos, cupones de ruleta y promociones especiales.</li>
          <li>Novedades del catálogo, nuevos juegos, sorteos y recompensas VIP.</li>
        </ul>

        ${ctaHtml}

        ${buildUnsubscribeFooterHtml({
          appBaseUrl: baseUrl,
          unsubscribeToken: prefs.unsubscribe_token,
          category: 'welcome',
          label: 'desactivar correos de bienvenida y acceso',
        })}
      </div>
    </div>
  `;

  const text = [
    `BOOYAHDROP - ${params.isNewAccount ? 'BIENVENIDA' : 'SESION INICIADA'}`,
    `Hola ${cleanName},`,
    intro,
    `Correo activo: ${targetEmail}`,
    `Fichas acumuladas: ${fichas.toLocaleString('es-CO')}`,
    'Alertas activadas: confirmaciones de entrega, descuentos y novedades.',
    baseUrl ? `Entrar: ${baseUrl}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  const refPrefix = params.isNewAccount ? 'WELCOME-NEW' : 'WELCOME-LOGIN';
  const orderRef = `${refPrefix}-${params.userId.slice(0, 18)}`;

  const res = await sendRawTransactionalEmail({
    to: targetEmail,
    subject,
    html,
    text,
    orderRef,
  });

  return {
    ok: res.ok,
    status: res.status,
    recipientEmail: targetEmail,
    error: res.error,
  };
}

export async function sendDiscountAwardedEmail(params: {
  userId: string;
  discountPct: number;
  sourceLabel?: string;
  appBaseUrl?: string | null;
}): Promise<{ ok: boolean; status: string; recipientEmail: string | null; error?: string }> {
  const targetEmail = getUserNotificationEmail(params.userId);
  if (!isRealDeliverableEmail(targetEmail)) {
    return { ok: false, status: 'no_recipient', recipientEmail: null };
  }

  const prefs = getOrCreateEmailPreferences(params.userId, targetEmail);
  if (prefs.marketing_opt_in === 0 || prefs.discounts_opt_in === 0) {
    return { ok: false, status: 'opted_out', recipientEmail: targetEmail };
  }

  const pct = Math.max(1, Math.min(90, Math.round(Number(params.discountPct || 0))));
  const baseUrl = resolveAppBaseUrl(params.appBaseUrl);
  const source = params.sourceLabel || 'Ruleta Diaria BooyahDrop';
  const subject = `¡Ganaste ${pct}% de descuento en tu próxima recarga! — BooyahDrop`;

  const ctaHtml = baseUrl
    ? `<div style="margin:22px 0 6px 0;">
         <a href="${escapeHtml(baseUrl)}" style="display:inline-block;background:#f97316;color:#ffffff;font-weight:700;font-size:13px;text-decoration:none;padding:12px 20px;border-radius:10px;">Usar mi descuento</a>
       </div>`
    : '';

  const html = `
    <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;background:#090b10;color:#f8fafc;padding:28px 16px;">
      <div style="max-width:520px;margin:0 auto;background:#111622;border:1px solid #1e293b;border-radius:16px;padding:24px;">
        <div style="font-size:12px;font-weight:700;letter-spacing:0.12em;color:#f97316;text-transform:uppercase;">BooyahDrop · Descuento Desbloqueado</div>
        <h1 style="margin:8px 0 6px 0;font-size:22px;color:#ffffff;">¡Tienes ${pct}% OFF disponible!</h1>
        <p style="margin:0 0 16px 0;font-size:14px;color:#cbd5e1;line-height:1.55;">
          Acabas de ganar un cupón en <strong>${escapeHtml(source)}</strong>. Se aplicará automáticamente en tu próxima compra de diamantes o tarjetas de regalo.
        </p>

        <div style="background:#1c140d;border:1px dashed #f97316;border-radius:12px;padding:18px;text-align:center;">
          <div style="font-size:32px;font-weight:800;color:#fb923c;letter-spacing:-0.02em;">${pct}% DTO</div>
          <div style="font-size:12px;color:#fdba74;margin-top:4px;">Válido en tu próximo pedido</div>
        </div>

        ${ctaHtml}

        ${buildUnsubscribeFooterHtml({
          appBaseUrl: baseUrl,
          unsubscribeToken: prefs.unsubscribe_token,
          category: 'discounts',
          label: 'dejar de recibir correos de descuentos',
        })}
      </div>
    </div>
  `;

  const text = [
    `BOOYAHDROP - ${pct}% DE DESCUENTO DISPONIBLE`,
    `Ganaste ${pct}% OFF en ${source}.`,
    'Se aplicará automáticamente en tu próxima recarga o compra.',
    baseUrl ? `Ir a la tienda: ${baseUrl}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  const res = await sendRawTransactionalEmail({
    to: targetEmail,
    subject,
    html,
    text,
    orderRef: `DISCOUNT-${pct}PCT`,
  });

  return {
    ok: res.ok,
    status: res.status,
    recipientEmail: targetEmail,
    error: res.error,
  };
}

export async function sendCampaignBroadcastEmail(params: {
  category: 'discount' | 'news';
  title: string;
  subject: string;
  message: string;
  discountCode?: string | null;
  discountPct?: number | null;
  ctaLabel?: string | null;
  ctaUrl?: string | null;
  createdBy: string;
  testEmailTo?: string | null;
  appBaseUrl?: string | null;
}): Promise<{
  ok: boolean;
  isTest: boolean;
  campaignId?: string;
  recipientsCount: number;
  sentCount: number;
  failedCount: number;
  status: string;
  error?: string;
}> {
  const cfg = getEmailServiceConfig();
  const baseUrl = resolveAppBaseUrl(params.appBaseUrl);
  const category = params.category === 'discount' ? 'discount' : 'news';
  const cleanTitle = String(params.title || '').trim().slice(0, 120);
  const cleanSubject = String(params.subject || cleanTitle).trim().slice(0, 150);
  const cleanMessage = String(params.message || '').trim().slice(0, 2500);
  const cleanCode = params.discountCode ? String(params.discountCode).trim().slice(0, 40) : '';
  const cleanPct =
    params.discountPct && Number.isFinite(Number(params.discountPct)) && Number(params.discountPct) > 0
      ? Math.min(90, Math.round(Number(params.discountPct)))
      : null;
  const cleanCtaLabel = String(params.ctaLabel || (category === 'discount' ? 'Aprovechar descuento' : 'Ver novedades'))
    .trim()
    .slice(0, 50);
  const safeCtaUrlRaw = sanitizeSafeUrl(params.ctaUrl);
  const safeCtaUrl = safeCtaUrlRaw.startsWith('/') && baseUrl ? `${baseUrl}${safeCtaUrlRaw}` : safeCtaUrlRaw || baseUrl;

  if (!cleanTitle || !cleanSubject || !cleanMessage) {
    return {
      ok: false,
      isTest: Boolean(params.testEmailTo),
      recipientsCount: 0,
      sentCount: 0,
      failedCount: 0,
      status: 'invalid_input',
      error: 'Completa el título, asunto y mensaje antes de enviar.',
    };
  }

  const accentColor = category === 'discount' ? '#f97316' : '#06b6d4';
  const eyebrow = category === 'discount' ? 'BooyahDrop · Descuentos y Promos' : 'BooyahDrop · Novedades';
  const messageHtml = escapeHtml(cleanMessage).replace(/\n/g, '<br/>');

  const promoBoxHtml =
    category === 'discount' && (cleanPct || cleanCode)
      ? `<div style="margin:18px 0;background:#1c140d;border:1px dashed ${accentColor};border-radius:12px;padding:16px;text-align:center;">
           ${
             cleanPct
               ? `<div style="font-size:28px;font-weight:800;color:#fb923c;">${cleanPct}% OFF</div>`
               : ''
           }
           ${
             cleanCode
               ? `<div style="margin-top:6px;font-size:12px;color:#fdba74;">Código promocional</div>
                  <div style="margin-top:4px;font-family:monospace;font-size:18px;font-weight:800;color:#ffffff;letter-spacing:0.08em;">${escapeHtml(cleanCode)}</div>`
               : ''
           }
         </div>`
      : '';

  const buildHtml = (displayName: string, unsubToken: string) => `
    <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;background:#090b10;color:#f8fafc;padding:28px 16px;">
      <div style="max-width:540px;margin:0 auto;background:#111622;border:1px solid #1e293b;border-radius:16px;padding:24px;">
        <div style="font-size:12px;font-weight:700;letter-spacing:0.12em;color:${accentColor};text-transform:uppercase;">${eyebrow}</div>
        <h1 style="margin:8px 0 8px 0;font-size:21px;color:#ffffff;line-height:1.3;">${escapeHtml(cleanTitle)}</h1>
        <p style="margin:0 0 12px 0;font-size:13px;color:#94a3b8;">Hola ${escapeHtml(displayName)},</p>
        <div style="margin:0 0 16px 0;font-size:14px;color:#cbd5e1;line-height:1.6;">
          ${messageHtml}
        </div>
        ${promoBoxHtml}
        ${
          safeCtaUrl
            ? `<div style="margin:22px 0 8px 0;">
                 <a href="${escapeHtml(safeCtaUrl)}" style="display:inline-block;background:${accentColor};color:#ffffff;font-weight:700;font-size:13px;text-decoration:none;padding:12px 20px;border-radius:10px;">${escapeHtml(cleanCtaLabel)}</a>
               </div>`
            : ''
        }
        ${buildUnsubscribeFooterHtml({
          appBaseUrl: baseUrl,
          unsubscribeToken: unsubToken,
          category: category === 'discount' ? 'discounts' : 'news',
          label:
            category === 'discount'
              ? 'dejar de recibir correos de descuentos'
              : 'dejar de recibir correos de novedades',
        })}
      </div>
    </div>
  `;

  const buildText = (displayName: string) =>
    [
      eyebrow.toUpperCase(),
      cleanTitle,
      `Hola ${displayName},`,
      cleanMessage,
      cleanPct ? `Descuento: ${cleanPct}% OFF` : '',
      cleanCode ? `Código: ${cleanCode}` : '',
      safeCtaUrl ? `${cleanCtaLabel}: ${safeCtaUrl}` : '',
    ]
      .filter(Boolean)
      .join('\n\n');

  if (params.testEmailTo && params.testEmailTo.trim()) {
    const testTo = params.testEmailTo.trim().toLowerCase();
    const res = await sendRawTransactionalEmail({
      to: testTo,
      subject: `[PRUEBA] ${cleanSubject}`,
      html: buildHtml('Equipo BooyahDrop', ''),
      text: buildText('Equipo BooyahDrop'),
      orderRef: `CAMP-TEST-${category.toUpperCase()}`,
    });
    return {
      ok: res.ok,
      isTest: true,
      recipientsCount: 1,
      sentCount: res.ok ? 1 : 0,
      failedCount: res.ok ? 0 : 1,
      status: res.status,
      error: res.error,
    };
  }

  const recipients = listCampaignRecipients(category);
  if (recipients.length === 0) {
    return {
      ok: false,
      isTest: false,
      recipientsCount: 0,
      sentCount: 0,
      failedCount: 0,
      status: 'no_recipients',
      error: 'Aún no hay correos suscritos para recibir esta categoría.',
    };
  }

  const campaignId = ulid();
  const orderRefTag = `CAMP-${category === 'discount' ? 'DTO' : 'NEWS'}-${campaignId.slice(-6)}`;
  let sentCount = 0;
  let failedCount = 0;

  if (!cfg.configured) {
    failedCount = recipients.length;
    recordEmailNotification({
      orderRef: orderRefTag,
      recipientEmail: `${recipients.length} suscriptores`,
      subject: cleanSubject,
      status: 'not_configured',
      provider: 'none',
      errorMessage: 'Falta configurar RESEND_API_KEY o SMTP antes de enviar campañas.',
    });
  } else {
    for (const recipient of recipients) {
      const res = await sendRawTransactionalEmail({
        to: recipient.email,
        subject: cleanSubject,
        html: buildHtml(recipient.displayName, recipient.unsubscribeToken),
        text: buildText(recipient.displayName),
        orderRef: orderRefTag,
      });
      if (res.ok) {
        sentCount += 1;
      } else {
        failedCount += 1;
      }
    }
  }

  db.prepare(
    `INSERT INTO email_campaigns (
       id, category, title, subject, message, cta_label, cta_url, discount_code, discount_pct,
       recipients_count, sent_count, failed_count, created_by, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    campaignId,
    category,
    cleanTitle,
    cleanSubject,
    cleanMessage,
    cleanCtaLabel || null,
    safeCtaUrl || null,
    cleanCode || null,
    cleanPct,
    recipients.length,
    sentCount,
    failedCount,
    params.createdBy || 'admin',
    new Date().toISOString()
  );

  return {
    ok: sentCount > 0,
    isTest: false,
    campaignId,
    recipientsCount: recipients.length,
    sentCount,
    failedCount,
    status: !cfg.configured ? 'not_configured' : sentCount > 0 ? 'sent' : 'failed',
    error: !cfg.configured
      ? 'Configura primero Resend API Key o SMTP para enviar correos reales.'
      : sentCount === 0
      ? 'Ningún correo pudo entregarse. Revisa el registro de últimos envíos.'
      : undefined,
  };
}

export async function sendPriceDropAlertEmail(params: {
  productName: string;
  brand?: string | null;
  oldPriceCop: number;
  newPriceCop: number;
  createdBy: string;
  appBaseUrl?: string | null;
}): Promise<{ ok: boolean; sentCount: number; recipientsCount: number; status: string }> {
  const oldPrice = Math.max(0, Math.round(params.oldPriceCop));
  const newPrice = Math.max(0, Math.round(params.newPriceCop));
  if (oldPrice <= 0 || newPrice <= 0 || newPrice >= oldPrice) {
    return { ok: false, sentCount: 0, recipientsCount: 0, status: 'no_drop' };
  }
  const diffCop = oldPrice - newPrice;
  const pctDrop = Math.round((diffCop / oldPrice) * 100);
  if (diffCop < 500 && pctDrop < 5) {
    return { ok: false, sentCount: 0, recipientsCount: 0, status: 'drop_too_small' };
  }

  const brandLabel = (params.brand || 'BooyahDrop').trim();
  const res = await sendCampaignBroadcastEmail({
    category: 'discount',
    title: `¡Bajó de precio ${params.productName}!`,
    subject: `¡-${pctDrop}% en ${params.productName}! Nuevo precio ${formatLocalMoney(newPrice, 'COP')}`,
    message: `Buenas noticias: bajamos el precio de ${params.productName} (${brandLabel}) de ${formatLocalMoney(
      oldPrice,
      'COP'
    )} a ${formatLocalMoney(newPrice, 'COP')}. Ahorras ${formatLocalMoney(
      diffCop,
      'COP'
    )} (-${pctDrop}%) por tiempo limitado.`,
    discountPct: pctDrop > 0 ? pctDrop : null,
    ctaLabel: 'Aprovechar nuevo precio',
    ctaUrl: '/',
    createdBy: params.createdBy || 'auto_price_drop',
    appBaseUrl: params.appBaseUrl,
  });

  return {
    ok: res.ok,
    sentCount: res.sentCount,
    recipientsCount: res.recipientsCount,
    status: res.status,
  };
}


