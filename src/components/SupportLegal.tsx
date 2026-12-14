import React, { useState } from 'react';

export function SupportLegalView() {
  const [tab, setTab] = useState<'faq' | 'terminos' | 'reembolsos' | 'sorteo' | 'contacto'>('faq');

  return (
    <div className="mx-auto max-w-[960px] px-4 sm:px-6 py-8 sm:py-12 space-y-6">
      <div>
        <h1 className="font-display text-3xl font-bold text-slate-950 dark:text-white">
          Centro de Ayuda, Términos y Reglamento
        </h1>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
          Información transparente sobre entregas, reembolsos, sorteos y canales de atención en Colombia.
        </p>
      </div>

      <div className="flex flex-wrap gap-2">
        {[
          { id: 'faq' as const, label: 'Preguntas Frecuentes' },
          { id: 'terminos' as const, label: 'Términos de Servicio' },
          { id: 'reembolsos' as const, label: 'Política de Reembolsos' },
          { id: 'sorteo' as const, label: 'Reglamento del Sorteo' },
          { id: 'contacto' as const, label: 'Contacto' },
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`min-h-[42px] rounded-xl px-4 py-2 text-xs font-semibold transition-colors ${
              tab === t.id
                ? 'bg-orange-500 text-white'
                : 'border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#11151E] text-slate-700 dark:text-slate-300'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      <article className="rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#11151E] p-6 sm:p-8 space-y-5 text-sm leading-relaxed text-slate-700 dark:text-slate-300">
        {tab === 'faq' && (
          <div className="space-y-4">
            <h2 className="font-display text-xl font-bold text-slate-950 dark:text-white">
              Preguntas Frecuentes
            </h2>
            <div>
              <h3 className="font-semibold text-slate-950 dark:text-white">
                ¿Cuánto tarda en llegar mi recarga de Free Fire?
              </h3>
              <p className="mt-1">
                Al realizar tu transferencia por Bre-B a la llave oficial @CSO881 y subir el comprobante, un administrador valida el pago y la entrega automática en tu ID se dispara en segundos.
              </p>
            </div>
            <div>
              <h3 className="font-semibold text-slate-950 dark:text-white">
                ¿Necesito ingresar mi correo o número telefónico para recargar?
              </h3>
              <p className="mt-1">
                No. Solo necesitas verificar tu ID numérico de Free Fire para confirmar tu nick, transferir por Bre-B y adjuntar tu comprobante.
              </p>
            </div>
            <div>
              <h3 className="font-semibold text-slate-950 dark:text-white">
                ¿Qué son las Fichas y cómo se usan?
              </h3>
              <p className="mt-1">
                Son puntos promocionales registrados en un libro mayor inmutable. Se obtienen con compras completadas, racha diaria, ruleta gratis y minijuegos verificados, y se canjean por paquetes reales de diamantes en la Tienda de Canje.
              </p>
            </div>
          </div>
        )}

        {tab === 'terminos' && (
          <div className="space-y-3">
            <h2 className="font-display text-xl font-bold text-slate-950 dark:text-white">
              Términos y Condiciones — Colombia
            </h2>
            <p>
              BooyahDrop actúa como plataforma comercializadora en pesos colombianos (COP) de recargas digitales para Free Fire (regiones Colombia y LATAM). Al verificar tu ID de jugador y confirmar tu nick, declaras que la cuenta receptora te pertenece o está autorizada por su titular.
            </p>
            <p>
              Por seguridad antifraude, el sistema limita los pedidos a un máximo de 3 órdenes por hora por ID de jugador y por dirección IP. Ninguna orden se marca como pagada sin validación explícita del administrador sobre un comprobante Bre-B válido.
            </p>
          </div>
        )}

        {tab === 'reembolsos' && (
          <div className="space-y-3">
            <h2 className="font-display text-xl font-bold text-slate-950 dark:text-white">
              Política de Reembolsos
            </h2>
            <p>
              Una vez acreditados los diamantes en el ID de jugador confirmado por el cliente, la recarga es irreversible y no admite devolución por tratarse de un bien digital de consumo inmediato.
            </p>
            <p>
              Si el pago fue aprobado pero el proveedor presenta falla técnica definitiva tras los reintentos automáticos y la revisión manual, el equipo procesará el reembolso total en COP al mismo medio origen en un plazo máximo de 48 horas hábiles.
            </p>
          </div>
        )}

        {tab === 'sorteo' && (
          <div className="space-y-3">
            <h2 className="font-display text-xl font-bold text-slate-950 dark:text-white">
              Reglamento Oficial del Sorteo Semanal
            </h2>
            <p>
              <strong>No requiere compra:</strong> Cualquier usuario mayor de edad o con autorización de su representante puede obtener 1 ticket gratuito por sorteo semanal directamente desde la sección Dinámicas presionando "Participar sin compra".
            </p>
            <p>
              Adicionalmente, cada compra completada otorga 1 ticket por cada $10.000 COP facturados. El ganador se selecciona determinísticamente mediante hash SHA-256 sobre la semilla pública publicada antes del cierre y el listado ordenado de tickets.
            </p>
          </div>
        )}

        {tab === 'contacto' && (
          <div className="space-y-3">
            <h2 className="font-display text-xl font-bold text-slate-950 dark:text-white">
              Canales de Soporte Colombia
            </h2>
            <p>
              Horario de verificación de pagos Bre-B y soporte técnico: todos los días de 8:00 a.m. a 11:00 p.m. hora Colombia (COT).
            </p>
            <p className="font-mono-num">
              Correo soporte: soporte@booyahdrop.co · Llave Bre-B oficial: @CSO881
            </p>
          </div>
        )}
      </article>
    </div>
  );
}
