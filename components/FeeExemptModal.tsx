import React, { useEffect, useMemo, useState } from 'react';
import { X, Search, BadgePercent, CheckSquare, Square } from 'lucide-react';
import { Activity, Student } from '../types';

// Antes da convocação de um jogo com taxa: marcar os atletas que NÃO pagam a taxa.
// Para os marcados, a confirmação de presença não gera cobrança nem PIX.

interface Props {
  activity: Activity;
  athletes: Student[];          // convocados do jogo
  paidIds?: string[];           // quem já pagou (não pode virar isento)
  confirmLabel?: string;
  onCancel: () => void;
  onConfirm: (exemptIds: string[]) => void | Promise<void>;
}

export const FeeExemptModal: React.FC<Props> = ({ activity, athletes, paidIds = [], confirmLabel = 'Continuar para a convocação', onCancel, onConfirm }) => {
  const [selected, setSelected] = useState<Set<string>>(() => new Set(activity.feeExempt || []));
  const [search, setSearch] = useState('');
  const [saving, setSaving] = useState(false);
  const paid = useMemo(() => new Set(paidIds), [paidIds]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onCancel(); };
    window.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { window.removeEventListener('keydown', onKey); document.body.style.overflow = prev; };
  }, [onCancel]);

  const list = useMemo(() => {
    const q = search.trim().toLowerCase();
    return [...athletes].filter(s => !q || s.name.toLowerCase().includes(q)).sort((a, b) => a.name.localeCompare(b.name));
  }, [athletes, search]);

  const toggle = (id: string) => {
    if (paid.has(id)) return;
    setSelected(prev => { const n = new Set(prev); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  };

  const fee = activity.fee || 0;
  const athleteIds = new Set(athletes.map(a => a.id));
  // Só guarda isenções de atletas deste jogo.
  const exemptCount = [...selected].filter(id => athleteIds.has(id)).length;
  const payingCount = athletes.length - exemptCount;

  const confirm = async () => {
    setSaving(true);
    try { await onConfirm([...selected].filter(id => athleteIds.has(id) && !paid.has(id))); }
    finally { setSaving(false); }
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-stretch sm:items-center justify-center bg-black/70 backdrop-blur-sm sm:p-4" onClick={onCancel}>
      <div
        role="dialog" aria-modal="true" aria-label="Isenção da taxa do jogo"
        className="bg-white sm:rounded-2xl shadow-xl w-full sm:max-w-md flex flex-col overflow-hidden h-full sm:h-auto sm:max-h-[calc(100vh-2rem)]"
        style={{ maxHeight: '100dvh' }}
        onClick={e => e.stopPropagation()}
      >
        <div className="shrink-0 p-4 border-b border-t-4 border-t-green-500">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <h3 className="text-lg font-black text-gray-800 flex items-center gap-2"><BadgePercent className="w-5 h-5 text-green-600" /> Isenção da taxa</h3>
              <p className="text-xs text-gray-500 truncate">{activity.title} · Taxa R$ {fee.toFixed(2)}</p>
            </div>
            <button onClick={onCancel} className="p-1 text-gray-400 hover:text-gray-600" aria-label="Fechar"><X className="w-6 h-6" /></button>
          </div>
          <p className="mt-2 text-sm text-gray-600">
            Marque os atletas que <strong>não devem pagar</strong> a taxa. Quando eles confirmarem presença, <strong>não será gerado PIX</strong> nem cobrança.
          </p>
          <div className="mt-3 relative">
            <Search className="w-4 h-4 text-gray-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Buscar atleta" className="w-full pl-8 pr-3 py-2 text-sm border border-gray-200 rounded-lg outline-none focus:ring-2 focus:ring-green-500" />
          </div>
          <div className="mt-2 flex items-center justify-between text-xs">
            <span className="font-bold text-gray-600">Isentos: <span className="text-green-700">{exemptCount}</span> · Pagam: <span className="text-gray-800">{payingCount}</span></span>
            {exemptCount > 0 && <button onClick={() => setSelected(new Set())} className="font-bold text-gray-500 hover:text-red-600">Desmarcar todos</button>}
          </div>
        </div>

        <ul className="flex-1 min-h-0 overflow-y-auto p-2 space-y-1">
          {list.length === 0 && <li className="text-center text-sm text-gray-400 py-8">Nenhum atleta encontrado.</li>}
          {list.map(s => {
            const on = selected.has(s.id);
            const isPaid = paid.has(s.id);
            return (
              <li key={s.id}>
                <button
                  type="button"
                  onClick={() => toggle(s.id)}
                  disabled={isPaid}
                  aria-pressed={on}
                  className={`w-full flex items-center gap-3 p-3 rounded-xl border text-left transition-colors ${on ? 'bg-green-50 border-green-300' : 'bg-white border-gray-100 hover:bg-gray-50'} ${isPaid ? 'opacity-60 cursor-not-allowed' : ''}`}
                >
                  {on ? <CheckSquare className="w-5 h-5 text-green-600 shrink-0" /> : <Square className="w-5 h-5 text-gray-300 shrink-0" />}
                  <span className="flex-1 min-w-0 text-sm font-semibold text-gray-800 truncate">{s.name}</span>
                  {isPaid
                    ? <span className="shrink-0 text-[10px] font-black uppercase text-indigo-600">Já pagou</span>
                    : on
                      ? <span className="shrink-0 text-[10px] font-black uppercase text-green-700 bg-green-100 px-2 py-0.5 rounded-full">Isento</span>
                      : <span className="shrink-0 text-[10px] font-bold text-gray-400">R$ {fee.toFixed(2)}</span>}
                </button>
              </li>
            );
          })}
        </ul>

        <div className="shrink-0 p-3 border-t flex gap-2" style={{ paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))' }}>
          <button onClick={onCancel} className="px-4 py-3 rounded-xl bg-gray-100 text-gray-600 text-sm font-bold hover:bg-gray-200">Cancelar</button>
          <button onClick={confirm} disabled={saving} className="flex-1 py-3 rounded-xl bg-green-600 text-white text-sm font-black hover:bg-green-700 disabled:opacity-60">{saving ? 'Salvando...' : confirmLabel}</button>
        </div>
      </div>
    </div>
  );
};
