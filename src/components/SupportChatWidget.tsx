import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Bot, MessageCircle, Send, Sparkles, X } from 'lucide-react';
import { apiFetch } from '../utils/api';
import { playTone } from '../utils/sound';

interface ChatMessage {
  id: string;
  role: 'user' | 'model';
  text: string;
  isError?: boolean;
}

const QUICK_PROMPTS = [
  '¿Cómo pago con Bre-B?',
  '¿Cómo verifico mi ID?',
  '¿Cómo veo mi historial por ID?',
  '¿Cómo canjeo mis Fichas?',
];

export function SupportChatWidget() {
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: 'welcome',
      role: 'model',
      text: '¡Hola! Soy el asistente de BooyahDrop. Pregúntame sobre pagos por Bre-B (@CSO881), precios en COP, Fichas o escríbeme tu ID o código BD-... para consultar tu orden. Soporte directo: soporte@booyahdrop.com.',
    },
  ]);
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' });
  }, [messages, open, sending]);

  const sendMessage = async (rawText: string) => {
    const clean = rawText.trim();
    if (!clean || sending) return;

    playTone('click');
    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      text: clean,
    };

    const historyForApi = messages
      .filter((m) => !m.isError && m.id !== 'welcome')
      .slice(-8)
      .map((m) => ({ role: m.role, text: m.text }));

    setMessages((prev) => [...prev, userMsg]);
    setInput('');
    setSending(true);

    const res = await apiFetch<{ ok?: boolean; reply?: string; error?: string }>('/api/support/chat', {
      method: 'POST',
      body: JSON.stringify({
        message: clean,
        history: historyForApi,
      }),
    });

    setSending(false);

    if (!res.ok || !res.data.reply) {
      playTone('error');
      setMessages((prev) => [
        ...prev,
        {
          id: `err-${Date.now()}`,
          role: 'model',
          text:
            res.data.error ||
            'No pude responder en este momento. Intenta de nuevo o escribe a soporte@booyahdrop.com.',
          isError: true,
        },
      ]);
      return;
    }

    playTone('success');
    setMessages((prev) => [
      ...prev,
      {
        id: `m-${Date.now()}`,
        role: 'model',
        text: res.data.reply!,
      },
    ]);
  };

  return (
    <div className="fixed bottom-20 md:bottom-6 right-4 md:right-6 z-40 flex flex-col items-end gap-3">
      <AnimatePresence>
        {open && (
          <motion.section
            initial={{ opacity: 0, y: 16, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 16, scale: 0.96 }}
            transition={{ duration: 0.18 }}
            aria-label="Chat de ayuda BooyahDrop"
            className="w-[calc(100vw-2rem)] sm:w-[370px] h-[480px] max-h-[72vh] rounded-2xl border border-slate-200 dark:border-white/[0.12] bg-white dark:bg-[#11151E] shadow-2xl flex flex-col overflow-hidden"
          >
            {/* Cabecera del bot */}
            <div className="flex items-center justify-between gap-3 border-b border-slate-200 dark:border-white/[0.08] bg-slate-950 text-white px-4 py-3.5">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-orange-500 text-white shrink-0">
                  <Bot className="h-5 w-5" />
                </span>
                <div className="min-w-0">
                  <p className="font-display text-sm font-bold truncate">Asistente BooyahDrop</p>
                  <p className="text-[11px] text-emerald-400 flex items-center gap-1">
                    <Sparkles className="h-3 w-3" />
                    Ayuda en línea · Free Fire COP
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => {
                  playTone('click');
                  setOpen(false);
                }}
                aria-label="Cerrar chat de ayuda"
                className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-xl text-slate-300 hover:bg-white/10 hover:text-white transition-colors"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Historial de mensajes */}
            <div ref={listRef} className="flex-1 overflow-y-auto p-4 space-y-3 bg-slate-50/70 dark:bg-[#090B10]/70">
              {messages.map((m) => (
                <div
                  key={m.id}
                  className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}
                >
                  <div
                    className={`max-w-[85%] rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed whitespace-pre-wrap ${
                      m.role === 'user'
                        ? 'bg-orange-500 text-white rounded-br-sm'
                        : m.isError
                        ? 'bg-red-500/12 border border-red-500/30 text-red-600 dark:text-red-300 rounded-bl-sm'
                        : 'bg-white dark:bg-[#171C28] border border-slate-200 dark:border-white/[0.08] text-slate-800 dark:text-slate-100 rounded-bl-sm'
                    }`}
                  >
                    {m.text}
                  </div>
                </div>
              ))}

              {sending && (
                <div className="flex justify-start">
                  <div className="rounded-2xl rounded-bl-sm bg-white dark:bg-[#171C28] border border-slate-200 dark:border-white/[0.08] px-3.5 py-2.5 text-xs text-slate-500 dark:text-slate-400">
                    Escribiendo respuesta...
                  </div>
                </div>
              )}

              {messages.length <= 2 && !sending && (
                <div className="pt-1 flex flex-wrap gap-1.5">
                  {QUICK_PROMPTS.map((q) => (
                    <button
                      key={q}
                      type="button"
                      onClick={() => void sendMessage(q)}
                      className="rounded-xl border border-slate-200 dark:border-white/[0.12] bg-white dark:bg-[#171C28] px-2.5 py-1.5 text-[11px] font-medium text-slate-700 dark:text-slate-300 hover:border-orange-500/50 hover:text-orange-500 transition-colors text-left"
                    >
                      {q}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Caja de envío */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void sendMessage(input);
              }}
              className="border-t border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#11151E] p-3 flex items-center gap-2"
            >
              <input
                type="text"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder="Escribe tu duda o código BD-..."
                maxLength={500}
                className="min-h-[44px] flex-1 rounded-xl border border-slate-300 dark:border-white/[0.14] bg-slate-50 dark:bg-[#090B10] px-3.5 text-xs text-slate-900 dark:text-white focus:border-orange-500 focus:outline-none"
              />
              <button
                type="submit"
                disabled={sending || !input.trim()}
                aria-label="Enviar mensaje"
                className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl bg-orange-500 text-white hover:bg-orange-600 disabled:opacity-50 transition-colors shrink-0"
              >
                <Send className="h-4 w-4" />
              </button>
            </form>
          </motion.section>
        )}
      </AnimatePresence>

      <button
        type="button"
        onClick={() => {
          playTone('click');
          setOpen((prev) => !prev);
        }}
        aria-label={open ? 'Ocultar chat de ayuda' : 'Abrir chat de ayuda'}
        className="min-h-[48px] inline-flex items-center gap-2 rounded-2xl bg-orange-500 px-4 py-3 text-xs font-bold text-white shadow-lg shadow-orange-500/25 hover:bg-orange-600 active:scale-[0.98] transition-all"
      >
        {open ? <X className="h-4 w-4" /> : <MessageCircle className="h-4 w-4" />}
        <span>{open ? 'Cerrar ayuda' : 'Ayuda'}</span>
      </button>
    </div>
  );
}
