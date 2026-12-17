import { db } from './db.ts';

export interface ChatHistoryTurn {
  role: 'user' | 'model';
  text: string;
}

function normalizeText(input: string): string {
  return input
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

function estadoEs(estado: string): string {
  switch (estado) {
    case 'completed':
      return 'Entregada con éxito (diamantes acreditados)';
    case 'pending_verification':
      return 'Pendiente de aprobación por el administrador (Bre-B)';
    case 'pending_payment':
      return 'Esperando comprobante de pago Bre-B';
    case 'manual_review':
      return 'En revisión técnica por soporte';
    case 'failed':
      return 'Rechazada o fallida';
    case 'refunded':
      return 'Reembolsada';
    default:
      return estado;
  }
}

export async function askSupportBot(params: {
  message: string;
  history?: ChatHistoryTurn[];
}): Promise<{ ok: boolean; status: number; reply?: string; error?: string }> {
  const userMessage = params.message.trim().slice(0, 1200);
  if (!userMessage) {
    return { ok: false, status: 400, error: 'Escribe una pregunta para el asistente.' };
  }

  const clean = normalizeText(userMessage);

  const brebRow = db.prepare(`SELECT value FROM app_settings WHERE key = 'breb_key'`).get() as
    | { value: string }
    | undefined;
  const brebKey = brebRow?.value || '@CSO881';

  const minRedeemRow = db
    .prepare(`SELECT value FROM app_settings WHERE key = 'min_redeem_coins'`)
    .get() as { value: string } | undefined;
  const minRedeemCoins = Number(minRedeemRow?.value || 1500);

  // 1. Consulta en vivo si el usuario envía una referencia BD-...
  const refMatch = userMessage.match(/\b(BD-[A-Z0-9-]{6,32})\b/i);
  if (refMatch) {
    const refCode = refMatch[1].toUpperCase();
    const order = db
      .prepare(
        `SELECT o.order_ref, o.estado, o.nick_verificado, o.player_id, o.monto_cop, o.origen, o.updated_at, p.nombre as product_name
         FROM orders o JOIN products p ON p.id = o.product_id WHERE o.order_ref = ?`
      )
      .get(refCode) as
      | {
          order_ref: string;
          estado: string;
          nick_verificado: string;
          player_id: string;
          monto_cop: number;
          origen: string;
          updated_at: string;
          product_name: string;
        }
      | undefined;

    if (!order) {
      return {
        ok: true,
        status: 200,
        reply: `No encontré ninguna orden con la referencia ${refCode}. Verifica que esté bien escrita o consulta directamente con tu ID de Free Fire en la pestaña "Historial ID" de la barra superior.`,
      };
    }

    return {
      ok: true,
      status: 200,
      reply:
        `Orden ${order.order_ref}:\n` +
        `• Jugador: ${order.nick_verificado} (ID ${order.player_id})\n` +
        `• Paquete: ${order.product_name}\n` +
        `• Estado actual: ${estadoEs(order.estado)}\n` +
        (order.estado === 'pending_verification'
          ? 'Tu comprobante Bre-B ya está en fila; apenas el administrador lo apruebe se acreditan tus diamantes.'
          : 'Puedes seguir el detalle completo en la sección "Historial ID".'),
    };
  }

  // 2. Consulta en vivo si el usuario escribe un ID numérico de Free Fire (6-16 dígitos)
  const idMatch = userMessage.match(/\b(\d{6,16})\b/);
  if (
    idMatch &&
    (clean.includes('id') ||
      clean.includes('orden') ||
      clean.includes('recarga') ||
      clean.includes('historial') ||
      clean.includes('estado') ||
      userMessage.replace(/\D+/g, '') === idMatch[1])
  ) {
    const pid = idMatch[1];
    const recent = db
      .prepare(
        `SELECT o.order_ref, o.estado, o.nick_verificado, o.created_at, p.nombre as product_name
         FROM orders o JOIN products p ON p.id = o.product_id
         WHERE o.player_id = ?
         ORDER BY o.created_at DESC LIMIT 3`
      )
      .all(pid) as Array<{
      order_ref: string;
      estado: string;
      nick_verificado: string;
      created_at: string;
      product_name: string;
    }>;

    if (recent.length === 0) {
      return {
        ok: true,
        status: 200,
        reply: `El ID ${pid} todavía no tiene recargas registradas en BooyahDrop. Si acabas de transferir por Bre-B (${brebKey}), recuerda subir tu comprobante en el paso final del pago.`,
      };
    }

    const lines = recent.map(
      (r) => `• ${r.order_ref}: ${r.product_name} — ${estadoEs(r.estado)}`
    );
    return {
      ok: true,
      status: 200,
      reply: `Últimas recargas para el ID ${pid} (${recent[0].nick_verificado}):\n${lines.join('\n')}\nPuedes ver todo el detalle en "Historial ID".`,
    };
  }

  // 2b. Preguntas específicas sobre correo o contacto oficial
  if (
    clean.includes('correo') ||
    clean.includes('email') ||
    clean.includes('gmail') ||
    clean.includes('contacto') ||
    clean.includes('atencion') ||
    clean.includes('comunicar')
  ) {
    return {
      ok: true,
      status: 200,
      reply:
        `El correo oficial de BooyahDrop Colombia es soporte@booyahdrop.com.\n` +
        `• Horario de atención humana: todos los días de 8:00 a.m. a 11:00 p.m. hora Colombia (COT).\n` +
        `• Pagos oficiales: solo por Bre-B a la llave ${brebKey}.`,
    };
  }

  // 3. Preguntas sobre pago Bre-B / Nequi / Daviplata / Bancolombia / comprobante
  if (
    clean.includes('bre-b') ||
    clean.includes('breb') ||
    clean.includes('pag') ||
    clean.includes('nequi') ||
    clean.includes('daviplata') ||
    clean.includes('bancolombia') ||
    clean.includes('llave') ||
    clean.includes('qr') ||
    clean.includes('comprobante') ||
    clean.includes('transfer')
  ) {
    return {
      ok: true,
      status: 200,
      reply:
        `Solo aceptamos pago directo por Bre-B a la llave oficial ${brebKey} (desde Nequi, Bancolombia, Daviplata o cualquier banco en Colombia):\n` +
        `1. Elige tu juego o tarjeta de regalo y confirma tu ID de cuenta (si aplica).\n` +
        `2. Escanea el QR Bre-B o transfiere el monto exacto en COP a ${brebKey} colocando en la nota el mensaje aleatorio de verificación asignado a tu orden.\n` +
        `3. Sube la captura o PDF del comprobante (máx. 5 MB): la página analiza el monto y el mensaje aleatorio y, si coinciden, acepta y acredita tu pedido automáticamente al instante.\n` +
        `¿Tienes algún inconveniente con tu pago? Escríbenos a soporte@booyahdrop.com.`,
    };
  }

  // 4. Preguntas sobre verificación de ID o contraseña de juego
  if (
    clean.includes('verificar') ||
    clean.includes('nick') ||
    clean.includes('contrasena') ||
    clean.includes('garena') ||
    clean.includes('iniciar sesion') ||
    clean.includes('cuenta') ||
    clean.includes('registrar')
  ) {
    return {
      ok: true,
      status: 200,
      reply:
        `• Para recargar nunca pedimos tu correo, teléfono ni contraseña de Garena: solo tu ID numérico de Free Fire.\n` +
        `• Para guardar tus Fichas e historial en cualquier dispositivo, puedes crear cuenta o iniciar sesión usando únicamente tu ID de Free Fire y una contraseña en el botón "Iniciar sesión" / "Crear cuenta".`,
    };
  }

  // 4b. Preguntas sobre quiénes somos, legalidad, transparencia y origen de los diamantes (sin nombrar proveedor)
  if (
    clean.includes('sobre nosotros') ||
    clean.includes('quienes son') ||
    clean.includes('legal') ||
    clean.includes('autorizad') ||
    clean.includes('revendedor') ||
    clean.includes('origen') ||
    clean.includes('de donde salen') ||
    clean.includes('confiable') ||
    clean.includes('seguro') ||
    clean.includes('estafa') ||
    clean.includes('transparente')
  ) {
    return {
      ok: true,
      status: 200,
      reply:
        `Sobre BooyahDrop Colombia:\n` +
        `• Somos revendedores independientes de diamantes y tarjetas digitales no autorizadas oficialmente por el desarrollador del juego, pero trabajamos de forma 100% legal, honesta y transparente.\n` +
        `• ¿De dónde salen los diamantes? Se adquieren legalmente al por mayor mediante redes internacionales y distribuidores digitales de recarga directa por ID y pines prepago lícitos (por política comercial no divulgamos nombres de aliados).\n` +
        `• Nunca usamos métodos fraudulentos ni pedimos tu contraseña, y toda compra por Bre-B (${brebKey}) tiene trazabilidad y garantía de reembolso si ocurre una falla antes de acreditar.\n` +
        `Puedes leer todo el detalle en la pestaña "Sobre nosotros".`,
    };
  }

  // 5. Preguntas sobre precios, paquetes, tarjetas de regalo o catálogo
  if (
    clean.includes('precio') ||
    clean.includes('cuesta') ||
    clean.includes('vale') ||
    clean.includes('paquete') ||
    clean.includes('catalogo') ||
    clean.includes('diamante') ||
    clean.includes('pase') ||
    clean.includes('tarjeta') ||
    clean.includes('regalo') ||
    clean.includes('gift') ||
    clean.includes('steam') ||
    clean.includes('netflix') ||
    clean.includes('roblox') ||
    clean.includes('playstation') ||
    clean.includes('xbox') ||
    clean.includes('google play')
  ) {
    const products = db
      .prepare(
        `SELECT nombre, region, precio_venta_cop FROM products WHERE activo = 1 ORDER BY precio_venta_cop ASC LIMIT 8`
      )
      .all() as Array<{ nombre: string; region: string; precio_venta_cop: number }>;

    if (products.length === 0) {
      return {
        ok: true,
        status: 200,
        reply: 'Revisa el catálogo principal para ver diamantes Free Fire y tarjetas de regalo disponibles en COP.',
      };
    }

    const list = products
      .map((p) => `• ${p.nombre} (${p.region}): $${p.precio_venta_cop.toLocaleString('es-CO')} COP`)
      .join('\n');

    return {
      ok: true,
      status: 200,
      reply:
        `Catálogo activo en BooyahDrop (Diamantes Free Fire, recargas para múltiples juegos y Tarjetas de Regalo digitales):\n${list}\n` +
        `Puedes filtrar por Juegos, Tarjetas de Regalo, marca específica, región o buscar por nombre en la página principal y pagar por Bre-B (${brebKey}).`,
    };
  }

  // 6. Preguntas sobre historial por ID / demora / estado
  if (
    clean.includes('historial') ||
    clean.includes('donde veo') ||
    clean.includes('consultar') ||
    clean.includes('demora') ||
    clean.includes('tarda') ||
    clean.includes('cuanto') ||
    clean.includes('estado') ||
    clean.includes('llega')
  ) {
    return {
      ok: true,
      status: 200,
      reply:
        `• Puedes consultar tus recargas al instante tocando el acceso directo "Historial ID" en la barra superior e ingresando tu ID de Free Fire (o tu código BD-...).\n` +
        `• Horario de validación Bre-B: todos los días de 8:00 a.m. a 11:00 p.m. hora Colombia. También puedes escribirme tu código BD-... o tu ID aquí mismo para revisarlo.`,
    };
  }

  // 7. Preguntas sobre Fichas, canje, ruleta, minijuegos o TikTok
  if (
    clean.includes('ficha') ||
    clean.includes('canje') ||
    clean.includes('ruleta') ||
    clean.includes('juego') ||
    clean.includes('sorteo') ||
    clean.includes('tiktok') ||
    clean.includes('gratis') ||
    clean.includes('ranking')
  ) {
    return {
      ok: true,
      status: 200,
      reply:
        `• Ganas Fichas con compras completadas, racha diaria, ruleta gratis (cada 24 h), minijuegos y misiones de TikTok (@free.fire.diamon7).\n` +
        `• El canje directo por diamantes inicia desde ${minRedeemCoins.toLocaleString('es-CO')} Fichas en la pestaña "Canje".\n` +
        `• El Ranking en vivo de la página principal muestra los jugadores con más diamantes recargados en tiempo real.`,
    };
  }

  // 8. Saludos o ayuda general
  if (
    clean.includes('hola') ||
    clean.includes('buenas') ||
    clean.includes('ayuda') ||
    clean.includes('soporte') ||
    clean.includes('contacto')
  ) {
    return {
      ok: true,
      status: 200,
      reply:
        `¡Hola! Puedo ayudarte al instante con:\n` +
        `• Pagos Bre-B (llave ${brebKey}) y subida de comprobantes\n` +
        `• Precios de paquetes en COP\n` +
        `• Consultar tu orden (escríbeme tu ID de Free Fire o código BD-...)\n` +
        `• Dudas sobre Fichas, canjes y tu cuenta por ID\n` +
        `Soporte directo: soporte@booyahdrop.com (8:00 a.m. – 11:00 p.m. COT).`,
    };
  }

  return {
    ok: true,
    status: 200,
    reply:
      `Puedo ayudarte con pagos Bre-B (${brebKey}), precios en COP, Fichas/canjes, tu cuenta por ID o revisar una orden si me envías tu ID de Free Fire o código BD-....\n` +
      `Si necesitas atención humana adicional, escríbenos a soporte@booyahdrop.com (8:00 a.m. a 11:00 p.m. hora Colombia).`,
  };
}
