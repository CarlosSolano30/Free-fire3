import crypto from 'node:crypto';
import fs from 'node:fs';
import { GoogleGenAI } from '@google/genai';

export interface ProofAnalysisResult {
  analyzed: boolean;
  matched: boolean;
  aiAvailable: boolean;
  isValidReceipt: boolean;
  amountMatched: boolean;
  messageMatched: boolean;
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

const VERIFICATION_WORDS = [
  'RAYO',
  'SOL',
  'ORO',
  'LUZ',
  'FUEGO',
  'NOVA',
  'TITAN',
  'DELTA',
  'BRAVO',
  'ASTRO',
  'CIELO',
  'TIGRE',
  'LOBO',
  'LLAMA',
  'FENIX',
  'TORRE',
  'PULSO',
  'CRISTAL',
] as const;

export function generateRandomVerificationMessage(): string {
  const digits = crypto.randomInt(1000, 10000);
  const word = VERIFICATION_WORDS[crypto.randomInt(0, VERIFICATION_WORDS.length)];
  return `BD-${digits}-${word}`;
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

function checkMessageMatches(expectedMessage: string, detectedMessage: string, summary: string): boolean {
  const expectedNorm = normalizeAlnum(expectedMessage);
  if (!expectedNorm) return false;

  const detectedNorm = normalizeAlnum(detectedMessage);
  const summaryNorm = normalizeAlnum(summary);
  const combinedNorm = `${detectedNorm}${summaryNorm}`;

  if (detectedNorm.includes(expectedNorm) || summaryNorm.includes(expectedNorm)) {
    return true;
  }

  const parts = expectedMessage
    .toUpperCase()
    .split('-')
    .map((p) => normalizeAlnum(p))
    .filter(Boolean);

  if (parts.length === 3) {
    const [, digitsPart, wordPart] = parts;
    if (
      digitsPart &&
      wordPart &&
      combinedNorm.includes(digitsPart) &&
      combinedNorm.includes(wordPart)
    ) {
      return true;
    }
  }

  return false;
}

export async function analyzeBrebProofDocument(params: {
  filePath: string;
  mimeType: string;
  expectedAmountCop: number;
  expectedMessage: string;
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
      messageMatched: false,
      destinationMatched: true,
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
      `3. Extrae la llave, cuenta o destinatario visible (detected_destination), por ejemplo "${params.expectedBrebKey}".`,
      `4. Extrae exactamente el texto que aparece en el campo Mensaje, Descripción, Concepto, Nota o Referencia del comprobante (detected_message). Busca especialmente códigos tipo "${params.expectedMessage}".`,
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
              description: 'Llave, cuenta o destinatario visible en el comprobante.',
            },
            detected_message: {
              type: 'string',
              description: 'Mensaje, descripción, concepto o nota escrita en el comprobante.',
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
        messageMatched: false,
        destinationMatched: true,
        detectedAmountCop: null,
        detectedMessage: '',
        detectedDestination: '',
        detectedStatus: 'unreadable',
        confidence: 0,
        reason: 'No fue posible extraer texto del comprobante. Pasó a revisión manual.',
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
    const messageMatched = checkMessageMatches(params.expectedMessage, detectedMessage, summary);

    const normalizedExpectedKey = normalizeAlnum(params.expectedBrebKey);
    const normalizedDest = normalizeAlnum(detectedDestination);
    const hasDifferentAtHandle =
      /@[a-z0-9._-]{3,}/i.test(detectedDestination) &&
      normalizedExpectedKey.length > 0 &&
      !normalizedDest.includes(normalizedExpectedKey);
    const destinationMatched = !hasDifferentAtHandle;

    const matched = Boolean(
      isValidReceipt &&
        statusOk &&
        amountMatched &&
        messageMatched &&
        destinationMatched &&
        confidence >= 55
    );

    const reasons: string[] = [];
    if (!isValidReceipt) reasons.push('no parece un comprobante bancario válido');
    if (!statusOk) reasons.push(`estado reportado "${detectedStatus}"`);
    if (!amountMatched) {
      reasons.push(
        detectedAmount > 0
          ? `el monto detectado ($${detectedAmount.toLocaleString('es-CO')} COP) no coincide con $${params.expectedAmountCop.toLocaleString('es-CO')} COP`
          : 'no se pudo leer el monto transferido'
      );
    }
    if (!messageMatched) {
      reasons.push(
        detectedMessage
          ? `el mensaje leído ("${detectedMessage}") no coincide con "${params.expectedMessage}"`
          : `no aparece el mensaje de verificación "${params.expectedMessage}"`
      );
    }
    if (!destinationMatched) {
      reasons.push(`el destinatario ("${detectedDestination}") no corresponde a ${params.expectedBrebKey}`);
    }
    if (confidence < 55 && reasons.length === 0) {
      reasons.push('la imagen no tiene suficiente nitidez para aprobación automática');
    }

    const reason = matched
      ? `Coincide monto ($${params.expectedAmountCop.toLocaleString('es-CO')} COP) y mensaje de verificación (${params.expectedMessage}).`
      : `Enviado a revisión manual: ${reasons.join('; ')}.`;

    return {
      analyzed: true,
      matched,
      aiAvailable: true,
      isValidReceipt,
      amountMatched,
      messageMatched,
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
      messageMatched: false,
      destinationMatched: true,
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
