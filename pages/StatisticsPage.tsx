import React, { useEffect, useMemo, useRef, useState } from 'react';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend } from 'recharts';
import {
  Search, X, BarChart3, ExternalLink, CalendarCheck, Trophy, Star, Wallet, AlertTriangle, User as UserIcon, FileText, Phone, MapPin, CheckCircle2, XCircle, Shield,
} from 'lucide-react';
import { Student, Group, Plan, Transaction, Activity, Occurrence, User, UserRole, PaymentStatus, TransactionType, OWN_GOAL_ID } from '../types';
import { monthlyEvaluationsFor, monthLabel, ratingOf } from '../services/monthlyEvaluation';
import { parsePlan } from '../components/TrainingPlan';

// Notas (1 a 5) de treinos e jogos: média geral, por tipo (treino/jogo) e por item do treino.
const ratingSummary = (acts: Activity[], studentIds: string[]) => {
  const train: number[] = [], game: number[] = [];
  const types = new Map<string, number[]>();
  for (const a of acts) {
    if (a.type === 'MONTHLY_EVALUATION') continue;
    const blocks = a.type !== 'GAME' ? (parsePlan(a.trainingPlan).data?.blocks || []) : [];
    for (const id of studentIds) {
      const r = ratingOf(a, id);
      if (r == null) continue;
      (a.type === 'GAME' ? game : train).push(r);
      const items = a.trainingItemRatings?.[id] || [];
      blocks.forEach((b, i) => { const v = Number(items[i]); if (v >= 1 && v <= 5) { const t = b.type.trim() || 'Outro'; types.set(t, [...(types.get(t) || []), v]); } });
    }
  }
  const avg = (l: number[]) => (l.length ? l.reduce((x, y) => x + y, 0) / l.length : null);
  const all = [...train, ...game];
  return {
    overall: avg(all), count: all.length,
    trainAvg: avg(train), trainCount: train.length, gameAvg: avg(game), gameCount: game.length,
    byType: [...types.entries()].map(([type, l]) => ({ type, avg: avg(l)!, n: l.length })).sort((x, y) => y.avg - x.avg),
  };
};

interface Props {
  students: Student[];
  groups: Group[];
  plans: Plan[];
  transactions: Transaction[];
  activities: Activity[];
  occurrences: Occurrence[];
  currentUser: User | null;
  onNavigate?: (page: string, data?: any) => void;
}

type Period = 'all' | 'year' | 'lastYear' | '12m' | '3m';
const PERIODS: { id: Period; label: string }[] = [
  { id: 'year', label: 'Este ano' },
  { id: 'lastYear', label: 'Ano passado' },
  { id: '3m', label: 'Últimos 3 meses' },
  { id: '12m', label: 'Últimos 12 meses' },
  { id: 'all', label: 'Todo o período' },
];

const CRITERIA = [
  { key: 'habilidade', label: 'Habilidade', short: 'Hab.' },
  { key: 'tomadaDecisao', label: 'Tomada de decisão', short: 'Decisão' },
  { key: 'coordenacaoMovimentacao', label: 'Coordenação', short: 'Coord.' },
  { key: 'comportamento', label: 'Comportamento', short: 'Comport.' },
  { key: 'disciplina', label: 'Disciplina', short: 'Discipl.' },
  { key: 'comprometimento', label: 'Comprometimento', short: 'Compr.' },
] as const;

const MONTHS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];

const todayStr = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
const ymd = (d: Date) => d.toLocaleDateString('en-CA');
const formatDate = (s?: string) => {
  if (!s) return '';
  const [y, m, d] = s.slice(0, 10).split('-');
  return d ? `${d}/${m}/${y}` : s;
};
const money = (n: number) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 100) : null);
const ageOf = (birth?: string) => {
  if (!birth) return null;
  const b = new Date(`${birth.slice(0, 10)}T12:00:00`);
  if (isNaN(b.getTime())) return null;
  const n = new Date();
  let age = n.getFullYear() - b.getFullYear();
  if (n.getMonth() < b.getMonth() || (n.getMonth() === b.getMonth() && n.getDate() < b.getDate())) age--;
  return age;
};
const timeSince = (start?: string) => {
  if (!start) return '';
  const s = new Date(`${start.slice(0, 10)}T12:00:00`);
  if (isNaN(s.getTime())) return '';
  const n = new Date();
  let months = (n.getFullYear() - s.getFullYear()) * 12 + (n.getMonth() - s.getMonth());
  if (n.getDate() < s.getDate()) months--;
  if (months < 1) return 'menos de 1 mês';
  const y = Math.floor(months / 12), m = months % 12;
  return [y ? `${y} ano${y > 1 ? 's' : ''}` : '', m ? `${m} ${m > 1 ? 'meses' : 'mês'}` : ''].filter(Boolean).join(' e ');
};
const normalize = (s: string) => (s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

const periodRange = (p: Period): { from: string; to: string } => {
  const today = todayStr();
  const now = new Date();
  if (p === 'year') return { from: `${now.getFullYear()}-01-01`, to: today };
  if (p === 'lastYear') return { from: `${now.getFullYear() - 1}-01-01`, to: `${now.getFullYear() - 1}-12-31` };
  if (p === '3m') { const d = new Date(now); d.setMonth(d.getMonth() - 3); return { from: ymd(d), to: today }; }
  if (p === '12m') { const d = new Date(now); d.setFullYear(d.getFullYear() - 1); return { from: ymd(d), to: today }; }
  return { from: '0000-01-01', to: today };
};

// Categoria do atleta, como no resto do sistema: Sub-(ano atual − ano de nascimento).
const categoryOf = (s?: Student) => {
  const y = s?.birthDate ? parseInt(s.birthDate.slice(0, 4), 10) : NaN;
  return Number.isFinite(y) ? `Sub-${new Date().getFullYear() - y}` : 'Sem categoria';
};
const categoryOrder = (c: string) => (c.startsWith('Sub-') ? parseInt(c.slice(4), 10) : 999);

const docDelivered = (v: any) => (typeof v === 'object' && v !== null ? !!v.delivered : !!v);

// ---------- Pequenos componentes visuais ----------

const Card: React.FC<{ title: string; icon: React.ElementType; children: React.ReactNode; right?: React.ReactNode }> = ({ title, icon: Icon, children, right }) => (
  <section className="bg-white rounded-2xl border border-gray-100 shadow-sm p-4 md:p-5">
    <div className="flex items-center justify-between gap-2 mb-4">
      <h3 className="font-bold text-gray-900 flex items-center gap-2"><Icon className="w-5 h-5 text-primary-600" /> {title}</h3>
      {right}
    </div>
    {children}
  </section>
);

const Kpi: React.FC<{
  label: string; value: React.ReactNode; sub?: React.ReactNode; tone?: 'default' | 'good' | 'warn' | 'bad';
  onClick?: () => void; active?: boolean; action?: string;
}> = ({ label, value, sub, tone = 'default', onClick, active, action }) => {
  const color = tone === 'good' ? 'text-green-600' : tone === 'warn' ? 'text-amber-600' : tone === 'bad' ? 'text-red-600' : 'text-gray-900';
  const body = (
    <>
      <p className="text-[11px] font-bold text-gray-500 uppercase tracking-wide">{label}</p>
      <p className={`text-2xl font-black mt-1 ${color}`}>{value}</p>
      {sub && <p className="text-xs text-gray-400 mt-0.5">{sub}</p>}
      {action && <p className="text-[11px] font-bold text-primary-600 mt-1">{action}</p>}
    </>
  );
  if (!onClick) return <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-4">{body}</div>;
  return (
    <button type="button" onClick={onClick} className={`text-left rounded-2xl border shadow-sm p-4 transition-colors ${active ? 'bg-primary-50 border-primary-500 ring-1 ring-primary-500' : 'bg-white border-gray-100 hover:border-primary-300 hover:bg-primary-50/40'}`}>
      {body}
    </button>
  );
};

const Info: React.FC<{ label: string; value?: React.ReactNode }> = ({ label, value }) => (
  <div className="min-w-0">
    <p className="text-[11px] font-bold text-gray-400 uppercase tracking-wide">{label}</p>
    <p className="text-sm text-gray-800 break-words">{value || <span className="text-gray-300">—</span>}</p>
  </div>
);

const Bar5: React.FC<{ value: number }> = ({ value }) => (
  <div className="flex items-center gap-2">
    <div className="flex-1 h-2.5 bg-gray-100 rounded-full overflow-hidden"><div className="h-full bg-primary-500 rounded-full" style={{ width: `${(value / 5) * 100}%` }} /></div>
    <span className="text-sm font-bold text-gray-700 w-8 text-right">{value.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}</span>
  </div>
);

// Listas dos cards: mostram os 10 primeiros e um botão "Ver todos".
const LIST_LIMIT = 10;
const useShowAll = () => {
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const take = <T,>(key: string, list: T[]): T[] => (open[key] ? list : list.slice(0, LIST_LIMIT));
  const toggle = (key: string) => setOpen(o => ({ ...o, [key]: !o[key] }));
  const reset = () => setOpen({});
  return { open, take, toggle, reset };
};
const ShowAllButton: React.FC<{ total: number; open?: boolean; onToggle: () => void }> = ({ total, open, onToggle }) =>
  total > LIST_LIMIT ? (
    <button type="button" onClick={onToggle} className="mt-3 w-full py-2 rounded-lg border border-dashed text-xs font-bold text-primary-600 hover:bg-primary-50">
      {open ? `Mostrar só os ${LIST_LIMIT} primeiros` : `Ver todos (${total})`}
    </button>
  ) : null;

const Empty: React.FC<{ text: string }> = ({ text }) => <p className="text-sm text-gray-400 py-4 text-center">{text}</p>;

// ---------- Estatísticas gerais (nenhum aluno selecionado) ----------

interface GeneralProps {
  students: Student[];
  groups: Group[];
  transactions: Transaction[];
  activities: Activity[];
  occurrences: Occurrence[];
  period: Period;
  isAdmin: boolean;
  onPickStudent: (s: Student) => void;
}

const GeneralStats: React.FC<GeneralProps> = ({ students, groups, transactions, activities, occurrences, period, isAdmin, onPickStudent }) => {
  const [groupId, setGroupId] = useState<string>('');            // '' = todos os grupos
  const more = useShowAll();
  const [scorerCat, setScorerCat] = useState('');                // '' = geral; senão a categoria (Sub-12...)

  const g = useMemo(() => {
    const { from, to } = periodRange(period);
    const today = todayStr();
    const inPeriod = (d: string) => !!d && d.slice(0, 10) >= from && d.slice(0, 10) <= to;
    const byId = new Map(students.map(s => [s.id, s]));

    // Aluno matriculado na data da atividade (pela matrícula e pela inativação).
    // Só conta o período em que o aluno esteve ativo: da matrícula até a inativação.
    // Inativo sem data de inativação: não dá para saber até quando, então não entra como esperado.
    const enrolledOn = (s: Student, d: string) =>
      (!s.enrollmentDate || s.enrollmentDate.slice(0, 10) <= d)
      && (s.active || (!!s.inactivationDate && s.inactivationDate.slice(0, 10) >= d));
    // Lista de quem era esperado na atividade (grupo ou convocados), como na Agenda;
    // quem esteve presente sempre entra (se foi, estava ativo).
    const expectedOf = (a: Activity): string[] => {
      const d = a.date.slice(0, 10);
      const base = a.groupId
        ? students.filter(s => (s.groupIds || []).includes(a.groupId!) && enrolledOn(s, d)).map(s => s.id)
        : (a.participants || []).filter(id => { const s = byId.get(id); return !!s && enrolledOn(s, d); });
      return [...new Set([...base, ...(a.attendance || []).filter(id => byId.has(id))])];
    };

    const acts = activities.filter(a => a.type !== 'MONTHLY_EVALUATION' && inPeriod(a.date) && (!groupId || a.groupId === groupId
      || (!a.groupId && (a.participants || []).some(id => (byId.get(id)?.groupIds || []).includes(groupId)))));
    const trainings = acts.filter(a => a.type !== 'GAME');
    const games = acts.filter(a => a.type === 'GAME').sort((a, b) => b.date.localeCompare(a.date));

    // Frequência média = presenças / vagas esperadas.
    const rate = (list: Activity[]) => {
      let expected = 0, present = 0;
      for (const a of list) {
        const exp = expectedOf(a);
        expected += exp.length;
        present += exp.filter(id => (a.attendance || []).includes(id)).length;
      }
      return { expected, present, pct: pct(present, expected) };
    };
    const trainRate = rate(trainings);
    const gameRate = rate(games);

    // Resultados (só jogos com placar).
    const played = games.filter(x => typeof x.homeScore === 'number' && typeof x.awayScore === 'number');
    const wins = played.filter(x => x.homeScore! > x.awayScore!).length;
    const draws = played.filter(x => x.homeScore === x.awayScore).length;
    const losses = played.length - wins - draws;
    const goalsFor = played.reduce((n, x) => n + (x.homeScore || 0), 0);
    const goalsAgainst = played.reduce((n, x) => n + (x.awayScore || 0), 0);
    const cleanSheets = played.filter(x => x.awayScore === 0).length;
    const ownGoals = played.reduce((n, x) => n + (x.scorers || []).filter(id => id === OWN_GOAL_ID).length, 0); // gols contra do adversário
    const points = wins * 3 + draws;
    const efficiency = played.length ? Math.round((points / (played.length * 3)) * 100) : null;

    // Por atleta: gols, jogos, presença em treinos.
    const perStudent = new Map<string, { goals: number; games: number; trainExp: number; trainPresent: number }>();
    const bump = (id: string) => { if (!perStudent.has(id)) perStudent.set(id, { goals: 0, games: 0, trainExp: 0, trainPresent: 0 }); return perStudent.get(id)!; };
    for (const x of games) {
      for (const id of x.scorers || []) if (byId.has(id)) bump(id).goals++;
      for (const id of x.attendance || []) if (byId.has(id)) bump(id).games++;
    }
    for (const t of trainings) for (const id of expectedOf(t)) {
      if (!byId.has(id)) continue;
      const r = bump(id); r.trainExp++; if ((t.attendance || []).includes(id)) r.trainPresent++;
    }
    const rows = [...perStudent.entries()].map(([id, r]) => ({ s: byId.get(id)!, ...r, freq: pct(r.trainPresent, r.trainExp) }));
    // Artilheiros: só alunos ativos.
    const scorers = rows.filter(r => r.goals > 0 && r.s.active).sort((a, b) => b.goals - a.goals || a.games - b.games || a.s.name.localeCompare(b.s.name));
    const mostPresent = rows.filter(r => r.trainExp >= 3 && r.s.active).sort((a, b) => (b.freq ?? 0) - (a.freq ?? 0) || b.trainPresent - a.trainPresent);
    const leastPresent = rows.filter(r => r.trainExp >= 3 && r.s.active && (r.freq ?? 0) < 50).sort((a, b) => (a.freq ?? 0) - (b.freq ?? 0));

    // Frequência por mês (% treinos e % jogos).
    const months = new Map<string, { t: Activity[]; j: Activity[] }>();
    for (const a of acts) {
      const k = a.date.slice(0, 7);
      const m = months.get(k) || { t: [], j: [] };
      (a.type === 'GAME' ? m.j : m.t).push(a);
      months.set(k, m);
    }
    const monthly = [...months.entries()].sort(([a], [b]) => a.localeCompare(b)).slice(-12).map(([k, m]) => ({
      name: `${MONTHS[Number(k.slice(5, 7)) - 1]}/${k.slice(2, 4)}`,
      'Treinos (%)': rate(m.t).pct ?? 0,
      'Jogos (%)': rate(m.j).pct ?? 0,
    }));

    // Por grupo.
    const perGroup = groups.map(gr => {
      const ga = activities.filter(a => a.groupId === gr.id && a.type !== 'MONTHLY_EVALUATION' && inPeriod(a.date));
      const gt = ga.filter(a => a.type !== 'GAME'), gj = ga.filter(a => a.type === 'GAME');
      const gp = gj.filter(x => typeof x.homeScore === 'number' && typeof x.awayScore === 'number');
      return {
        group: gr,
        athletes: students.filter(s => s.active && (s.groupIds || []).includes(gr.id)).length,
        trainings: gt.length, trainPct: rate(gt).pct,
        games: gj.length, gamePct: rate(gj).pct,
        w: gp.filter(x => x.homeScore! > x.awayScore!).length,
        d: gp.filter(x => x.homeScore === x.awayScore).length,
        l: gp.filter(x => x.homeScore! < x.awayScore!).length,
        gf: gp.reduce((n, x) => n + (x.homeScore || 0), 0),
        ga: gp.reduce((n, x) => n + (x.awayScore || 0), 0),
      };
    }).filter(r => r.athletes || r.trainings || r.games);

    // Avaliação (automática): notas de treinos e jogos do período, dos atletas do filtro.
    const scopeForRatings = students.filter(s => !groupId || (s.groupIds || []).includes(groupId)).map(s => s.id);
    const ratings = ratingSummary(activities.filter(a => inPeriod(a.date)), scopeForRatings);

    // Alunos.
    const scope = students.filter(s => !groupId || (s.groupIds || []).includes(groupId));
    const active = scope.filter(s => s.active);
    const newcomers = scope.filter(s => s.enrollmentDate && inPeriod(s.enrollmentDate)).length;
    const leavers = scope.filter(s => !s.active && s.inactivationDate && inPeriod(s.inactivationDate)).length;
    const medicalExpired = active.filter(s => s.medicalCertificateExpiry && s.medicalCertificateExpiry.slice(0, 10) < today).length;

    // Financeiro (administradores): recebido no período.
    const scopeIds = new Set(scope.map(s => s.id));
    const income = transactions.filter(t => t.type === TransactionType.INCOME && t.status !== PaymentStatus.CANCELLED && (!groupId || (t.studentId && scopeIds.has(t.studentId))));
    const received = income.filter(t => t.status === PaymentStatus.PAID && inPeriod((t.paymentDate || t.date)));
    const sum = (l: Transaction[]) => l.reduce((n, t) => n + (Number(t.amount) || 0), 0);

    return {
      from, to, trainings: trainings.length, games: games.length, played: played.length,
      trainRate, gameRate, wins, draws, losses, goalsFor, goalsAgainst, cleanSheets, ownGoals, efficiency,
      scorers, mostPresent, leastPresent, monthly, perGroup, gamesList: games,
      ratings,
      activeCount: active.length, competitive: active.filter(s => s.competitive).length, inactiveCount: scope.length - active.length, newcomers, leavers, medicalExpired,
      occurrences: occurrences.filter(o => inPeriod(o.date) && (!groupId || scopeIds.has(o.studentId))).length,
      received: sum(received),
    };
  }, [students, groups, transactions, activities, occurrences, period, groupId]);

  const n1 = (v: number) => v.toLocaleString('pt-BR', { maximumFractionDigits: 1 });
  const games = more.take('games', g.gamesList);

  // Artilharia: média geral e por categoria (gols de atletas ÷ jogos com atletas da categoria).
  const scoring = useMemo(() => {
    const byId = new Map(students.map(s => [s.id, s]));
    const withScore = g.gamesList.filter(x => typeof x.homeScore === 'number' && typeof x.awayScore === 'number');
    const summarize = (cat: string) => {
      const rows = g.scorers.filter(r => !cat || categoryOf(r.s) === cat);
      const goals = rows.reduce((n, r) => n + r.goals, 0);
      const gamesCount = withScore.filter(x => (x.attendance || []).some(id => byId.get(id)?.active && (!cat || categoryOf(byId.get(id)) === cat))).length;
      return { cat, rows, goals, games: gamesCount, scorers: rows.length, avg: gamesCount ? goals / gamesCount : null };
    };
    const cats = [...new Set(g.scorers.map(r => categoryOf(r.s)))].sort((a, b) => categoryOrder(a) - categoryOrder(b));
    return { general: summarize(''), perCat: cats.map(summarize), cats };
  }, [g.gamesList, g.scorers, students]);
  const shownScoring = scorerCat ? (scoring.perCat.find(c => c.cat === scorerCat) || scoring.general) : scoring.general;
  const avatar = (s: Student) => s.photoUrl || `https://ui-avatars.com/api/?name=${encodeURIComponent(s.name)}&background=random`;
  const StudentCell: React.FC<{ s: Student }> = ({ s }) => (
    <button type="button" onClick={() => onPickStudent(s)} className="flex items-center gap-2 text-left hover:text-primary-600 min-w-0" title="Ver estatísticas do atleta">
      <img src={avatar(s)} alt="" className="w-7 h-7 rounded-full object-cover bg-gray-100 shrink-0" />
      <span className="truncate">{s.name}</span>
    </button>
  );

  return (
    <>
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-black text-gray-900">Estatísticas gerais</h2>
          <p className="text-xs text-gray-400">{g.from === '0000-01-01' ? 'Desde o início' : `De ${formatDate(g.from)}`} até {formatDate(g.to)} · escolha um aluno acima para ver os dados dele</p>
        </div>
        {groups.length > 0 && (
          <select value={groupId} onChange={e => setGroupId(e.target.value)} className="border rounded-xl px-3 py-2 text-sm bg-white focus:ring-2 focus:ring-primary-500 outline-none" aria-label="Grupo">
            <option value="">Todos os grupos</option>
            {groups.map(gr => <option key={gr.id} value={gr.id}>{gr.name}</option>)}
          </select>
        )}
      </div>

      {/* Jogos e resultados */}
      <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-8 gap-3">
        <Kpi label="Jogos" value={g.games} sub={g.played !== g.games ? `${g.played} com placar` : 'no período'} />
        <Kpi label="Vitórias" value={g.wins} tone={g.wins ? 'good' : 'default'} />
        <Kpi label="Empates" value={g.draws} />
        <Kpi label="Derrotas" value={g.losses} tone={g.losses ? 'bad' : 'default'} />
        <Kpi label="Aproveitamento" value={g.efficiency == null ? '—' : `${g.efficiency}%`} sub="pontos ganhos" tone={g.efficiency == null ? 'default' : g.efficiency >= 60 ? 'good' : g.efficiency >= 40 ? 'warn' : 'bad'} />
        <Kpi label="Gols a favor" value={g.goalsFor} sub={g.played ? `${n1(g.goalsFor / g.played)} por jogo${g.ownGoals ? ` · ${g.ownGoals} gol(s) contra do adversário` : ''}` : undefined} />
        <Kpi label="Gols contra" value={g.goalsAgainst} sub={g.played ? `${n1(g.goalsAgainst / g.played)} por jogo` : undefined} />
        <Kpi label="Saldo de gols" value={g.goalsFor - g.goalsAgainst > 0 ? `+${g.goalsFor - g.goalsAgainst}` : g.goalsFor - g.goalsAgainst} sub={`${g.cleanSheets} jogo(s) sem sofrer gol`} tone={g.goalsFor - g.goalsAgainst > 0 ? 'good' : g.goalsFor - g.goalsAgainst < 0 ? 'bad' : 'default'} />
      </div>

      {/* Frequência, atletas e avaliações */}
      <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-6 gap-3">
        <Kpi label="Frequência nos treinos" value={g.trainRate.pct == null ? '—' : `${g.trainRate.pct}%`} sub={`${g.trainings} treinos · ${g.trainRate.present} presenças`} tone={g.trainRate.pct == null ? 'default' : g.trainRate.pct >= 75 ? 'good' : g.trainRate.pct >= 50 ? 'warn' : 'bad'} />
        <Kpi label="Frequência nos jogos" value={g.gameRate.pct == null ? '—' : `${g.gameRate.pct}%`} sub={`${g.gameRate.present} de ${g.gameRate.expected} convocações`} tone={g.gameRate.pct == null ? 'default' : g.gameRate.pct >= 75 ? 'good' : g.gameRate.pct >= 50 ? 'warn' : 'bad'} />
        <Kpi label="Atletas ativos" value={g.activeCount} sub={`${g.competitive} competitivo(s) · ${g.inactiveCount} inativo(s)`} />
        <Kpi label="Entradas / saídas" value={`${g.newcomers} / ${g.leavers}`} sub="matrículas e inativações no período" />
        <Kpi label="Nota média" value={g.ratings.overall == null ? '—' : n1(g.ratings.overall)} sub={g.ratings.count ? `de 5 · ${g.ratings.count} nota(s) de treinos e jogos` : 'sem notas no período'} />
        <Kpi label="Atestados vencidos" value={g.medicalExpired} sub="atletas ativos" tone={g.medicalExpired ? 'warn' : 'good'} />
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
        <Card title="Frequência média por mês" icon={CalendarCheck} right={<span className="text-xs text-gray-400">% de presença</span>}>
          {g.monthly.length === 0 ? <Empty text="Nenhum treino ou jogo no período." /> : (
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={g.monthly}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f3f4f6" />
                  <XAxis dataKey="name" axisLine={false} tickLine={false} tick={{ fill: '#6b7280', fontSize: 12 }} />
                  <YAxis axisLine={false} tickLine={false} tick={{ fill: '#9ca3af', fontSize: 12 }} domain={[0, 100]} unit="%" />
                  <Tooltip cursor={{ fill: '#f9fafb' }} formatter={(v: any) => `${v}%`} contentStyle={{ borderRadius: 8, border: 'none', boxShadow: '0 4px 6px -1px rgb(0 0 0 / 0.1)' }} />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  <Bar dataKey="Treinos (%)" fill="#16a34a" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="Jogos (%)" fill="#f97316" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </Card>

        <Card title="Artilheiros" icon={Trophy} right={<span className="text-xs text-gray-400">clique para ver o atleta</span>}>
          {g.scorers.length === 0 ? <Empty text="Nenhum gol registrado no período." /> : (
            <>
              {/* Filtro por categoria */}
              <div className="flex flex-wrap gap-1.5 mb-3">
                {['', ...scoring.cats].map(c => (
                  <button key={c || 'geral'} type="button" onClick={() => { setScorerCat(c); if (more.open.scorers) more.toggle('scorers'); }}
                    className={`px-2.5 py-1 rounded-full border text-[11px] font-bold ${scorerCat === c ? 'bg-gray-900 border-gray-900 text-white' : 'bg-white text-gray-600 hover:bg-gray-50'}`}>
                    {c || 'Geral'}
                  </button>
                ))}
              </div>
              {/* Média da seleção */}
              <div className="grid grid-cols-3 gap-2 mb-3 text-center">
                <div className="bg-gray-50 rounded-xl p-2"><p className="text-lg font-black text-gray-900">{shownScoring.goals}</p><p className="text-[11px] text-gray-500">gols de atletas</p></div>
                <div className="bg-gray-50 rounded-xl p-2"><p className="text-lg font-black text-gray-900">{shownScoring.games}</p><p className="text-[11px] text-gray-500">jogos</p></div>
                <div className="bg-primary-50 rounded-xl p-2"><p className="text-lg font-black text-primary-700">{shownScoring.avg == null ? '—' : n1(shownScoring.avg)}</p><p className="text-[11px] text-gray-500">média de gols por jogo{scorerCat ? ` (${scorerCat})` : ' (geral)'}</p></div>
              </div>
              <table className="w-full text-sm">
                <thead><tr className="text-left text-[11px] text-gray-400 uppercase"><th className="py-1.5 w-8">#</th><th className="py-1.5">Atleta</th><th className="py-1.5 text-center hidden sm:table-cell">Categoria</th><th className="py-1.5 text-center">Jogos</th><th className="py-1.5 text-center">Gols</th><th className="py-1.5 text-center">Média</th></tr></thead>
                <tbody className="divide-y">
                  {more.take('scorers', shownScoring.rows).map((r, i) => (
                    <tr key={r.s.id}>
                      <td className="py-1.5 font-black text-gray-400">{i + 1}º</td>
                      <td className="py-1.5 max-w-0 w-full"><StudentCell s={r.s} /></td>
                      <td className="py-1.5 text-center text-gray-500 text-xs whitespace-nowrap hidden sm:table-cell">{categoryOf(r.s)}</td>
                      <td className="py-1.5 text-center text-gray-600">{r.games}</td>
                      <td className="py-1.5 text-center font-black whitespace-nowrap">⚽ {r.goals}</td>
                      <td className="py-1.5 text-center text-gray-500">{r.games ? n1(r.goals / r.games) : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <ShowAllButton total={shownScoring.rows.length} open={more.open.scorers} onToggle={() => more.toggle('scorers')} />

              {/* Média por categoria (na visão geral) */}
              {!scorerCat && scoring.perCat.length > 1 && (
                <div className="mt-4 pt-3 border-t">
                  <p className="text-xs font-bold text-gray-500 uppercase mb-2">Média por categoria</p>
                  <table className="w-full text-sm">
                    <thead><tr className="text-left text-[11px] text-gray-400 uppercase"><th className="py-1">Categoria</th><th className="py-1 text-center">Artilheiros</th><th className="py-1 text-center">Gols</th><th className="py-1 text-center">Jogos</th><th className="py-1 text-center">Média</th></tr></thead>
                    <tbody className="divide-y">
                      {scoring.perCat.map(c => (
                        <tr key={c.cat} className="hover:bg-gray-50 cursor-pointer" onClick={() => setScorerCat(c.cat)} title={`Ver artilheiros ${c.cat}`}>
                          <td className="py-1.5 font-bold text-gray-800">{c.cat}</td>
                          <td className="py-1.5 text-center">{c.scorers}</td>
                          <td className="py-1.5 text-center font-bold">{c.goals}</td>
                          <td className="py-1.5 text-center">{c.games}</td>
                          <td className="py-1.5 text-center font-black text-primary-700">{c.avg == null ? '—' : n1(c.avg)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </Card>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
        <Card title="Mais assíduos nos treinos" icon={CheckCircle2} right={<span className="text-xs text-gray-400">mín. 3 treinos</span>}>
          {g.mostPresent.length === 0 ? <Empty text="Sem treinos suficientes no período." /> : (
            <div className="divide-y">
              {more.take('mostPresent', g.mostPresent).map(r => (
                <div key={r.s.id} className="py-1.5 flex items-center gap-3 text-sm">
                  <div className="flex-1 min-w-0"><StudentCell s={r.s} /></div>
                  <span className="text-xs text-gray-400 whitespace-nowrap">{r.trainPresent}/{r.trainExp}</span>
                  <span className="w-12 text-right font-black text-green-600">{r.freq}%</span>
                </div>
              ))}
            </div>
          )}
          <ShowAllButton total={g.mostPresent.length} open={more.open.mostPresent} onToggle={() => more.toggle('mostPresent')} />
        </Card>
        <Card title="Frequência abaixo de 50%" icon={AlertTriangle} right={<span className="text-xs text-gray-400">atletas ativos</span>}>
          {g.leastPresent.length === 0 ? <Empty text="Nenhum atleta ativo com frequência abaixo de 50%." /> : (
            <div className="divide-y">
              {more.take('leastPresent', g.leastPresent).map(r => (
                <div key={r.s.id} className="py-1.5 flex items-center gap-3 text-sm">
                  <div className="flex-1 min-w-0"><StudentCell s={r.s} /></div>
                  <span className="text-xs text-gray-400 whitespace-nowrap">{r.trainPresent}/{r.trainExp}</span>
                  <span className="w-12 text-right font-black text-red-600">{r.freq}%</span>
                </div>
              ))}
            </div>
          )}
          <ShowAllButton total={g.leastPresent.length} open={more.open.leastPresent} onToggle={() => more.toggle('leastPresent')} />
        </Card>
      </div>

      {g.perGroup.length > 0 && !groupId && (
        <Card title="Por grupo" icon={Shield}>
          <div className="overflow-x-auto">
            <table className="w-full text-sm min-w-[720px]">
              <thead><tr className="text-left text-[11px] text-gray-400 uppercase">
                <th className="py-2 pr-2">Grupo</th><th className="py-2 px-2 text-center">Atletas</th><th className="py-2 px-2 text-center">Treinos</th><th className="py-2 px-2 text-center">Freq. treinos</th>
                <th className="py-2 px-2 text-center">Jogos</th><th className="py-2 px-2 text-center">Freq. jogos</th><th className="py-2 px-2 text-center">V / E / D</th><th className="py-2 px-2 text-center">Gols (pró x contra)</th>
              </tr></thead>
              <tbody className="divide-y">
                {more.take('groups', g.perGroup).map(r => (
                  <tr key={r.group.id} className="hover:bg-gray-50 cursor-pointer" onClick={() => setGroupId(r.group.id)} title="Ver só este grupo">
                    <td className="py-2 pr-2 font-bold text-gray-800">{r.group.name}</td>
                    <td className="py-2 px-2 text-center">{r.athletes}</td>
                    <td className="py-2 px-2 text-center">{r.trainings}</td>
                    <td className="py-2 px-2 text-center font-bold">{r.trainPct == null ? '—' : `${r.trainPct}%`}</td>
                    <td className="py-2 px-2 text-center">{r.games}</td>
                    <td className="py-2 px-2 text-center font-bold">{r.gamePct == null ? '—' : `${r.gamePct}%`}</td>
                    <td className="py-2 px-2 text-center">{r.games ? `${r.w} / ${r.d} / ${r.l}` : '—'}</td>
                    <td className="py-2 px-2 text-center">{r.games ? `${r.gf} x ${r.ga}` : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ShowAllButton total={g.perGroup.length} open={more.open.groups} onToggle={() => more.toggle('groups')} />
        </Card>
      )}

      <Card title="Jogos do período" icon={Trophy} right={<span className="text-xs text-gray-400">{g.wins}V · {g.draws}E · {g.losses}D</span>}>
        {g.gamesList.length === 0 ? <Empty text="Nenhum jogo no período." /> : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-sm min-w-[600px]">
                <thead><tr className="text-left text-[11px] text-gray-400 uppercase"><th className="py-2 pr-2">Data</th><th className="py-2 pr-2">Jogo</th><th className="py-2 pr-2">Grupo</th><th className="py-2 pr-2 text-center">Placar</th><th className="py-2 text-center">Presentes</th></tr></thead>
                <tbody className="divide-y">
                  {games.map(x => {
                    const has = typeof x.homeScore === 'number' && typeof x.awayScore === 'number';
                    const res = has ? (x.homeScore! > x.awayScore! ? 'V' : x.homeScore === x.awayScore ? 'E' : 'D') : '';
                    return (
                      <tr key={x.id}>
                        <td className="py-2 pr-2 text-gray-500 whitespace-nowrap">{formatDate(x.date)}</td>
                        <td className="py-2 pr-2 text-gray-800">{x.title}{x.opponent ? <span className="text-gray-400"> · x {x.opponent}</span> : ''}</td>
                        <td className="py-2 pr-2 text-gray-500">{groups.find(gr => gr.id === x.groupId)?.name || <span className="text-gray-300">—</span>}</td>
                        <td className="py-2 pr-2 text-center whitespace-nowrap">{has ? <><span className="font-bold">{x.homeScore} x {x.awayScore}</span>{x.walkover && <span className="ml-1 text-[10px] font-black rounded px-1 bg-gray-800 text-white" title="Resultado por W.O.">WO</span>} <span className={`ml-1 text-[10px] font-black rounded px-1 ${res === 'V' ? 'bg-green-100 text-green-700' : res === 'E' ? 'bg-gray-100 text-gray-600' : 'bg-red-100 text-red-700'}`}>{res}</span></> : <span className="text-gray-300">—</span>}</td>
                        <td className="py-2 text-center text-gray-600">{(x.attendance || []).length}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <ShowAllButton total={g.gamesList.length} open={more.open.games} onToggle={() => more.toggle('games')} />
          </>
        )}
      </Card>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
        <Card title="Avaliação (média geral)" icon={Star} right={g.ratings.overall != null ? <span className="text-xs font-bold text-primary-600">média {n1(g.ratings.overall)} de 5</span> : undefined}>
          {g.ratings.count === 0 ? <Empty text="Nenhuma nota de treino ou jogo no período." /> : (
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-2 text-center">
                <div className="bg-gray-50 rounded-xl p-2"><p className="text-lg font-black text-gray-900">{g.ratings.trainAvg != null ? n1(g.ratings.trainAvg) : '—'}</p><p className="text-[11px] text-gray-500">treinos ({g.ratings.trainCount} nota(s))</p></div>
                <div className="bg-gray-50 rounded-xl p-2"><p className="text-lg font-black text-gray-900">{g.ratings.gameAvg != null ? n1(g.ratings.gameAvg) : '—'}</p><p className="text-[11px] text-gray-500">jogos ({g.ratings.gameCount} nota(s))</p></div>
              </div>
              {g.ratings.byType.length > 0 && (
                <div className="space-y-2.5">
                  <p className="text-[11px] font-black uppercase text-gray-500">Por tipo de treino</p>
                  {g.ratings.byType.map(t => (
                    <div key={t.type}><p className="text-xs font-bold text-gray-500 mb-0.5">{t.type} <span className="font-normal text-gray-400">({t.n})</span></p><Bar5 value={t.avg} /></div>
                  ))}
                </div>
              )}
            </div>
          )}
        </Card>
        <Card title="Resumo" icon={BarChart3}>
          <div className="grid grid-cols-2 gap-3 text-sm">
            <Info label="Treinos realizados" value={String(g.trainings)} />
            <Info label="Presenças em treinos" value={`${g.trainRate.present} de ${g.trainRate.expected}`} />
            <Info label="Presenças em jogos" value={`${g.gameRate.present} de ${g.gameRate.expected}`} />
            <Info label="Ocorrências" value={String(g.occurrences)} />
            <Info label="Atestados vencidos" value={<span className={g.medicalExpired ? 'text-amber-600 font-bold' : ''}>{g.medicalExpired} atleta(s) ativo(s)</span>} />
            {isAdmin && <Info label="Recebido no período" value={<span className="text-green-700 font-bold">{money(g.received)}</span>} />}
          </div>
        </Card>
      </div>
    </>
  );
};

// ---------- Página ----------

export const StatisticsPage: React.FC<Props> = ({ students, groups, plans, transactions, activities, occurrences, currentUser, onNavigate }) => {
  const isAdmin = currentUser?.role === UserRole.ADMIN;
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [showInactive, setShowInactive] = useState(false);
  const [period, setPeriod] = useState<Period>('year');
  const [onlyGoals, setOnlyGoals] = useState(false);      // jogos: só as partidas com gols do aluno
  const more = useShowAll();
  const gamesRef = useRef<HTMLDivElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const close = (e: MouseEvent) => { if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);

  const options = useMemo(() => {
    const q = normalize(query.trim());
    return students
      .filter(s => (showInactive || s.active) && (!q || normalize(s.name).includes(q)))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [students, query, showInactive]);

  const student = students.find(s => s.id === selectedId) || null;

  const pick = (s: Student) => { setSelectedId(s.id); setQuery(''); setOpen(false); setOnlyGoals(false); more.reset(); window.scrollTo({ top: 0, behavior: 'smooth' }); };

  // Clique em "Gols": mostra só as partidas em que o aluno marcou (clicar de novo volta a mostrar todas).
  const toggleOnlyGoals = () => {
    const next = !onlyGoals;
    setOnlyGoals(next);
    if (next) setTimeout(() => gamesRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
  };
  // Cobranças em aberto: abre a ficha do aluno na aba Financeiro (tela Alunos).
  const openCharges = () => { if (student && onNavigate) onNavigate('students', { openStudent: { studentId: student.id, tab: 'FINANCE' } }); };

  const stats = useMemo(() => {
    if (!student) return null;
    const range = periodRange(period);
    // Só conta atividades enquanto o aluno estava no clube.
    const from = [range.from, (student.enrollmentDate || '').slice(0, 10)].filter(Boolean).sort().pop()!;
    const inactiveEnd = !student.active && student.inactivationDate ? student.inactivationDate.slice(0, 10) : '';
    const to = inactiveEnd && inactiveEnd < range.to ? inactiveEnd : range.to;
    const inPeriod = (d: string) => !!d && d.slice(0, 10) >= from && d.slice(0, 10) <= to;

    const isCalled = (a: Activity) =>
      (a.groupId && (student.groupIds || []).includes(a.groupId)) || (a.participants || []).includes(student.id) || (a.attendance || []).includes(student.id);
    const mine = activities.filter(a => a.type !== 'MONTHLY_EVALUATION' && inPeriod(a.date) && isCalled(a));
    const present = (a: Activity) => (a.attendance || []).includes(student.id);

    const trainings = mine.filter(a => a.type !== 'GAME');
    const games = mine.filter(a => a.type === 'GAME').sort((a, b) => b.date.localeCompare(a.date));
    const trainingsPresent = trainings.filter(present).length;
    const gamesPlayed = games.filter(present);
    const goals = games.reduce((n, g) => n + (g.scorers || []).filter(id => id === student.id).length, 0);

    let wins = 0, draws = 0, losses = 0, starter = 0, reserve = 0;
    for (const g of gamesPlayed) {
      if (typeof g.homeScore === 'number' && typeof g.awayScore === 'number') {
        if (g.homeScore > g.awayScore) wins++; else if (g.homeScore === g.awayScore) draws++; else losses++;
      }
      if (g.lineup?.starting?.some(p => p.studentId === student.id)) starter++;
      else if (g.lineup?.reserves?.some(r => r.studentId === student.id)) reserve++;
    }

    // Presença por mês (até 12 meses mais recentes do período).
    const byMonth = new Map<string, { treinos: number; treinosPresente: number; jogos: number; jogosPresente: number }>();
    for (const a of mine) {
      const k = a.date.slice(0, 7);
      const m = byMonth.get(k) || { treinos: 0, treinosPresente: 0, jogos: 0, jogosPresente: 0 };
      if (a.type === 'GAME') { m.jogos++; if (present(a)) m.jogosPresente++; } else { m.treinos++; if (present(a)) m.treinosPresente++; }
      byMonth.set(k, m);
    }
    const monthly = [...byMonth.entries()].sort(([a], [b]) => a.localeCompare(b)).slice(-12).map(([k, m]) => ({
      name: `${MONTHS[Number(k.slice(5, 7)) - 1]}/${k.slice(2, 4)}`,
      Presenças: m.treinosPresente + m.jogosPresente,
      Faltas: (m.treinos - m.treinosPresente) + (m.jogos - m.jogosPresente),
    }));

    // Confirmações de presença (RSVP) dos jogos.
    const rsvps = activities.flatMap(a => (inPeriod(a.date) ? (a.rsvps || []).filter(r => r.studentId === student.id) : []));
    const rsvpConfirmed = rsvps.filter(r => r.status === 'CONFIRMED').length;

    // Avaliação mensal automática: notas de treinos e jogos de cada mês do período.
    const evaluations = monthlyEvaluationsFor(activities.filter(a => inPeriod(a.date)), student.id);
    const ratingInfo = ratingSummary(activities.filter(a => inPeriod(a.date)), [student.id]);
    const overall = ratingInfo.overall;

    // Financeiro (mensalidades e cobranças do aluno).
    const today = todayStr();
    // Inclui as cobranças futuras (a vencer), menos no filtro "Ano passado".
    const chargeEnd = period === 'lastYear' ? range.to : '9999-12-31';
    const charges = transactions
      .filter(t => t.studentId === student.id && t.type === TransactionType.INCOME && t.status !== PaymentStatus.CANCELLED
        && !!t.date && t.date.slice(0, 10) >= from && t.date.slice(0, 10) <= chargeEnd)
      .sort((a, b) => b.date.localeCompare(a.date));
    const paid = charges.filter(t => t.status === PaymentStatus.PAID);
    const unpaid = charges.filter(t => t.status !== PaymentStatus.PAID);
    const late = unpaid.filter(t => t.status === PaymentStatus.LATE || t.date.slice(0, 10) < today);
    const sum = (l: Transaction[]) => l.reduce((n, t) => n + (Number(t.amount) || 0), 0);

    const studentOccurrences = occurrences.filter(o => o.studentId === student.id && inPeriod(o.date)).sort((a, b) => b.date.localeCompare(a.date));

    return {
      from, to,
      trainings: trainings.length, trainingsPresent,
      games: games.length, gamesPlayed: gamesPlayed.length, gamesList: games, goals,
      wins, draws, losses, starter, reserve,
      monthly, rsvps: rsvps.length, rsvpConfirmed,
      evaluations, ratingInfo, overall,
      charges, paid: sum(paid), paidCount: paid.length, openTotal: sum(unpaid), openCount: unpaid.length, lateTotal: sum(late), lateCount: late.length,
      occurrences: studentOccurrences,
    };
  }, [student, period, activities, transactions, occurrences]);

  const plan = student ? plans.find(p => p.id === student.planId) : null;
  const studentGroups = student ? groups.filter(g => (student.groupIds || []).includes(g.id)).map(g => g.name) : [];
  const age = student ? ageOf(student.birthDate) : null;
  const medicalExpired = !!student?.medicalCertificateExpiry && student.medicalCertificateExpiry.slice(0, 10) < todayStr();
  const freqTrain = stats ? pct(stats.trainingsPresent, stats.trainings) : null;
  const freqGames = stats ? pct(stats.gamesPlayed, stats.games) : null;
  const shownGames = !stats ? [] : onlyGoals && student ? stats.gamesList.filter(g => (g.scorers || []).includes(student.id)) : stats.gamesList;
  const toneOf = (p: number | null) => (p == null ? 'default' : p >= 75 ? 'good' : p >= 50 ? 'warn' : 'bad');

  return (
    <div className="space-y-5">
      {/* Seleção do aluno e período */}
      <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-4 flex flex-col lg:flex-row lg:items-end gap-3">
        <div className="flex-1 relative" ref={boxRef}>
          <div className="flex items-center justify-between gap-2 mb-1">
            <label className="block text-xs font-bold text-gray-500 uppercase">Aluno</label>
            <label className="flex items-center gap-1.5 text-xs text-gray-500 cursor-pointer select-none">
              <input type="checkbox" checked={showInactive} onChange={e => setShowInactive(e.target.checked)} /> Incluir inativos
            </label>
          </div>
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
            <input
              className="w-full border rounded-xl pl-9 pr-9 py-2.5 text-sm focus:ring-2 focus:ring-primary-500 outline-none"
              placeholder={student ? student.name : 'Digite o nome do aluno...'}
              value={query}
              onChange={e => { setQuery(e.target.value); setOpen(true); }}
              onFocus={() => setOpen(true)}
              aria-label="Buscar aluno"
            />
            {(query || student) && (
              <button onClick={() => { setQuery(''); setSelectedId(null); }} className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600" aria-label="Limpar"><X className="w-4 h-4" /></button>
            )}
          </div>
          {open && (
            <div className="absolute z-20 mt-1 w-full bg-white border rounded-xl shadow-lg max-h-72 overflow-y-auto">
              {options.length === 0 ? <p className="p-3 text-sm text-gray-400">Nenhum aluno encontrado.</p> : options.map(s => (
                <button key={s.id} onClick={() => pick(s)} className={`w-full flex items-center gap-3 px-3 py-2 text-left hover:bg-primary-50 ${s.id === selectedId ? 'bg-primary-50' : ''}`}>
                  <img src={s.photoUrl || `https://ui-avatars.com/api/?name=${encodeURIComponent(s.name)}&background=random`} alt="" className="w-8 h-8 rounded-full object-cover bg-gray-100" />
                  <span className="text-sm text-gray-800 flex-1">{s.name}</span>
                  {!s.active && <span className="text-[10px] font-bold text-gray-500 bg-gray-100 rounded px-1.5 py-0.5">INATIVO</span>}
                </button>
              ))}
            </div>
          )}
        </div>
        <div>
          <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Período</label>
          <div className="flex flex-wrap gap-1.5">
            {PERIODS.map(p => (
              <button key={p.id} onClick={() => setPeriod(p.id)} className={`px-3 py-2 rounded-full border text-xs font-bold ${period === p.id ? 'bg-gray-900 border-gray-900 text-white' : 'bg-white text-gray-600 hover:bg-gray-50'}`}>{p.label}</button>
            ))}
          </div>
        </div>
      </div>

      {!student || !stats ? (
        <GeneralStats students={students} groups={groups} transactions={transactions} activities={activities} occurrences={occurrences} period={period} isAdmin={isAdmin} onPickStudent={pick} />
      ) : (
        <>
          {/* Cabeçalho do aluno */}
          <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-4 md:p-5 flex flex-col sm:flex-row gap-4 sm:items-center">
            <img src={student.photoUrl || `https://ui-avatars.com/api/?name=${encodeURIComponent(student.name)}&background=random`} alt="" className="w-20 h-20 rounded-full object-cover border-4 border-primary-100 bg-gray-100 shrink-0" />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-xl font-black text-gray-900">{student.name}</h2>
                <span className={`text-[11px] font-bold rounded-full px-2 py-0.5 ${student.active ? 'bg-green-100 text-green-700' : 'bg-gray-200 text-gray-600'}`}>{student.active ? 'ATIVO' : 'INATIVO'}</span>
                {student.competitive && <span className="text-[11px] font-bold rounded-full px-2 py-0.5 bg-amber-100 text-amber-700 flex items-center gap-1"><Trophy className="w-3 h-3" /> COMPETITIVO</span>}
              </div>
              <p className="text-sm text-gray-500 mt-1">
                {[age != null ? `${age} anos` : '', studentGroups.join(', '), (student.positions || []).join(', ')].filter(Boolean).join(' · ') || '—'}
              </p>
              <p className="text-xs text-gray-400 mt-0.5">
                {student.enrollmentDate ? <>No clube desde {formatDate(student.enrollmentDate)} ({timeSince(student.enrollmentDate)})</> : 'Data de matrícula não informada'}
                {plan && <> · Plano {plan.name}{isAdmin ? ` (${money(Number(plan.price) || 0)})` : ''}</>}
              </p>
              {!student.active && (student.inactiveReason || student.inactivationDate) && (
                <p className="text-xs text-gray-500 mt-1">Inativo{student.inactivationDate ? ` desde ${formatDate(student.inactivationDate)}` : ''}{student.inactiveReason ? ` · Motivo: ${student.inactiveReason}` : ''}</p>
              )}
            </div>
            <p className="text-xs text-gray-400 sm:text-right shrink-0">Período analisado<br /><strong className="text-gray-600">{stats.from === '0000-01-01' ? 'início' : formatDate(stats.from)} a {formatDate(stats.to)}</strong></p>
          </div>

          {/* Números principais */}
          <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
            <Kpi label="Presença nos treinos" value={freqTrain == null ? '—' : `${freqTrain}%`} sub={`${stats.trainingsPresent} de ${stats.trainings} treinos`} tone={toneOf(freqTrain)} />
            <Kpi label="Jogos disputados" value={stats.gamesPlayed} sub={`de ${stats.games} convocações${freqGames != null ? ` (${freqGames}%)` : ''}`} />
            <Kpi label="Gols" value={stats.goals} sub={stats.gamesPlayed ? `${(stats.goals / stats.gamesPlayed).toLocaleString('pt-BR', { maximumFractionDigits: 2 })} por jogo` : 'sem jogos'}
              onClick={stats.goals > 0 ? toggleOnlyGoals : undefined} active={onlyGoals} action={stats.goals > 0 ? (onlyGoals ? 'Filtrando jogos com gols ✕' : 'Ver jogos com gols') : undefined} />
            <Kpi label="Vitórias / Empates / Derrotas" value={`${stats.wins} / ${stats.draws} / ${stats.losses}`} sub="nos jogos em que esteve" />
            <Kpi label="Nota média" value={stats.overall == null ? '—' : stats.overall.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} sub={stats.ratingInfo.count ? `de 5 · ${stats.ratingInfo.count} nota(s) em treinos e jogos` : 'sem notas no período'} />
            {isAdmin
              // "Em aberto" considera só o que já venceu e não foi pago; mensalidades a vencer não contam.
              ? <Kpi label="Em aberto" value={money(stats.lateTotal)} sub={stats.lateCount ? `${stats.lateCount} cobrança(s) vencida(s)` : 'nenhuma pendência vencida'} tone={stats.lateCount ? 'bad' : 'good'}
                  onClick={stats.lateCount > 0 && onNavigate ? openCharges : undefined} action={stats.lateCount > 0 && onNavigate ? 'Ir para as cobranças →' : undefined} />
              : <Kpi label="Ocorrências" value={stats.occurrences.length} sub="no período" tone={stats.occurrences.length ? 'warn' : 'good'} />}
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
            {/* Frequência */}
            <Card title="Frequência por mês" icon={CalendarCheck} right={<span className="text-xs text-gray-400">treinos e jogos</span>}>
              {stats.monthly.length === 0 ? <Empty text="Nenhum treino ou jogo no período." /> : (
                <>
                  <div className="h-64">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={stats.monthly}>
                        <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f3f4f6" />
                        <XAxis dataKey="name" axisLine={false} tickLine={false} tick={{ fill: '#6b7280', fontSize: 12 }} />
                        <YAxis axisLine={false} tickLine={false} tick={{ fill: '#9ca3af', fontSize: 12 }} allowDecimals={false} />
                        <Tooltip cursor={{ fill: '#f9fafb' }} contentStyle={{ borderRadius: 8, border: 'none', boxShadow: '0 4px 6px -1px rgb(0 0 0 / 0.1)' }} />
                        <Legend wrapperStyle={{ fontSize: 12 }} />
                        <Bar dataKey="Presenças" stackId="a" fill="#16a34a" />
                        <Bar dataKey="Faltas" stackId="a" fill="#f87171" radius={[4, 4, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                  <div className="grid grid-cols-3 gap-3 mt-3 text-center">
                    <div className="bg-gray-50 rounded-xl p-2"><p className="text-lg font-black text-gray-900">{stats.trainings - stats.trainingsPresent}</p><p className="text-[11px] text-gray-500">faltas em treinos</p></div>
                    <div className="bg-gray-50 rounded-xl p-2"><p className="text-lg font-black text-gray-900">{stats.games - stats.gamesPlayed}</p><p className="text-[11px] text-gray-500">faltas em jogos</p></div>
                    <div className="bg-gray-50 rounded-xl p-2"><p className="text-lg font-black text-gray-900">{stats.rsvpConfirmed}/{stats.rsvps}</p><p className="text-[11px] text-gray-500">confirmações de presença</p></div>
                  </div>
                </>
              )}
            </Card>

            {/* Avaliações */}
            <Card title="Avaliação mensal" icon={Star} right={stats.overall != null ? <span className="text-xs font-bold text-primary-600">média {stats.overall.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} de 5</span> : <span className="text-[11px] text-gray-400">automática</span>}>
              {stats.evaluations.length === 0 ? <Empty text="Sem notas de treinos ou jogos no período." /> : (
                <>
                  {stats.ratingInfo.byType.length > 0 && (
                    <div className="space-y-2.5 mb-4">
                      <p className="text-[11px] font-black uppercase text-gray-500">Por tipo de treino</p>
                      {stats.ratingInfo.byType.map(t => (
                        <div key={t.type}><p className="text-xs font-bold text-gray-500 mb-0.5">{t.type} <span className="font-normal text-gray-400">({t.n})</span></p><Bar5 value={t.avg} /></div>
                      ))}
                    </div>
                  )}
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm min-w-[360px]">
                      <thead><tr className="text-left text-[11px] text-gray-400 uppercase"><th className="py-1.5 pr-2">Mês</th><th className="py-1.5 px-1 text-center">Treinos</th><th className="py-1.5 px-1 text-center">Jogos</th><th className="py-1.5 px-1 text-center">Nota do mês</th></tr></thead>
                      <tbody className="divide-y">
                        {more.take('evals', stats.evaluations).map(m => (
                          <tr key={m.month}>
                            <td className="py-1.5 pr-2 text-gray-600 whitespace-nowrap">{monthLabel(m.month)}</td>
                            <td className="py-1.5 px-1 text-center">{m.trainAvg != null ? `${m.trainAvg.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} (${m.trainCount})` : '—'}</td>
                            <td className="py-1.5 px-1 text-center">{m.gameAvg != null ? `${m.gameAvg.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} (${m.gameCount})` : '—'}</td>
                            <td className="py-1.5 px-1 text-center font-black text-primary-700">{m.overall.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <ShowAllButton total={stats.evaluations.length} open={more.open.evals} onToggle={() => more.toggle('evals')} />
                </>
              )}
            </Card>
          </div>

          {/* Jogos */}
          <div ref={gamesRef} className="scroll-mt-24">
          <Card title={onlyGoals ? 'Jogos com gols' : 'Jogos'} icon={Trophy} right={
            <div className="flex items-center gap-2">
              {stats.goals > 0 && (
                <button type="button" onClick={toggleOnlyGoals} className={`px-2.5 py-1 rounded-full border text-[11px] font-bold ${onlyGoals ? 'bg-primary-600 border-primary-600 text-white' : 'bg-white text-gray-600 hover:bg-gray-50'}`}>
                  {onlyGoals ? 'Só com gols ✕' : '⚽ Só com gols'}
                </button>
              )}
              <span className="text-xs text-gray-400 hidden sm:inline">titular {stats.starter} · reserva {stats.reserve}</span>
            </div>
          }>
            {shownGames.length === 0 ? <Empty text={onlyGoals ? 'Nenhum jogo com gols no período.' : 'Nenhum jogo no período.'} /> : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm min-w-[640px]">
                  <thead><tr className="text-left text-[11px] text-gray-400 uppercase"><th className="py-2 pr-2">Data</th><th className="py-2 pr-2">Jogo</th><th className="py-2 pr-2 text-center">Placar</th><th className="py-2 pr-2">Presença</th><th className="py-2 pr-2">Escalação</th><th className="py-2 text-center">Gols</th></tr></thead>
                  <tbody className="divide-y">
                    {more.take('studentGames', shownGames).map(g => {
                      const here = (g.attendance || []).includes(student.id);
                      const myGoals = (g.scorers || []).filter(id => id === student.id).length;
                      const hasScore = typeof g.homeScore === 'number' && typeof g.awayScore === 'number';
                      const res = hasScore ? (g.homeScore! > g.awayScore! ? 'V' : g.homeScore === g.awayScore ? 'E' : 'D') : '';
                      const role = g.lineup?.starting?.some(p => p.studentId === student.id) ? 'Titular' : g.lineup?.reserves?.some(r => r.studentId === student.id) ? 'Reserva' : '';
                      return (
                        <tr key={g.id}>
                          <td className="py-2 pr-2 text-gray-500 whitespace-nowrap">{formatDate(g.date)}</td>
                          <td className="py-2 pr-2 text-gray-800">{g.title}{g.opponent ? <span className="text-gray-400"> · x {g.opponent}</span> : ''}</td>
                          <td className="py-2 pr-2 text-center whitespace-nowrap">{hasScore ? <><span className="font-bold">{g.homeScore} x {g.awayScore}</span>{g.walkover && <span className="ml-1 text-[10px] font-black rounded px-1 bg-gray-800 text-white" title="Resultado por W.O.">WO</span>} <span className={`ml-1 text-[10px] font-black rounded px-1 ${res === 'V' ? 'bg-green-100 text-green-700' : res === 'E' ? 'bg-gray-100 text-gray-600' : 'bg-red-100 text-red-700'}`}>{res}</span></> : <span className="text-gray-300">—</span>}</td>
                          <td className="py-2 pr-2">{here ? <span className="text-green-600 flex items-center gap-1"><CheckCircle2 className="w-4 h-4" /> Presente</span> : <span className="text-red-500 flex items-center gap-1"><XCircle className="w-4 h-4" /> Faltou</span>}</td>
                          <td className="py-2 pr-2 text-gray-600">{role || <span className="text-gray-300">—</span>}</td>
                          <td className="py-2 text-center font-bold">{myGoals ? `⚽ ${myGoals}` : <span className="text-gray-300 font-normal">—</span>}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                <ShowAllButton total={shownGames.length} open={more.open.studentGames} onToggle={() => more.toggle('studentGames')} />
              </div>
            )}
          </Card>
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
            {/* Financeiro (só administradores) */}
            {isAdmin && (
              <Card title="Financeiro" icon={Wallet} right={stats.lateCount > 0 && onNavigate ? (
                <button type="button" onClick={openCharges} className="text-xs font-bold text-primary-600 hover:underline flex items-center gap-1">Ver cobranças <ExternalLink className="w-3.5 h-3.5" /></button>
              ) : undefined}>
                <div className="grid grid-cols-3 gap-3 text-center mb-4">
                  <div className="bg-green-50 rounded-xl p-2"><p className="text-base font-black text-green-700">{money(stats.paid)}</p><p className="text-[11px] text-gray-500">pago ({stats.paidCount})</p></div>
                  <div className="bg-amber-50 rounded-xl p-2"><p className="text-base font-black text-amber-700">{money(stats.openTotal - stats.lateTotal)}</p><p className="text-[11px] text-gray-500">a vencer ({stats.openCount - stats.lateCount})</p></div>
                  <div className="bg-red-50 rounded-xl p-2"><p className="text-base font-black text-red-700">{money(stats.lateTotal)}</p><p className="text-[11px] text-gray-500">vencido ({stats.lateCount})</p></div>
                </div>
                {stats.charges.length === 0 ? <Empty text="Nenhuma cobrança no período." /> : (
                  <div className="divide-y">
                    {more.take('charges', stats.charges).map(t => {
                      const isLate = t.status !== PaymentStatus.PAID && (t.status === PaymentStatus.LATE || t.date.slice(0, 10) < todayStr());
                      return (
                        <div key={t.id} onClick={isLate && onNavigate ? openCharges : undefined} title={isLate && onNavigate ? 'Abrir as cobranças do aluno' : undefined} className={`py-2 flex items-center justify-between gap-2 text-sm ${isLate && onNavigate ? 'cursor-pointer hover:bg-gray-50 -mx-2 px-2 rounded-lg' : ''}`}>
                          <div className="min-w-0"><p className="text-gray-800 truncate">{t.description}</p><p className="text-xs text-gray-400">venc. {formatDate(t.date)}{t.paymentDate ? ` · pago em ${formatDate(t.paymentDate)}` : ''}</p></div>
                          <div className="text-right shrink-0"><p className="font-bold">{money(Number(t.amount) || 0)}</p>
                            <span className={`text-[10px] font-bold rounded px-1.5 py-0.5 ${t.status === PaymentStatus.PAID ? 'bg-green-100 text-green-700' : isLate ? 'bg-red-100 text-red-700' : 'bg-amber-100 text-amber-700'}`}>{t.status === PaymentStatus.PAID ? 'PAGO' : isLate ? 'VENCIDO' : 'A VENCER'}</span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
                <ShowAllButton total={stats.charges.length} open={more.open.charges} onToggle={() => more.toggle('charges')} />
              </Card>
            )}

            {/* Ocorrências */}
            <Card title="Ocorrências" icon={AlertTriangle} right={<span className="text-xs text-gray-400">{stats.occurrences.length} no período</span>}>
              {stats.occurrences.length === 0 ? <Empty text="Nenhuma ocorrência no período." /> : (
                <div className="divide-y">
                  {more.take('occurrences', stats.occurrences).map(o => (
                    <div key={o.id} className="py-2 text-sm"><p className="text-xs font-bold text-gray-400">{formatDate(o.date)}</p><p className="text-gray-800 whitespace-pre-wrap">{o.description}</p></div>
                  ))}
                </div>
              )}
              <ShowAllButton total={stats.occurrences.length} open={more.open.occurrences} onToggle={() => more.toggle('occurrences')} />
            </Card>
          </div>

          {/* Dados cadastrais */}
          <Card title="Dados cadastrais" icon={UserIcon}>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
              <Info label="Nascimento" value={student.birthDate ? `${formatDate(student.birthDate)}${age != null ? ` (${age} anos)` : ''}` : ''} />
              <Info label="CPF" value={student.cpf} />
              <Info label="RG" value={student.rg} />
              <Info label="Telefone do aluno" value={student.phone} />
              <Info label="Grupos" value={studentGroups.join(', ')} />
              <Info label="Posições" value={(student.positions || []).join(', ')} />
              <Info label="Plano" value={plan ? `${plan.name}${isAdmin ? ` · ${money(Number(plan.price) || 0)}` : ''}` : ''} />
              <Info label="Atestado médico" value={student.medicalCertificateExpiry ? <span className={medicalExpired ? 'text-red-600 font-bold' : ''}>{medicalExpired ? 'Vencido em ' : 'Válido até '}{formatDate(student.medicalCertificateExpiry)}</span> : ''} />
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mt-5 pt-4 border-t">
              <div>
                <p className="text-xs font-bold text-gray-700 mb-2 flex items-center gap-1.5"><Shield className="w-4 h-4 text-gray-400" /> Responsável</p>
                <div className="grid grid-cols-2 gap-3">
                  <Info label="Nome" value={student.guardian?.name} />
                  <Info label="Telefone" value={student.guardian?.phone ? <span className="flex items-center gap-1"><Phone className="w-3.5 h-3.5 text-gray-400" /> {student.guardian.phone}</span> : ''} />
                  <Info label="E-mail" value={student.guardian?.email} />
                  <Info label="CPF" value={student.guardian?.cpf} />
                </div>
              </div>
              <div>
                <p className="text-xs font-bold text-gray-700 mb-2 flex items-center gap-1.5"><MapPin className="w-4 h-4 text-gray-400" /> Endereço</p>
                <p className="text-sm text-gray-800">
                  {student.address?.street ? <>{student.address.street}{student.address.number ? `, ${student.address.number}` : ''}{student.address.complement ? ` – ${student.address.complement}` : ''}<br />{[student.address.district, student.address.city && `${student.address.city}${student.address.state ? `/${student.address.state}` : ''}`, student.address.cep && `CEP ${student.address.cep}`].filter(Boolean).join(' · ')}</> : <span className="text-gray-300">—</span>}
                </p>
                <p className="text-xs font-bold text-gray-700 mt-4 mb-2 flex items-center gap-1.5"><FileText className="w-4 h-4 text-gray-400" /> Documentos</p>
                <div className="flex flex-wrap gap-1.5">
                  {[['rg', 'RG'], ['cpf', 'CPF'], ['medical', 'Atestado'], ['address', 'Comp. endereço'], ['school', 'Declaração escolar']].map(([k, label]) => {
                    const ok = docDelivered((student.documents as any)?.[k]);
                    return <span key={k} className={`text-[11px] font-bold rounded-full px-2 py-0.5 flex items-center gap-1 ${ok ? 'bg-green-100 text-green-700' : 'bg-gray-100 text-gray-500'}`}>{ok ? <CheckCircle2 className="w-3 h-3" /> : <XCircle className="w-3 h-3" />} {label}</span>;
                  })}
                </div>
              </div>
            </div>
          </Card>
        </>
      )}
    </div>
  );
};
