import { Activity } from '../types';
import { parsePlan } from '../components/TrainingPlan';

// Avaliação mensal automática: calculada a partir das notas (1 a 5 estrelas) que o aluno
// recebeu nos treinos e jogos encerrados de cada mês. Não precisa de cadastro manual.

export interface MonthlyEvaluationAuto {
  month: string;                 // "YYYY-MM"
  overall: number;               // nota do mês: média de todas as notas de treinos e jogos do mês
  count: number;                 // atividades avaliadas no mês
  trainAvg: number | null;
  trainCount: number;
  gameAvg: number | null;
  gameCount: number;
  byType: { type: string; avg: number; n: number }[]; // média por item do treino (Aquecimento, Treino físico...)
}

const MONTHS = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
export const monthLabel = (ym: string) => `${MONTHS[Number(ym.slice(5, 7)) - 1] || ym.slice(5, 7)}/${ym.slice(0, 4)}`;
export const currentMonth = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }).slice(0, 7);

const avg = (l: number[]) => (l.length ? l.reduce((a, b) => a + b, 0) / l.length : null);

// Nota do aluno numa atividade (número de 1 a 5) ou null.
export const ratingOf = (a: Activity, studentId: string): number | null => {
  const v = a.trainingRatings?.[studentId];
  return typeof v === 'number' && v >= 1 && v <= 5 ? v : null;
};

// Avaliações mensais automáticas de um aluno, do mês mais recente para o mais antigo.
export const monthlyEvaluationsFor = (activities: Activity[], studentId: string): MonthlyEvaluationAuto[] => {
  const byMonth = new Map<string, { train: number[]; game: number[]; types: Map<string, number[]> }>();
  for (const a of activities) {
    if (a.type === 'MONTHLY_EVALUATION' || !a.date) continue;
    const r = ratingOf(a, studentId);
    if (r == null) continue;
    const k = a.date.slice(0, 7);
    const m = byMonth.get(k) || { train: [] as number[], game: [] as number[], types: new Map<string, number[]>() };
    if (a.type === 'GAME') m.game.push(r);
    else {
      m.train.push(r);
      const blocks = parsePlan(a.trainingPlan).data?.blocks || [];
      const items = a.trainingItemRatings?.[studentId] || [];
      blocks.forEach((b, i) => {
        const v = Number(items[i]);
        if (v >= 1 && v <= 5) {
          const t = b.type.trim() || 'Outro';
          m.types.set(t, [...(m.types.get(t) || []), v]);
        }
      });
    }
    byMonth.set(k, m);
  }
  return [...byMonth.entries()]
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([month, m]) => {
      const all = [...m.train, ...m.game];
      return {
        month,
        overall: avg(all)!,
        count: all.length,
        trainAvg: avg(m.train), trainCount: m.train.length,
        gameAvg: avg(m.game), gameCount: m.game.length,
        byType: [...m.types.entries()].map(([type, l]) => ({ type, avg: avg(l)!, n: l.length })).sort((x, y) => y.avg - x.avg),
      };
    });
};
