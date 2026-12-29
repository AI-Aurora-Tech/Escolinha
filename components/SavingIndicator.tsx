import React, { useEffect, useRef, useState } from 'react';
import { Loader2, CheckCircle2, AlertTriangle } from 'lucide-react';

// Tela de "Salvando..." enquanto uma alteração é gravada no banco (Supabase) em segundo plano,
// e um aviso "Salvo!" quando termina. Observa as requisições de escrita (POST/PATCH/PUT/DELETE)
// para o banco; leituras e serviços externos (WhatsApp, Mercado Pago) não abrem a tela.

type Listener = (pending: number, lastFailed: boolean) => void;
const listeners = new Set<Listener>();
let pending = 0;
let lastFailed = false;
let installed = false;

const isDbWrite = (input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  const method = (init?.method || (typeof input !== 'string' && !(input instanceof URL) ? input.method : 'GET') || 'GET').toUpperCase();
  return method !== 'GET' && method !== 'HEAD' && /\.supabase\.co\/(rest|storage)\/v1\//.test(url);
};

const notify = () => listeners.forEach(l => l(pending, lastFailed));

const installFetchWatcher = () => {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  const original = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    if (!isDbWrite(input, init)) return original(input, init);
    pending++; notify();
    try {
      const res = await original(input, init);
      // Erros 4xx (duplicidade, coluna faltando...) já são tratados pelas telas; aqui só falha do servidor.
      lastFailed = res.status >= 500;
      return res;
    } catch (e) {
      lastFailed = true;
      throw e;
    } finally {
      pending = Math.max(0, pending - 1); notify();
    }
  };
};

export const SavingIndicator: React.FC = () => {
  const [busy, setBusy] = useState(false);       // tela de aguarde visível
  const [done, setDone] = useState<'ok' | 'error' | null>(null);
  const showTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const shownRef = useRef(false);

  useEffect(() => {
    installFetchWatcher();
    const onChange: Listener = (count, failed) => {
      if (count > 0) {
        if (hideTimer.current) { clearTimeout(hideTimer.current); hideTimer.current = null; }
        setDone(null);
        // Só mostra a tela se demorar um pouco (evita piscar em gravações rápidas).
        if (!shownRef.current && !showTimer.current) {
          showTimer.current = setTimeout(() => { shownRef.current = true; setBusy(true); showTimer.current = null; }, 250);
        }
      } else {
        if (showTimer.current) { clearTimeout(showTimer.current); showTimer.current = null; }
        shownRef.current = false;
        setBusy(false);
        setDone(failed ? 'error' : 'ok');
        hideTimer.current = setTimeout(() => setDone(null), failed ? 3500 : 1600);
      }
    };
    listeners.add(onChange);
    return () => { listeners.delete(onChange); };
  }, []);

  return (
    <>
      {busy && (
        <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/30 backdrop-blur-[1px]" role="status" aria-live="polite" aria-label="Salvando">
          <div className="bg-white rounded-2xl shadow-2xl px-6 py-5 flex flex-col items-center gap-3 min-w-[200px]">
            <Loader2 className="w-10 h-10 text-primary-600 animate-spin" />
            <p className="text-sm font-black text-gray-800">Salvando alterações...</p>
            <p className="text-[11px] text-gray-400">Aguarde um instante</p>
          </div>
        </div>
      )}
      {!busy && done && (
        <div className="fixed left-1/2 -translate-x-1/2 bottom-24 md:bottom-8 z-[200] pointer-events-none" role="status" aria-live="polite">
          <div className={`flex items-center gap-2 rounded-full px-4 py-2.5 shadow-lg text-sm font-bold text-white ${done === 'ok' ? 'bg-green-600' : 'bg-red-600'}`}>
            {done === 'ok' ? <CheckCircle2 className="w-4 h-4" /> : <AlertTriangle className="w-4 h-4" />}
            {done === 'ok' ? 'Salvo!' : 'Não foi possível salvar. Tente novamente.'}
          </div>
        </div>
      )}
    </>
  );
};
