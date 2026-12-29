
import React, { useState, useEffect, useCallback, useRef } from 'react';
import { BrowserRouter as Router, Routes, Route, useLocation, useNavigate } from 'react-router-dom';
import { BottomNav } from './components/BottomNav';
import { Sidebar } from './components/Sidebar';
import { DashboardPage } from './pages/DashboardPage';
import { StudentsPage } from './pages/StudentsPage';
import { GroupsPage } from './pages/GroupsPage';
import { PlansPage } from './pages/PlansPage';
import { MarketingPage } from './pages/MarketingPage';
import { StatisticsPage } from './pages/StatisticsPage';
import { SchedulePage } from './pages/SchedulePage';
import { FinancePage } from './pages/FinancePage';
import { UsersPage } from './pages/UsersPage';
import { AICoachPage } from './pages/AICoachPage';
import { RSVPPage } from './src/pages/RSVPPage';
import LogsPage from './src/pages/LogsPage';
import { Student, Group, Plan, Transaction, Activity, User, UserRole, PaymentStatus, TransactionType, PaymentMethod, Occurrence } from './types';
import { tuitionDueDate } from './utils/businessDays';
import { amountDue, LATE_DAILY_FEE } from './utils/lateFees';
import { settlePixRef, isRecentPixRef } from './services/pixCharge';
import { supabase } from './lib/supabaseClient';
import { Menu, Loader2 } from 'lucide-react';
import { sendZApiMessage } from './services/zapiService';

const TX_SELECT_FIELDS = '*';

// Chave usada para persistir a sessão do usuário logado (sobrevive ao refresh da página).
const AUTH_STORAGE_KEY = 'gm_current_user';

// Executa uma leitura no Supabase com novas tentativas em caso de falha transitória.
// IMPORTANTE: o cliente PostgREST NÃO lança exceção quando uma leitura falha — ele resolve
// { data: null, error }. Antes, o código lia apenas `data` e ignorava `error`, então uma
// falha momentânea (timeout, oscilação de rede, 5xx) fazia a tela renderizar com os dados
// zerados (ex.: "Alunos Ativos: 0") em vez de tentar novamente ou avisar o usuário.
async function selectWithRetry<T = any>(
  label: string,
  build: () => PromiseLike<{ data: T[] | null; error: any }>,
  retries = 2
): Promise<T[]> {
  let lastError: any = null;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const { data, error } = await build();
      if (!error) return data ?? [];
      lastError = error;
    } catch (err) {
      lastError = err;
    }
    console.warn(`[fetchData] Falha ao carregar '${label}' (tentativa ${attempt + 1}/${retries + 1}):`, (lastError as any)?.message || lastError);
    if (attempt < retries) {
      await new Promise(res => setTimeout(res, 500 * Math.pow(2, attempt)));
    }
  }
  throw new Error(`Não foi possível carregar '${label}': ${(lastError as any)?.message || 'erro de conexão'}`);
}

// Busca todos os registros em páginas, evitando estourar o statement_timeout do Postgres
// em tabelas pesadas. É o caso de 'students': as fotos são gravadas como base64 dentro da
// coluna photo_url, então um único select('*') serializa megabytes de dados de uma vez e é
// cancelado pelo servidor ('canceling statement due to statement timeout'). Trazendo em
// lotes menores, cada requisição termina bem abaixo do limite.
async function selectAllPaginated<T = any>(
  label: string,
  buildRange: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: any }>,
  pageSize = 200
): Promise<T[]> {
  const all: T[] = [];
  let from = 0;
  for (;;) {
    const to = from + pageSize - 1;
    const page = await selectWithRetry(`${label} (${from}-${to})`, () => buildRange(from, to));
    all.push(...page);
    if (page.length < pageSize) break;
    from += pageSize;
  }
  return all;
}

// Colunas dos alunos SEM o photo_url. As fotos são gravadas como base64 e, trazidas junto,
// deixam o select tão grande que estoura o statement_timeout do Postgres. Elas são carregadas
// à parte, em segundo plano e em lotes pequenos (ver loadStudentPhotos).
const STUDENT_BASE_COLUMNS = 'id,name,birth_date,rg,cpf,phone,medical_expiry,address,guardian,plan_id,group_ids,positions,active,inactive_reason,enrollment_date,inactivation_date,documents';

// Coluna 'competitive' (aluno competitivo) é criada pelo script add_competitive.sql. Enquanto o
// script não for executado no banco, o app segue funcionando sem ela (lista carrega normalmente
// e o cadastro salva sem o campo), em vez de quebrar a tela de alunos.
let competitiveColumnAvailable = true;
const studentCoreColumns = () => competitiveColumnAvailable ? `${STUDENT_BASE_COLUMNS},competitive` : STUDENT_BASE_COLUMNS;
const isMissingCompetitiveColumn = (err: any) => /competitive/i.test(err?.message || String(err || ''));
const COMPETITIVE_SQL_HINT = 'Para salvar a marcação de "Atleta CFA", execute o script add_competitive.sql no SQL Editor do Supabase.';

// Carrega todos os alunos (sem foto). Se o banco ainda não tem a coluna 'competitive',
// carrega de novo sem ela.
async function loadAllStudents(): Promise<any[]> {
  const load = () => selectAllPaginated('alunos', (from, to) =>
    supabase.from('students').select(studentCoreColumns()).order('id', { ascending: true }).range(from, to), 500);
  try {
    return await load();
  } catch (err) {
    if (!competitiveColumnAvailable || !isMissingCompetitiveColumn(err)) throw err;
    console.warn('Coluna "competitive" ainda não existe em students.', COMPETITIVE_SQL_HINT);
    competitiveColumnAvailable = false;
    return await load();
  }
}

const avatarFallback = (name: string) =>
  `https://ui-avatars.com/api/?name=${encodeURIComponent(name || 'Aluno')}&background=random&color=fff&size=200`;

// Converte uma linha da tabela 'students' (snake_case) para o tipo Student usado na UI.
const mapStudentRow = (s: any): Student => ({
  id: s.id, name: s.name, birthDate: s.birth_date, rg: s.rg, cpf: s.cpf, phone: s.phone,
  medicalCertificateExpiry: s.medical_expiry, photoUrl: s.photo_url, address: s.address || {},
  guardian: s.guardian || {}, planId: s.plan_id || '', groupIds: s.group_ids || [],
  positions: s.positions || [], active: s.active, inactiveReason: s.inactive_reason, competitive: !!s.competitive,
  enrollmentDate: s.enrollment_date, inactivationDate: s.inactivation_date, documents: s.documents || {}
});

// Alunos do plano Bolsista não geram mensalidade.
const isBolsistaPlan = (plan?: Plan | null) =>
  !!plan && (plan.name || '').trim().toLowerCase().includes('bolsista');

// Monta as parcelas de mensalidade de um aluno para os meses [fromMonth..toMonth] do ano,
// pulando os meses que já possuem mensalidade lançada (evita duplicidade).
// Desconto do plano só vale quando é menor que o valor integral.
const planDiscount = (plan: Plan) =>
  plan.discountPrice && plan.discountPrice > 0 && plan.discountPrice < plan.price ? plan.discountPrice : null;

const buildTuitionPayloads = (
  student: Student,
  plan: Plan,
  existingTx: Transaction[],
  fromMonth: number,
  toMonth: number,
  year: number
) => {
  const payloads: any[] = [];
  const yearStr = String(year);
  for (let m = fromMonth; m <= toMonth; m++) {
    const monthStr = String(m).padStart(2, '0');
    const alreadyExists = existingTx.some(t =>
      t.studentId === student.id &&
      t.category === 'Mensalidade' &&
      (t.date || '').startsWith(`${yearStr}-${monthStr}`)
    );
    if (alreadyExists) continue;
    // Vencimento: dia do plano em todos os meses; se cair em fim de semana/feriado, próximo dia útil.
    const discount = planDiscount(plan);
    payloads.push({
      description: `Mensalidade (${student.name}) ${monthStr}/${yearStr}`,
      category: 'Mensalidade',
      // Com desconto: cobra o valor com desconto até o vencimento; depois passa para o integral.
      amount: discount ?? plan.price,
      // Valor integral guardado sempre (base dos juros); juros de R$ 0,50/dia a partir do 11º dia de atraso.
      full_amount: plan.price,
      ...(discount ? { discount_amount: discount } : {}),
      late_fee_daily: LATE_DAILY_FEE,
      type: TransactionType.INCOME,
      date: tuitionDueDate(year, m, plan.dueDay || 10),
      status: PaymentStatus.PENDING,
      student_id: student.id,
      plan_id: student.planId,
      payment_method: PaymentMethod.CASH,
      recurrence: 'NONE'
    });
  }
  return payloads;
};

function App() {
  return (
    <Router>
      <AppContent />
    </Router>
  );
}

// Notas dos treinos/jogos na coluna training_ratings: { id_do_aluno: nota, "__items": { id_do_aluno: [nota por etapa] } }.
const splitRatings = (raw: any): { trainingRatings?: Record<string, number>; trainingItemRatings?: Record<string, number[]> } => {
  if (!raw || typeof raw !== 'object') return {};
  const { __items, ...rest } = raw;
  return {
    trainingRatings: Object.keys(rest).length ? rest : undefined,
    trainingItemRatings: __items && typeof __items === 'object' ? __items : undefined,
  };
};
const joinRatings = (ratings?: Record<string, number>, items?: Record<string, number[]>) =>
  ratings || items ? { ...(ratings || {}), ...(items && Object.keys(items).length ? { __items: items } : {}) } : null;

const AppContent: React.FC = () => {
  const [currentUser, setCurrentUser] = useState<User | null>(() => {
    // Restaura a sessão salva para que um refresh não derrube o usuário para a tela de login.
    try {
      const saved = localStorage.getItem(AUTH_STORAGE_KEY);
      return saved ? (JSON.parse(saved) as User) : null;
    } catch {
      return null;
    }
  });
  const [isAuthenticated, setIsAuthenticated] = useState<boolean>(() => {
    try {
      return !!localStorage.getItem(AUTH_STORAGE_KEY);
    } catch {
      return false;
    }
  });
  const [loadError, setLoadError] = useState<string | null>(null);
  const [activeLoginTab, setActiveLoginTab] = useState<'EMAIL' | 'CPF'>('EMAIL');
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [loginCpf, setLoginCpf] = useState('');
  const [loginError, setLoginError] = useState('');
  const [isLoggingIn, setIsLoggingIn] = useState(false);
  const location = useLocation();
  const navigate = useNavigate();
  const currentPage = location.pathname.substring(1) || 'dashboard';
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  
  const [students, setStudents] = useState<Student[]>([]);
  const [activities, setActivities] = useState<Activity[]>([]);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [groups, setGroups] = useState<Group[]>([]);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [systemUsers, setSystemUsers] = useState<User[]>([]);
  const [occurrences, setOccurrences] = useState<Occurrence[]>([]);
  const activitiesRef = useRef<Activity[]>([]);

  useEffect(() => { activitiesRef.current = activities; }, [activities]);

  const safeDate = (d?: string) => (d === '' || !d) ? null : d;
  const safeId = (id?: string) => (id === '' || !id) ? null : id;

  const fetchRSVPsOnly = async () => {
    const { data: rsvpsData } = await supabase.from('activity_rsvps').select('*').order('created_at', { ascending: false });
    if (!rsvpsData) return;
    
    setActivities(prev => prev.map(a => ({
        ...a,
        rsvps: rsvpsData.filter((r: any) => r.activity_id === a.id).map((r: any) => ({
            id: r.id,
            activityId: r.activity_id,
            studentId: r.student_id,
            status: r.status,
            transportOption: r.transport_option,
            createdAt: r.created_at
        }))
    })));
  };

  const currentUserRef = useRef<User | null>(null);
  useEffect(() => { currentUserRef.current = currentUser; }, [currentUser]);

  // Cache das fotos já carregadas (id -> photo_url), para não rebaixar o desempenho
  // recarregando o base64 de todos os alunos a cada refresh em tempo real.
  const studentPhotosRef = useRef<Map<string, string>>(new Map());

  // Mantém a sessão persistida sincronizada com o estado de autenticação (sem gravar a senha).
  useEffect(() => {
    try {
      if (isAuthenticated && currentUser) {
        const { password, ...safeUser } = currentUser;
        localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(safeUser));
      } else {
        localStorage.removeItem(AUTH_STORAGE_KEY);
      }
    } catch { /* ignora indisponibilidade do storage */ }
  }, [isAuthenticated, currentUser]);
  
  // Busca as fotos dos alunos (base64) em segundo plano, em lotes pequenos, e preenche os
  // avatares conforme chegam. Só busca as que ainda não estão em cache, evitando rebaixar o
  // desempenho a cada refresh em tempo real. É best-effort: falha de foto não zera a tela.
  const loadStudentPhotos = useCallback(async (ids: string[]) => {
    const pending = ids.filter(id => !studentPhotosRef.current.has(id));
    const BATCH = 20;
    for (let i = 0; i < pending.length; i += BATCH) {
        const batch = pending.slice(i, i + BATCH);
        try {
            const rows = await selectWithRetry('fotos dos alunos', () =>
                supabase.from('students').select('id, photo_url').in('id', batch));
            rows.forEach((r: any) => studentPhotosRef.current.set(r.id, r.photo_url || ''));
            setStudents(prev => prev.map(s => {
                const photo = studentPhotosRef.current.get(s.id);
                return photo ? { ...s, photoUrl: photo } : s;
            }));
        } catch {
            // Fotos são secundárias — se um lote falhar, segue com o avatar temporário.
        }
    }
  }, []);

  const fetchData = useCallback(async (silent = false) => {
    if (!silent) setIsLoading(true);
    const currentUser = currentUserRef.current;

    // Cada tabela é carregada de forma independente: uma falha em uma delas não aborta as
    // outras nem sobrescreve com vazio os dados já carregados. Falhas são acumuladas e
    // exibidas ao usuário no lugar de silenciosamente mostrar tudo zerado.
    const errors: string[] = [];

    // Confirmações de presença (RSVPs) — necessárias para montar as atividades.
    let rsvpsData: any[] = [];
    try {
        rsvpsData = await selectWithRetry('confirmações de presença', () =>
            supabase.from('activity_rsvps').select('*').order('created_at', { ascending: false }));
    } catch (e: any) { errors.push(e.message); }

    // Grupos
    try {
        const groupsData = await selectWithRetry('grupos', () => supabase.from('groups').select('*'));
        setGroups(groupsData);
    } catch (e: any) { errors.push(e.message); }

    // Planos
    try {
        const plansData = await selectWithRetry('planos', () => supabase.from('plans').select('*'));
        setPlans(plansData.map((p: any) => ({ id: p.id, name: p.name, price: Number(p.price), discountPrice: p.discount_price != null ? Number(p.discount_price) : undefined, dueDay: p.due_day, description: p.description })));
    } catch (e: any) { errors.push(e.message); }

    // Ocorrências
    try {
        const occurrencesData = await selectWithRetry('ocorrências', () => supabase.from('student_occurrences').select('*'));
        setOccurrences(occurrencesData.map((o: any) => ({ id: o.id, studentId: o.student_id, description: o.description, date: o.date, createdAt: o.created_at })));
    } catch (e: any) { errors.push(e.message); }

    // Alunos + transações (varia conforme o perfil do usuário logado).
    try {
        // Carrega os alunos SEM a foto (leve e rápido). As fotos vêm depois, em segundo plano.
        let studentsData: any[];
        let transactionsData: any[] = [];

        if (currentUser?.role === UserRole.RESPONSAVEL && currentUser.cpf) {
             const allStudents = await loadAllStudents();
             const cleanUserCpf = currentUser.cpf.replace(/\D/g, '');
             studentsData = allStudents.filter((s: any) => (s.guardian?.cpf?.replace(/\D/g, '') || '') === cleanUserCpf);

             if (studentsData.length > 0) {
                 const studentIds = studentsData.map((s: any) => s.id);
                 transactionsData = await selectWithRetry('transações', () =>
                     supabase.from('transactions').select(TX_SELECT_FIELDS).in('student_id', studentIds));
             }
        } else {
             studentsData = await loadAllStudents();
             // O 'id' no fim da ordenação é obrigatório: mensalidades geradas em lote têm a mesma
             // data e o mesmo created_at, e sem um desempate único o banco pode devolvê-las em
             // ordem diferente a cada página, pulando umas (somem da tela) e repetindo outras.
             transactionsData = await selectAllPaginated('transações', (from, to) =>
                 supabase.from('transactions').select(TX_SELECT_FIELDS).order('date', { ascending: false }).order('created_at', { ascending: false }).order('id', { ascending: true }).range(from, to));
        }

        // Aplica a foto já em cache (se houver) ou um avatar temporário; preserva fotos já carregadas.
        setStudents(studentsData.map((s: any) => {
            const cached = studentPhotosRef.current.get(s.id);
            return { ...mapStudentRow(s), photoUrl: cached || avatarFallback(s.name) };
        }));

        // Segundo plano: busca as fotos (base64) apenas dos alunos ATIVOS, em lotes pequenos.
        void loadStudentPhotos(studentsData.filter((s: any) => s.active).map((s: any) => s.id));

        setTransactions(transactionsData.map((t: any) => ({
            id: t.id,
            description: t.description,
            category: t.category,
            amount: Number(t.amount),
            type: t.type,
            date: t.date,
            paymentDate: t.payment_date,
            status: t.status,
            studentId: t.student_id,
            planId: t.plan_id,
            paymentMethod: t.payment_method,
            payment_link: t.payment_link,
            externalReference: t.external_reference,
            preferenceId: t.preference_id,
            recurrence: t.recurrence || 'NONE',
            fullAmount: t.full_amount != null ? Number(t.full_amount) : undefined,
            discountAmount: t.discount_amount != null ? Number(t.discount_amount) : undefined,
            lateFeeDaily: t.late_fee_daily != null ? Number(t.late_fee_daily) : undefined,
            createdAt: t.created_at
        } as Transaction)));
        // Mensalidades com desconto que venceram sem pagamento passam a valer o valor integral.
        if (currentUser?.role !== UserRole.RESPONSAVEL) void applyLateFullAmounts(transactionsData);
        // Garantia da baixa automática: confere no Mercado Pago os PIX recentes ainda em aberto.
        void reconcilePixPayments(transactionsData);
    } catch (e: any) { errors.push(e.message); }

    // Usuários do sistema
    try {
        const usersData = await selectWithRetry('usuários', () => supabase.from('app_users').select('*'));
        setSystemUsers(usersData as User[]);
    } catch (e: any) { errors.push(e.message); }

    // Atividades
    try {
        const activitiesData = await selectWithRetry('atividades', () => supabase.from('activities').select('*'));
        setActivities(activitiesData.map((a: any) => ({
            id: a.id,
            title: a.title,
            type: a.activity_type || 'TRAINING',
            fee: a.fee || 0,
            location: a.location || '',
            presentationLocation: a.presentation_location,
            presentationTime: a.presentation_time,
            directToGameTime: a.direct_to_game_time,
            askTransport: a.ask_transport,
            opponent: a.opponent,
            homeScore: a.home_score,
            awayScore: a.away_score,
            scorers: a.scorers || [],
            walkover: a.walkover || undefined,
            trainingPlan: a.training_plan || undefined,
            ...splitRatings(a.training_ratings),
            finishedAt: a.finished_at || undefined,
            groupId: a.group_id,
            participants: a.participants || [],
            date: a.date,
            startTime: a.start_time,
            endTime: a.end_time,
            recurrence: a.recurrence || 'none',
            attendance: a.attendance || [],
            feePayments: a.fee_payments || [],
            feeExempt: Array.isArray(a.fee_exempt) ? a.fee_exempt : [],
            lineup: a.activity_type === 'GAME' ? a.lineup : undefined,
            evaluations: (a.activity_type === 'TRAINING' || a.activity_type === 'MONTHLY_EVALUATION') ? a.lineup : undefined,
            description: a.description,
            rsvps: (rsvpsData || []).filter((r: any) => r.activity_id === a.id).map((r: any) => ({
                id: r.id,
                activityId: r.activity_id,
                studentId: r.student_id,
                status: r.status,
                transportOption: r.transport_option,
                createdAt: r.created_at
            }))
        } as Activity)));
    } catch (e: any) { errors.push(e.message); }

    if (errors.length > 0) {
        console.error("Erros ao carregar dados:", errors);
        // Mostra o detalhe de qual carregamento falhou (e o erro do banco) para facilitar o diagnóstico.
        const detalhes = errors.join(' | ');
        setLoadError(`${detalhes}. Toque em "Recarregar" para tentar novamente.`);
    } else {
        setLoadError(null);
    }

    if (!silent) setIsLoading(false);
  }, []);

  // Busca no BANCO as mensalidades já existentes dos alunos informados no ano (qualquer status).
  // Usado como fonte da verdade na geração, evitando duplicar quando o estado local está desatualizado.
  const fetchExistingTuitions = async (studentIds: string[], year: number): Promise<Transaction[]> => {
    if (studentIds.length === 0) return [];
    const rows = await selectWithRetry('mensalidades existentes', () =>
      supabase.from('transactions')
        .select('id,student_id,date,status,category,plan_id')
        .eq('category', 'Mensalidade')
        .in('student_id', studentIds)
        .gte('date', `${year}-01-01`)
        .lte('date', `${year}-12-31`));
    return rows.map((r: any) => ({ id: r.id, studentId: r.student_id, date: r.date, status: r.status, category: r.category, planId: r.plan_id } as Transaction));
  };

  // PIX gerados no portal (últimos 3 dias) com cobranças ainda em aberto: se o Mercado Pago já
  // aprovou, dá baixa (cobre o caso de o webhook não ter avisado).
  const reconcilePixPayments = async (rows: any[]) => {
    const refs = Array.from(new Set(rows.filter(t => t.status === PaymentStatus.PENDING && t.pix_ref && isRecentPixRef(t.pix_ref)).map(t => t.pix_ref as string))).slice(0, 10);
    for (const ref of refs) {
      try { await settlePixRef(ref); } catch (e) { console.warn('Falha ao conferir PIX', ref, e); }
    }
  };

  // Depois do vencimento (dia útil), a mensalidade em aberto passa do valor com desconto para o integral.
  const applyLateFullAmounts = async (rows: any[]) => {
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
    // Valor do dia: integral após o vencimento e, nas mensalidades novas, + juros a partir do 11º dia.
    const due = (t: any) => amountDue({ amount: Number(t.amount), date: t.date, fullAmount: t.full_amount != null ? Number(t.full_amount) : undefined,
      discountAmount: t.discount_amount != null ? Number(t.discount_amount) : undefined, lateFeeDaily: t.late_fee_daily != null ? Number(t.late_fee_daily) : undefined } as Transaction, today);
    const late = rows.filter(t => t.status === PaymentStatus.PENDING && t.full_amount != null && t.date < today && Math.abs(Number(t.amount) - due(t)) > 0.001);
    if (!late.length) return;
    await Promise.all(late.map(t => supabase.from('transactions').update({ amount: due(t) }).eq('id', t.id).eq('status', PaymentStatus.PENDING)));
    const ids = new Map(late.map(t => [t.id, due(t)]));
    setTransactions(prev => prev.map(tx => (ids.has(tx.id) ? { ...tx, amount: ids.get(tx.id)! } : tx)));
  };

  // Ajusta uma mensalidade (em aberto ou cancelada) para o plano informado: vencimento em dia útil,
  // valor (com desconto até o vencimento, se houver) e plano; volta para "em aberto".
  const updateTuitionToPlan = async (txId: string, plan: Plan, planId: string, year: number, month: number) => {
    const discount = planDiscount(plan);
    const base = { status: PaymentStatus.PENDING, date: tuitionDueDate(year, month, plan.dueDay || 10), amount: discount ?? plan.price, plan_id: safeId(planId) };
    const { error } = await supabase.from('transactions')
      .update({ ...base, full_amount: discount ? plan.price : null, discount_amount: discount ?? null }).eq('id', txId);
    // Banco sem as colunas de desconto (add_plan_discount.sql não executado): grava o valor integral.
    if (error && /full_amount|discount_amount/i.test(error.message || '')) {
      await supabase.from('transactions').update({ ...base, amount: plan.price }).eq('id', txId);
    } else if (error) {
      console.warn('Erro ao ajustar mensalidade ao novo plano:', error.message);
    }
  };

  // Insere mensalidades tolerando conflitos: tenta em lote e, se falhar, uma a uma ignorando duplicatas.
  const insertTuitions = async (payloads: any[]) => {
    if (payloads.length === 0) return;
    let { error } = await supabase.from('transactions').insert(payloads);
    if (!error) return;
    // Banco sem a coluna de juros (add_late_fee.sql não executado): grava sem os juros.
    if (/late_fee_daily/i.test(error.message || '')) {
      alert('Para aplicar os juros por atraso nas novas mensalidades, execute uma vez o arquivo add_late_fee.sql no SQL Editor do Supabase. As mensalidades foram geradas sem os juros.');
      payloads = payloads.map(({ late_fee_daily, ...rest }) => rest);
      ({ error } = await supabase.from('transactions').insert(payloads));
      if (!error) return;
    }
    // Banco sem as colunas de desconto (add_plan_discount.sql não executado): grava sem elas.
    if (/full_amount|discount_amount/i.test(error.message || '')) {
      alert('Para gravar o desconto das mensalidades, execute uma vez o arquivo add_plan_discount.sql no SQL Editor do Supabase. As mensalidades foram geradas sem o desconto.');
      payloads = payloads.map(({ full_amount, discount_amount, late_fee_daily, ...rest }) => ({ ...rest, amount: full_amount ?? rest.amount }));
      ({ error } = await supabase.from('transactions').insert(payloads));
      if (!error) return;
    }
    for (const p of payloads) {
      const { error: e } = await supabase.from('transactions').insert([p]);
      if (e && !/duplicate|unique|conflict/i.test(e.message || '')) {
        console.warn('Erro ao inserir mensalidade:', e.message);
      }
    }
  };

  useEffect(() => {
    if (!isAuthenticated) return;

    // Sincronização em tempo real: quando qualquer usuário altera dados, os demais recebem
    // a atualização sem precisar recarregar a página. Os refreshes são "debounced" para
    // agrupar rajadas de mudanças em uma única recarga.
    let fullTimer: ReturnType<typeof setTimeout>;
    const scheduleFullRefresh = () => {
        clearTimeout(fullTimer);
        fullTimer = setTimeout(() => fetchData(true), 600);
    };

    // Confirmações de presença mudam com frequência (página pública de RSVP) — refresh leve.
    let rsvpTimer: ReturnType<typeof setTimeout>;
    const scheduleRsvpRefresh = () => {
        clearTimeout(rsvpTimer);
        rsvpTimer = setTimeout(() => fetchRSVPsOnly(), 500);
    };

    const channel = supabase
        .channel('realtime-sync')
        .on('postgres_changes', { event: '*', schema: 'public', table: 'activity_rsvps' }, scheduleRsvpRefresh)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'students' }, scheduleFullRefresh)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'transactions' }, scheduleFullRefresh)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'activities' }, scheduleFullRefresh)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'groups' }, scheduleFullRefresh)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'plans' }, scheduleFullRefresh)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'student_occurrences' }, scheduleFullRefresh)
        .subscribe();

    return () => { supabase.removeChannel(channel); clearTimeout(fullTimer); clearTimeout(rsvpTimer); };
  }, [isAuthenticated, fetchData]);

  useEffect(() => { if (isAuthenticated && currentUser) fetchData(); }, [isAuthenticated, currentUser, fetchData]);

  const handleEmailLogin = async (e: React.FormEvent) => {
      e.preventDefault(); setIsLoggingIn(true); setLoginError('');
      try {
          const { data, error } = await supabase.from('app_users').select('*').eq('email', loginEmail).eq('password', loginPassword).single();
          if (error || !data) { setLoginError('Email ou senha inválidos.'); setIsLoggingIn(false); return; }
          setCurrentUser(data as User); setIsAuthenticated(true);
      } catch (err) { setLoginError('Erro ao conectar ao servidor.'); } finally { setIsLoggingIn(false); }
  };

  const handleCpfCheck = async (e: React.FormEvent) => {
      e.preventDefault(); 
      setIsLoggingIn(true); 
      setLoginError('');
      
      const cleanInputCpf = loginCpf.replace(/\D/g, ''); 
      if (!cleanInputCpf) {
          setLoginError('Informe o CPF.');
          setIsLoggingIn(false);
          return;
      }

      try {
          const { data: existingUser } = await supabase
              .from('app_users')
              .select('*')
              .eq('cpf', cleanInputCpf)
              .maybeSingle();

          if (existingUser) {
               if (loginPassword) {
                   if (existingUser.password === loginPassword) { 
                       setCurrentUser(existingUser as User); 
                       setIsAuthenticated(true); 
                       setIsLoggingIn(false); 
                       return; 
                   } else { 
                       setLoginError('Senha incorreta.'); 
                       setIsLoggingIn(false); 
                       return; 
                   }
               } else { 
                   setLoginError('Usuário já cadastrado. Por favor, digite sua senha.'); 
                   setIsLoggingIn(false); 
                   return; 
               }
          }

          const { data: studentsData } = await supabase.from('students').select('guardian');
          const matchedStudent = studentsData?.find((s: any) => 
              s.guardian?.cpf?.replace(/\D/g, '') === cleanInputCpf
          );

          if (matchedStudent) {
              if (!loginPassword) {
                  setLoginError('CPF validado! Por favor, digite uma senha para criar seu primeiro acesso.');
                  setIsLoggingIn(false);
                  return;
              }

              const newUserPayload = {
                  name: matchedStudent.guardian.name,
                  email: matchedStudent.guardian.email || `${cleanInputCpf}@martinica.com`,
                  password: loginPassword,
                  role: UserRole.RESPONSAVEL,
                  cpf: cleanInputCpf,
                  avatar: `https://ui-avatars.com/api/?name=${encodeURIComponent(matchedStudent.guardian.name)}&background=random`
              };

              const { data: createdUser, error: createError } = await supabase
                  .from('app_users')
                  .insert([newUserPayload])
                  .select()
                  .single();

              if (createError) {
                  setLoginError('Erro ao criar seu acesso. Tente novamente.');
              } else {
                  setCurrentUser(createdUser as User);
                  setIsAuthenticated(true);
                  alert('Acesso criado com sucesso! Bem-vindo(a) ao Portal do Responsável.');
              }
          } else {
              setLoginError('CPF não encontrado em nossa base de atletas.');
          }
      } catch (err) { 
          setLoginError('Erro ao validar CPF.'); 
      } finally { 
          setIsLoggingIn(false); 
      }
  };

  const handleLogout = () => { setCurrentUser(null); setIsAuthenticated(false); navigate('/dashboard'); };

  const handleAddStudent = async (studentData: Omit<Student, 'id'>) => {
    // setIsLoading(true);
    try {
        const payload = {
          name: studentData.name,
          birth_date: safeDate(studentData.birthDate),
          rg: studentData.rg || null,
          cpf: studentData.cpf || null,
          phone: studentData.phone || null,
          medical_expiry: safeDate(studentData.medicalCertificateExpiry),
          photo_url: studentData.photoUrl || `https://ui-avatars.com/api/?name=${encodeURIComponent(studentData.name)}&background=random`,
          address: studentData.address || {},
          guardian: studentData.guardian || {},
          plan_id: safeId(studentData.planId),
          group_ids: studentData.groupIds || [],
          positions: studentData.positions || [],
          active: studentData.active ?? true,
          inactive_reason: studentData.inactiveReason || null,
          enrollment_date: safeDate(studentData.enrollmentDate),
          inactivation_date: safeDate(studentData.inactivationDate),
          documents: studentData.documents || {},
          competitive: !!studentData.competitive
        };
        // Retorna a linha criada para atualizar o estado local, sem recarregar toda a base.
        let { data: inserted, error } = await supabase.from('students').insert([payload]).select().single();
        if (error && isMissingCompetitiveColumn(error)) {
            // Banco ainda sem a coluna 'competitive': salva o aluno sem ela.
            competitiveColumnAvailable = false;
            const { competitive, ...withoutCompetitive } = payload;
            ({ data: inserted, error } = await supabase.from('students').insert([withoutCompetitive]).select().single());
            if (!error && competitive) alert(`Aluno salvo, mas sem a marcação de CFA. ${COMPETITIVE_SQL_HINT}`);
        }
        if (error) throw error;

        let generatedTuitions = false;
        if (inserted) {
            studentPhotosRef.current.set(inserted.id, inserted.photo_url || '');
            setStudents(prev => [...prev, mapStudentRow(inserted)]);

            // Gera as mensalidades do novo aluno: do mês da matrícula até dezembro do ano corrente.
            const plan = plans.find(p => p.id === studentData.planId);
            if ((studentData.active ?? true) && plan && !isBolsistaPlan(plan)) {
                const now = new Date();
                const currentYear = now.getFullYear();
                let fromMonth = now.getMonth() + 1;
                const enroll = studentData.enrollmentDate; // 'YYYY-MM-DD'
                if (enroll && enroll.startsWith(String(currentYear))) {
                    const em = parseInt(enroll.slice(5, 7), 10);
                    if (!Number.isNaN(em) && em >= 1 && em <= 12) fromMonth = em;
                }
                const studentForGen = { id: inserted.id, name: studentData.name, planId: studentData.planId } as Student;
                const tuitions = buildTuitionPayloads(studentForGen, plan, [], fromMonth, 12, currentYear);
                if (tuitions.length > 0) {
                    await insertTuitions(tuitions);
                    generatedTuitions = true;
                }
            }
        }
        alert("Atleta cadastrado!");
        // Traz as mensalidades recém-geradas para a tela (em segundo plano).
        if (generatedTuitions) void fetchData(true);
    } catch (err: any) { alert(`Erro: ${err.message}`); } finally { setIsLoading(false); }
  };

  const handleUpdateStudent = async (student: Student) => {
    // setIsLoading(true);
    try {
        // As fotos são carregadas sob demanda; ao editar um aluno cuja foto ainda não foi
        // carregada, student.photoUrl é apenas o avatar temporário. Nesse caso NÃO gravamos
        // photo_url, para não sobrescrever a foto real que está no banco.
        const isPlaceholderPhoto = !student.photoUrl || student.photoUrl.includes('ui-avatars.com');

        // Detecta as transições de status para disparar as ações de inativação/reativação.
        const previous = students.find(s => s.id === student.id);
        const isBeingInactivated = (previous ? previous.active : true) && !student.active;
        const isBeingReactivated = !!previous && previous.active === false && student.active === true;

        // Ao inativar, remove o aluno de todos os grupos.
        const groupIdsToSave = isBeingInactivated ? [] : (student.groupIds || []);

        const payload: any = {
          name: student.name,
          birth_date: safeDate(student.birthDate),
          rg: student.rg || null,
          cpf: student.cpf || null,
          phone: student.phone || null,
          medical_expiry: safeDate(student.medicalCertificateExpiry),
          address: student.address,
          guardian: student.guardian,
          plan_id: safeId(student.planId),
          group_ids: groupIdsToSave,
          positions: student.positions || [],
          active: student.active,
          inactive_reason: student.inactiveReason || null,
          enrollment_date: safeDate(student.enrollmentDate),
          inactivation_date: safeDate(student.inactivationDate),
          documents: student.documents,
          competitive: !!student.competitive
        };
        if (!isPlaceholderPhoto) payload.photo_url = student.photoUrl;

        let { error } = await supabase.from('students').update(payload).eq('id', student.id);
        if (error && isMissingCompetitiveColumn(error)) {
            // Banco ainda sem a coluna 'competitive': salva o restante do cadastro.
            competitiveColumnAvailable = false;
            const wantedCompetitive = payload.competitive;
            delete payload.competitive;
            ({ error } = await supabase.from('students').update(payload).eq('id', student.id));
            if (!error && wantedCompetitive) alert(`Aluno salvo, mas sem a marcação de CFA. ${COMPETITIVE_SQL_HINT}`);
        }
        if (error) throw error;

        // Ao inativar, pergunta se deve cancelar as cobranças em aberto (pendentes/atrasadas).
        let cancelledIds: string[] = [];
        if (isBeingInactivated) {
            const openCharges = transactions.filter(t =>
                t.studentId === student.id &&
                (t.status === PaymentStatus.PENDING || t.status === PaymentStatus.LATE)
            );
            if (openCharges.length > 0 && window.confirm(
                `Este aluno possui ${openCharges.length} cobrança(s) em aberto (pendentes/atrasadas). Deseja cancelá-la(s)?`
            )) {
                const { error: cancelErr } = await supabase
                    .from('transactions')
                    .update({ status: PaymentStatus.CANCELLED })
                    .eq('student_id', student.id)
                    .in('status', [PaymentStatus.PENDING, PaymentStatus.LATE]);
                if (cancelErr) {
                    console.error('Erro ao cancelar cobranças:', cancelErr);
                    alert(`Aluno inativado, mas houve erro ao cancelar as cobranças: ${cancelErr.message}`);
                } else {
                    cancelledIds = openCharges.map(t => t.id);
                }
            }
        }

        // Ao reativar, gera as parcelas do mês da reativação até dezembro do ano corrente:
        // reativa as canceladas desses meses e cria as que faltam (sem duplicar).
        let reactivationChanged = false;
        if (isBeingReactivated && student.planId) {
            const plan = plans.find(p => p.id === student.planId);
            if (plan && !isBolsistaPlan(plan)) {
                const now = new Date();
                const currentYear = now.getFullYear();
                const fromMonth = now.getMonth() + 1; // mês da reativação

                // Fonte da verdade vem do BANCO (não do estado local), para não duplicar.
                const yearTx = await fetchExistingTuitions([student.id], currentYear);

                // Meses [fromMonth..dez]: reativa a parcela cancelada e ajusta as que ainda estão em aberto
                // para o plano ATUAL do aluno (vencimento, valor e desconto do novo plano).
                // Parcelas já pagas não são alteradas.
                for (let m = fromMonth; m <= 12; m++) {
                    const mm = String(m).padStart(2, '0');
                    const inMonth = yearTx.filter(t => (t.date || '').slice(5, 7) === mm);
                    if (inMonth.length === 0) continue; // será criada abaixo
                    const active = inMonth.filter(t => t.status !== PaymentStatus.CANCELLED);
                    const target = active.length === 0
                        ? inMonth[0]                                              // só canceladas: reativa uma
                        : active.find(t => t.status === PaymentStatus.PENDING && (t.planId !== student.planId || t.date !== tuitionDueDate(currentYear, m, plan.dueDay || 10)));
                    if (!target) continue;
                    await updateTuitionToPlan(target.id, plan, student.planId, currentYear, m);
                    reactivationChanged = true;
                }

                // Cria parcelas para os meses [fromMonth..dez] que não têm nenhuma mensalidade.
                const studentForGen = { id: student.id, name: student.name, planId: student.planId } as Student;
                const missing = buildTuitionPayloads(studentForGen, plan, yearTx, fromMonth, 12, currentYear);
                if (missing.length > 0) {
                    await insertTuitions(missing);
                    reactivationChanged = true;
                }
            }
        }

        // Atualiza o estado local (aluno + eventuais cobranças canceladas) sem recarregar toda a base.
        if (!isPlaceholderPhoto) studentPhotosRef.current.set(student.id, student.photoUrl!);
        const savedStudent: Student = { ...student, groupIds: groupIdsToSave };
        setStudents(prev => prev.map(s => s.id === student.id
            ? { ...savedStudent, photoUrl: isPlaceholderPhoto ? (s.photoUrl || student.photoUrl) : student.photoUrl }
            : s));
        if (cancelledIds.length > 0) {
            setTransactions(prev => prev.map(t =>
                cancelledIds.includes(t.id) ? { ...t, status: PaymentStatus.CANCELLED } : t));
        }
        // Reflete as parcelas geradas/reativadas na tela (em segundo plano).
        if (reactivationChanged) void fetchData(true);
        alert("Atleta atualizado!");
    } catch (err: any) { alert(`Erro: ${err.message}`); } finally { setIsLoading(false); }
  };

  // discount_price só é enviado quando usado (funciona antes de rodar add_plan_discount.sql).
  const planPayload = (p: Omit<Plan, 'id'>, hadDiscount = false) => ({
      name: p.name, price: p.price, due_day: p.dueDay, description: p.description,
      ...(p.discountPrice || hadDiscount ? { discount_price: p.discountPrice || null } : {}),
  });
  const planSaveError = (error: any) => {
      if (!error) return false;
      alert(/discount_price/i.test(error.message || '')
          ? 'Para salvar o valor com desconto, execute uma vez o arquivo add_plan_discount.sql no SQL Editor do Supabase.'
          : `Erro ao salvar o plano: ${error.message}`);
      return true;
  };
  const handleAddPlan = async (p: Omit<Plan, 'id'>) => {
      const { error } = await supabase.from('plans').insert([planPayload(p)]);
      planSaveError(error);
      await fetchData(true);
  };
  const handleUpdatePlan = async (p: Plan) => {
      const hadDiscount = !!plans.find(x => x.id === p.id)?.discountPrice;
      const { error } = await supabase.from('plans').update(planPayload(p, hadDiscount)).eq('id', p.id);
      planSaveError(error);
      await fetchData(true);
  };
  const handleDeletePlan = async (id: string) => {
      const plan = plans.find(p => p.id === id);
      const linked = students.filter(s => s.planId === id);
      const activeLinked = linked.filter(s => s.active);
      // Plano em uso por aluno ativo não é excluído (ele ficaria sem mensalidade).
      if (activeLinked.length > 0) {
          const names = activeLinked.slice(0, 5).map(s => `• ${s.name}`).join('\n');
          alert(`Não é possível excluir o plano "${plan?.name || ''}": ${activeLinked.length} aluno(s) ativo(s) usam este plano.\n\n${names}${activeLinked.length > 5 ? '\n...' : ''}\n\nTroque o plano desses alunos e tente novamente.`);
          return;
      }
      // Alunos inativos com este plano ficam sem plano.
      const inactiveLinked = linked.filter(s => !s.active);
      if (inactiveLinked.length > 0) {
          if (!confirm(`${inactiveLinked.length} aluno(s) inativo(s) estão com este plano e ficarão sem plano. Continuar?`)) return;
          const { error: unlinkErr } = await supabase.from('students').update({ plan_id: null }).eq('plan_id', id).eq('active', false);
          if (unlinkErr) { alert(`Não foi possível desvincular os alunos inativos: ${unlinkErr.message}`); return; }
      }
      // Mensalidades antigas ficam sem o vínculo ao plano (valores e histórico não mudam).
      await supabase.from('transactions').update({ plan_id: null }).eq('plan_id', id);

      const { data: deleted, error } = await supabase.from('plans').delete().eq('id', id).select('id');
      if (error) {
          alert(/foreign key|violates|23503/i.test(`${error.message} ${error.code || ''}`)
              ? `O banco não deixou excluir o plano porque ainda há registros ligados a ele. Execute uma vez o arquivo fix_plans_delete.sql no SQL Editor do Supabase e tente de novo.\n\nDetalhe: ${error.message}`
              : `Erro ao excluir o plano: ${error.message}`);
      } else if (!deleted || deleted.length === 0) {
          // Sem erro e sem linha apagada: o banco bloqueou a exclusão (permissão).
          alert('O banco não permitiu excluir o plano (permissão). Execute uma vez o arquivo fix_plans_delete.sql no SQL Editor do Supabase e tente de novo.');
      }
      await fetchData(true);
  };

  const handleAddGroup = async (g: Group) => {
      const { data, error } = await supabase.from('groups').insert([{ name: g.name, type: g.type || 'TRAINING' }]).select();
      if (data && data[0]) {
          setGroups(prev => [...prev, { id: data[0].id, name: data[0].name, type: data[0].type }]);
      }
      fetchData(true);
      return data?.[0]?.id || null;
  };
  const handleUpdateGroup = async (g: Group) => {
      setGroups(prev => prev.map(group => group.id === g.id ? { ...group, name: g.name, type: g.type } : group));
      await supabase.from('groups').update({ name: g.name, type: g.type || 'TRAINING' }).eq('id', g.id);
      await fetchData(true);
  };
  const handleDeleteGroup = async (id: string) => {
      // 1. Remove group from all students
      const studentsInGroup = students.filter(s => (s.groupIds || []).includes(id));
      const updatePromises = studentsInGroup.map(s => 
          supabase.from('students').update({ group_ids: (s.groupIds || []).filter(gid => gid !== id) }).eq('id', s.id)
      );
      await Promise.all(updatePromises);

      // 2. Disassociate activities from the group
      const { error: activityError } = await supabase.from('activities').update({ group_id: null }).eq('group_id', id);
      if (activityError) {
          console.error("Error disassociating activities:", activityError);
          alert("Erro ao desassociar atividades do grupo.");
          return;
      }

      // 3. Delete the group
      setGroups(prev => prev.filter(group => group.id !== id));
      const { error } = await supabase.from('groups').delete().eq('id', id);
      
      if (error) {
          console.error("Error deleting group:", error);
          alert("Erro ao excluir grupo.");
      }
      await fetchData(true);
  };

  const handleBatchAssignStudents = async (studentIds: string[], groupId: string) => {
      setStudents(prev => prev.map(s => {
          if (studentIds.includes(s.id)) {
              if (!(s.groupIds || []).includes(groupId)) {
                  return { ...s, groupIds: [...(s.groupIds || []), groupId] };
              }
          } else if ((s.groupIds || []).includes(groupId)) {
              return { ...s, groupIds: (s.groupIds || []).filter(id => id !== groupId) };
          }
          return s;
      }));

      const promises = [];
      for (const sId of studentIds) {
          const student = students.find(s => s.id === sId);
          if (!student) continue;
          if (!(student.groupIds || []).includes(groupId)) {
              const nextGroups = [...(student.groupIds || []), groupId];
              promises.push(supabase.from('students').update({ group_ids: nextGroups }).eq('id', sId));
          }
      }
      const others = students.filter(s => !studentIds.includes(s.id) && (s.groupIds || []).includes(groupId));
      for (const s of others) {
          const nextGroups = (s.groupIds || []).filter(id => id !== groupId);
          promises.push(supabase.from('students').update({ group_ids: nextGroups }).eq('id', s.id));
      }
      
      await Promise.all(promises);
      await fetchData(true); // Atualiza em background
  };

  const handleAddUser = async (u: Omit<User, 'id'>) => {
      await supabase.from('app_users').insert([u]);
      await fetchData(true);
  };
  const handleUpdateUser = async (u: User) => {
      await supabase.from('app_users').update(u).eq('id', u.id);
      await fetchData(true);
  };
  const handleDeleteUser = async (id: string) => {
      await supabase.from('app_users').delete().eq('id', id);
      await fetchData(true);
  };

  const handleUpdateTransaction = async (t: Partial<Transaction>) => { 
      if (!t.id) return;
      const payload: any = {};
      if (t.description !== undefined) payload.description = t.description;
      if (t.category !== undefined) payload.category = t.category;
      if (t.amount !== undefined) payload.amount = t.amount;
      if (t.type !== undefined) payload.type = t.type;
      if (t.date !== undefined) payload.date = t.date;
      if (t.paymentDate !== undefined) payload.payment_date = t.paymentDate;
      if (t.status !== undefined) payload.status = t.status;
      if (t.studentId !== undefined) payload.student_id = safeId(t.studentId);
      if (t.planId !== undefined) payload.plan_id = safeId(t.planId);
      if (t.paymentMethod !== undefined) payload.payment_method = t.paymentMethod;
      if (t.paymentLink !== undefined) payload.payment_link = t.paymentLink;
      if (t.externalReference !== undefined) payload.external_reference = t.externalReference;
      if (t.preferenceId !== undefined) payload.preference_id = t.preferenceId;
      if (t.recurrence !== undefined) payload.recurrence = t.recurrence;

      // Duplicidade: só é bloqueada quando o mesmo aluno já tem OUTRA cobrança (não cancelada)
      // com a descrição EXATAMENTE igual (descrição inteira). Mudar só o vencimento é permitido.
      const currentTx = transactions.find(tx => tx.id === t.id);
      const targetStudentId = t.studentId !== undefined ? t.studentId : currentTx?.studentId;
      const targetDescription = (t.description ?? currentTx?.description ?? '').trim();
      if (targetStudentId && targetDescription) {
          // Taxas de jogo têm unicidade própria (external_reference) e podem repetir o título do jogo.
          const isGameFee = (ref?: string) => !!ref && ref.startsWith('game_fee_');
          const editingGameFee = isGameFee(t.externalReference ?? currentTx?.externalReference);
          const duplicate = transactions.find(tx =>
              tx.id !== t.id &&
              !(editingGameFee && isGameFee(tx.externalReference)) &&
              tx.studentId === targetStudentId &&
              tx.status !== PaymentStatus.CANCELLED &&
              (tx.description || '').trim() === targetDescription
          );
          if (duplicate) {
              alert(`Não foi possível salvar: este aluno já possui outra cobrança com a descrição exatamente igual ("${targetDescription}"). Altere a descrição ou ajuste a cobrança existente.`);
              return;
          }
      }

      // Mensalidade baixada pelos botões de pagamento (sem valor informado): o valor sai da data do
      // pagamento — desconto até o vencimento, integral depois e juros a partir do 11º dia (se houver).
      const txBefore = transactions.find(tx => tx.id === t.id);
      if (t.status === PaymentStatus.PAID && txBefore?.status !== PaymentStatus.PAID && t.amount === undefined
          && txBefore?.fullAmount != null) {
          const payDay = t.paymentDate || new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
          t = { ...t, amount: amountDue(txBefore, payDay) };
          payload.amount = t.amount;
      }

      // Optimistic update
      setTransactions(prev => prev.map(tx => tx.id === t.id ? { ...tx, ...t } : tx));

      const { data: savedRows, error } = await supabase.from('transactions').update(payload).eq('id', t.id).select('id');
      if (!error && (!savedRows || savedRows.length === 0)) {
        // Nenhuma linha foi alterada (ex.: bloqueio de permissão no banco): não finge que salvou.
        alert("Não foi possível salvar a alteração da cobrança (nenhum registro atualizado). Tente novamente.");
        fetchData(true);
        return;
      }
      if(!error) {
        const fullTx = transactions.find(tx => tx.id === t.id);
        // Só avisa quando a transação passa a ficar paga (não em edições de lançamentos já pagos).
        if (t.status === PaymentStatus.PAID && fullTx?.status !== PaymentStatus.PAID) {
            const student = students.find(s => s.id === (fullTx?.studentId));
            if (student && student.guardian.phone && fullTx) {
                const amount = Number(t.amount ?? fullTx.amount) || 0;
                const description = t.description || fullTx.description;
                const msg = `✅ *PAGAMENTO RECEBIDO* ⚽\n\nOlá *${student.guardian.name}*!\nConfirmamos o recebimento do pagamento do atleta *${student.name}*:\n\n📌 *${description}*\n💰 Valor: *R$ ${amount.toFixed(2)}*\n\nObrigado! Garotos do Martinica.`;
                sendZApiMessage(student.guardian.phone, msg);
            }
        }
        // Background fetch will happen via realtime subscription, no need to await it here
        fetchData(true);
      } else {
        // Revert on error — avisando o motivo, para a alteração não "sumir" sem explicação.
        console.error('Erro ao atualizar transação:', error);
        const isDuplicate = /duplicate|unique|conflict/i.test(error.message || '');
        // A descrição já foi validada acima; se o banco ainda recusar por unicidade, é uma regra
        // antiga do banco (ex.: uma mensalidade por mês) que precisa ser trocada pelo script
        // fix_transactions_unique_description.sql.
        alert(isDuplicate
          ? `Não foi possível salvar: o banco de dados ainda possui uma regra antiga de duplicidade que impede esta data. Execute o script "fix_transactions_unique_description.sql" no Supabase para que só descrições idênticas sejam bloqueadas.\n\nDetalhe: ${error.message}`
          : `Não foi possível salvar a alteração da cobrança: ${error.message}`);
        fetchData(true);
      }
  };

  const handleAddTransaction = async (t: Omit<Transaction, 'id'>) => {
    const payload = { description: t.description, category: t.category || 'Outros', amount: t.amount, type: t.type, date: t.date, payment_date: t.paymentDate, status: t.status, student_id: safeId(t.studentId), plan_id: safeId(t.planId), payment_method: t.paymentMethod, recurrence: t.recurrence || 'NONE' };
    await supabase.from('transactions').insert([payload]);
    await fetchData(true);
  };

  const handleGenerateGlobalTuitions = async (studentId?: string) => {
    setIsLoading(true);
    try {
      const now = new Date();
      const currentMonth = now.getMonth() + 1; // gera do mês corrente...
      const currentYear = now.getFullYear();   // ...até dezembro do ano corrente.

      // Um aluno específico (se informado) ou todos os ativos; sempre só ativos.
      const targets = (studentId ? students.filter(s => s.id === studentId) : students)
        .filter(s => s.active);

      // Fonte da verdade vem do BANCO (não do estado local), para não duplicar mensalidades.
      const existing = await fetchExistingTuitions(targets.map(s => s.id), currentYear);

      const allPayloads: any[] = [];
      for (const student of targets) {
        if (!student.planId) continue;
        const plan = plans.find(p => p.id === student.planId);
        if (!plan || isBolsistaPlan(plan)) continue; // Bolsista não gera mensalidade.
        // Ignora meses anteriores (começa no mês corrente) e meses já lançados.
        allPayloads.push(...buildTuitionPayloads(student, plan, existing, currentMonth, 12, currentYear));
      }

      await insertTuitions(allPayloads);
      await fetchData(true);
    } catch (err) {
      console.error("Error generating tuitions", err);
    } finally {
      setIsLoading(false);
    }
  };

  const handleAddActivity = async (a: Omit<Activity, 'id'>) => {
      const payload = { 
          title: a.title, 
          activity_type: a.type, 
          fee: a.fee || 0, 
          location: a.location || '', 
          presentation_location: a.presentationLocation,
          presentation_time: a.presentationTime, 
          direct_to_game_time: a.directToGameTime,
          ask_transport: a.askTransport,
          opponent: a.opponent, 
          home_score: a.homeScore, 
          away_score: a.awayScore, 
          scorers: a.scorers || [], 
          // A coluna walkover só é enviada quando usada (funciona antes de rodar add_walkover.sql).
          ...(a.walkover ? { walkover: a.walkover } : {}),
          // Plano do treino: só enviado quando preenchido (funciona antes de rodar add_training_fields.sql).
          ...(a.trainingPlan ? { training_plan: a.trainingPlan } : {}),
          group_id: safeId(a.groupId), 
          participants: a.participants || [], 
          date: a.date, 
          start_time: a.startTime, 
          end_time: a.endTime, 
          recurrence: a.recurrence || 'none', 
          attendance: a.attendance || [], 
          fee_payments: a.feePayments || [],
          // Isentos da taxa: só enviado quando usado (funciona antes de rodar add_fee_exempt.sql).
          ...(a.feeExempt?.length ? { fee_exempt: a.feeExempt } : {}),
          lineup: (a.type === 'TRAINING' || a.type === 'MONTHLY_EVALUATION') ? a.evaluations : a.lineup,
          description: a.description
      };
      
      const { data: newActivityData, error } = await supabase
        .from('activities')
        .insert([payload])
        .select()
        .single();

      if (error) {
        console.error("Error creating activity:", error);
        alert(/walkover/i.test(error.message)
          ? 'Para salvar resultado por W.O., execute uma vez o arquivo add_walkover.sql no SQL Editor do Supabase.'
          : /fee_exempt/i.test(error.message)
          ? 'Para marcar atletas isentos da taxa, execute uma vez o arquivo add_fee_exempt.sql no SQL Editor do Supabase.'
          : /training_plan|training_ratings|finished_at/i.test(error.message)
          ? 'Para salvar o plano do treino, execute uma vez o arquivo add_training_fields.sql no SQL Editor do Supabase.'
          : `Erro ao criar atividade: ${error.message}`);
        return;
      }

      if (newActivityData) {
        setActivities(prev => [...prev, {
          id: newActivityData.id,
          title: newActivityData.title,
          type: newActivityData.activity_type || 'TRAINING',
          fee: newActivityData.fee || 0,
          location: newActivityData.location || '',
          presentationLocation: newActivityData.presentation_location,
          presentationTime: newActivityData.presentation_time,
          directToGameTime: newActivityData.direct_to_game_time,
          askTransport: newActivityData.ask_transport,
          opponent: newActivityData.opponent,
          homeScore: newActivityData.home_score,
          awayScore: newActivityData.away_score,
          scorers: newActivityData.scorers || [],
          walkover: newActivityData.walkover || undefined,
          trainingPlan: newActivityData.training_plan || undefined,
          ...splitRatings(newActivityData.training_ratings),
          finishedAt: newActivityData.finished_at || undefined,
          groupId: newActivityData.group_id,
          participants: newActivityData.participants || [],
          date: newActivityData.date,
          startTime: newActivityData.start_time,
          endTime: newActivityData.end_time,
          recurrence: newActivityData.recurrence || 'none',
          attendance: newActivityData.attendance || [],
          feePayments: newActivityData.fee_payments || [],
          feeExempt: Array.isArray(newActivityData.fee_exempt) ? newActivityData.fee_exempt : [],
          lineup: newActivityData.activity_type === 'GAME' ? newActivityData.lineup : undefined,
          evaluations: (newActivityData.activity_type === 'TRAINING' || newActivityData.activity_type === 'MONTHLY_EVALUATION') ? newActivityData.lineup : undefined,
          description: newActivityData.description,
          rsvps: []
        } as Activity]);
      }
  };

  const handleUpdateActivity = async (a: Activity) => {
      const originalActivity = activities.find(act => act.id === a.id);

      const payload = { 
          title: a.title, activity_type: a.type, fee: a.fee, location: a.location, 
          presentation_location: a.presentationLocation, presentation_time: a.presentationTime, 
          direct_to_game_time: a.directToGameTime, ask_transport: a.askTransport, opponent: a.opponent, home_score: a.homeScore, 
          away_score: a.awayScore, scorers: a.scorers, group_id: safeId(a.groupId), 
          participants: a.participants, date: a.date, start_time: a.startTime, 
          end_time: a.endTime, recurrence: a.recurrence, attendance: a.attendance, 
          fee_payments: a.feePayments, lineup: (a.type === 'TRAINING' || a.type === 'MONTHLY_EVALUATION') ? a.evaluations : a.lineup, description: a.description,
          // W.O.: só envia a coluna quando é usada ou precisa ser limpa (funciona antes de rodar add_walkover.sql).
          ...(a.walkover || originalActivity?.walkover ? { walkover: a.walkover || null } : {}),
          // Campos do treino: só enviados quando usados (funciona antes de rodar add_training_fields.sql).
          ...(a.trainingPlan || originalActivity?.trainingPlan ? { training_plan: a.trainingPlan || null } : {}),
          ...(a.trainingRatings || a.trainingItemRatings || originalActivity?.trainingRatings || originalActivity?.trainingItemRatings ? { training_ratings: joinRatings(a.trainingRatings, a.trainingItemRatings) } : {}),
          ...(a.finishedAt || originalActivity?.finishedAt ? { finished_at: a.finishedAt || null } : {}),
          // Isentos da taxa: só enviado quando usado (funciona antes de rodar add_fee_exempt.sql).
          ...(a.feeExempt?.length || originalActivity?.feeExempt?.length ? { fee_exempt: a.feeExempt || [] } : {}),
      };
      const { error: updateError } = await supabase.from('activities').update(payload).eq('id', a.id);
      if (updateError) {
          console.error('Error updating activity:', updateError);
          alert(/walkover/i.test(updateError.message)
              ? 'Para salvar resultado por W.O., execute uma vez o arquivo add_walkover.sql no SQL Editor do Supabase.'
              : /fee_exempt/i.test(updateError.message)
              ? 'Para marcar atletas isentos da taxa, execute uma vez o arquivo add_fee_exempt.sql no SQL Editor do Supabase.'
              : /training_plan|training_ratings|finished_at/i.test(updateError.message)
              ? 'Para salvar o plano e as notas do treino, execute uma vez o arquivo add_training_fields.sql no SQL Editor do Supabase.'
              : `Erro ao salvar atividade: ${updateError.message}`);
          return false;
      }

      const isGameWithFee = a.type === 'GAME' && a.fee && a.fee > 0;
      const wasGameWithFee = originalActivity?.type === 'GAME' && originalActivity.fee && originalActivity.fee > 0;

      // --- Sync Transactions ---
      if (isGameWithFee) {
          let participantIds: string[] = [];
          if (a.groupId) {
              participantIds = students.filter(s => s.active && (s.groupIds || []).includes(a.groupId!)).map(s => s.id);
          } else if (a.participants) {
              participantIds = a.participants;
          }

          const existingTxs = transactions.filter(t => t.externalReference?.startsWith(`game_fee_${a.id}_`));
          const participantIdSet = new Set(participantIds);
          // Atletas isentos da taxa não recebem cobrança; a pendente que já existir é removida.
          const exemptSet = new Set(a.feeExempt || []);
          participantIds = participantIds.filter(id => !exemptSet.has(id));
          if (exemptSet.size > 0) {
              // Consulta o banco (inclui cobranças criadas pela confirmação e ainda fora do estado local).
              await supabase.from('transactions').delete()
                  .in('external_reference', [...exemptSet].map(sid => `game_fee_${a.id}_${sid}`))
                  .eq('status', PaymentStatus.PENDING);
          }
          
          const transactionsToInsert = [];
          const transactionsToUpdate = [];

          const isGameFinished = typeof a.homeScore === 'number' && typeof a.awayScore === 'number';

          for (const studentId of participantIds) {
              const extRef = `game_fee_${a.id}_${studentId}`;
              const existingTx = existingTxs.find(t => t.externalReference === extRef);
              const isPresent = (a.attendance || []).includes(studentId);

              if (!existingTx) {
                  // Com o jogo já finalizado, não cria taxa para quem não esteve presente.
                  if (isGameFinished && !isPresent) continue;
                  transactionsToInsert.push({
                      description: `Taxa Jogo: ${a.title}`, category: 'Taxa de Atividade',
                      amount: a.fee, type: TransactionType.INCOME, date: a.date,
                      status: PaymentStatus.PENDING,
                      student_id: studentId,
                      external_reference: extRef, recurrence: 'NONE',
                  });
              } else {
                  const updates: any = {};
                  let needsUpdate = false;

                  // Só acompanha o jogo quando a data/taxa DO JOGO mudou. Assim, um vencimento
                  // ajustado manualmente na cobrança não volta para a data do jogo a cada
                  // atualização da atividade (presença, placar, escalação...).
                  if (existingTx.status === PaymentStatus.PENDING) {
                      const feeChanged = !!originalActivity && originalActivity.fee !== a.fee;
                      const dateChanged = !!originalActivity && originalActivity.date !== a.date;
                      if (feeChanged && existingTx.amount !== a.fee) {
                          updates.amount = a.fee;
                          needsUpdate = true;
                      }
                      if (dateChanged && existingTx.date === originalActivity!.date) {
                          updates.date = a.date;
                          needsUpdate = true;
                      }
                  }

                  // Reativa a taxa se o aluno passou a constar como presente.
                  // (O cancelamento de quem confirmou mas não compareceu é feito após o loop.)
                  if (existingTx.status === PaymentStatus.CANCELLED && isPresent) {
                      updates.status = PaymentStatus.PENDING;
                      needsUpdate = true;
                  }

                  if (needsUpdate) {
                      transactionsToUpdate.push(
                          supabase.from('transactions').update(updates).eq('id', existingTx.id)
                      );
                  }
              }
          }

          if (transactionsToInsert.length > 0) await supabase.from('transactions').insert(transactionsToInsert);
          if (transactionsToUpdate.length > 0) await Promise.all(transactionsToUpdate);

          if (isGameFinished) {
              // Jogo finalizado: CANCELA a taxa em aberto de qualquer aluno que tenha cobrança
              // deste jogo (ex.: aceitou a convocação) mas NÃO teve presença marcada.
              const attendanceSet = new Set(a.attendance || []);
              const idsToCancel = existingTxs
                  .filter(tx => tx.status === PaymentStatus.PENDING && tx.studentId && !attendanceSet.has(tx.studentId))
                  .map(tx => tx.id);
              if (idsToCancel.length > 0) {
                  await supabase.from('transactions').update({ status: PaymentStatus.CANCELLED }).in('id', idsToCancel);
              }
          } else {
              // Jogo ainda não finalizado: remove taxas pendentes de quem saiu da convocação.
              const txsToDelete = existingTxs
                  .filter(tx => !participantIdSet.has(tx.studentId!) && tx.status === PaymentStatus.PENDING)
                  .map(tx => tx.id);
              if (txsToDelete.length > 0) await supabase.from('transactions').delete().in('id', txsToDelete);
          }

      } else if (wasGameWithFee && !isGameWithFee) {
          await supabase.from('transactions').delete().like('external_reference', `game_fee_${a.id}_%`).eq('status', PaymentStatus.PENDING);
      }

      setActivities(prev => prev.map(act => act.id === a.id ? a : act));
      return true;
  };

  const handleDeleteActivity = async (id: string) => {
      // Also delete associated pending fee transactions
      await supabase.from('transactions').delete().like('external_reference', `game_fee_${id}_%`).eq('status', PaymentStatus.PENDING);
      await supabase.from('activities').delete().eq('id', id);
      setActivities(prev => prev.filter(act => act.id !== id));
  };

  const handleUpdateAttendance = async (activityId: string, studentId: string) => {
    const activity = activities.find(a => a.id === activityId);
    if (!activity) return;
    
    const isPresent = activity.attendance.includes(studentId);
    const nextAttendance = isPresent 
      ? activity.attendance.filter(id => id !== studentId) 
      : [...activity.attendance, studentId];
    
    // Optimistic update for activities
    setActivities(prev => prev.map(a => a.id === activityId ? { ...a, attendance: nextAttendance } : a));

    await supabase.from('activities').update({ attendance: nextAttendance }).eq('id', activityId);

    // Regra: Se for um JOGO com taxa, sincronizar o status da cobrança com a presença.
    if (activity.type === 'GAME' && activity.fee && activity.fee > 0 && !(activity.feeExempt || []).includes(studentId)) {
        const extRef = `game_fee_${activityId}_${studentId}`;
        const isGameFinished = typeof activity.homeScore === 'number' && typeof activity.awayScore === 'number';

        // Fonte da verdade é o BANCO, não o estado local (que pode estar desatualizado se a
        // cobrança foi criada pela confirmação do RSVP). Isso evita gerar cobrança duplicada.
        const { data: existingRows } = await supabase
            .from('transactions')
            .select('*')
            .eq('external_reference', extRef)
            .order('created_at', { ascending: true });
        const existing = existingRows && existingRows.length > 0 ? existingRows[0] : null;

        if (isPresent) {
            // Estava presente e agora está marcando FALTA → cancela a cobrança pendente (se o jogo já acabou).
            if (existing && existing.status === PaymentStatus.PENDING && isGameFinished) {
                await supabase.from('transactions').update({ status: PaymentStatus.CANCELLED }).eq('id', existing.id);
                setTransactions(prev => prev.map(tx => tx.id === existing.id ? { ...tx, status: PaymentStatus.CANCELLED } : tx));
            }
        } else {
            // Estava ausente e agora está marcando PRESENÇA.
            if (existing) {
                // Já existe cobrança → nunca duplica. Reativa apenas se estava cancelada; mantém paga/pendente.
                if (existing.status === PaymentStatus.CANCELLED) {
                    await supabase.from('transactions').update({ status: PaymentStatus.PENDING }).eq('id', existing.id);
                    setTransactions(prev => prev.map(tx => tx.id === existing.id ? { ...tx, status: PaymentStatus.PENDING } : tx));
                }
            } else {
                // Não existe nenhuma → cria. O índice único no banco é o backstop contra corrida.
                const txPayload = {
                    description: `Taxa Jogo: ${activity.title}`,
                    category: 'Taxa de Atividade',
                    amount: activity.fee,
                    type: TransactionType.INCOME,
                    date: activity.date,
                    status: PaymentStatus.PENDING,
                    student_id: studentId,
                    payment_method: PaymentMethod.PIX_MERCADO_PAGO,
                    external_reference: extRef
                };
                const { error: insErr } = await supabase.from('transactions').insert([txPayload]);
                if (insErr) {
                    // Provável violação do índice único (a cobrança já foi criada em paralelo) — ignora.
                    console.warn('Cobrança de taxa já existente; duplicidade evitada:', insErr.message);
                } else {
                    setTransactions(prev => [...prev, { ...txPayload, id: 'temp-' + Date.now() } as any]);
                }
            }
        }
    }

    // Background fetch will happen via realtime subscription
  };

  const handleUpdateFeePayment = async (activityId: string, studentId: string) => {
    const activity = activities.find(a => a.id === activityId);
    const student = students.find(s => s.id === studentId);
    if (!activity || !student) return;

    const extRef = `game_fee_${activityId}_${studentId}`;
    const existingTx = transactions.find(t => t.externalReference === extRef);
    
    // Check if paid based on transaction status
    const isCurrentlyPaid = existingTx?.status === PaymentStatus.PAID;
    const becomingPaid = !isCurrentlyPaid;

    // Keep feePayments array updated just in case, but we rely on transactions
    const feePayments = activity.feePayments || [];
    const nextFeePayments = becomingPaid
        ? [...feePayments, studentId]
        : feePayments.filter(id => id !== studentId);

    // Optimistic update for activities
    setActivities(prev => prev.map(a => a.id === activityId ? { ...a, feePayments: nextFeePayments } : a));

    const { error: actError } = await supabase.from('activities').update({ fee_payments: nextFeePayments }).eq('id', activityId);
    if (actError) {
        console.error("Error updating activity fee payments:", actError);
        // Revert on error
        fetchData(true);
        return;
    }

    if (becomingPaid) {
        if (existingTx) {
            // Optimistic update for transactions
            setTransactions(prev => prev.map(tx => tx.id === existingTx.id ? { ...tx, status: PaymentStatus.PAID, paymentDate: new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }), paymentMethod: PaymentMethod.CASH } : tx));
            await supabase.from('transactions').update({
                status: PaymentStatus.PAID,
                payment_date: new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }),
                payment_method: PaymentMethod.CASH
            }).eq('id', existingTx.id);
        } else {
            // This is a fallback, but with the new logic it should be rare.
            const txPayload = {
                description: `Taxa: ${activity.title}`,
                category: 'Taxa de Atividade',
                amount: Number(activity.fee) || 0,
                type: TransactionType.INCOME,
                date: activity.date,
                payment_date: new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }),
                status: PaymentStatus.PAID,
                student_id: studentId,
                payment_method: PaymentMethod.CASH,
                external_reference: extRef
            };
            // Optimistic update for transactions (we don't have the ID yet, so we just append a temporary one)
            setTransactions(prev => [...prev, { ...txPayload, id: 'temp-' + Date.now() } as any]);
            await supabase.from('transactions').insert([txPayload]);
        }

        if (student.guardian.phone) {
            const msg = `✅ *PAGAMENTO DE TAXA RECEBIDO* ⚽\n\nOlá *${student.guardian.name}*!\n\nConfirmamos o recebimento da taxa de *R$ ${Number(activity.fee).toFixed(2)}* referente à atividade: *${activity.title}* do atleta *${student.name}*.\n\nObrigado! Garotos do Martinica.`;
            sendZApiMessage(student.guardian.phone, msg);
        }
    } else {
        if (existingTx) {
            // Optimistic update for transactions
            setTransactions(prev => prev.map(tx => tx.id === existingTx.id ? { ...tx, status: PaymentStatus.PENDING, paymentDate: undefined } : tx));
            await supabase.from('transactions').update({
                status: PaymentStatus.PENDING,
                payment_date: null
            }).eq('id', existingTx.id);
        }
    }

    // Background fetch will happen via realtime subscription
  };

  const handleAddOccurrence = async (studentId: string, description: string, date: string) => {
      const { error } = await supabase.from('student_occurrences').insert([{ student_id: studentId, description, date }]);
      if (error) return false;
      const student = students.find(s => s.id === studentId);
      if (student?.guardian.phone) {
          const msg = `⚽ *COMUNICADO DE OCORRÊNCIA* ⚽\n\nOlá *${student.guardian.name}*!\n\nRegistramos a seguinte ocorrência para o atleta *${student.name}* em ${date.split('-').reverse().join('/')}:\n\n"${description}"\n\nQualquer dúvida, procure a coordenação. Garotos do Martinica.`;
          sendZApiMessage(student.guardian.phone, msg);
      }
      // await fetchData(true);
      return true;
  };

  const handleNavigate = (page: string, data?: any) => { navigate(`/${page}`, { state: data }); };

  // Special case for logs page to render outside the main layout
  if (location.pathname === '/logs') {
    return <LogsPage />;
  }

  // Special case for RSVP page (Public)
  if (location.pathname.startsWith('/rsvp/')) {
    return (
      <Routes>
        <Route path="/rsvp/:activityId/:studentId" element={<RSVPPage />} />
      </Routes>
    );
  }

  if (!isAuthenticated) {
    return (
        <div className="min-h-screen bg-gray-900 flex items-center justify-center p-4">
            <div className="bg-white rounded-2xl shadow-xl w-full max-md overflow-hidden">
                <div className="bg-primary-600 p-8 text-center">
                    <h1 className="text-2xl font-bold text-white mb-1">Garotos do Martinica</h1>
                    <p className="text-primary-100">Gestão de Escolinha</p>
                </div>
                <div className="flex border-b">
                    <button className={`flex-1 py-4 text-sm font-semibold ${activeLoginTab === 'EMAIL' ? 'text-primary-600 border-b-2 border-primary-600' : 'text-gray-500'}`} onClick={() => setActiveLoginTab('EMAIL')}>Gestão</button>
                    <button className={`flex-1 py-4 text-sm font-semibold ${activeLoginTab === 'CPF' ? 'text-primary-600 border-b-2 border-primary-600' : 'text-gray-500'}`} onClick={() => setActiveLoginTab('CPF')}>Responsável</button>
                </div>
                <div className="p-8">
                    {activeLoginTab === 'EMAIL' ? (
                        <form onSubmit={handleEmailLogin} className="space-y-4">
                            <input type="email" placeholder="Email" className="w-full border rounded-lg p-3 outline-none" value={loginEmail} onChange={e => setLoginEmail(e.target.value)} />
                            <input type="password" placeholder="Senha" className="w-full border rounded-lg p-3 outline-none" value={loginPassword} onChange={e => setLoginPassword(e.target.value)} />
                            <button className="w-full bg-primary-600 text-white py-3 rounded-lg font-bold">Entrar</button>
                        </form>
                    ) : (
                        <form onSubmit={handleCpfCheck} className="space-y-4">
                            <input type="text" placeholder="CPF do Responsável" className="w-full border rounded-lg p-3 outline-none" value={loginCpf} onChange={e => setLoginCpf(e.target.value)} />
                            <input type="password" placeholder="Senha (ou escolha uma no 1º acesso)" className="w-full border rounded-lg p-3 outline-none" value={loginPassword} onChange={e => setLoginPassword(e.target.value)} />
                            <button className="w-full bg-primary-600 text-white py-3 rounded-lg font-bold">Acessar</button>
                        </form>
                    )}
                    {loginError && <p className="text-red-500 text-sm mt-4 text-center">{loginError}</p>}
                </div>
            </div>
        </div>
    );
  }

  return (
    <div className="flex bg-gray-50 min-h-screen pb-20 md:pb-0">
      {isLoading && <div className="fixed inset-0 z-[100] bg-black/20 flex items-center justify-center"><Loader2 className="animate-spin text-primary-600 w-12 h-12" /></div>}
      <Sidebar currentUser={currentUser!} currentPage={currentPage} onNavigate={handleNavigate} onLogout={handleLogout} isOpen={isMobileMenuOpen} onClose={() => setIsMobileMenuOpen(false)} />
      
      <main className="flex-1 md:ml-64 p-4 md:p-8 w-full max-w-full overflow-x-hidden">
        <header className="mb-6 md:mb-8 flex items-center justify-between md:justify-start gap-4 bg-white md:bg-transparent p-4 md:p-0 -mx-4 md:mx-0 -mt-4 md:mt-0 shadow-sm md:shadow-none sticky top-0 z-30">
            <div className="flex items-center gap-3">
              <img src="/logo.svg" alt="Logo" className="w-8 h-8 md:hidden" />
              <h1 className="text-xl md:text-2xl font-bold text-gray-900 uppercase tracking-tight">{currentPage}</h1>
            </div>
            <button onClick={() => setIsMobileMenuOpen(true)} className="md:hidden p-2 bg-gray-50 text-gray-600 border border-gray-200 rounded-lg hover:bg-gray-100 transition-colors"><Menu className="w-5 h-5" /></button>
        </header>

        <div className="max-w-7xl mx-auto">
          {loadError && (
            <div className="mb-6 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-amber-50 border border-amber-200 text-amber-800 rounded-lg p-4">
              <span className="text-sm font-medium">{loadError}</span>
              <button
                onClick={() => fetchData()}
                disabled={isLoading}
                className="shrink-0 inline-flex items-center gap-2 bg-amber-600 hover:bg-amber-700 disabled:opacity-60 text-white text-sm font-semibold px-4 py-2 rounded-lg transition-colors"
              >
                {isLoading && <Loader2 className="animate-spin w-4 h-4" />}
                Recarregar
              </button>
            </div>
          )}
          <Routes>
            <Route path="/dashboard" element={<DashboardPage students={students} transactions={transactions} activities={activities} role={currentUser!.role} onNavigate={handleNavigate} />} />
            <Route path="/students" element={<StudentsPage key="escolinha" mode="ESCOLINHA" students={students} groups={groups} plans={plans} transactions={transactions} activities={activities} occurrences={occurrences} onAddStudent={handleAddStudent} onUpdateStudent={handleUpdateStudent} onUpdateTransaction={handleUpdateTransaction} onAddTransaction={handleAddTransaction} onAddOccurrence={handleAddOccurrence} onAddActivity={handleAddActivity} onUpdateActivity={handleUpdateActivity} onGenerateTuitions={handleGenerateGlobalTuitions} initialFilter={location.state?.filter} initialOpen={location.state?.openStudent} currentUser={currentUser} onBatchAddStudents={() => {}} />} />
            <Route path="/cfa" element={<StudentsPage key="cfa" mode="CFA" students={students} groups={groups} plans={plans} transactions={transactions} activities={activities} occurrences={occurrences} onAddStudent={handleAddStudent} onUpdateStudent={handleUpdateStudent} onUpdateTransaction={handleUpdateTransaction} onAddTransaction={handleAddTransaction} onAddOccurrence={handleAddOccurrence} onAddActivity={handleAddActivity} onUpdateActivity={handleUpdateActivity} onGenerateTuitions={handleGenerateGlobalTuitions} initialFilter={location.state?.filter} initialOpen={location.state?.openStudent} currentUser={currentUser} onBatchAddStudents={() => {}} />} />
            <Route path="/finance" element={<FinancePage students={students} groups={groups} transactions={transactions} plans={plans} onAddTransaction={handleAddTransaction} onUpdateTransaction={handleUpdateTransaction} />} />
            <Route path="/schedule" element={<SchedulePage activities={activities} students={students} groups={groups} onAddActivity={handleAddActivity} onUpdateActivity={handleUpdateActivity} onUpdateAttendance={handleUpdateAttendance} onUpdateFeePayment={handleUpdateFeePayment} onDeleteActivity={handleDeleteActivity} currentUser={currentUser} onAddTransaction={handleAddTransaction} onUpdateTransaction={handleUpdateTransaction} transactions={transactions} onRefresh={() => fetchData(true)} />} />
            <Route path="/groups" element={<GroupsPage groups={groups} students={students} transactions={transactions} onAddGroup={handleAddGroup} onUpdateGroup={handleUpdateGroup} onDeleteGroup={handleDeleteGroup} onBatchAssignStudents={handleBatchAssignStudents} />} />
            <Route path="/plans" element={<PlansPage plans={plans} students={students} onAddPlan={handleAddPlan} onUpdatePlan={handleUpdatePlan} onDeletePlan={handleDeletePlan} />} />
            <Route path="/estatisticas" element={<StatisticsPage students={students} groups={groups} plans={plans} transactions={transactions} activities={activities} occurrences={occurrences} currentUser={currentUser} onNavigate={handleNavigate} />} />
            <Route path="/marketing" element={<MarketingPage currentUser={currentUser} />} />
            <Route path="/users" element={<UsersPage users={systemUsers} onAddUser={handleAddUser} onUpdateUser={handleUpdateUser} onDeleteUser={handleDeleteUser} />} />
            <Route path="/aicoach" element={<AICoachPage income={transactions.filter(t => t.type === TransactionType.INCOME && t.status === PaymentStatus.PAID).reduce((acc, curr) => acc + curr.amount, 0)} expense={transactions.filter(t => t.type === TransactionType.EXPENSE && t.status === PaymentStatus.PAID).reduce((acc, curr) => acc + curr.amount, 0)} />} />
            <Route path="/" element={<DashboardPage students={students} transactions={transactions} activities={activities} role={currentUser!.role} onNavigate={handleNavigate} />} />
          </Routes>
        </div>
      </main>

      {/* Bottom Navigation for Mobile */}
      <BottomNav 
        currentUser={currentUser!} 
        currentPage={currentPage} 
        onNavigate={handleNavigate} 
        onOpenMenu={() => setIsMobileMenuOpen(true)} 
      />
    </div>
  );
}

export default App;
