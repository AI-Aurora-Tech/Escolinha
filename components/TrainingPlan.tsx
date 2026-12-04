import React from 'react';
import { Plus, Trash2, Clock, CheckCircle2, AlertTriangle } from 'lucide-react';

// Plano do treino em etapas: tipo de treino + minutos. A soma dos minutos tem que ser
// igual à duração do treino (término − início).
// É guardado na coluna training_plan como JSON; planos antigos em texto livre continuam
// sendo exibidos como texto.

export interface PlanBlock { type: string; minutes: number }
export interface TrainingPlanData { blocks: PlanBlock[]; notes?: string }

export const TRAINING_TYPES = [
  'Aquecimento',
  'Treino físico',
  'Treino técnico',
  'Treino tático',
  'Finalização',
  'Jogo reduzido',
  'Coletivo',
  'Goleiros',
  'Alongamento / volta à calma',
];

export const parsePlan = (raw?: string | null): { data: TrainingPlanData | null; text: string } => {
  if (!raw) return { data: null, text: '' };
  const t = raw.trim();
  if (t.startsWith('{')) {
    try {
      const v = JSON.parse(t);
      if (Array.isArray(v?.blocks)) {
        return {
          data: {
            blocks: v.blocks.map((b: any) => ({ type: String(b?.type || ''), minutes: Math.max(0, Math.round(Number(b?.minutes) || 0)) })),
            notes: typeof v.notes === 'string' ? v.notes : '',
          },
          text: '',
        };
      }
    } catch { /* texto comum */ }
  }
  return { data: null, text: raw };
};

export const serializePlan = (data: TrainingPlanData): string | undefined => {
  const blocks = data.blocks.filter(b => b.type.trim() || b.minutes > 0).map(b => ({ type: b.type.trim(), minutes: b.minutes }));
  const notes = (data.notes || '').trim();
  if (!blocks.length && !notes) return undefined;
  return JSON.stringify({ blocks, ...(notes ? { notes } : {}) });
};

export const toMinutes = (hhmm?: string) => {
  if (!hhmm || !/^\d{1,2}:\d{2}/.test(hhmm)) return null;
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
};
// Duração do treino em minutos (null se não houver início/término válidos).
export const durationOf = (start?: string, end?: string) => {
  const s = toMinutes(start), e = toMinutes(end);
  return s != null && e != null && e > s ? e - s : null;
};
export const planTotal = (data: TrainingPlanData | null) => (data?.blocks || []).reduce((n, b) => n + (b.minutes || 0), 0);
export const fmtMin = (m: number) => (m >= 60 ? `${Math.floor(m / 60)}h${m % 60 ? String(m % 60).padStart(2, '0') : ''}` : `${m} min`);

// Problema do plano em relação à duração (null quando está tudo certo).
export const planProblem = (data: TrainingPlanData | null, duration: number | null): string | null => {
  if (!data || !data.blocks.length) return null;
  if (data.blocks.some(b => !b.type.trim())) return 'Escolha o tipo de treino de todas as etapas.';
  if (data.blocks.some(b => !b.minutes || b.minutes <= 0)) return 'Informe os minutos de todas as etapas.';
  if (duration == null) return null;
  const total = planTotal(data);
  if (total < duration) return `Faltam ${fmtMin(duration - total)} para fechar o tempo total do treino (${fmtMin(duration)}).`;
  if (total > duration) return `A soma passou ${fmtMin(total - duration)} do tempo total do treino (${fmtMin(duration)}).`;
  return null;
};

// ---------- Editor ----------

export const TrainingPlanEditor: React.FC<{
  value: TrainingPlanData;
  onChange: (v: TrainingPlanData) => void;
  duration: number | null;          // minutos entre início e término
  legacyText?: string;               // plano antigo em texto livre (mostrado para referência)
}> = ({ value, onChange, duration, legacyText }) => {
  const total = planTotal(value);
  const problem = planProblem(value, duration);
  const setBlock = (i: number, patch: Partial<PlanBlock>) => onChange({ ...value, blocks: value.blocks.map((b, j) => (j === i ? { ...b, ...patch } : b)) });
  const remove = (i: number) => onChange({ ...value, blocks: value.blocks.filter((_, j) => j !== i) });
  const add = () => {
    const rest = duration != null ? Math.max(duration - total, 0) : 0;
    onChange({ ...value, blocks: [...value.blocks, { type: '', minutes: rest }] });
  };
  const pct = duration ? Math.min(100, Math.round((total / duration) * 100)) : 0;
  const ok = !!value.blocks.length && !problem && duration != null && total === duration;

  return (
    <div className="space-y-3">
      {legacyText && (
        <div className="text-xs bg-gray-50 border rounded-lg p-2 text-gray-600 whitespace-pre-wrap">
          <span className="font-bold text-gray-700">Plano anterior (texto): </span>{legacyText}
        </div>
      )}
      <datalist id="training-types">{TRAINING_TYPES.map(t => <option key={t} value={t} />)}</datalist>
      {value.blocks.length === 0 && (
        <p className="text-sm text-gray-400">Nenhuma etapa. Adicione os tipos de treino e os minutos de cada um.</p>
      )}
      {value.blocks.map((b, i) => (
        <div key={i} className="flex items-center gap-2">
          <span className="w-5 text-xs font-black text-gray-400 text-right shrink-0">{i + 1}.</span>
          <input
            list="training-types"
            className="flex-1 min-w-0 border border-gray-200 rounded-lg p-2 text-sm outline-none focus:ring-2 focus:ring-blue-500"
            placeholder="Tipo de treino (ex.: Treino físico)"
            value={b.type}
            onChange={e => setBlock(i, { type: e.target.value })}
            aria-label={`Tipo de treino da etapa ${i + 1}`}
          />
          <div className="flex items-center gap-1 shrink-0">
            <input
              type="number" min={1} inputMode="numeric"
              className="w-20 border border-gray-200 rounded-lg p-2 text-sm text-right outline-none focus:ring-2 focus:ring-blue-500"
              value={b.minutes || ''}
              onChange={e => setBlock(i, { minutes: Math.max(0, Math.round(Number(e.target.value) || 0)) })}
              aria-label={`Minutos da etapa ${i + 1}`}
            />
            <span className="text-xs text-gray-500">min</span>
          </div>
          <button type="button" onClick={() => remove(i)} className="p-1.5 text-gray-400 hover:text-red-600 hover:bg-red-50 rounded-lg shrink-0" aria-label={`Remover etapa ${i + 1}`}><Trash2 className="w-4 h-4" /></button>
        </div>
      ))}
      <button type="button" onClick={add} className="w-full py-2 rounded-lg border border-dashed border-blue-300 text-sm font-bold text-blue-700 hover:bg-blue-50 flex items-center justify-center gap-1.5"><Plus className="w-4 h-4" /> Adicionar etapa</button>

      <div className={`rounded-lg p-2.5 text-sm border ${ok ? 'bg-green-50 border-green-200' : value.blocks.length ? 'bg-amber-50 border-amber-200' : 'bg-gray-50 border-gray-200'}`}>
        <div className="flex items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 font-bold text-gray-700"><Clock className="w-4 h-4" /> Soma das etapas: {fmtMin(total)}</span>
          <span className="text-gray-500">Tempo total do treino: <strong className="text-gray-800">{duration != null ? fmtMin(duration) : '—'}</strong></span>
        </div>
        {duration != null && (
          <div className="mt-2 h-2 bg-white rounded-full overflow-hidden border">
            <div className={`h-full ${total > duration ? 'bg-red-500' : ok ? 'bg-green-500' : 'bg-amber-400'}`} style={{ width: `${total > duration ? 100 : pct}%` }} />
          </div>
        )}
        {duration == null && <p className="mt-1 text-xs text-amber-700">Defina o horário de início e término do treino para conferir o tempo total.</p>}
        {problem && <p className="mt-1.5 text-xs font-bold text-amber-800 flex items-center gap-1"><AlertTriangle className="w-3.5 h-3.5" /> {problem}</p>}
        {ok && <p className="mt-1.5 text-xs font-bold text-green-700 flex items-center gap-1"><CheckCircle2 className="w-3.5 h-3.5" /> A soma das etapas fecha o tempo total do treino.</p>}
      </div>

      <textarea
        className="w-full border border-gray-200 rounded-lg p-2 text-sm outline-none focus:ring-2 focus:ring-blue-500 resize-y min-h-[3.5rem]"
        placeholder="Observações do plano (opcional): material, detalhes dos exercícios..."
        value={value.notes || ''}
        onChange={e => onChange({ ...value, notes: e.target.value })}
      />
    </div>
  );
};

// ---------- Visualização ----------

export const TrainingPlanView: React.FC<{ raw?: string; start?: string; end?: string; compact?: boolean }> = ({ raw, start, end, compact }) => {
  const { data, text } = parsePlan(raw);
  if (!data) return text ? <p className={`whitespace-pre-wrap ${compact ? 'line-clamp-3' : ''}`}>{text}</p> : null;
  const total = planTotal(data);
  const duration = durationOf(start, end);
  return (
    <div className="space-y-1">
      <ul className="space-y-0.5">
        {data.blocks.map((b, i) => (
          <li key={i} className="flex items-center justify-between gap-3">
            <span>{i + 1}. {b.type || '—'}</span>
            <span className="font-bold whitespace-nowrap">{b.minutes} min</span>
          </li>
        ))}
      </ul>
      <p className="text-[11px] opacity-80">
        Total: <strong>{fmtMin(total)}</strong>{duration != null && total !== duration ? ` · treino de ${fmtMin(duration)}` : ''}
      </p>
      {data.notes && !compact && <p className="whitespace-pre-wrap text-[12px] opacity-90">{data.notes}</p>}
    </div>
  );
};

// Texto curto do plano (WhatsApp, planilhas).
export const planToText = (raw?: string) => {
  const { data, text } = parsePlan(raw);
  if (!data) return text;
  const lines = data.blocks.map((b, i) => `${i + 1}. ${b.type} - ${b.minutes} min`);
  if (data.notes) lines.push(data.notes);
  return lines.join('\n');
};
