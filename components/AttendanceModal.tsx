import React, { useEffect, useMemo, useState } from 'react';
import { X, Search, CheckCircle, XCircle, Clock, DollarSign, ClipboardCheck, UserMinus } from 'lucide-react';
import { Activity, Student } from '../types';

// Chamada rápida: abre direto do card da atividade (treino ou jogo), sem precisar rolar a tela.
// Cada atleta tem "Presente" / "Falta"; em jogo com taxa também "Pago" e "Isento".

interface Props {
  activity: Activity;
  athletes: Student[];
  isFeePaid: (studentId: string) => boolean;
  onToggleAttendance: (studentId: string) => void;
  onToggleFeePaid?: (studentId: string) => void;
  onToggleExempt?: (studentId: string) => void;
  onUncall?: (studentIds: string[]) => void;   // jogo: desconvocar atleta(s)
  onClose: () => void;
}

export const AttendanceModal: React.FC<Props> = ({ activity, athletes, isFeePaid, onToggleAttendance, onToggleFeePaid, onToggleExempt, onUncall, onClose }) => {
  const [search, setSearch] = useState('');

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { window.removeEventListener('keydown', onKey); document.body.style.overflow = prev; };
  }, [onClose]);

  const isGame = activity.type === 'GAME';
  const hasFee = !!activity.fee && activity.fee > 0;
  const attendance = new Set(activity.attendance || []);
  const exempt = new Set(activity.feeExempt || []);
  const rsvpOf = (id: string) => activity.rsvps?.find(r => r.studentId === id)?.status;

  const list = useMemo(() => {
    const q = search.trim().toLowerCase();
    return [...athletes].filter(s => !q || s.name.toLowerCase().includes(q)).sort((a, b) => a.name.localeCompare(b.name));
  }, [athletes, search]);

  const present = athletes.filter(s => attendance.has(s.id)).length;
  const paid = athletes.filter(s => isFeePaid(s.id)).length;
  const noAnswer = athletes.filter(s => !rsvpOf(s.id));

  // Só alterna quando o estado muda (o callback é um "toggle").
  const setPresence = (id: string, value: boolean) => { if (attendance.has(id) !== value) onToggleAttendance(id); };

  return (
    <div className="fixed inset-0 z-[60] flex items-stretch sm:items-center justify-center bg-black/60 backdrop-blur-sm sm:p-4" onClick={onClose}>
      <div
        role="dialog" aria-modal="true" aria-label="Chamada"
        className="bg-white sm:rounded-2xl shadow-xl w-full sm:max-w-lg flex flex-col overflow-hidden h-full sm:h-auto sm:max-h-[calc(100vh-2rem)]"
        style={{ maxHeight: '100dvh' }}
        onClick={e => e.stopPropagation()}
      >
        <div className="shrink-0 p-4 border-b border-t-4 border-t-green-500">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <h3 className="text-lg font-black text-gray-800 flex items-center gap-2"><ClipboardCheck className="w-5 h-5 text-green-600" /> Chamada</h3>
              <p className="text-xs text-gray-500 truncate">{activity.title}{hasFee ? ` · Taxa R$ ${activity.fee!.toFixed(2)}` : ''}</p>
            </div>
            <button onClick={onClose} className="p-1 text-gray-400 hover:text-gray-600" aria-label="Fechar"><X className="w-6 h-6" /></button>
          </div>
          <div className="mt-3 flex flex-wrap gap-2 text-xs font-bold">
            <span className="px-2 py-1 rounded-full bg-green-100 text-green-700">{present} presentes</span>
            <span className="px-2 py-1 rounded-full bg-red-50 text-red-600">{athletes.length - present} faltas</span>
            {hasFee && <span className="px-2 py-1 rounded-full bg-indigo-50 text-indigo-700">{paid} pagos</span>}
            {hasFee && exempt.size > 0 && <span className="px-2 py-1 rounded-full bg-emerald-50 text-emerald-700">{athletes.filter(s => exempt.has(s.id)).length} isentos</span>}
          </div>
          {onUncall && noAnswer.length > 0 && (
            <button onClick={() => onUncall(noAnswer.map(s => s.id))} className="mt-3 w-full flex items-center justify-center gap-2 py-2 rounded-lg border border-red-200 bg-red-50 text-red-700 text-xs font-black hover:bg-red-100">
              <UserMinus className="w-4 h-4" /> Desconvocar quem não respondeu ({noAnswer.length})
            </button>
          )}
          <div className="mt-3 relative">
            <Search className="w-4 h-4 text-gray-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Buscar atleta" className="w-full pl-8 pr-3 py-2 text-sm border border-gray-200 rounded-lg outline-none focus:ring-2 focus:ring-green-500" />
          </div>
        </div>

        <ul className="flex-1 min-h-0 overflow-y-auto p-2 space-y-1.5">
          {list.length === 0 && <li className="text-center text-sm text-gray-400 py-8">Nenhum atleta encontrado.</li>}
          {list.map(s => {
            const pres = attendance.has(s.id);
            const rsvp = rsvpOf(s.id);
            const isExempt = exempt.has(s.id);
            const isPaid = isFeePaid(s.id);
            return (
              <li key={s.id} className={`rounded-xl border p-2.5 ${pres ? 'border-green-200 bg-green-50/40' : 'border-gray-100 bg-white'}`}>
                <div className="flex items-center gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold text-gray-800 truncate">{s.name}</p>
                    {isGame && (
                      <p className="flex items-center gap-1 text-[11px]">
                        {rsvp === 'CONFIRMED' ? <><CheckCircle className="w-3 h-3 text-green-500" /><span className="text-green-700">confirmou</span></>
                          : rsvp === 'DECLINED' ? <><XCircle className="w-3 h-3 text-red-500" /><span className="text-red-600">não vai</span></>
                          : <><Clock className="w-3 h-3 text-gray-300" /><span className="text-gray-400">sem resposta</span></>}
                      </p>
                    )}
                  </div>
                  <div className="flex shrink-0 rounded-lg border border-gray-200 overflow-hidden text-xs font-bold" role="group" aria-label={`Presença de ${s.name}`}>
                    <button type="button" onClick={() => setPresence(s.id, true)} aria-pressed={pres} className={`px-3 py-2 flex items-center gap-1 ${pres ? 'bg-green-600 text-white' : 'text-gray-600 hover:bg-gray-50'}`}>
                      <CheckCircle className="w-4 h-4" /> Presente
                    </button>
                    <button type="button" onClick={() => setPresence(s.id, false)} aria-pressed={!pres} className={`px-3 py-2 border-l border-gray-200 flex items-center gap-1 ${!pres ? 'bg-red-500 text-white' : 'text-gray-600 hover:bg-gray-50'}`}>
                      <XCircle className="w-4 h-4" /> Falta
                    </button>
                  </div>
                </div>
                {(hasFee || onUncall) && (
                  <div className="mt-2 flex items-center justify-end gap-2">
                    {onUncall && (
                      <button type="button" onClick={() => onUncall([s.id])} className="mr-auto px-2 py-1.5 rounded-lg text-[11px] font-black uppercase text-red-500 hover:bg-red-50 flex items-center gap-1" title="Tirar este atleta da convocação">
                        <UserMinus className="w-3.5 h-3.5" /> Desconvocar
                      </button>
                    )}
                    {hasFee && onToggleExempt && !isPaid && (
                      <button type="button" onClick={() => onToggleExempt(s.id)} aria-pressed={isExempt} className={`px-2.5 py-1.5 rounded-lg text-[11px] font-black uppercase border ${isExempt ? 'bg-emerald-100 border-emerald-300 text-emerald-700' : 'bg-white border-gray-200 text-gray-400 hover:bg-gray-50'}`}>
                        Isento
                      </button>
                    )}
                    {hasFee && onToggleFeePaid && !isExempt && (
                      <button type="button" onClick={() => onToggleFeePaid(s.id)} aria-pressed={isPaid} className={`px-2.5 py-1.5 rounded-lg text-[11px] font-black uppercase border flex items-center gap-1 ${isPaid ? 'bg-indigo-100 border-indigo-300 text-indigo-700' : 'bg-white border-gray-200 text-gray-400 hover:bg-gray-50'}`}>
                        <DollarSign className="w-3.5 h-3.5" /> {isPaid ? 'Taxa paga' : 'Dar baixa na taxa'}
                      </button>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>

        <div className="shrink-0 p-3 border-t" style={{ paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))' }}>
          <button onClick={onClose} className="w-full py-3 rounded-xl bg-green-600 text-white text-sm font-black hover:bg-green-700">Concluir chamada</button>
          <p className="mt-1.5 text-center text-[11px] text-gray-400">Cada toque já é salvo automaticamente.</p>
        </div>
      </div>
    </div>
  );
};
