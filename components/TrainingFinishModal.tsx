import React, { useEffect, useMemo, useState } from 'react';
import { X, Star, Flag, CheckCircle, XCircle, ClipboardList } from 'lucide-react';
import { Activity, Student } from '../types';
import { TrainingPlanView, parsePlan } from './TrainingPlan';

interface Props {
  activity: Activity;
  athletes: Student[];                     // atletas esperados no treino (grupo ou convocados)
  mode?: 'TRAINING' | 'GAME';              // GAME: notas só para os jogadores presentes, sem alterar a presença
  onSave: (data: { attendance: string[]; trainingRatings: Record<string, number>; trainingItemRatings?: Record<string, number[]>; finishedAt: string }) => void | Promise<void>;
  onClose: () => void;
}

// Média das notas (1 a 5) dos alunos avaliados; null quando ninguém foi avaliado.
export const trainingScore = (ratings?: Record<string, number> | null) => {
  const values = Object.values(ratings || {}).filter(v => typeof v === 'number' && v >= 1 && v <= 5);
  return values.length ? { avg: values.reduce((a, b) => a + b, 0) / values.length, count: values.length } : null;
};

export const Stars: React.FC<{ value: number; onChange?: (v: number) => void; size?: string; disabled?: boolean }> = ({ value, onChange, size = 'w-6 h-6', disabled }) => (
  <div className="flex items-center gap-0.5">
    {[1, 2, 3, 4, 5].map(v => (
      <button
        key={v}
        type="button"
        disabled={disabled || !onChange}
        onClick={() => onChange?.(value === v ? 0 : v)}
        aria-label={`${v} estrela${v > 1 ? 's' : ''}`}
        className={`p-0.5 rounded transition-transform ${onChange && !disabled ? 'hover:scale-110' : ''} disabled:cursor-default`}
      >
        <Star className={`${size} ${value >= v ? 'fill-yellow-400 text-yellow-400' : 'text-gray-300'} ${disabled ? 'opacity-40' : ''}`} />
      </button>
    ))}
  </div>
);

// Encerramento do treino: confirma quem esteve presente e dá nota de 1 a 5 estrelas a cada um.
// A nota geral do treino é a média das notas individuais.
export const TrainingFinishModal: React.FC<Props> = ({ activity, athletes, mode = 'TRAINING', onSave, onClose }) => {
  const isGame = mode === 'GAME';
  const [present, setPresent] = useState<Set<string>>(new Set(activity.attendance || []));
  const [ratings, setRatings] = useState<Record<string, number>>({ ...(activity.trainingRatings || {}) });
  const [saving, setSaving] = useState(false);

  // Treino com plano em etapas: cada aluno presente recebe uma nota por etapa; a nota dele
  // no treino é a média das etapas avaliadas.
  const blocks = !isGame ? (parsePlan(activity.trainingPlan).data?.blocks || []) : [];
  const itemMode = blocks.length > 0;
  const [items, setItems] = useState<Record<string, number[]>>(() => {
    const src = activity.trainingItemRatings || {};
    return Object.fromEntries(Object.entries(src).map(([id, arr]) => [id, blocks.map((_, i) => Number(arr?.[i]) || 0)]));
  });
  const itemsOf = (id: string) => items[id] || blocks.map(() => 0);
  const rateItem = (id: string, idx: number, v: number) => setItems(prev => {
    const arr = [...(prev[id] || blocks.map(() => 0))];
    arr[idx] = v;
    return { ...prev, [id]: arr };
  });
  const avgItems = (arr: number[]) => { const r = arr.filter(v => v >= 1); return r.length ? Math.round((r.reduce((a, b) => a + b, 0) / r.length) * 10) / 10 : 0; };

  // No jogo, só quem esteve presente na partida recebe nota (a presença é marcada na lista da Agenda).
  const list = isGame ? athletes.filter(s => (activity.attendance || []).includes(s.id)) : athletes;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.removeEventListener('keydown', onKey); document.body.style.overflow = prev; };
  }, [onClose]);

  const togglePresent = (id: string) => setPresent(prev => {
    const n = new Set(prev);
    if (n.has(id)) n.delete(id); else n.add(id);
    return n;
  });
  const rate = (id: string, v: number) => setRatings(prev => {
    const n = { ...prev };
    if (v) n[id] = v; else delete n[id];
    return n;
  });
  const rateAllPresent = (v: number) => {
    if (itemMode) {
      setItems(prev => {
        const n = { ...prev };
        list.forEach(s => { if (present.has(s.id)) n[s.id] = blocks.map(() => v); });
        return n;
      });
      return;
    }
    setRatings(prev => {
      const n = { ...prev };
      list.forEach(s => { if (present.has(s.id)) n[s.id] = v; });
      return n;
    });
  };
  // Mesma nota numa etapa para todos os presentes.
  const rateItemAll = (idx: number, v: number) => setItems(prev => {
    const n = { ...prev };
    list.forEach(s => {
      if (!present.has(s.id)) return;
      const arr = [...(n[s.id] || blocks.map(() => 0))];
      arr[idx] = v;
      n[s.id] = arr;
    });
    return n;
  });

  // Só vale a nota de quem esteve presente. Com etapas, a nota do aluno é a média delas.
  const effective = useMemo(() => {
    if (!itemMode) return Object.fromEntries(Object.entries(ratings).filter(([id]) => present.has(id)));
    const out: Record<string, number> = {};
    list.forEach(s => { if (present.has(s.id)) { const a = avgItems(itemsOf(s.id)); if (a) out[s.id] = a; } });
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ratings, present, items, itemMode]);
  const missingItems = itemMode ? list.filter(s => present.has(s.id)).reduce((n, s) => n + itemsOf(s.id).filter(v => !v).length, 0) : 0;
  const score = trainingScore(effective);
  const presentCount = list.filter(s => present.has(s.id)).length;
  const unrated = list.filter(s => present.has(s.id) && !effective[s.id]).length;

  const save = async () => {
    if (presentCount === 0) return alert(isGame ? 'Nenhum jogador presente nesta partida. Marque a presença na lista da Agenda.' : 'Marque pelo menos um aluno presente.');
    if (itemMode && missingItems > 0 && !confirm(`Há ${missingItems} nota(s) de item sem preencher. Encerrar mesmo assim? A nota de cada aluno considera só os itens avaliados.`)) return;
    if (!itemMode && unrated > 0 && !confirm(`${unrated} aluno(s) presente(s) ainda sem nota. Encerrar mesmo assim? A nota geral considera só quem foi avaliado.`)) return;
    setSaving(true);
    try {
      const trainingItemRatings = itemMode
        ? Object.fromEntries(list.filter(s => present.has(s.id) && itemsOf(s.id).some(v => v)).map(s => [s.id, itemsOf(s.id)]))
        : undefined;
      await onSave({ attendance: [...present], trainingRatings: effective, trainingItemRatings, finishedAt: isGame ? (activity.finishedAt || '') : (activity.finishedAt || new Date().toISOString()) });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-2 sm:p-4" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-label={isGame ? 'Notas da partida' : 'Encerrar treino'} className={`bg-white rounded-2xl shadow-xl w-full ${itemMode ? 'max-w-3xl' : 'max-w-2xl'} flex flex-col overflow-hidden max-h-[calc(100vh-2rem)]`} style={{ maxHeight: 'calc(100dvh - 2rem)' }}>
        <div className="shrink-0 flex justify-between items-start gap-3 px-4 sm:px-6 pt-4 sm:pt-5 pb-3 border-b">
          <div className="min-w-0">
            <h3 className="text-lg font-bold text-gray-900 flex items-center gap-2">{isGame ? <><Star className="w-5 h-5 text-yellow-500 fill-yellow-400" /> Notas da partida</> : <><Flag className="w-5 h-5 text-orange-600" /> Encerrar treino</>}</h3>
            <p className="text-xs text-gray-500 truncate">{activity.title}{isGame && activity.opponent ? ` x ${activity.opponent}` : ''}{isGame && typeof activity.homeScore === 'number' && typeof activity.awayScore === 'number' ? ` (${activity.homeScore} x ${activity.awayScore})` : ''} · {activity.date.split('-').reverse().join('/')} {activity.startTime}{!isGame && activity.endTime ? ` às ${activity.endTime}` : ''}</p>
          </div>
          <button onClick={onClose} aria-label="Fechar" className="shrink-0 p-2 -m-2 rounded-lg text-gray-400 hover:text-gray-700 hover:bg-gray-100"><X className="w-6 h-6" /></button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 sm:px-6 py-4 space-y-4">
          {!isGame && activity.trainingPlan && (
            <div className="bg-blue-50 border border-blue-100 rounded-xl p-3 text-sm text-blue-900">
              <p className="text-[11px] font-black uppercase tracking-wide text-blue-700 mb-1 flex items-center gap-1"><ClipboardList className="w-3.5 h-3.5" /> O que foi planejado</p>
              <TrainingPlanView raw={activity.trainingPlan} start={activity.startTime} end={activity.endTime} />
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <p className="text-gray-600">{isGame ? 'Dê a nota de cada jogador presente na partida (toque na mesma estrela para tirar).' : itemMode ? 'Marque quem esteve presente e dê a nota de cada item do treino. A nota do aluno é a média dos itens.' : 'Marque quem esteve presente e dê a nota de cada um (toque na mesma estrela para tirar).'}</p>
            <div className="flex items-center gap-2">
              {!isGame && <><button type="button" onClick={() => setPresent(new Set(list.map(s => s.id)))} className="text-xs font-bold text-primary-600 hover:underline">Todos presentes</button>
              <span className="text-gray-300">|</span></>}
              <span className="text-xs text-gray-500">{itemMode ? 'Mesma nota em tudo:' : 'Nota para todos:'}</span>
              <Stars value={0} onChange={rateAllPresent} size="w-4 h-4" />
            </div>
          </div>

          {itemMode && list.length > 0 && (
            <div className="bg-gray-50 border rounded-xl p-3">
              <p className="text-[11px] font-black uppercase text-gray-500 mb-2">Nota rápida por item (aplica a todos os presentes)</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1.5">
                {blocks.map((b, i) => (
                  <div key={i} className="flex items-center justify-between gap-2 text-sm">
                    <span className="truncate text-gray-700">{i + 1}. {b.type} <span className="text-gray-400 text-xs">({b.minutes} min)</span></span>
                    <Stars value={0} onChange={v => rateItemAll(i, v)} size="w-4 h-4" />
                  </div>
                ))}
              </div>
            </div>
          )}

          {list.length === 0 ? (
            <p className="text-sm text-gray-400 text-center py-8">{isGame ? 'Nenhum jogador marcado como presente nesta partida. Marque a presença na lista da Agenda e volte aqui.' : 'Nenhum aluno neste treino.'}</p>
          ) : (
            <div className="divide-y border rounded-xl">
              {list.map(s => {
                const isPresent = present.has(s.id);
                return (
                  <div key={s.id} className={`px-3 py-2.5 ${isPresent ? '' : 'bg-gray-50'}`}>
                  <div className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-3">
                    <div className="flex items-center gap-2 flex-1 min-w-0">
                      <img src={s.photoUrl || `https://ui-avatars.com/api/?name=${encodeURIComponent(s.name)}&background=random`} alt="" className="w-8 h-8 rounded-full object-cover bg-gray-100 shrink-0" />
                      <span className={`text-sm truncate ${isPresent ? 'text-gray-900 font-medium' : 'text-gray-400'}`}>{s.name}</span>
                    </div>
                    <div className="flex items-center justify-between sm:justify-end gap-3">
                      {!isGame && <button type="button" onClick={() => togglePresent(s.id)} className={`flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-black uppercase border ${isPresent ? 'bg-green-50 border-green-200 text-green-700' : 'bg-white border-gray-200 text-gray-400'}`}>
                        {isPresent ? <CheckCircle className="w-3.5 h-3.5" /> : <XCircle className="w-3.5 h-3.5" />} {isPresent ? 'Presente' : 'Faltou'}
                      </button>}
                      {itemMode
                        ? <span className={`flex items-center gap-1 text-sm font-black w-24 justify-end ${isPresent && effective[s.id] ? 'text-gray-900' : 'text-gray-300'}`} title="Média dos itens"><Star className={`w-4 h-4 ${isPresent && effective[s.id] ? 'fill-yellow-400 text-yellow-400' : ''}`} />{isPresent && effective[s.id] ? effective[s.id].toLocaleString('pt-BR', { maximumFractionDigits: 1 }) : '—'}</span>
                        : <Stars value={isPresent ? (ratings[s.id] || 0) : 0} onChange={v => rate(s.id, v)} disabled={!isPresent} />}
                    </div>
                  </div>
                  {itemMode && isPresent && (
                    <div className="mt-2 ml-10 grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1">
                      {blocks.map((b, i) => (
                        <div key={i} className="flex items-center justify-between gap-2 text-xs">
                          <span className="truncate text-gray-600">{b.type}</span>
                          <Stars value={itemsOf(s.id)[i] || 0} onChange={v => rateItem(s.id, i, v)} size="w-5 h-5" />
                        </div>
                      ))}
                    </div>
                  )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="shrink-0 border-t px-4 sm:px-6 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-gray-50">
          <div className="text-sm">
            <p className="text-gray-500 text-xs uppercase font-bold">{isGame ? 'Nota geral da partida' : 'Nota geral do treino'}</p>
            <p className="flex items-center gap-2">
              <span className="text-2xl font-black text-gray-900">{score ? score.avg.toLocaleString('pt-BR', { maximumFractionDigits: 1 }) : '—'}</span>
              {score && <Stars value={Math.round(score.avg)} size="w-4 h-4" />}
              <span className="text-xs text-gray-400">{presentCount} presente(s) · {score?.count || 0} avaliado(s){unrated ? ` · ${unrated} sem nota` : ''}{itemMode && missingItems ? ` · ${missingItems} item(ns) sem nota` : ''}</span>
            </p>
          </div>
          <div className="flex gap-2">
            <button type="button" onClick={onClose} className="flex-1 sm:flex-none px-4 py-2.5 border rounded-xl text-sm font-bold text-gray-600 hover:bg-white">Cancelar</button>
            <button type="button" onClick={() => void save()} disabled={saving} className="flex-1 sm:flex-none px-5 py-2.5 bg-primary-600 text-white rounded-xl text-sm font-black hover:bg-primary-700 disabled:opacity-50">
              {isGame || activity.finishedAt ? 'Salvar notas' : 'Encerrar treino'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
