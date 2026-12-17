import React, { useEffect, useState } from 'react';
import { Check, Copy, Eye, Gem, Lock, Mail, Scale, ShieldCheck } from 'lucide-react';
import { useToast } from '../contexts/ToastContext';
import { copyToClipboard } from '../utils/clipboard';
import { playTone } from '../utils/sound';

export type SupportTabId =
  | 'sobre_nosotros'
  | 'faq'
  | 'terminos'
  | 'reembolsos'
  | 'sorteo'
  | 'contacto';

interface SupportLegalProps {
  initialTab?: SupportTabId;
}

const OFFICIAL_SUPPORT_EMAIL = 'soporte@booyahdrop.com';

export function SupportLegalView({ initialTab = 'faq' }: SupportLegalProps) {
  const { showToast } = useToast();
  const [tab, setTab] = useState<SupportTabId>(initialTab);
  const [copiedEmail, setCopiedEmail] = useState(false);

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  const handleCopyEmail = async () => {
    const ok = await copyToClipboard(OFFICIAL_SUPPORT_EMAIL);
    if (!ok) {
      playTone('error');
      showToast({ title: 'No se pudo copiar el correo', variant: 'error' });
      return;
    }
    setCopiedEmail(true);
    playTone('click');
    showToast({
      title: 'Correo oficial copiado',
      description: OFFICIAL_SUPPORT_EMAIL,
      variant: 'success',
      dedupeKey: 'copy-action',
    });
    setTimeout(() => setCopiedEmail(false), 1800);
  };

  return (
    <div className="mx-auto max-w-[960px] px-4 sm:px-6 py-8 sm:py-12 space-y-6">
      <div>
        <h1 className="font-display text-3xl font-bold text-slate-950 dark:text-white">
          {tab === 'sobre_nosotros'
            ? 'Sobre Nosotros y Transparencia'
            : 'Centro de Ayuda, Términos y Reglamento'}
        </h1>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
          Información clara y honesta sobre quiénes somos, el origen de los diamantes, entregas, reembolsos y contacto oficial:{' '}
          <a
            href={`mailto:${OFFICIAL_SUPPORT_EMAIL}`}
            className="font-mono-num font-semibold text-orange-500 hover:underline"
          >
            {OFFICIAL_SUPPORT_EMAIL}
          </a>
        </p>
      </div>

      <div className="flex flex-wrap gap-2">
        {[
          { id: 'sobre_nosotros' as const, label: 'Sobre nosotros' },
          { id: 'faq' as const, label: 'Preguntas Frecuentes' },
          { id: 'terminos' as const, label: 'Términos de Servicio' },
          { id: 'reembolsos' as const, label: 'Política de Reembolsos' },
          { id: 'sorteo' as const, label: 'Reglamento del Sorteo' },
          { id: 'contacto' as const, label: 'Contacto' },
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => {
              playTone('click');
              setTab(t.id);
            }}
            className={`min-h-[42px] rounded-xl px-4 py-2 text-xs font-semibold transition-colors ${
              tab === t.id
                ? 'bg-orange-500 text-white'
                : 'border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#11151E] text-slate-700 dark:text-slate-300 hover:border-orange-500/40'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      <article className="rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#11151E] p-6 sm:p-8 space-y-6 text-sm leading-relaxed text-slate-700 dark:text-slate-300">
        {tab === 'sobre_nosotros' && (
          <div className="space-y-6">
            <div className="rounded-2xl border border-orange-500/30 bg-orange-500/10 p-5 space-y-2">
              <div className="flex items-center gap-2 text-orange-600 dark:text-orange-400 font-bold text-xs uppercase tracking-wider">
                <Scale className="h-4 w-4 shrink-0" />
                <span>Transparencia total con nuestra comunidad</span>
              </div>
              <h2 className="font-display text-xl sm:text-2xl font-bold text-slate-950 dark:text-white">
                Revendedores independientes de diamantes y tarjetas digitales
              </h2>
              <p className="text-slate-700 dark:text-slate-200">
                En <strong>BooyahDrop Colombia</strong> hablamos con total franqueza desde el primer día: somos{' '}
                <strong>revendedores de diamantes y tarjetas digitales no autorizadas oficialmente</strong> por el desarrollador del videojuego (no somos tienda oficial ni representamos a la compañía creadora del juego). Sin embargo,{' '}
                <strong>trabajamos de forma 100% legal, honesta y transparente</strong> en cada operación.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#090B10] p-5 space-y-2.5">
                <div className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-sky-500/15 text-sky-500">
                  <Gem className="h-5 w-5" />
                </div>
                <h3 className="font-display text-base font-bold text-slate-950 dark:text-white">
                  ¿De dónde salen los diamantes?
                </h3>
                <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300">
                  Todos los diamantes, pases y tarjetas digitales que entregamos provienen de{' '}
                  <strong>redes mayoristas internacionales y canales comerciales legítimos de distribución digital</strong>{' '}
                  (pines prepago lícitos y recargas directas por ID adquiridas legalmente al por mayor). Por acuerdos comerciales y confidencialidad operativa no divulgamos el nombre de nuestros aliados mayoristas, pero garantizamos que cada diamante tiene origen lícito.
                </p>
              </div>

              <div className="rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#090B10] p-5 space-y-2.5">
                <div className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-500">
                  <ShieldCheck className="h-5 w-5" />
                </div>
                <h3 className="font-display text-base font-bold text-slate-950 dark:text-white">
                  Trabajo legal, limpio y sin riesgos
                </h3>
                <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300">
                  Jamás utilizamos tarjetas clonadas, reembolsos fraudulentos, bots ni métodos que pongan en riesgo tu cuenta. Al adquirir inventario por volumen de manera legítima, podemos convertir los precios a pesos colombianos (COP) sin comisiones ocultas y con respaldo ante cualquier novedad técnica.
                </p>
              </div>

              <div className="rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#090B10] p-5 space-y-2.5">
                <div className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-blue-500/15 text-blue-500">
                  <Lock className="h-5 w-5" />
                </div>
                <h3 className="font-display text-base font-bold text-slate-950 dark:text-white">
                  Tu cuenta nunca se comparte
                </h3>
                <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300">
                  Nunca solicitamos tu correo electrónico, teléfono ni contraseña del juego. Solo validamos tu <strong>ID numérico de Free Fire</strong> para confirmar tu nick antes de pagar y acreditar los diamantes directamente.
                </p>
              </div>

              <div className="rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#090B10] p-5 space-y-2.5">
                <div className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-orange-500/15 text-orange-500">
                  <Eye className="h-5 w-5" />
                </div>
                <h3 className="font-display text-base font-bold text-slate-950 dark:text-white">
                  Trazabilidad de pago y entrega
                </h3>
                <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300">
                  Cada compra genera un código único (<span className="font-mono-num font-semibold">BD-...</span>) y un mensaje de verificación aleatorio, se paga por Bre-B a <span className="font-mono-num font-semibold">@CSO881</span>, se valida automáticamente con análisis del comprobante y queda registrada en tu <strong>Historial ID</strong>. Atención directa en{' '}
                  <a href={`mailto:${OFFICIAL_SUPPORT_EMAIL}`} className="font-mono-num font-semibold text-orange-500 hover:underline">
                    {OFFICIAL_SUPPORT_EMAIL}
                  </a>.
                </p>
              </div>
            </div>

            <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-5 py-4 text-xs sm:text-sm text-emerald-800 dark:text-emerald-200">
              <strong>Compromiso BooyahDrop:</strong> Si realizaste un pago válido por Bre-B y por alguna razón técnica definitiva no se logra acreditar la recarga en tu ID, te devolvemos el 100% de tu dinero en COP al mismo medio de origen.
            </div>
          </div>
        )}

        {tab === 'faq' && (
          <div className="space-y-4">
            <h2 className="font-display text-xl font-bold text-slate-950 dark:text-white">
              Preguntas Frecuentes
            </h2>
            <div>
              <h3 className="font-semibold text-slate-950 dark:text-white">
                ¿Cuánto tarda en llegar mi recarga de Free Fire o tarjeta digital?
              </h3>
              <p className="mt-1">
                Al transferir por Bre-B a la llave oficial @CSO881 incluyendo el mensaje aleatorio de verificación en la nota/concepto, la página analiza tu comprobante y, si el monto y el mensaje coinciden, aprueba y despacha tu pedido automáticamente en segundos.
              </p>
            </div>
            <div>
              <h3 className="font-semibold text-slate-950 dark:text-white">
                ¿Necesito ingresar mi correo o número telefónico para recargar?
              </h3>
              <p className="mt-1">
                No. Solo necesitas verificar tu ID numérico de jugador para confirmar tu cuenta, transferir por Bre-B con el mensaje de verificación y adjuntar tu comprobante.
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
              BooyahDrop actúa como plataforma revendedora independiente en pesos colombianos (COP) de recargas digitales y tarjetas para múltiples juegos y regiones. Al verificar tu ID de jugador y confirmar tu nick, declaras que la cuenta receptora te pertenece o está autorizada por su titular.
            </p>
            <p>
              Por seguridad antifraude, el sistema limita los pedidos a un máximo de 3 órdenes por hora por ID de jugador y por dirección IP. Ninguna orden se marca como pagada sin validación automática o manual del comprobante Bre-B válido.
            </p>
          </div>
        )}

        {tab === 'reembolsos' && (
          <div className="space-y-3">
            <h2 className="font-display text-xl font-bold text-slate-950 dark:text-white">
              Política de Reembolsos
            </h2>
            <p>
              Una vez acreditados los diamantes en el ID de jugador confirmado por el cliente o entregado el PIN digital, la operación es irreversible y no admite devolución por tratarse de un bien digital de consumo inmediato.
            </p>
            <p>
              Si el pago fue aprobado pero el despacho presenta falla técnica definitiva tras los reintentos automáticos y la revisión manual, el equipo procesará el reembolso total en COP al mismo medio origen en un plazo máximo de 48 horas hábiles.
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
          <div className="space-y-5">
            <h2 className="font-display text-xl font-bold text-slate-950 dark:text-white">
              Canales Oficiales de Soporte Colombia
            </h2>
            <p>
              Horario de verificación manual de pagos Bre-B y soporte técnico: todos los días de 8:00 a.m. a 11:00 p.m. hora Colombia (COT). La verificación automática de comprobantes Bre-B opera 24/7.
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="rounded-xl border border-orange-500/35 bg-orange-500/10 p-4 space-y-2">
                <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-orange-600 dark:text-orange-400">
                  <Mail className="h-4 w-4" />
                  <span>Correo oficial de la plataforma</span>
                </div>
                <a
                  href={`mailto:${OFFICIAL_SUPPORT_EMAIL}`}
                  className="block font-mono-num text-base font-extrabold text-slate-950 dark:text-white hover:text-orange-500 break-all"
                >
                  {OFFICIAL_SUPPORT_EMAIL}
                </a>
                <button
                  type="button"
                  onClick={() => void handleCopyEmail()}
                  className="min-h-[38px] inline-flex items-center gap-1.5 rounded-lg bg-orange-500 px-3 py-1.5 text-xs font-semibold text-white hover:bg-orange-600 transition-colors"
                >
                  {copiedEmail ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  {copiedEmail ? 'Correo copiado' : 'Copiar correo'}
                </button>
              </div>

              <div className="rounded-xl border border-blue-500/30 bg-blue-500/10 p-4 space-y-1.5">
                <p className="text-xs font-bold uppercase tracking-wider text-blue-600 dark:text-blue-400">
                  Llave Bre-B oficial en Colombia
                </p>
                <p className="font-mono-num text-xl font-extrabold text-slate-950 dark:text-white">
                  @CSO881
                </p>
                <p className="text-xs text-slate-600 dark:text-slate-300">
                  Incluye siempre tu mensaje aleatorio de verificación al realizar tu transferencia para acreditación automática.
                </p>
              </div>
            </div>
          </div>
        )}
      </article>
    </div>
  );
}
