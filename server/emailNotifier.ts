import nodemailer from 'nodemailer';
import { ulid } from 'ulid';
import { db, getGoogleProfileByUserId, getUserNotificationEmail } from './db.ts';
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
