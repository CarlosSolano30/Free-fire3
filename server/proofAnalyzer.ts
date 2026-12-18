import fs from 'node:fs';
import { GoogleGenAI } from '@google/genai';

export interface ProofAnalysisResult {
  analyzed: boolean;
  matched: boolean;
  aiAvailable: boolean;
  isValidReceipt: boolean;
  amountMatched: boolean;
  messageMatched?: boolean;
  destinationMatched: boolean;
  detectedAmountCop: number | null;
  detectedMessage: string;
  detectedDestination: string;
  detectedStatus: string;
  confidence: number;
  reason: string;
  summary: string;
  analyzedAt: string;
}

function normalizeAlnum(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}

function extractInteractionText(interaction: { outputs?: Array<{ type?: string; text?: string }> }): string {
  if (!Array.isArray(interaction.outputs)) return '';
  for (let i = interaction.outputs.length - 1; i >= 0; i--) {
    const out = interaction.outputs[i];
    if (out && out.type === 'text' && typeof out.text === 'string' && out.text.trim()) {
      return out.text.trim();
    }
  }
  return '';
}

export async function analyzeBrebProofDocument(params: {
  filePath: string;
  mimeType: string;
  expectedAmountCop: number;
  expectedBrebKey: string;
}): Promise<ProofAnalysisResult> {
  const analyzedAt = new Date().toISOString();
  const apiKey = process.env.GEMINI_API_KEY?.trim();

  if (!apiKey) {
    return {
      analyzed: false,
      matched: false,
      aiAvailable: false,
      isValidReceipt: false,
      amountMatched: false,
      destinationMatched: false,
      detectedAmountCop: null,
      detectedMessage: '',
      detectedDestination: '',
      detectedStatus: 'unverified',
      confidence: 0,
      reason: 'El verificador automático IA no está configurado en el servidor (GEMINI_API_KEY). El administrador validará el comprobante.',
      summary: 'Análisis automático no disponible en este entorno.',
      analyzedAt,
    };
  }

  try {
    const base64Data = fs.readFileSync(params.filePath).toString('base64');
    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });

    const mediaPart =
      params.mimeType === 'application/pdf'
        ? {
            type: 'document' as const,
            mime_type: 'application/pdf' as const,
            data: base64Data,
          }
        : {
            type: 'image' as const,
            mime_type: params.mimeType,
            data: base64Data,
          };

    const promptText = [
      'Eres un auditor automático de comprobantes de transferencia en Colombia (Bre-B, Nequi, Bancolombia, Daviplata, Dale, Nu, Lulo, PSE).',
      'Analiza el comprobante adjunto con precisión absoluta sin inventar datos que no aparezcan visibles:',
      `1. Verifica si es un comprobante real de transferencia bancaria o billetera digital en Colombia (is_valid_receipt).`,
      `2. Extrae el valor total transferido en pesos colombianos como entero sin decimales ni puntos (detected_amount_cop). Ejemplo: "$ 15.500,00" -> 15500. Si no es legible, usa 0.`,
      `3. Extrae exactamente la llave Bre-B, cuenta o destinatario visible en el comprobante (detected_destination), prestando especial atención a llaves como "${params.expectedBrebKey}". Si no aparece visible, deja "".`,
      `4. Extrae cualquier referencia o descripción visible si existe (detected_message), o "" si no aplica.`,
      `5. Extrae el estado visible de la transacción (detected_status): por ejemplo "exitosa", "realizada", "aprobada", "pendiente", "rechazada".`,
      `6. Indica nivel de confianza de 0 a 100 (confidence) y un resumen corto en español (summary).`,
    ].join('\n');

    const interaction = await ai.interactions.create({
      model: 'gemini-4-hydrogen',
      input: [
        { type: 'text', text: promptText },
        mediaPart,
      ],
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            is_valid_receipt: {
              type: 'boolean',
              description: 'Verdadero solo si corresponde a un comprobante de transferencia bancaria o billetera digital válido.',
            },
            detected_amount_cop: {
              type: 'number',
              description: 'Monto entero transferido en COP (sin decimales ni símbolos), o 0 si no es visible.',
            },
            detected_destination: {
              type: 'string',
              description: 'Llave Bre-B, cuenta o destinatario visible en el comprobante.',
            },
            detected_message: {
              type: 'string',
              description: 'Referencia o nota opcional visible en el comprobante.',
            },
            detected_status: {
              type: 'string',
              description: 'Estado de la transferencia visible en el comprobante.',
            },
            confidence: {
              type: 'number',
              description: 'Confianza de lectura entre 0 y 100.',
            },
            summary: {
              type: 'string',
              description: 'Resumen breve en español de los datos leídos del comprobante.',
            },
          },
          required: [
            'is_valid_receipt',
            'detected_amount_cop',
            'detected_destination',
            'detected_message',
            'detected_status',
            'confidence',
            'summary',
          ],
        },
      },
      store: false,
    });

    const rawJson = extractInteractionText(interaction as { outputs?: Array<{ type?: string; text?: string }> });
    if (!rawJson) {
      return {
        analyzed: false,
        matched: false,
        aiAvailable: true,
        isValidReceipt: false,
        amountMatched: false,
        destinationMatched: false,
        detectedAmountCop: null,
        detectedMessage: '',
        detectedDestination: '',
        detectedStatus: 'unreadable',
        confidence: 0,
        reason: 'No fue posible leer el comprobante con claridad. Pasó a revisión manual.',
        summary: 'El comprobante no pudo ser leído con claridad.',
        analyzedAt,
      };
    }

    const parsed = JSON.parse(rawJson) as {
      is_valid_receipt?: boolean;
      detected_amount_cop?: number;
      detected_destination?: string;
      detected_message?: string;
      detected_status?: string;
      confidence?: number;
      summary?: string;
    };

    const isValidReceipt = Boolean(parsed.is_valid_receipt);
    const detectedAmount =
      typeof parsed.detected_amount_cop === 'number' && Number.isFinite(parsed.detected_amount_cop)
        ? Math.round(parsed.detected_amount_cop)
        : 0;
    const detectedDestination = String(parsed.detected_destination || '').trim().slice(0, 120);
    const detectedMessage = String(parsed.detected_message || '').trim().slice(0, 200);
    const detectedStatus = String(parsed.detected_status || '').trim().slice(0, 60);
    const confidence =
      typeof parsed.confidence === 'number' && Number.isFinite(parsed.confidence)
        ? Math.max(0, Math.min(100, Math.round(parsed.confidence)))
        : 0;
    const summary = String(parsed.summary || '').trim().slice(0, 240);

    const statusOk = !/rechaz|fallid|cancel|anula|revers|pendiente|declin/i.test(detectedStatus);
    const amountMatched =
      detectedAmount > 0 && Math.abs(detectedAmount - params.expectedAmountCop) <= 50;

    const normalizedExpectedKey = normalizeAlnum(params.expectedBrebKey);
    const normalizedDest = normalizeAlnum(detectedDestination);
    const normalizedSummary = normalizeAlnum(summary);
    const destinationMatched = Boolean(
      normalizedExpectedKey.length > 0 &&
        (normalizedDest.includes(normalizedExpectedKey) ||
          normalizedSummary.includes(normalizedExpectedKey))
    );

    const matched = Boolean(
      isValidReceipt &&
        statusOk &&
        amountMatched &&
        destinationMatched &&
        confidence >= 55
    );

    const reasons: string[] = [];
    if (!isValidReceipt) reasons.push('no parece un comprobante bancario válido');
    if (!statusOk) reasons.push(`estado reportado "${detectedStatus}"`);
    if (!destinationMatched) {
      reasons.push(
        detectedDestination
          ? `la llave/destinatario detectado ("${detectedDestination}") no coincide con ${params.expectedBrebKey}`
          : `no se visualiza la llave Bre-B ${params.expectedBrebKey} en el comprobante`
      );
    }
    if (!amountMatched) {
      reasons.push(
        detectedAmount > 0
          ? `el precio detectado ($${detectedAmount.toLocaleString('es-CO')} COP) no coincide con $${params.expectedAmountCop.toLocaleString('es-CO')} COP`
          : 'no se pudo leer el precio transferido'
      );
    }
    if (confidence < 55 && reasons.length === 0) {
      reasons.push('la imagen no tiene suficiente nitidez para aprobación automática');
    }

    const reason = matched
      ? `Coinciden la llave Bre-B (${params.expectedBrebKey}) y el precio exacto ($${params.expectedAmountCop.toLocaleString('es-CO')} COP).`
      : `Enviado a revisión manual: ${reasons.join('; ')}.`;

    return {
      analyzed: true,
      matched,
      aiAvailable: true,
      isValidReceipt,
      amountMatched,
      destinationMatched,
      detectedAmountCop: detectedAmount > 0 ? detectedAmount : null,
      detectedMessage,
      detectedDestination,
      detectedStatus: detectedStatus || 'desconocido',
      confidence,
      reason,
      summary: summary || reason,
      analyzedAt,
    };
  } catch (err) {
    console.error('Error analizando comprobante Bre-B con Gemini:', err);
    return {
      analyzed: false,
      matched: false,
      aiAvailable: true,
      isValidReceipt: false,
      amountMatched: false,
      destinationMatched: false,
      detectedAmountCop: null,
      detectedMessage: '',
      detectedDestination: '',
      detectedStatus: 'error',
      confidence: 0,
      reason: 'No se pudo completar el análisis automático en este momento. El administrador validará el comprobante.',
      summary: 'Análisis automático no disponible temporalmente; revisión manual asignada.',
      analyzedAt,
    };
  }
}

export async function analyzeBinanceProofDocument(params: {
  filePath: string;
  mimeType: string;
  expectedAmountUsdt: number;
  expectedTargets: string[];
}): Promise<ProofAnalysisResult & { detectedAmountUsdt: number | null; detectedTxId: string }> {
  const analyzedAt = new Date().toISOString();
  const apiKey = process.env.GEMINI_API_KEY?.trim();

  if (!apiKey) {
    return {
      analyzed: false,
      matched: false,
      aiAvailable: false,
      isValidReceipt: false,
      amountMatched: false,
      destinationMatched: false,
      detectedAmountCop: null,
      detectedAmountUsdt: null,
      detectedTxId: '',
      detectedMessage: '',
      detectedDestination: '',
      detectedStatus: 'unverified',
      confidence: 0,
      reason: 'El verificador automático IA no está configurado (GEMINI_API_KEY). El administrador validará el comprobante.',
      summary: 'Análisis automático no disponible en este entorno.',
      analyzedAt,
    };
  }

  const cleanTargets = params.expectedTargets.map((t) => t.trim()).filter(Boolean);

  try {
    const base64Data = fs.readFileSync(params.filePath).toString('base64');
    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });

    const mediaPart =
      params.mimeType === 'application/pdf'
        ? {
            type: 'document' as const,
            mime_type: 'application/pdf' as const,
            data: base64Data,
          }
        : {
            type: 'image' as const,
            mime_type: params.mimeType,
            data: base64Data,
          };

    const promptText = [
      'Eres un auditor automático de comprobantes de pago en Binance Pay / transferencias USDT (TRC20, BEP20, Binance UID, Binance Pay ID).',
      'Analiza el comprobante adjunto con precisión absoluta sin inventar datos:',
      '1. Verifica si es un comprobante real de Binance Pay, transferencia interna de Binance o envío de USDT (is_valid_receipt).',
      '2. Extrae el monto exacto enviado en USDT/USD como número decimal (detected_amount_usdt), ej: 5.42. Si no es legible, usa 0.',
      `3. Extrae exactamente el Binance Pay ID, UID, correo o dirección de wallet destino visible (detected_destination). Destinos esperados: ${cleanTargets.join(', ') || 'Binance Pay BooyahDrop'}.`,
      '4. Extrae el Order ID, Pay ID o TXID visible si aparece (detected_tx_id), o "".',
      '5. Extrae el estado visible (detected_status): por ejemplo "Successful", "Completed", "Exitosa", "Pending", "Failed".',
      '6. Indica nivel de confianza de 0 a 100 (confidence) y resumen corto en español (summary).',
    ].join('\n');

    const interaction = await ai.interactions.create({
      model: 'gemini-4-hydrogen',
      input: [
        { type: 'text', text: promptText },
        mediaPart,
      ],
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            is_valid_receipt: { type: 'boolean' },
            detected_amount_usdt: { type: 'number' },
            detected_destination: { type: 'string' },
            detected_tx_id: { type: 'string' },
            detected_status: { type: 'string' },
            confidence: { type: 'number' },
            summary: { type: 'string' },
          },
          required: [
            'is_valid_receipt',
            'detected_amount_usdt',
            'detected_destination',
            'detected_tx_id',
            'detected_status',
            'confidence',
            'summary',
          ],
        },
      },
      store: false,
    });

    const rawJson = extractInteractionText(interaction as { outputs?: Array<{ type?: string; text?: string }> });
    if (!rawJson) {
      return {
        analyzed: false,
        matched: false,
        aiAvailable: true,
        isValidReceipt: false,
        amountMatched: false,
        destinationMatched: false,
        detectedAmountCop: null,
        detectedAmountUsdt: null,
        detectedTxId: '',
        detectedMessage: '',
        detectedDestination: '',
        detectedStatus: 'unreadable',
        confidence: 0,
        reason: 'No se pudo leer con claridad el comprobante de Binance. Pasó a revisión manual.',
        summary: 'Comprobante Binance ilegible; enviado a revisión manual.',
        analyzedAt,
      };
    }

    const parsed = JSON.parse(rawJson) as {
      is_valid_receipt?: boolean;
      detected_amount_usdt?: number;
      detected_destination?: string;
      detected_tx_id?: string;
      detected_status?: string;
      confidence?: number;
      summary?: string;
    };

    const isValidReceipt = Boolean(parsed.is_valid_receipt);
    const detectedAmountUsdt =
      typeof parsed.detected_amount_usdt === 'number' && Number.isFinite(parsed.detected_amount_usdt)
        ? Number(parsed.detected_amount_usdt.toFixed(4))
        : 0;
    const detectedDestination = String(parsed.detected_destination || '').trim().slice(0, 140);
    const detectedTxId = String(parsed.detected_tx_id || '').trim().slice(0, 140);
    const detectedStatus = String(parsed.detected_status || '').trim().slice(0, 60);
    const confidence =
      typeof parsed.confidence === 'number' && Number.isFinite(parsed.confidence)
        ? Math.max(0, Math.min(100, Math.round(parsed.confidence)))
        : 0;
    const summary = String(parsed.summary || '').trim().slice(0, 240);

    const statusOk = !/fail|reject|cancel|pend|processing|error|rechaz|fallid/i.test(detectedStatus);
    const amountMatched =
      detectedAmountUsdt > 0 && Math.abs(detectedAmountUsdt - params.expectedAmountUsdt) <= 0.05;

    const normalizedDest = normalizeAlnum(detectedDestination);
    const normalizedSummary = normalizeAlnum(summary);
    const destinationMatched =
      cleanTargets.length === 0
        ? Boolean(normalizedDest)
        : cleanTargets.some((t) => {
            const normTarget = normalizeAlnum(t);
            return (
              normTarget.length > 0 &&
              (normalizedDest.includes(normTarget) || normalizedSummary.includes(normTarget))
            );
          });

    const matched = Boolean(
      isValidReceipt && statusOk && amountMatched && destinationMatched && confidence >= 55
    );

    const reasons: string[] = [];
    if (!isValidReceipt) reasons.push('no parece un comprobante válido de Binance Pay / USDT');
    if (!statusOk) reasons.push(`estado reportado "${detectedStatus}"`);
    if (!destinationMatched) {
      reasons.push(
        detectedDestination
          ? `el destino detectado ("${detectedDestination}") no coincide con la cuenta Binance configurada`
          : 'no se visualiza el ID de Binance o wallet destino en la captura'
      );
    }
    if (!amountMatched) {
      reasons.push(
        detectedAmountUsdt > 0
          ? `el monto detectado (${detectedAmountUsdt} USDT) no coincide con ${params.expectedAmountUsdt.toFixed(2)} USDT`
          : 'no se pudo leer el monto en USDT'
      );
    }

    const reason = matched
      ? `Pago Binance verificado automáticamente (${params.expectedAmountUsdt.toFixed(2)} USDT).`
      : `Enviado a revisión manual: ${reasons.join('; ') || 'verificación manual requerida'}.`;

    return {
      analyzed: true,
      matched,
      aiAvailable: true,
      isValidReceipt,
      amountMatched,
      destinationMatched,
      detectedAmountCop: null,
      detectedAmountUsdt: detectedAmountUsdt > 0 ? detectedAmountUsdt : null,
      detectedTxId,
      detectedMessage: detectedTxId,
      detectedDestination,
      detectedStatus: detectedStatus || 'desconocido',
      confidence,
      reason,
      summary: summary || reason,
      analyzedAt,
    };
  } catch (err) {
    console.error('Error analizando comprobante Binance con Gemini:', err);
    return {
      analyzed: false,
      matched: false,
      aiAvailable: true,
      isValidReceipt: false,
      amountMatched: false,
      destinationMatched: false,
      detectedAmountCop: null,
      detectedAmountUsdt: null,
      detectedTxId: '',
      detectedMessage: '',
      detectedDestination: '',
      detectedStatus: 'error',
      confidence: 0,
      reason: 'No se pudo completar el análisis automático de Binance. Pasó a revisión manual.',
      summary: 'Análisis automático no disponible temporalmente; revisión manual asignada.',
      analyzedAt,
    };
  }
}
