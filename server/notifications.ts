import type { Response } from 'express';
import { ulid } from 'ulid';
import { db } from './db.ts';

export interface AdminNotificationRow {
  id: string;
  tipo: string;
  titulo: string;
  mensaje: string;
  order_ref: string | null;
  monto_cop: number;
  leida: number;
  created_at: string;
}

const sseClients = new Set<Response>();
const liveBoardClients = new Set<Response>();

export function registerNotificationSseClient(res: Response) {
  sseClients.add(res);
  res.on('close', () => {
    sseClients.delete(res);
  });
}

export function registerLiveBoardSseClient(res: Response) {
  liveBoardClients.add(res);
  res.on('close', () => {
    liveBoardClients.delete(res);
  });
}

export function broadcastLiveBoardUpdate(payload?: {
  orderRef?: string;
  playerId?: string;
  diamantes?: number;
  origen?: string;
  completedAt?: string;
}) {
  const data = JSON.stringify({
    orderRef: payload?.orderRef || null,
    diamantes: payload?.diamantes || 0,
    origen: payload?.origen || 'compra',
    completedAt: payload?.completedAt || new Date().toISOString(),
  });
  const frame = `event: live_board_update\ndata: ${data}\n\n`;
  for (const client of liveBoardClients) {
    try {
      client.write(frame);
    } catch {
      liveBoardClients.delete(client);
    }
  }
}

function getSetting(key: string): string {
  const row = db.prepare(`SELECT value FROM app_settings WHERE key = ?`).get(key) as
    | { value: string }
    | undefined;
  return (row?.value || '').trim();
}

export function getNotificationConfig() {
  const telegramBotToken = getSetting('telegram_bot_token');
  const telegramChatId = getSetting('telegram_chat_id');
  const webhookUrl = getSetting('notification_webhook_url');
  return {
    telegramConfigured: Boolean(telegramBotToken && telegramChatId),
    telegramChatId,
    telegramTokenMasked: telegramBotToken
      ? `${telegramBotToken.slice(0, 6)}...${telegramBotToken.slice(-4)}`
      : '',
    webhookUrl,
  };
}

export async function dispatchExternalNotification(titulo: string, mensaje: string, orderRef?: string | null) {
  const telegramToken = getSetting('telegram_bot_token');
  const telegramChatId = getSetting('telegram_chat_id');
  const webhookUrl = getSetting('notification_webhook_url');

  const tasks: Promise<unknown>[] = [];

  if (telegramToken && telegramChatId) {
    const text = `🔔 *${titulo}*\n${mensaje}${orderRef ? `\nRef: \`${orderRef}\`` : ''}`;
    tasks.push(
      fetch(`https://api.telegram.org/bot${encodeURIComponent(telegramToken)}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: telegramChatId,
          text,
          parse_mode: 'Markdown',
        }),
      }).catch((err) => console.warn('Error enviando notificación a Telegram:', err))
    );
  }

  if (webhookUrl && /^https?:\/\//i.test(webhookUrl)) {
    tasks.push(
      fetch(webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          event: 'booyahdrop_order_notification',
          title: titulo,
          message: mensaje,
          content: `🔔 **${titulo}**\n${mensaje}${orderRef ? `\nRef: ${orderRef}` : ''}`,
          text: `🔔 ${titulo} — ${mensaje}${orderRef ? ` (Ref: ${orderRef})` : ''}`,
          orderRef: orderRef || null,
          timestamp: new Date().toISOString(),
        }),
      }).catch((err) => console.warn('Error enviando notificación a Webhook:', err))
    );
  }

  if (tasks.length > 0) {
    await Promise.allSettled(tasks);
  }
}

export function createAdminNotification(params: {
  tipo: 'new_order' | 'proof_uploaded' | 'redeem_order' | 'auto_delivered';
  titulo: string;
  mensaje: string;
  orderRef?: string | null;
  montoCop?: number;
}): AdminNotificationRow {
  const row: AdminNotificationRow = {
    id: ulid(),
    tipo: params.tipo,
    titulo: params.titulo,
    mensaje: params.mensaje,
    order_ref: params.orderRef || null,
    monto_cop: params.montoCop || 0,
    leida: 0,
    created_at: new Date().toISOString(),
  };

  db.prepare(
    `INSERT INTO admin_notifications (id, tipo, titulo, mensaje, order_ref, monto_cop, leida, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 0, ?)`
  ).run(row.id, row.tipo, row.titulo, row.mensaje, row.order_ref, row.monto_cop, row.created_at);

  const payload = `event: order_alert\ndata: ${JSON.stringify(row)}\n\n`;
  for (const client of sseClients) {
    try {
      client.write(payload);
    } catch {
      sseClients.delete(client);
    }
  }

  void dispatchExternalNotification(row.titulo, row.mensaje, row.order_ref);
  return row;
}
