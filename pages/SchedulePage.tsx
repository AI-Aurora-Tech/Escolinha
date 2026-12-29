
import React, { useState, useEffect, useRef, useMemo } from 'react';
import { Activity, Student, Group, User, UserRole, Transaction, TransactionType, PaymentStatus, PaymentMethod, Lineup, OWN_GOAL_ID } from '../types';
import { Calendar as CalendarIcon, Clock, CheckCircle, Users, Repeat, CheckSquare, Square, Search, User as UserIcon, FileText, XCircle, Edit, Trophy, Coins, DollarSign, Trash2, MapPin, Megaphone, X, Play, Pause, Zap, ChevronLeft, ChevronRight, Filter, Minus, PlusCircle, Medal, BarChart3, ChevronDown, DollarSign as CashIcon, Goal, ChevronRight as ChevronRightIcon, Flag, AlertTriangle, Layout, FileSpreadsheet, Star, ClipboardList } from 'lucide-react';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import * as XLSX from 'xlsx';
import { sendZApiMessage } from '../services/zapiService';
import { createMPPreference } from '../services/mercadoPago';
import { TacticalLineup } from '../components/TacticalLineup';
import { FeeExemptModal } from '../components/FeeExemptModal';
import { AttendanceModal } from '../components/AttendanceModal';
import { UncallModal, fillUncallText } from '../components/UncallModal';
import { TrainingFinishModal, Stars, trainingScore } from '../components/TrainingFinishModal';
import { TrainingPlanEditor, TrainingPlanView, TrainingPlanData, parsePlan, serializePlan, durationOf, planProblem } from '../components/TrainingPlan';
import { supabase } from '../lib/supabaseClient';

interface SchedulePageProps {
  activities: Activity[];
  students: Student[];
  groups: Group[];
  transactions: Transaction[];
  onAddActivity: (activity: Omit<Activity, 'id'>) => void | Promise<void>;
  onUpdateActivity: (activity: Activity) => void | Promise<boolean | void>;
  onUpdateAttendance: (activityId: string, studentId: string) => void;
  onUpdateFeePayment?: (activityId: string, studentId: string) => void; 
  onDeleteActivity?: (activityId: string) => void | Promise<void>;
  onAddTransaction: (transaction: Omit<Transaction, 'id'>) => void;
  onUpdateTransaction: (transaction: Partial<Transaction>) => void;
  currentUser?: User | null;
  onRefresh?: () => Promise<void>;
}

type ConvocationRecipient = 'GUARDIAN' | 'STUDENT';

// Telefone e nome de quem recebe a convocação, conforme a escolha feita antes do envio.
const getConvocationContact = (student: Student, recipient: ConvocationRecipient) =>
  recipient === 'STUDENT'
    ? { phone: (student.phone || '').replace(/\D/g, ''), name: student.name }
    : { phone: (student.guardian?.phone || '').replace(/\D/g, ''), name: student.guardian?.name || 'Responsável' };

const recipientLabel = (recipient: ConvocationRecipient) => recipient === 'STUDENT' ? 'alunos' : 'responsáveis';

export const SchedulePage: React.FC<SchedulePageProps> = ({ activities, students, groups, transactions, onAddActivity, onUpdateActivity, onUpdateAttendance, onUpdateFeePayment, onDeleteActivity, onAddTransaction, onUpdateTransaction, currentUser, onRefresh }) => {
  const [selectedDate, setSelectedDate] = useState(new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }));
  const [selectedActivityId, setSelectedActivityId] = useState<string | null>(null);
  const [showAddModal, setShowAddModal] = useState(false);
  const [showFinishModal, setShowFinishModal] = useState(false);
  const [trainingFinishId, setTrainingFinishId] = useState<string | null>(null); // treino sendo encerrado
  const [gameRatingId, setGameRatingId] = useState<string | null>(null);         // jogo recebendo notas dos jogadores
  const [planEdit, setPlanEdit] = useState<{ id: string; data: TrainingPlanData } | null>(null); // edição rápida do plano do treino
  const [showLineupModal, setShowLineupModal] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  // Treino semanal: até quando repetir (vazio = padrão: último dia do ano da data do treino).
  const [recurrenceUntil, setRecurrenceUntil] = useState('');
  // Atividade que se repete: pergunta se a edição/exclusão vale só para ela ou também para as próximas.
  const [seriesPrompt, setSeriesPrompt] = useState<{ kind: 'edit' | 'delete'; title: string; count: number; run: (applyAll: boolean) => void } | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);

  const handleManualRefresh = async () => {
    if (onRefresh) {
        setIsRefreshing(true);
        await onRefresh();
        setTimeout(() => setIsRefreshing(false), 500);
    }
  };
  
  const [targetType, setTargetType] = useState<'GROUP' | 'INDIVIDUAL'>('GROUP');
  const [selectedStudentIds, setSelectedStudentIds] = useState<Set<string>>(new Set());
  const [studentSearch, setStudentSearch] = useState('');
  const [hasFee, setHasFee] = useState(false);

  // Helper para verificar se a taxa foi paga com base nas transações reais
  const isActivityFeePaid = (activityId: string, studentId: string) => {
    const extRef = `game_fee_${activityId}_${studentId}`;
    const tx = transactions.find(t => t.externalReference === extRef);
    return tx?.status === PaymentStatus.PAID;
  };

  const isFeeExempt = (activity: Partial<Activity>, studentId: string) => (activity.feeExempt || []).includes(studentId);
  const gameHasFee = (activity: Partial<Activity>) => activity.type === 'GAME' && !!activity.fee && activity.fee > 0;

  // Abre a convocação; se o jogo tem taxa, pergunta antes quem é isento.
  const startConvocation = (activity: Activity, targets: Student[], individual: boolean) => {
      if (gameHasFee(activity)) setExemptPrompt({ activity, students: targets, individual });
      else setRecipientPrompt({ activity, students: targets, individual });
  };

  const saveFeeExempt = async (activity: Activity, exemptIds: string[]) => {
      const before = [...(activity.feeExempt || [])].sort().join(',');
      const after = [...exemptIds].sort().join(',');
      const updated = { ...activity, feeExempt: exemptIds };
      // Se não conseguiu salvar (ex.: falta rodar add_fee_exempt.sql), não segue com a convocação.
      if (before !== after && (await onUpdateActivity(updated)) === false) return null;
      return updated;
  };

  // Desconvoca: tira da lista do jogo (vira lista individual), da escalação, das presenças e das isenções.
  // A taxa pendente de quem saiu é removida pelo sincronismo de cobranças ao salvar o jogo.
  const uncallAthletes = async (activity: Activity, ids: string[], opts: { sendMessage: boolean; text: string }) => {
      const out = new Set(ids);
      const removed = getAttendeesList(activity).filter(s => out.has(s.id));
      const lineup = activity.lineup ? {
          ...activity.lineup,
          starting: activity.lineup.starting.map(p => (p.studentId && out.has(p.studentId) ? { ...p, studentId: undefined, jerseyNumber: undefined } : p)),
          reserves: activity.lineup.reserves.filter(r => !out.has(r.studentId)),
      } : activity.lineup;
      const updated: Activity = {
          ...activity,
          groupId: undefined,
          participants: getAttendeesList(activity).filter(s => !out.has(s.id)).map(s => s.id),
          attendance: (activity.attendance || []).filter(id => !out.has(id)),
          feeExempt: (activity.feeExempt || []).filter(id => !out.has(id)),
          lineup,
      };
      if ((await onUpdateActivity(updated)) === false) return;
      setUncallPrompt(null);
      if (opts.sendMessage && removed.length) {
          setNotifyRecipient('GUARDIAN');
          setNotifyUncallText(opts.text);
          setNotifyIsFeeCharging(false);
          setNotifyActivity(updated); setNotifyQueue(removed); setNotifyCurrentIndex(0); setNotifyIsRunning(true); setNotifyModalOpen(true);
          setNotifyLogs([`Avisando a desconvocação de ${removed.length} atleta(s)...`]); setNotifyCountdown(1);
      }
  };

  const toggleFeeExempt = (activity: Activity, studentId: string) => {
      const list = activity.feeExempt || [];
      saveFeeExempt(activity, list.includes(studentId) ? list.filter(id => id !== studentId) : [...list, studentId]);
  };

  const todayStr = useMemo(() => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }), []);

  const isGuardian = currentUser?.role === UserRole.RESPONSAVEL;

  const visibleActivities = useMemo(() => {
    const filteredByType = activities.filter(a => a.type !== 'MONTHLY_EVALUATION');
    if (isGuardian && currentUser?.cpf) {
        const cleanCpf = currentUser.cpf.replace(/\D/g, '');
        const myStudents = students.filter(s => s.guardian.cpf?.replace(/\D/g, '') === cleanCpf);
        const myStudentIds = myStudents.map(s => s.id);
        const myGroupIds = myStudents.flatMap(s => s.groupIds || []);

        return filteredByType.filter(a => {
            if (a.groupId && myGroupIds.includes(a.groupId)) return true;
            if (a.participants && a.participants.some(pId => myStudentIds.includes(pId))) return true;
            return false;
        });
    }
    return filteredByType;
  }, [activities, currentUser, students, isGuardian]);

  // --- AUTO FOCUS ON NEXT ACTIVITY FOR GUARDIANS ---
  useEffect(() => {
    if (currentUser?.role === UserRole.RESPONSAVEL && visibleActivities.length > 0) {
        const now = new Date();
        const futureActivities = visibleActivities
            .filter(a => new Date(a.date + 'T' + a.startTime) >= now)
            .sort((a, b) => new Date(a.date + 'T' + a.startTime).getTime() - new Date(b.date + 'T' + b.startTime).getTime());
        
        if (futureActivities.length > 0) {
            setSelectedDate(futureActivities[0].date);
            setSelectedActivityId(futureActivities[0].id);
        }
    }
  }, [visibleActivities, currentUser?.role]);

  // --- REPORT STATE ---
  const [showReportModal, setShowReportModal] = useState(false);
  const [viewMode, setViewMode] = useState<'DAILY' | 'UPCOMING'>('DAILY');
  const [reportStartDate, setReportStartDate] = useState((() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`; })());
  const [reportEndDate, setReportEndDate] = useState((() => { const d = new Date(new Date().getFullYear(), new Date().getMonth() + 1, 0); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; })());
  const [reportSelectedGameId, setReportSelectedGameId] = useState<string>('ALL');

  // --- NOTIFICATION STATE ---
  const [notifyModalOpen, setNotifyModalOpen] = useState(false);
  const [notifyQueue, setNotifyQueue] = useState<Student[]>([]);
  const [notifyCurrentIndex, setNotifyCurrentIndex] = useState(0);
  const [notifyIsRunning, setNotifyIsRunning] = useState(false);
  const [notifyCountdown, setNotifyCountdown] = useState(10);
  const [notifyLogs, setNotifyLogs] = useState<string[]>([]);
  const [notifyActivity, setNotifyActivity] = useState<Activity | null>(null);
  const [notifyIsFeeCharging, setNotifyIsFeeCharging] = useState(false); 
  // Destinatário da convocação: telefone do responsável ou do próprio aluno.
  const [notifyRecipient, setNotifyRecipient] = useState<ConvocationRecipient>('GUARDIAN');
  const [recipientPrompt, setRecipientPrompt] = useState<{ activity: Activity; students: Student[]; individual: boolean } | null>(null);
  // Antes da convocação de jogo com taxa: escolher quem é isento (não gera PIX ao confirmar).
  // Chamada (presença/falta) aberta direto pelo card da atividade.
  const [attendanceId, setAttendanceId] = useState<string | null>(null);
  // Desconvocação: atletas escolhidos e o texto do aviso (quando a fila de envio é de desconvocação).
  const [uncallPrompt, setUncallPrompt] = useState<{ activityId: string; studentIds: string[] } | null>(null);
  const [notifyUncallText, setNotifyUncallText] = useState<string | null>(null);
  const [exemptPrompt, setExemptPrompt] = useState<{ activity: Activity; students: Student[]; individual: boolean } | null>(null);
  const notifyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [newActivity, setNewActivity] = useState<Partial<Activity>>({
      title: '', type: 'TRAINING', fee: 0, location: '', date: new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }), startTime: '14:00', endTime: '15:30', groupId: '', participants: [], recurrence: 'none', attendance: [], feePayments: [], presentationTime: '', presentationLocation: '', directToGameTime: '', opponent: '', homeScore: undefined, awayScore: undefined, scorers: []
  });

  const selectedActivity = selectedActivityId ? visibleActivities.find(a => a.id === selectedActivityId) || null : null;
  const myStudents = useMemo(() => {
    if (isGuardian && currentUser?.cpf) {
        const cleanCpf = currentUser.cpf.replace(/\D/g, '');
        return students.filter(s => s.guardian.cpf?.replace(/\D/g, '') === cleanCpf);
    }
    return [];
  }, [currentUser, students, isGuardian]);
  const dailyActivities = visibleActivities.filter(a => a.date === selectedDate).sort((a, b) => new Date(a.date + 'T' + a.startTime).getTime() - new Date(b.date + 'T' + b.startTime).getTime());
  const upcomingActivities = visibleActivities.filter(a => a.date >= todayStr).sort((a, b) => new Date(a.date + 'T' + a.startTime).getTime() - new Date(b.date + 'T' + b.startTime).getTime());
  const allSortedActivities = [...visibleActivities].sort((a, b) => new Date(a.date + 'T' + a.startTime).getTime() - new Date(b.date + 'T' + b.startTime).getTime());
  const filteredStudents = students.filter(s => s.active && (s.name.toLowerCase().includes(studentSearch.toLowerCase()) || s.guardian.name.toLowerCase().includes(studentSearch.toLowerCase()))).sort((a, b) => a.name.localeCompare(b.name));

  const formatDate = (dateString: string) => {
      if (!dateString) return ''; const parts = dateString.split('-');
      return parts.length === 3 ? `${parts[2]}/${parts[1]}/${parts[0]}` : dateString;
  };

  const handleNavigateDate = (days: number) => { const current = new Date(selectedDate + 'T00:00:00'); current.setDate(current.getDate() + days); setSelectedDate(current.toISOString().split('T')[0]); setSelectedActivityId(null); };
  const handleGoToday = () => { setSelectedDate(new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' })); setSelectedActivityId(null); };

  const toggleStudentSelection = (id: string) => {
      const next = new Set(selectedStudentIds); if (next.has(id)) next.delete(id); else next.add(id); setSelectedStudentIds(next);
  };

  const handleOpenAdd = () => {
      setEditingId(null);
      setNewActivity({ title: '', type: 'TRAINING', fee: 0, location: '', date: selectedDate, startTime: '14:00', endTime: '15:30', groupId: '', participants: [], recurrence: 'none', attendance: [], feePayments: [], presentationTime: '', presentationLocation: '', directToGameTime: '', opponent: '', homeScore: undefined, awayScore: undefined, scorers: [] });
      setTargetType('GROUP'); setSelectedStudentIds(new Set()); setStudentSearch(''); setHasFee(false); setRecurrenceUntil(''); setShowAddModal(true);
  }

  const handleOpenEdit = (e: React.MouseEvent, activity: Activity) => {
      e.stopPropagation(); setEditingId(activity.id);
      setNewActivity({ ...activity, type: activity.type || 'TRAINING', scorers: activity.scorers || [] });
      if (activity.participants?.length) { setTargetType('INDIVIDUAL'); setSelectedStudentIds(new Set(activity.participants)); } 
      else { setTargetType('GROUP'); setSelectedStudentIds(new Set()); }
      setHasFee(!!activity.fee && activity.fee > 0); setRecurrenceUntil(''); setShowAddModal(true);
  };

  const handleOpenFinishMatch = (e: React.MouseEvent, activity: Activity) => {
    e.stopPropagation();
    setEditingId(activity.id);
    setNewActivity({ 
      ...activity, 
      homeScore: typeof activity.homeScore === 'number' ? activity.homeScore : 0,
      awayScore: typeof activity.awayScore === 'number' ? activity.awayScore : 0,
      scorers: activity.scorers || [] 
    });
    setShowFinishModal(true);
  };

  const dayDiff = (a: string, b: string) => Math.round((new Date(`${b}T12:00:00`).getTime() - new Date(`${a}T12:00:00`).getTime()) / 86400000);
  // Próximas da mesma série: mesmo tipo, título, horário e turma, em semanas seguintes.
  const seriesSiblings = (a: Activity) => activities.filter(x =>
      x.id !== a.id && x.type === a.type && x.title === a.title && x.startTime === a.startTime &&
      (x.groupId || '') === (a.groupId || '') && x.date > a.date && dayDiff(a.date, x.date) % 7 === 0
  ).sort((x, y) => x.date.localeCompare(y.date));

  const handleDelete = (id: string) => {
      const act = activities.find(a => a.id === id);
      const siblings = act ? seriesSiblings(act) : [];
      const removeIds = async (ids: string[]) => {
          for (const x of ids) await onDeleteActivity?.(x);
          if (selectedActivityId && ids.includes(selectedActivityId)) setSelectedActivityId(null);
      };
      if (act && siblings.length > 0) {
          setSeriesPrompt({ kind: 'delete', title: act.title, count: siblings.length, run: applyAll => removeIds(applyAll ? [id, ...siblings.map(x => x.id)] : [id]) });
          return;
      }
      if (confirm('Excluir atividade?')) removeIds([id]);
  };

  // Resultado por W.O.: placar fixo (3 x 0 a favor / 0 x 3 contra) e sem artilheiros.
  const setWalkover = (wo: 'WIN' | 'LOSS' | undefined) => {
    if (wo === 'WIN') setNewActivity({ ...newActivity, walkover: 'WIN', homeScore: 3, awayScore: 0, scorers: [] });
    else if (wo === 'LOSS') setNewActivity({ ...newActivity, walkover: 'LOSS', homeScore: 0, awayScore: 3, scorers: [] });
    else setNewActivity({ ...newActivity, walkover: undefined, homeScore: newActivity.walkover ? 0 : newActivity.homeScore, awayScore: newActivity.walkover ? 0 : newActivity.awayScore });
  };
  const walkoverPicker = (
    <div className="grid grid-cols-3 gap-2">
      {([[undefined, 'Placar normal'], ['WIN', 'W.O. a favor (3 x 0)'], ['LOSS', 'W.O. contra (0 x 3)']] as const).map(([v, label]) => (
        <button key={label} type="button" onClick={() => setWalkover(v as any)} className={`px-2 py-2 rounded-lg border text-[11px] font-black uppercase leading-tight transition-colors ${(newActivity.walkover || undefined) === v ? 'bg-gray-900 border-gray-900 text-white' : 'bg-white border-gray-200 text-gray-500 hover:bg-gray-50'}`}>{label}</button>
      ))}
    </div>
  );

  // Plano em edição: etapas (tipo + minutos). Plano antigo em texto livre vira a observação do plano.
  const planDataOf = (raw?: string): TrainingPlanData => { const { data, text } = parsePlan(raw); return data || { blocks: [], notes: text }; };

  // Horário do treino: "14:00 às 15:30" (jogos mostram só o início).
  const timeRange = (a: Partial<Activity>) => a.type !== 'GAME' && a.endTime && a.endTime !== a.startTime ? `${a.startTime} às ${a.endTime}` : (a.startTime || '');
  const addMinutes = (hhmm: string, min: number) => {
    const [h, m] = (hhmm || '00:00').split(':').map(Number);
    const t = Math.min(h * 60 + m + min, 23 * 60 + 59);
    return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
  };
  // Ao mudar o início, o término acompanha se ficaria antes do início (mantém a duração de 1h30).
  const changeStartTime = (start: string) => {
    const end = newActivity.endTime && newActivity.endTime > start ? newActivity.endTime : addMinutes(start, 90);
    setNewActivity({ ...newActivity, startTime: start, endTime: end });
  };

  const updateScorer = (index: number, studentId: string) => {
    const newScorers = [...(newActivity.scorers || [])];
    newScorers[index] = studentId;
    setNewActivity({ ...newActivity, scorers: newScorers });
  };

  // Datas ISO: soma dias sem problemas de fuso.
  const addDaysIso = (iso: string, n: number) => {
      const d = new Date(`${iso}T12:00:00`); d.setDate(d.getDate() + n);
      return d.toLocaleDateString('en-CA');
  };
  // Padrão: 31/12 do ano da data do treino (pode ser alterado no campo "Repetir toda semana até").
  const defaultRecurrenceUntil = (date?: string) => (date ? `${date.slice(0, 4)}-12-31` : '');

  // Treino semanal: cria uma cópia por semana (mesmo dia da semana e horário) até a data escolhida,
  // pulando as semanas que já têm esse treino. Cada cópia tem presença e notas próprias.
  const createWeeklyCopies = async (base: Partial<Activity>, until: string, skipDates: Set<string> = new Set()) => {
      if (!base.date || !until) return 0;
      const exists = (date: string) => skipDates.has(date) || activities.some(a => a.date === date && a.title === base.title && a.startTime === base.startTime);
      let created = 0;
      for (let d = addDaysIso(base.date, 7); d <= until; d = addDaysIso(d, 7)) {
          if (exists(d)) continue;
          const { id, rsvps, attendance, feePayments, trainingRatings, trainingItemRatings, finishedAt, evaluations, lineup, sentAt, feeExempt, ...rest } = base as Activity;
          await onAddActivity({ ...rest, date: d, recurrence: 'none', attendance: [], feePayments: [] } as Omit<Activity, 'id'>);
          created++;
      }
      return created;
  };

  const handleSubmit = async (e: React.FormEvent) => {
      e.preventDefault();
      if (newActivity.type !== 'GAME' && (!newActivity.endTime || newActivity.endTime <= (newActivity.startTime || ''))) {
          alert('O horário de término do treino precisa ser depois do início.');
          return;
      }
      if (newActivity.type !== 'GAME') {
          const problem = planProblem(planDataOf(newActivity.trainingPlan), durationOf(newActivity.startTime, newActivity.endTime));
          if (problem) { alert(`Plano do treino: ${problem}`); return; }
      }
      const activityData = { 
          ...newActivity, 
          fee: hasFee ? (newActivity.fee || 0) : 0, 
          groupId: targetType === 'GROUP' ? newActivity.groupId : undefined, 
          participants: targetType === 'INDIVIDUAL' ? Array.from(selectedStudentIds) : (targetType === 'GROUP' && newActivity.groupId ? students.filter(s => s.active && (s.groupIds || []).includes(newActivity.groupId!)).map(s => s.id) : []), 
          scorers: newActivity.type === 'GAME' && !newActivity.walkover ? (newActivity.scorers || []).slice(0, newActivity.homeScore || 0) : [],
          walkover: newActivity.type === 'GAME' ? newActivity.walkover : undefined,
          trainingPlan: newActivity.type !== 'GAME' ? serializePlan(planDataOf(newActivity.trainingPlan)) : newActivity.trainingPlan
      };
      
      if(activityData.title && (activityData.groupId || activityData.participants?.length)) {
          const original = editingId ? activities.find(a => a.id === editingId) : undefined;
          const siblings = original ? seriesSiblings(original) : [];
          if (original && siblings.length > 0) {
              setSeriesPrompt({ kind: 'edit', title: original.title, count: siblings.length, run: applyAll => finishSave(activityData, original, applyAll ? siblings : []) });
              return;
          }
          finishSave(activityData, original, []);
      } else alert("Dados incompletos.");
  };

  // Salva a atividade e, se pedido, aplica as mesmas mudanças às próximas da série
  // (título, horário, local, turma, taxa, plano e observação). A data das próximas acompanha
  // a mudança de dia; presença, notas e resultados de cada uma não mudam.
  const finishSave = async (activityData: Partial<Activity>, original: Activity | undefined, siblings: Activity[]) => {
      const weekly = activityData.type === 'TRAINING' && activityData.recurrence === 'weekly';
      const until = weekly ? (recurrenceUntil || defaultRecurrenceUntil(activityData.date)) : '';
      setShowAddModal(false);
      const usedDates = new Set<string>();
      if (editingId) {
          await onUpdateActivity({ ...activityData, id: editingId } as Activity);
          const shift = original && activityData.date ? dayDiff(original.date, activityData.date) : 0;
          for (const sib of siblings) {
              const date = shift ? addDaysIso(sib.date, shift) : sib.date;
              usedDates.add(date);
              await onUpdateActivity({
                  ...sib, date,
                  title: activityData.title!, startTime: activityData.startTime!, endTime: activityData.endTime!,
                  location: activityData.location, groupId: activityData.groupId, participants: activityData.participants,
                  fee: activityData.fee, description: activityData.description, trainingPlan: activityData.trainingPlan,
                  presentationLocation: activityData.presentationLocation, presentationTime: activityData.presentationTime,
                  directToGameTime: activityData.directToGameTime, askTransport: activityData.askTransport, opponent: activityData.opponent,
              } as Activity);
          }
      } else await onAddActivity(activityData as Omit<Activity, 'id'>);
      let created = 0;
      if (weekly && until) created = await createWeeklyCopies(activityData, until, usedDates);
      const parts = [];
      if (siblings.length) parts.push(`${siblings.length} próxima(s) atividade(s) atualizada(s)`);
      if (created) parts.push(`${created} treino(s) criado(s) nas próximas semanas, até ${formatDate(until)}`);
      if (parts.length) alert(parts.join(' e ') + '.');
  };

  const handleFinishMatchSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingId) return;

    // Clonamos os dados atuais para o payload de atualização
    const activityData = {
      ...newActivity,
      id: editingId,
      scorers: newActivity.walkover ? [] : (newActivity.scorers || []).slice(0, newActivity.homeScore || 0)
    } as Activity;

    // REGRA DE HISTÓRICO: Se o jogo pertencia a um grupo, agora que acabou,
    // capturamos quem eram os atletas e transformamos em lista individual (estática).
    // Isso evita que mudanças futuras no grupo alterem o histórico deste jogo finalizado.
    if (activityData.groupId) {
        const currentGroupMembers = students.filter(s => (s.groupIds || []).includes(activityData.groupId!) && s.active);
        activityData.participants = currentGroupMembers.map(s => s.id);
        activityData.groupId = undefined; // Remove a ligação dinâmica com o grupo
    }

    onUpdateActivity(activityData);
    setShowFinishModal(false);

    // Fluxo de cobrança de taxas pós-jogo
    if (activityData.type === 'GAME' && activityData.fee && activityData.fee > 0) {
        if (confirm("Resultado salvo!\nDeseja realizar a cobrança via WhatsApp das taxas de jogo para os atletas PRESENTES que ainda não pagaram?")) {
            const participants = getAttendeesList(activityData);
            const debtors = participants.filter(s => 
                (activityData.attendance || []).includes(s.id) && 
                !isFeeExempt(activityData, s.id) &&
                !isActivityFeePaid(activityData.id, s.id)
            );
            
            if (debtors.length > 0) {
                setNotifyActivity(activityData);
                setNotifyQueue(debtors);
                setNotifyCurrentIndex(0);
                setNotifyIsFeeCharging(true);
                setNotifyUncallText(null);
                setNotifyIsRunning(true);
                setNotifyModalOpen(true);
                setNotifyLogs([`Iniciando cobrança de taxas para ${debtors.length} atletas PRESENTES com pendência...`]);
                setNotifyCountdown(1);
            } else {
                alert("Nenhuma taxa pendente para os atletas que compareceram ao jogo.");
            }
        }
    } else if (confirm("Resultado salvo!\nDeseja disparar o comunicado do resultado via WhatsApp para os responsáveis?")) {
        const targetStudents = getAttendeesList(activityData);
        if (targetStudents.length > 0) {
            setNotifyActivity(activityData);
            setNotifyQueue(targetStudents);
            setNotifyCurrentIndex(0);
            setNotifyIsFeeCharging(false);
            setNotifyUncallText(null);
            setNotifyIsRunning(true);
            setNotifyModalOpen(true);
            setNotifyLogs([`Iniciando envio de resultados para ${targetStudents.length} atletas...`]);
            setNotifyCountdown(1);
        }
    }
  };

  const handleSaveLineup = (lineup: Lineup) => {
    if (!selectedActivity) return;
    onUpdateActivity({ ...selectedActivity, lineup });
    setShowLineupModal(false);
    alert("Escalação salva com sucesso!");
  };

  const handleManualSearchChange = (val: string) => {
    setStudentSearch(val);
  };

  const getAttendeesList = (activity: Partial<Activity>) => {
      let list: Student[] = [];
      if (activity.groupId) {
          list = students.filter(s => (s.groupIds || []).includes(activity.groupId!) && s.active);
      } else if (activity.participants?.length) {
          list = students.filter(s => activity.participants?.includes(s.id));
      }
      return list.sort((a, b) => a.name.localeCompare(b.name));
  };

  const buildConvocationMessage = (activity: Activity, student: Student, recipient: ConvocationRecipient) => {
    const type = activity.type === 'GAME' ? 'JOGO' : 'TREINO';
    const emoji = activity.type === 'GAME' ? '🏆' : '⚽';
    const rsvpLink = `${window.location.origin}/rsvp/${activity.id}/${student.id}`;
    const { name } = getConvocationContact(student, recipient);

    let msg = `Olá ${name}, aqui é da Garotos do Martinica! ${emoji}\n\n*COMUNICADO: ${type}*\nAtleta: *${student.name}*\n\n📌 *${activity.title}*\n📅 Data: ${formatDate(activity.date)}\n`;
    if (activity.type === 'GAME') msg += `⏰ Horário do Jogo: ${activity.startTime}\n`; else msg += `⏰ Horário: ${activity.startTime} às ${activity.endTime}\n`;
    if (activity.type === 'GAME') {
        if (activity.opponent) msg += `⚔️ Adversário: ${activity.opponent}\n`;
        if (activity.presentationLocation) msg += `📍 Local de Apresentação: ${activity.presentationLocation}\n`;
        if (activity.presentationTime) msg += `🕒 Horário de Apresentação: ${activity.presentationTime}\n`;
        if (activity.directToGameTime) msg += `🕒 Se for direto para o jogo chegar às: ${activity.directToGameTime}\n`;
        if (activity.askTransport) msg += `🚌 Enquete de Transporte: Responda no link se vai direto ou com a Van do Martinica!\n`;
        if (activity.fee && activity.fee > 0) {
            msg += isFeeExempt(activity, student.id) ? `💰 Taxa: *Isento*\n` : `💰 Taxa: R$ ${activity.fee.toFixed(2)}\n`;
        }
    }
    if (activity.location) msg += `📍 ${activity.type === 'GAME' ? 'Local do Jogo' : 'Local'}: ${activity.location}\n`;
    if (activity.description) msg += `\n📝 *Observação:* ${activity.description}\n`;
    if (activity.type === 'GAME') {
        msg += `\n✅ *CONFIRMAÇÃO DE PRESENÇA OBRIGATÓRIA*\nClique no link abaixo para confirmar ou justificar ausência:\n${rsvpLink}`;
    } else {
        msg += `\n✅ *Por favor, confirme a participação do atleta respondendo a este convite.*`;
    }
    msg += `\n\nContamos com a presença!`;
    return msg;
  };

  const handleIndividualNotify = (activity: Activity, student: Student) => {
    // Antes de enviar, pergunta se a convocação vai para o responsável ou para o aluno.
    startConvocation(activity, [student], true);
  };

  const sendIndividualConvocation = async (activity: Activity, student: Student, recipient: ConvocationRecipient) => {
    const { phone } = getConvocationContact(student, recipient);
    if (!phone) {
        alert(recipient === 'STUDENT' ? `O aluno ${student.name} não tem telefone cadastrado.` : `O responsável pelo aluno ${student.name} não tem telefone cadastrado.`);
        return;
    }

    const sent = await sendZApiMessage(phone, buildConvocationMessage(activity, student, recipient));
    
    if (sent) {
        await supabase.from('activities').update({ sent_at: new Date().toISOString() }).eq('id', activity.id);
        alert(`Convite enviado para ${student.name}!`);
    } else {
        alert(`Erro ao enviar convite para ${student.name}.`);
    }
  };

  const handleChooseRecipient = (recipient: ConvocationRecipient) => {
    if (!recipientPrompt) return;
    const { activity, students: targets, individual } = recipientPrompt;
    setRecipientPrompt(null);

    if (individual) {
        sendIndividualConvocation(activity, targets[0], recipient);
        return;
    }

    setNotifyRecipient(recipient);
    setNotifyActivity(activity); setNotifyQueue(targets); setNotifyCurrentIndex(0); setNotifyIsRunning(true); setNotifyModalOpen(true); setNotifyIsFeeCharging(false); setNotifyUncallText(null); setNotifyLogs([`Fila iniciada para ${targets.length} atletas (envio para os ${recipientLabel(recipient)})...`]); setNotifyCountdown(1);
  };

  const getFilteredActivitiesForReport = (type?: 'TRAINING' | 'GAME') => allSortedActivities.filter(a => a.date >= reportStartDate && a.date <= reportEndDate && (type ? a.type === type : true));

  // --- LOGICA DE RELATORIOS ---

  const generateTrainingReport = () => {
      const training = getFilteredActivitiesForReport('TRAINING'); if (!training.length) return alert("Nenhum treino no período.");
      const doc = new jsPDF(); 
      doc.text('Relatório de Frequência - TREINOS', 14, 20);
      doc.setFontSize(10);
      doc.text(`Período: ${formatDate(reportStartDate)} a ${formatDate(reportEndDate)}`, 14, 28);

      const sortedStudents = [...students].filter(s => s.active).sort((a, b) => a.name.localeCompare(b.name));

      const rows = sortedStudents.map(s => {
          const rel = training.filter(a => (a.groupId && (s.groupIds || []).includes(a.groupId)) || a.participants?.includes(s.id));
          if (!rel.length) return null;
          const pres = rel.filter(a => a.attendance.includes(s.id)).length;
          return [s.name, rel.length, pres, `${Math.round((pres/rel.length)*100)}%`];
      }).filter(Boolean);

      autoTable(doc, { startY: 35, head: [['Atleta', 'Treinos', 'Presenças', '%']], body: rows as any[], headStyles: { fillColor: [249, 115, 22] } });
      doc.save(`Frequencia_Treinos_${reportStartDate}.pdf`);
  };

  const generateGameAttendanceAndPaymentReport = () => {
    const games = reportSelectedGameId === 'ALL' 
      ? getFilteredActivitiesForReport('GAME')
      : activities.filter(a => a.id === reportSelectedGameId);

    if (!games.length) return alert("Nenhum jogo encontrado para os critérios selecionados.");
    
    const doc = new jsPDF();
    doc.setFontSize(16);
    doc.setFont("helvetica", "bold");
    doc.text('Relatório de Presença e Taxas - JOGOS', 14, 20);
    
    doc.setFontSize(10);
    doc.setFont("helvetica", "normal");
    const subtitle = reportSelectedGameId === 'ALL' 
      ? `Período: ${formatFriendlyDate(reportStartDate)} a ${formatFriendlyDate(reportEndDate)}`
      : `Jogo: ${games[0].title} (${formatFriendlyDate(games[0].date)})`;
    doc.text(subtitle, 14, 28);

    const tableData: any[] = [];
    let totalCollected = 0;
    let totalPending = 0;
    let totalPresent = 0;
    let totalAbsent = 0;

    games.forEach(game => {
      const attendees = getAttendeesList(game);
      attendees.forEach(student => {
        const isPresent = game.attendance.includes(student.id);
        const isPaid = isActivityFeePaid(game.id, student.id);
        const fee = game.fee || 0;
        const g = groups.find(g => g.id === game.groupId);
        const groupName = g ? `${g.name} (${g.type === 'GAME' ? 'Jogo' : 'Treino'})` : 'Lista Avulsa';

        if (isPresent) totalPresent++; else totalAbsent++;
        if (fee > 0 && !isFeeExempt(game, student.id)) {
            if (isPaid) totalCollected += fee; else totalPending += fee;
        }

        tableData.push([
          formatFriendlyDate(game.date),
          game.title,
          student.name,
          groupName,
          isPresent ? 'PRESENTE' : 'AUSENTE',
          fee > 0 ? (isFeeExempt(game, student.id) ? 'ISENTO' : isPaid ? `PAGO (R$ ${fee.toFixed(2)})` : `PENDENTE (R$ ${fee.toFixed(2)})`) : '-'
        ]);
      });
    });

    autoTable(doc, {
        startY: 35,
        head: [['Resumo do Relatório', 'Valor/Qtd']],
        body: [
            ['Jogos Selecionados', games.length.toString()],
            ['Total Presenças / Faltas', `${totalPresent} / ${totalAbsent}`],
            ['Total Arrecadado (Taxas)', `R$ ${totalCollected.toFixed(2)}`],
            ['Total Pendente (Taxas)', `R$ ${totalPending.toFixed(2)}`],
        ],
        theme: 'striped',
        headStyles: { fillColor: [79, 70, 229] },
        styles: { fontSize: 9 },
    });

    const finalY = (doc as any).lastAutoTable.finalY;

    autoTable(doc, { 
      startY: finalY + 10, 
      head: [['Data', 'Jogo', 'Atleta', 'Grupo', 'Presença', 'Status Taxa']], 
      body: tableData,
      headStyles: { fillColor: [249, 115, 22] },
      styles: { fontSize: 7, cellPadding: 2, valign: 'middle' },
      columnStyles: {
        0: { cellWidth: 20 },
        1: { cellWidth: 35 },
        2: { cellWidth: 40 },
        3: { cellWidth: 25 },
        4: { cellWidth: 25, halign: 'center', fontStyle: 'bold' },
        5: { cellWidth: 45, halign: 'center', fontStyle: 'bold' }
      },
      didParseCell: (data) => {
        if (data.section === 'body' && data.column.index === 4) {
          const text = data.cell.text[0];
          if (text === 'AUSENTE') {
            data.cell.styles.textColor = [220, 38, 38];
            data.cell.text = ['[X] AUSENTE'];
          } else {
            data.cell.styles.textColor = [22, 163, 74];
            data.cell.text = ['[V] PRESENTE'];
          }
        }
        if (data.section === 'body' && data.column.index === 5) {
          const text = data.cell.text[0];
          if (text.includes('PENDENTE')) {
            data.cell.styles.textColor = [217, 119, 6];
          } else if (text.includes('PAGO')) {
            data.cell.styles.textColor = [79, 70, 229];
          }
        }
      }
    });

    doc.save(`Relatorio_Frequencia_Taxas_Jogos_${new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' })}.pdf`);
  };

  const formatFriendlyDate = (dateString: string) => {
    if (!dateString) return '';
    const parts = dateString.split('-');
    return parts.length === 3 ? `${parts[2]}/${parts[1]}/${parts[0]}` : dateString;
  };

  const generateGameGeneralReport = () => {
    const games = getFilteredActivitiesForReport('GAME'); if (!games.length) return alert("Nenhum jogo no período.");
    const doc = new jsPDF();
    doc.text('Relatório Geral de JOGOS', 14, 20);
    doc.setFontSize(10);
    doc.text(`Período: ${formatDate(reportStartDate)} a ${formatDate(reportEndDate)}`, 14, 28);

    let wins = 0, draws = 0, losses = 0, goalsFor = 0, goalsAgainst = 0;
    const tableData = games.map(a => {
        const h = a.homeScore || 0; const v = a.awayScore || 0;
        goalsFor += h; goalsAgainst += v;
        if (h > v) wins++; else if (h < v) losses++; else draws++;
        return [formatDate(a.date), a.title, a.opponent || '-', `${h} x ${v}${a.walkover ? ' (W.O.)' : ''}`];
    });

    autoTable(doc, { startY: 35, head: [['Data', 'Atividade', 'Adversário', 'Placar']], body: tableData, headStyles: { fillColor: [249, 115, 22] } });
    
    const finalY = (doc as any).lastAutoTable.finalY + 10;
    doc.setFont("helvetica", "bold");
    doc.text('RESUMO DO PERÍODO:', 14, finalY);
    doc.setFont("helvetica", "normal");
    doc.text(`Total de Jogos: ${games.length} | Vitórias: ${wins} | Empates: ${draws} | Derrotas: ${losses}`, 14, finalY + 7);
    doc.text(`Gols Marcados: ${goalsFor} | Gols Sofridos: ${goalsAgainst} | Saldo: ${goalsFor - goalsAgainst}`, 14, finalY + 14);

    doc.save(`Relatorio_Geral_Jogos_${reportStartDate}.pdf`);
  };

  const generateStudentStatsReport = () => {
    const games = getFilteredActivitiesForReport('GAME'); if (!games.length) return alert("Nenhum jogo no período.");
    const doc = new jsPDF();
    doc.text('Estatísticas dos Atletas (Alfabética)', 14, 20);
    doc.setFontSize(10);
    doc.text(`Período: ${formatDate(reportStartDate)} a ${formatDate(reportEndDate)}`, 14, 28);

    const sortedStudents = [...students].filter(s => s.active).sort((a, b) => a.name.localeCompare(b.name));

    const stats = sortedStudents.map(s => {
        const goals = games.reduce((acc, g) => acc + (g.scorers?.filter(id => id === s.id).length || 0), 0);
        const matches = games.filter(g => g.attendance.includes(s.id)).length;
        if (goals === 0 && matches === 0) return null;
        return [s.name, matches, goals];
    }).filter(Boolean);

    autoTable(doc, { startY: 35, head: [['Atleta', 'Jogos Disputados', 'Gols Marcados']], body: stats as any[], headStyles: { fillColor: [249, 115, 22] } });
    doc.save(`Estatisticas_Alfabeticas_${reportStartDate}.pdf`);
  };

  const generateAttendanceExcelReport = () => {
    const activities = getFilteredActivitiesForReport();
    if (!activities.length) return alert("Nenhuma atividade no período.");

    const data: any[] = [];

    activities.forEach(act => {
        const attendees = getAttendeesList(act);
        attendees.forEach(student => {
            const isPresent = act.attendance.includes(student.id);
            const goals = act.scorers?.filter(s => s === student.id).length || 0;
            const feeStatus = act.fee ? (isFeeExempt(act, student.id) ? 'Isento' : isActivityFeePaid(act.id, student.id) ? 'Pago' : 'Pendente') : '-';
            
            data.push({
                "Data": formatDate(act.date),
                "Hora": act.type !== 'GAME' && act.endTime ? `${act.startTime} às ${act.endTime}` : act.startTime,
                "Tipo": act.type === 'GAME' ? 'Jogo' : 'Treino',
                "Atividade": act.title,
                "Atleta": student.name,
                "Status": isPresent ? 'Presença' : 'Falta',
                "Gols": goals > 0 ? goals : '-',
                "Taxa": act.fee ? `R$ ${act.fee.toFixed(2)}` : '-',
                "Pagamento Taxa": feeStatus
            });
        });
    });

    const worksheet = XLSX.utils.json_to_sheet(data);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, "Relatório Geral");
    
    const fileName = `Relatorio_Geral_Agenda_${reportStartDate}_${reportEndDate}.xlsx`;
    XLSX.writeFile(workbook, fileName);
  };

  const calculateCategory = (birthDate: string) => {
    if (!birthDate) return 'N/A';
    const birthYear = parseInt(birthDate.split('-')[0]);
    const currentYear = new Date().getFullYear();
    const age = currentYear - birthYear;
    return `Sub-${age}`;
  };

  const generateTrainingGameStatsExcel = () => {
    const activities = getFilteredActivitiesForReport();
    if (!activities.length) return alert("Nenhuma atividade no período.");

    const data: any[] = [];
    const activeStudents = students.filter(s => s.active).sort((a, b) => a.name.localeCompare(b.name));

    activeStudents.forEach(student => {
        const g = student.groupIds && student.groupIds.length > 0 ? groups.find(g => g.id === student.groupIds[0]) : null;
        const groupName = g ? `${g.name} (${g.type === 'GAME' ? 'Jogo' : 'Treino'})` : 'Sem Grupo';
        
        const category = calculateCategory(student.birthDate);

        let trainingPresence = 0;
        let trainingAbsence = 0;
        let gamesPlayed = 0;

        activities.forEach(act => {
            // Verifica se o aluno deveria participar desta atividade
            const isParticipant = (act.groupId && (student.groupIds || []).includes(act.groupId)) || 
                                  (act.participants && act.participants.includes(student.id));
            
            if (isParticipant) {
                const isPresent = act.attendance.includes(student.id);

                if (act.type === 'TRAINING') {
                    if (isPresent) {
                        trainingPresence++;
                    } else {
                        trainingAbsence++;
                    }
                } else if (act.type === 'GAME') {
                    if (isPresent) {
                        gamesPlayed++;
                    }
                }
            }
        });

        // Só adiciona na lista se tiver alguma atividade registrada no período (opcional, mas evita linhas zeradas desnecessárias)
        // Se o usuário quiser ver TODOS, remova a condição abaixo.
        // Vou manter todos para garantir que ele veja quem não foi em nada.
        data.push({
            "Nome": student.name,
            "Categoria": category,
            "Grupo": groupName,
            "Presença em Treinos": trainingPresence,
            "Faltas em Treinos": trainingAbsence,
            "Jogos Disputados": gamesPlayed
        });
    });

    const worksheet = XLSX.utils.json_to_sheet(data);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, "Estatísticas");
    
    const fileName = `Estatisticas_Treino_Jogo_${reportStartDate}_${reportEndDate}.xlsx`;
    XLSX.writeFile(workbook, fileName);
  };

  const handleOpenNotify = (e: React.MouseEvent, activity: Activity) => {
      e.stopPropagation();
      // Garante que estamos usando a versão mais atualizada da atividade (com descrição recém-salva)
      const currentActivity = activities.find(a => a.id === activity.id) || activity;
      
      const allAttendees = getAttendeesList(currentActivity); 
      if (!allAttendees.length) return alert("Sem alunos vinculados.");

      // Filtrar quem já respondeu (CONFIRMED ou DECLINED)
      const targetStudents = allAttendees.filter(student => {
          const rsvp = currentActivity.rsvps?.find(r => r.studentId === student.id);
          return !rsvp || (rsvp.status !== 'CONFIRMED' && rsvp.status !== 'DECLINED');
      });

      if (targetStudents.length === 0) {
          return alert("Todos os alunos convocados já responderam.");
      }

      const ignoredCount = allAttendees.length - targetStudents.length;
      const confirmMsg = ignoredCount > 0 
          ? `Convocar ${targetStudents.length} atletas via WhatsApp?\n(${ignoredCount} atletas já responderam e não receberão mensagem novamente)\n(Será aplicado um intervalo de 10 segundos entre cada envio por segurança)`
          : `Convocar ${targetStudents.length} atletas via WhatsApp?\n(Será aplicado um intervalo de 10 segundos entre cada envio por segurança)`;

      if (confirm(confirmMsg)) {
          // Antes de enviar, pergunta se a convocação vai para os responsáveis ou para os alunos.
          startConvocation(currentActivity, targetStudents, false);
      }
  };

  useEffect(() => {
      if (!notifyModalOpen || !notifyIsRunning || !notifyActivity) return;
      if (notifyCurrentIndex >= notifyQueue.length) { setNotifyIsRunning(false); setNotifyLogs(prev => ["✅ Todos os comunicados enviados!", ...prev]); return; }
      
      if (notifyCountdown > 0) {
          notifyTimerRef.current = setTimeout(() => setNotifyCountdown(prev => prev - 1), 1000);
      } else {
          processNotifyItem(notifyQueue[notifyCurrentIndex]);
      }
      return () => { if (notifyTimerRef.current) clearTimeout(notifyTimerRef.current); };
  }, [notifyModalOpen, notifyIsRunning, notifyCountdown, notifyCurrentIndex, notifyActivity, notifyQueue]);

  const processNotifyItem = async (student: Student) => {
      if (!notifyActivity) return;
      const isResults = notifyLogs.some(l => l.includes('resultados'));
      const isConvocation = !notifyIsFeeCharging && !isResults;
      // Convocação usa o destinatário escolhido; cobrança e resultado continuam indo para o responsável.
      const phone = isConvocation
          ? getConvocationContact(student, notifyRecipient).phone
          : student.guardian.phone.replace(/\D/g, '');
      const extRef = `game_fee_${notifyActivity.id}_${student.id}`;

      if (phone) {
          let msg = '';
          
          if (notifyUncallText) {
              msg = fillUncallText(notifyUncallText, notifyActivity, student, formatDate(notifyActivity.date));
          } else if (notifyIsFeeCharging) {
              msg = `⚽ *COBRANÇA DE TAXA - Garotos do Martinica*\n\nOlá *${student.guardian.name}*! Notamos que a taxa referente ao jogo *${notifyActivity.title}* do atleta *${student.name}* (presente na partida) ainda não foi regularizada.\n\n💰 Valor: *R$ ${notifyActivity.fee?.toFixed(2)}*\n\n*Pagamento via PIX (Celular):* 11987019721\nNome: CLUBE DESPORTIVO MUNICIPAL JARDIM MARTINICA\n\nPor favor, realize o pagamento para mantermos o histórico financeiro em dia. Caso já tenha pago, favor desconsiderar.`;
          } else if (isResults) {
              msg = `⚽ *RESULTADO DE JOGO - Garotos do Martinica*\n\nOlá ${student.guardian.name}, o jogo de hoje terminou! 🏆\nAtleta: *${student.name}*\n\n📌 *${notifyActivity.title}*\n⚔️ Adversário: *${notifyActivity.opponent || 'Não informado'}*\n\n📊 *PLACAR FINAL:* \n*GAROTOS ${notifyActivity.homeScore} X ${notifyActivity.awayScore} ${notifyActivity.opponent || 'ADVERSÁRIO'}*\n`;
              if (notifyActivity.walkover) {
                  msg += `\n📝 *Resultado por W.O.* (${notifyActivity.walkover === 'WIN' ? 'vitória' : 'derrota'})`;
              } else if ((notifyActivity.homeScore || 0) > 0 && notifyActivity.scorers && notifyActivity.scorers.length > 0) {
                  msg += `\n⚽ *NOSSOS GOLS:*`;
                  const goalCounts = notifyActivity.scorers.reduce((acc, sid) => { acc[sid] = (acc[sid] || 0) + 1; return acc; }, {} as Record<string, number>);
                  Object.entries(goalCounts).forEach(([sid, count]) => {
                      const sName = sid === OWN_GOAL_ID ? 'Gol contra do adversário' : (students.find(s => s.id === sid)?.name || 'Atleta');
                      msg += `\n• ${sName} (${count}x)`;
                  });
              }
              msg += `\n\nParabéns a todos os atletas pelo empenho! ⚽🔥`;
          } else {
              msg = buildConvocationMessage(notifyActivity, student, notifyRecipient);
          }
          
      const sent = await sendZApiMessage(phone, msg);
      if (sent && !notifyUncallText) {
          // Update sent_at in database
          await supabase.from('activities').update({ sent_at: new Date().toISOString() }).eq('id', notifyActivity.id);
      }
      setNotifyLogs(prev => [`${sent ? '✅' : '❌'} ${student.name}`, ...prev]);
      } else {
          const who = isConvocation && notifyRecipient === 'STUDENT' ? 'do aluno' : 'do responsável';
          setNotifyLogs(prev => [`⚠️ Sem telefone ${who} para ${student.name}`, ...prev]);
      }
      
      setNotifyCurrentIndex(prev => prev + 1); 
      setNotifyCountdown(10);
  };

  const gamesForSelect = visibleActivities.filter(a => 
    a.type === 'GAME' && 
    a.date >= reportStartDate && 
    a.date <= reportEndDate
  ).sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
        <h2 className="text-2xl font-bold text-gray-800">Agenda de Atividades</h2>
        {!isGuardian && (
            <div className="flex gap-2 w-full md:w-auto">
                <button onClick={handleManualRefresh} className={`flex-1 md:flex-none justify-center flex items-center gap-2 bg-white text-gray-700 border px-4 py-2 rounded-lg text-sm hover:bg-gray-50 transition-colors ${isRefreshing ? 'opacity-50 cursor-wait' : ''}`} disabled={isRefreshing} title="Atualizar Dados"><Repeat className={`w-4 h-4 ${isRefreshing ? 'animate-spin' : ''}`} />{isRefreshing ? 'Atualizando...' : 'Atualizar'}</button>
                <button onClick={() => setShowReportModal(true)} className="flex-1 md:flex-none justify-center flex items-center gap-2 bg-white text-gray-700 border px-4 py-2 rounded-lg text-sm hover:bg-gray-50 transition-colors"><FileText className="w-4 h-4" />Relatórios</button>
                <button onClick={handleOpenAdd} className="flex-1 md:flex-none justify-center flex items-center gap-2 bg-primary-600 text-white px-4 py-2 rounded-lg text-sm shadow-sm hover:bg-primary-700 transition-colors"><CalendarIcon className="w-4 h-4" />Agendar</button>
            </div>
        )}
      </div>

      <div className="bg-white p-3 rounded-xl shadow-sm border border-gray-100 flex flex-col sm:flex-row items-center justify-between gap-4">
          <div className="flex items-center gap-2 w-full sm:w-auto">
              <button onClick={() => setViewMode(viewMode === 'DAILY' ? 'UPCOMING' : 'DAILY')} className={`px-4 py-2 rounded-lg text-sm font-bold transition-colors ${viewMode === 'UPCOMING' ? 'bg-primary-100 text-primary-700' : 'bg-gray-50 text-gray-600 hover:bg-gray-100'}`}>
                {viewMode === 'UPCOMING' ? 'Próximos Jogos/Treinos' : 'Ver Próximos'}
              </button>
              {viewMode === 'DAILY' && (
                  <>
                      <button onClick={() => handleNavigateDate(-1)} className="p-2 hover:bg-gray-100 rounded-lg text-gray-600 transition-colors"><ChevronLeft /></button>
                      <div className="relative group flex-1 sm:flex-none flex items-center justify-center gap-2 bg-gray-50 px-4 py-2 rounded-lg border cursor-pointer overflow-hidden transition-colors hover:bg-gray-100">
                          <CalendarIcon className="w-4 h-4 text-primary-600 pointer-events-none" />
                          <span className="text-gray-800 font-bold text-sm pointer-events-none">{formatDate(selectedDate)}</span>
                          <ChevronDown className="w-3 h-3 text-gray-400 pointer-events-none" />
                          <input type="date" className="absolute inset-0 opacity-0 cursor-pointer w-full h-full z-10" value={selectedDate} title="Mudar Data" onChange={(e) => { if (e.target.value) { setSelectedDate(e.target.value); setSelectedActivityId(null); } }} />
                      </div>
                      <button onClick={() => handleNavigateDate(1)} className="p-2 hover:bg-gray-100 rounded-lg text-gray-600 transition-colors"><ChevronRight /></button>
                  </>
              )}
          </div>
          {viewMode === 'DAILY' && <button onClick={handleGoToday} className="text-sm text-primary-600 font-medium hover:bg-primary-50 px-3 py-1.5 rounded-lg">Hoje</button>}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 space-y-4">
            {(viewMode === 'DAILY' ? dailyActivities : upcomingActivities).length > 0 ? (viewMode === 'DAILY' ? dailyActivities : upcomingActivities).map(a => {
                    const g = groups.find(x => x.id === a.groupId); 
                    const attendeesCount = getAttendeesList(a).length;
                    const presenceCount = a.attendance.length;
                    const confirmedCount = (a.rsvps || []).filter(r => r.status === 'CONFIRMED').length;
                    const declinedCount = (a.rsvps || []).filter(r => r.status === 'DECLINED').length;
                    const noResponseCount = attendeesCount - confirmedCount - declinedCount;
                    const isTraining = a.type !== 'GAME';
                    const isFinished = (a.type === 'GAME' && typeof a.homeScore === 'number' && typeof a.awayScore === 'number') || (isTraining && !!a.finishedAt);
                    const tScore = trainingScore(a.trainingRatings);

                    return (
                      <div key={a.id} className={`bg-white p-5 rounded-xl border transition-all cursor-pointer ${selectedActivityId === a.id ? 'border-primary-500 ring-1 ring-primary-500 shadow-md' : 'border-gray-100 hover:border-primary-200'}`} onClick={() => setSelectedActivityId(a.id)}>
                        <div className="flex flex-col sm:flex-row justify-between items-start gap-4">
                            <div className="flex-1">
                                <h4 className="font-bold flex items-center gap-2 text-lg">
                                  {a.type === 'GAME' ? <Trophy className="text-yellow-500 w-5 h-5" /> : <CalendarIcon className="text-primary-500 w-5 h-5" />}
                                  {a.title}
                                  {a.fee ? <span className="bg-orange-100 text-orange-700 text-[10px] px-1.5 py-0.5 rounded-full font-bold ml-2 uppercase">Taxa: R$ {a.fee}</span> : null}
                                  {isFinished && <span className="bg-green-100 text-green-700 text-[10px] px-1.5 py-0.5 rounded-full font-black ml-2 uppercase border border-green-200">Finalizado</span>}
                                </h4>
                                {a.type === 'GAME' && isFinished && (<div className="mt-3 p-3 bg-yellow-50 rounded-lg border border-yellow-100">
                                    <div className="font-bold text-sm mb-2 text-gray-600 uppercase tracking-tight">{a.opponent || 'Adversário não informado'}{a.walkover && <span className="ml-2 bg-gray-800 text-white text-[10px] px-1.5 py-0.5 rounded font-black normal-case">{a.walkover === 'WIN' ? 'Vitória por W.O.' : 'Derrota por W.O.'}</span>}</div>
                                    <div className="flex items-center gap-4"><div className="text-center"><span className="text-[10px] text-gray-400 block font-bold">GAROTOS</span><span className="text-2xl font-black text-primary-600">{a.homeScore}</span></div><span className="text-gray-300 font-bold text-lg">X</span><div className="text-center"><span className="text-[10px] text-gray-400 block font-bold">VISITANTE</span><span className="text-2xl font-black text-gray-700">{a.awayScore}</span></div></div>
                                    {tScore && (<div className="mt-2 pt-2 border-t border-yellow-200 flex flex-wrap items-center gap-2"><span className="text-[10px] font-black text-yellow-800 uppercase">Nota geral da partida</span><span className="text-lg font-black text-gray-900">{tScore.avg.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}</span><Stars value={Math.round(tScore.avg)} size="w-4 h-4" /><span className="text-xs text-gray-500">{tScore.count} jogador(es) avaliado(s)</span></div>)}
                                </div>)}
                                {isTraining && (a.trainingPlan || a.finishedAt) && (
                                  <div className="mt-3 p-3 bg-blue-50 rounded-lg border border-blue-100 text-sm">
                                    {a.finishedAt && (
                                      <div className={`flex flex-wrap items-center gap-2 ${a.trainingPlan ? 'mb-2' : ''}`}>
                                        <span className="text-[10px] font-black text-blue-700 uppercase">Nota geral do treino</span>
                                        <span className="text-xl font-black text-gray-900">{tScore ? tScore.avg.toLocaleString('pt-BR', { maximumFractionDigits: 1 }) : '—'}</span>
                                        {tScore && <Stars value={Math.round(tScore.avg)} size="w-4 h-4" />}
                                        <span className="text-xs text-gray-500">{tScore ? `${tScore.count} aluno(s) avaliado(s)` : 'sem notas'}</span>
                                      </div>
                                    )}
                                    {a.trainingPlan && (
                                      <div className="text-blue-900"><p className="font-bold text-[10px] uppercase text-blue-700 mb-0.5">Plano do treino</p><TrainingPlanView raw={a.trainingPlan} start={a.startTime} end={a.endTime} compact /></div>
                                    )}
                                  </div>
                                )}
                                <div className="flex flex-wrap gap-3 mt-3 text-sm text-gray-500">
                                    {viewMode === 'UPCOMING' && <span className="flex items-center gap-1 font-medium text-primary-600"><CalendarIcon className="w-4 h-4" />{formatDate(a.date)}</span>}
                                    <span className="flex items-center gap-1"><Clock className="w-4 h-4" />{timeRange(a)}</span>
                                    <span className={`flex items-center gap-1 px-2 py-0.5 rounded text-xs font-medium ${g ? (g.type === 'GAME' ? 'bg-green-100 text-green-700' : 'bg-blue-100 text-blue-700') : 'bg-gray-100 text-gray-600'}`}>
                                        <Users className="w-3 h-3" />
                                        {g ? `${g.name} (${g.type === 'GAME' ? 'Jogo' : 'Treino'})` : 'Individual'}
                                    </span>
                                    {isGuardian && myStudents.map(student => {
                                        const rsvp = a.rsvps?.find(r => r.studentId === student.id);
                                        if (!rsvp) return <span key={student.id} className="text-gray-400 text-xs italic">Aguardando resposta de {student.name.split(' ')[0]}...</span>;
                                        return (
                                            <span key={student.id} className={`flex items-center gap-1 px-2 py-1 rounded text-xs font-black uppercase ${rsvp.status === 'CONFIRMED' ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700'}`}>
                                                {rsvp.status === 'CONFIRMED' ? <CheckCircle className="w-3 h-3"/> : <XCircle className="w-3 h-3"/>}
                                                {student.name.split(' ')[0]}: {rsvp.status === 'CONFIRMED' ? 'Confirmado' : 'Recusado'}
                                            </span>
                                        );
                                    })}
                                    {!isGuardian && (
                                        <span className={`flex flex-wrap items-center gap-2 px-2 py-1 rounded text-[10px] font-black uppercase tracking-tight border ${presenceCount === attendeesCount ? 'bg-green-100 text-green-700 border-green-200' : 'bg-blue-50 text-blue-700 border-blue-100'}`}>
                                            <CheckCircle className="w-3 h-3" /> Conf: {confirmedCount} / Rec: {declinedCount} / Sem Resp: {noResponseCount}
                                        </span>
                                    )}
                                    {a.location && <span className="flex items-center gap-1 truncate max-w-[150px]"><MapPin className="w-3 h-3" />{a.location}</span>}
                                </div>
                            </div>
                            {!isGuardian && (
                                <div className="flex gap-2">
                                    {a.type === 'GAME' && (
                                      <button onClick={(e) => { e.stopPropagation(); setSelectedActivityId(a.id); setShowLineupModal(true); }} className="p-1.5 text-emerald-600 hover:bg-emerald-50 rounded-lg transition-colors" title="Escalação Tática">
                                        <Layout className="w-4 h-4" />
                                      </button>
                                    )}
                                    {isTraining && (
                                      <button onClick={(e) => { e.stopPropagation(); setPlanEdit({ id: a.id, data: planDataOf(a.trainingPlan) }); }} className="p-1.5 text-blue-600 hover:bg-blue-50 rounded-lg transition-colors" title={a.trainingPlan ? 'Editar o que será realizado no treino' : 'Adicionar o que será realizado no treino'}>
                                        <ClipboardList className={`w-4 h-4 ${a.trainingPlan ? 'fill-blue-100' : ''}`} />
                                      </button>
                                    )}
                                    {isTraining && (
                                      <button onClick={(e) => { e.stopPropagation(); setTrainingFinishId(a.id); }} className="p-1.5 text-orange-600 hover:bg-orange-50 rounded-lg transition-colors" title={a.finishedAt ? 'Notas do treino' : 'Encerrar treino (dar notas)'}>
                                        <Flag className="w-4 h-4" />
                                      </button>
                                    )}
                                    {a.type === 'GAME' && (
                                      <button onClick={(e) => { e.stopPropagation(); setGameRatingId(a.id); }} className="p-1.5 text-yellow-500 hover:bg-yellow-50 rounded-lg transition-colors" title="Notas dos jogadores (1 a 5 estrelas)">
                                        <Star className={`w-4 h-4 ${a.trainingRatings && Object.keys(a.trainingRatings).length ? 'fill-yellow-400' : ''}`} />
                                      </button>
                                    )}
                                    {a.type === 'GAME' && (
                                      <button onClick={(e) => handleOpenFinishMatch(e, a)} className="p-1.5 text-orange-600 hover:bg-orange-50 rounded-lg transition-colors" title="Encerrar Partida (Lançar Placar)">
                                        <Flag className="w-4 h-4" />
                                      </button>
                                    )}

                                    <button onClick={(e) => handleOpenNotify(e, a)} className="p-1.5 text-blue-600 hover:bg-blue-50 rounded-lg transition-colors" title="Convocar via WhatsApp">
                                        <Megaphone className="w-4 h-4" />
                                    </button>
                                    <button onClick={(e) => handleOpenEdit(e, a)} className="p-1.5 text-primary-600 hover:bg-gray-50 rounded-lg transition-colors" title="Editar">
                                        <Edit className="w-4 h-4" />
                                    </button>
                                    <button onClick={(e) => handleDelete(a.id)} className="p-1.5 text-red-600 hover:bg-gray-50 rounded-lg transition-colors" title="Excluir">
                                        <Trash2 className="w-4 h-4" />
                                    </button>
                                </div>
                            )}
                        </div>
                        {!isGuardian && (
                          <button
                            onClick={(e) => { e.stopPropagation(); setSelectedActivityId(a.id); setAttendanceId(a.id); }}
                            className="mt-4 w-full flex items-center justify-center gap-2 py-2.5 rounded-xl bg-green-600 text-white text-sm font-black hover:bg-green-700 transition-colors"
                          >
                            <CheckSquare className="w-4 h-4" /> Presença <span className="font-bold opacity-90">({presenceCount}/{attendeesCount})</span>
                          </button>
                        )}
                      </div>);
                }) : (<div className="bg-white p-12 rounded-xl border border-dashed text-center flex flex-col items-center justify-center h-64 text-gray-400"><CalendarIcon className="w-12 h-12 mb-2 opacity-20" /><p>Nenhuma atividade para este dia.</p></div>)}
        </div>
        <div className="lg:col-span-1">
            {selectedActivity ? (
                <div className="bg-white rounded-xl border border-gray-100 flex flex-col shadow-sm">
                    <div className="p-4 border-b bg-gray-50 rounded-t-xl font-bold flex justify-between items-center text-sm">
                      <span className="truncate mr-2">Lista: {selectedActivity.title}</span>
                      {selectedActivity.fee ? <span className="text-[10px] text-orange-600 font-black bg-orange-100 px-2 py-1 rounded whitespace-nowrap uppercase">R$ {selectedActivity.fee.toFixed(2)}</span> : null}
                    </div>
                    {selectedActivity.type !== 'GAME' && selectedActivity.trainingPlan && (
                        <div className="px-4 py-3 bg-blue-50 text-xs text-blue-900 border-b border-blue-100">
                            <p className="font-bold text-blue-700 uppercase tracking-wide mb-1">O que será realizado:</p>
                            <TrainingPlanView raw={selectedActivity.trainingPlan} start={selectedActivity.startTime} end={selectedActivity.endTime} />
                        </div>
                    )}
                    {selectedActivity.description && (
                        <div className="px-4 py-3 bg-yellow-50 text-xs text-yellow-800 border-b border-yellow-100 italic">
                            <span className="font-bold not-italic text-yellow-900 uppercase tracking-wide mr-1">Observação:</span>
                            {selectedActivity.description}
                        </div>
                    )}
                    <div className="p-2 max-h-[500px] overflow-y-auto">
                        {getAttendeesList(selectedActivity).map(s => {
                            const pres = selectedActivity.attendance.includes(s.id); 
                            const goals = selectedActivity.scorers?.filter(x => x === s.id).length || 0;
                            const isFeePaid = isActivityFeePaid(selectedActivity.id, s.id);
                            
                            // Cálculo de inadimplência crítica (3 ou mais mensalidades)
                            const overdueCount = transactions.filter(t => 
                                t.studentId === s.id && 
                                t.type === TransactionType.INCOME && 
                                t.status === PaymentStatus.PENDING && 
                                t.date < todayStr
                            ).length;
                            const isCriticalDefaulter = overdueCount >= 3;

                            // RSVP Status
                            const rsvp = selectedActivity.rsvps?.find(r => r.studentId === s.id);
                            const rsvpStatus = rsvp?.status || 'PENDING';

                            return (
                                <div key={s.id} className={`flex items-center justify-between p-3 border-b last:border-0 transition-colors rounded-lg ${isCriticalDefaulter ? 'bg-red-50 hover:bg-red-100 border-red-200 shadow-inner' : 'hover:bg-gray-50'}`}>
                                    <div className="flex-1 flex items-center gap-2 min-w-0">
                                        <div className="relative">
                                            <div className="flex items-center gap-2">
                                                {selectedActivity.type === 'GAME' && (
                                                    <div title={rsvpStatus === 'CONFIRMED' ? 'Presença Confirmada' : rsvpStatus === 'DECLINED' ? 'Ausência Informada' : 'Aguardando Confirmação'}>
                                                        {rsvpStatus === 'CONFIRMED' ? <CheckCircle className="w-4 h-4 text-green-500" /> : 
                                                         rsvpStatus === 'DECLINED' ? <XCircle className="w-4 h-4 text-red-500" /> : 
                                                         <Clock className="w-4 h-4 text-gray-300" />}
                                                    </div>
                                                )}
                                                <span className={`${s.name.length > 15 ? 'text-[9px]' : 'text-[10px]'} sm:${s.name.length > 20 ? 'text-xs' : 'text-sm'} font-medium truncate block ${isCriticalDefaulter ? 'text-red-700 font-black uppercase' : ''}`} style={{ maxWidth: '100%' }}>{s.name}</span>
                                                {selectedActivity.trainingRatings?.[s.id] ? <span className="shrink-0 flex items-center gap-0.5 text-[10px] font-black text-yellow-600" title="Nota no treino"><Star className="w-3 h-3 fill-yellow-400 text-yellow-400" />{selectedActivity.trainingRatings[s.id]}</span> : null}
                                            </div>
                                            {isCriticalDefaulter && (
                                                <div className="flex items-center gap-1 mt-0.5 min-w-0">
                                                    <AlertTriangle className="w-3 h-3 text-red-600 animate-pulse" />
                                                    <span className="text-[9px] font-black text-red-600 uppercase tracking-tighter truncate">{overdueCount} MENSALIDADES EM ATRASO</span>
                                                </div>
                                            )}
                                        </div>
                                        {goals > 0 && <span className="flex-shrink-0 text-[10px] bg-yellow-100 text-yellow-800 px-1.5 py-0.5 rounded-full font-bold shadow-sm">⚽ {goals}</span>}
                                    </div>
                                    <div className="flex-shrink-0 flex items-center gap-1 pl-2">
                                        {!isGuardian ? (
                                            <>
                                                <button onClick={() => handleIndividualNotify(selectedActivity, s)} className="p-1.5 text-blue-600 hover:bg-blue-50 rounded-lg transition-colors" title="Enviar convite individualmente">
                                                    <Megaphone className="w-5 h-5" />
                                                </button>
                                                <button onClick={() => onUpdateAttendance(selectedActivity.id, s.id)} className={`p-1.5 rounded-full transition-colors ${pres ? 'bg-green-100 text-green-600' : 'bg-gray-100 text-gray-400 hover:bg-gray-200'}`} title={pres ? "Marcar Falta" : "Marcar Presença"}>{pres ? <CheckCircle className="w-5 h-5" /> : <XCircle className="w-5 h-5" />}</button>
                                                {gameHasFee(selectedActivity) && !isFeePaid && (<button onClick={() => toggleFeeExempt(selectedActivity, s.id)} className={`px-1.5 py-1 rounded-full text-[9px] font-black uppercase transition-colors ${isFeeExempt(selectedActivity, s.id) ? 'bg-green-100 text-green-700 hover:bg-green-200' : 'bg-gray-100 text-gray-400 hover:bg-gray-200'}`} title={isFeeExempt(selectedActivity, s.id) ? 'Isento da taxa (toque para cobrar)' : 'Marcar como isento da taxa'}>Isento</button>)}
                                                {selectedActivity.fee && selectedActivity.fee > 0 && !isFeeExempt(selectedActivity, s.id) && (<button onClick={() => onUpdateFeePayment?.(selectedActivity.id, s.id)} className={`p-1.5 rounded-full transition-colors ${isFeePaid ? 'bg-indigo-100 text-indigo-700 hover:bg-indigo-200' : 'bg-gray-100 text-gray-300 hover:bg-gray-200'}`} title={isFeePaid ? "Cancelar Pagamento da Taxa" : "Dar Baixa na Taxa"}><DollarSign className="w-5 h-5" /></button>)}
                                            </>
                                        ) : (
                                            <div className="flex items-center gap-2"><div className={pres ? 'text-green-600' : 'text-gray-300'}>{pres ? <CheckCircle className="w-5 h-5" /> : <XCircle className="w-5 h-5" />}</div>{selectedActivity.fee && selectedActivity.fee > 0 && (isFeeExempt(selectedActivity, s.id) ? <span className="text-[10px] font-black uppercase text-green-700 bg-green-100 px-1.5 py-0.5 rounded-full">Isento</span> : <div className={isFeePaid ? 'text-indigo-600' : 'text-gray-300'} title={isFeePaid ? "Taxa Paga" : "Taxa Pendente"}><DollarSign className="w-5 h-5" /></div>)}</div>
                                        )}
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                    <div className="p-4 bg-gray-50 border-t rounded-b-xl space-y-2">
                        <div className="flex justify-between items-center text-[10px] font-black text-gray-500 uppercase tracking-wider">
                            <div className="flex flex-wrap gap-4">
                                <span className="flex items-center gap-1" title="Presença confirmada manualmente no local"><CheckCircle className="w-3.5 h-3.5 text-green-600" /> {selectedActivity.attendance.length} Presentes</span>
                                <span className="flex items-center gap-1" title="Ausentes (não marcados como presentes)"><XCircle className="w-3.5 h-3.5 text-red-500" /> {getAttendeesList(selectedActivity).length - selectedActivity.attendance.length} Ausentes</span>
                                {selectedActivity.type === 'GAME' && (
                                    <>
                                        <span className="flex items-center gap-1 text-blue-600" title="Confirmaram presença via WhatsApp"><CheckSquare className="w-3.5 h-3.5" /> {(selectedActivity.rsvps?.filter(r => r.status === 'CONFIRMED').length || 0)} Confirmados</span>
                                        <span className="flex items-center gap-1 text-orange-600" title="Recusaram via WhatsApp"><XCircle className="w-3.5 h-3.5" /> {(selectedActivity.rsvps?.filter(r => r.status === 'DECLINED').length || 0)} Recusados</span>
                                        {selectedActivity.askTransport && (
                                            <>
                                                <span className="flex items-center gap-1 text-purple-600" title="Vão direto para o jogo"><CheckSquare className="w-3.5 h-3.5" /> {(selectedActivity.rsvps?.filter(r => r.transportOption === 'DIRECT').length || 0)} Direto</span>
                                                <span className="flex items-center gap-1 text-teal-600" title="Vão com o transporte do clube"><CheckSquare className="w-3.5 h-3.5" /> {(selectedActivity.rsvps?.filter(r => r.transportOption === 'TRANSPORT').length || 0)} Transporte</span>
                                            </>
                                        )}
                                    </>
                                )}
                            </div>
                        </div>
                        {selectedActivity.fee && !isGuardian && (<div className="text-[10px] text-gray-500 font-bold flex justify-between pt-2 border-t border-gray-200 uppercase"><span>Arrecadação:</span><span className="text-primary-600">R$ {(selectedActivity.fee * (getAttendeesList(selectedActivity).filter(s => isActivityFeePaid(selectedActivity.id, s.id)).length)).toFixed(2)}</span></div>)}
                    </div>
                </div>
            ) : (
                <div className="bg-white rounded-xl border p-8 text-center h-64 flex flex-col items-center justify-center text-gray-400"><CalendarIcon className="w-12 h-12 mb-2 opacity-20" /><p>Selecione uma atividade para ver a lista.</p></div>
            )}
        </div>
      </div>

      {/* MODAL DE RELATÓRIOS */}
      {showReportModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-lg p-6 animate-in zoom-in duration-200">
            <div className="flex justify-between items-center mb-6"><h3 className="text-xl font-bold text-gray-900 flex items-center gap-2"><FileText className="text-primary-600" /> Exportar Relatórios</h3><button onClick={() => setShowReportModal(false)} className="text-gray-400 hover:text-gray-600 transition-colors"><X className="w-6 h-6" /></button></div>
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-4">
                <div><label className="block text-xs font-bold text-gray-500 uppercase mb-1">Data Inicial</label><input type="date" className="w-full border rounded-lg p-2 text-sm outline-none focus:ring-2 focus:ring-primary-500" value={reportStartDate} onChange={e => setReportStartDate(e.target.value)} /></div>
                <div><label className="block text-xs font-bold text-gray-500 uppercase mb-1">Data Final</label><input type="date" className="w-full border rounded-lg p-2 text-sm outline-none focus:ring-2 focus:ring-primary-500" value={reportEndDate} onChange={e => setReportEndDate(e.target.value)} /></div>
              </div>
              <div className="bg-gray-50 p-4 rounded-xl border border-gray-100"><label className="block text-xs font-bold text-gray-500 uppercase mb-2">Filtrar por Jogo (Opcional)</label><select className="w-full border border-gray-200 rounded-lg p-2 text-sm bg-white outline-none focus:ring-2 focus:ring-primary-500" value={reportSelectedGameId} onChange={(e) => setReportSelectedGameId(e.target.value)}><option value="ALL">Todos os Jogos do Período</option>{gamesForSelect.map(game => (<option key={game.id} value={game.id}>{formatFriendlyDate(game.date)} - {game.title}</option>))}</select></div>
              <div className="pt-4 border-t space-y-3 h-[300px] overflow-y-auto pr-2">
                <button onClick={generateTrainingReport} className="w-full flex items-center justify-between p-4 bg-gray-50 hover:bg-orange-50 border border-gray-100 hover:border-orange-200 rounded-xl transition-all group text-left">
                  <div className="flex items-center gap-3"><div className="p-2 bg-orange-100 rounded-lg group-hover:bg-orange-200 transition-colors"><CheckSquare className="w-5 h-5 text-orange-600" /></div><div><span className="font-bold text-gray-800 block group-hover:text-orange-700">Frequência nos Treinos</span><span className="text-[10px] text-gray-500 uppercase font-bold tracking-tight">Presenças vs Faltas</span></div></div><ChevronRightIcon className="w-5 h-5 text-gray-300 group-hover:text-orange-500" />
                </button>
                <button onClick={generateGameAttendanceAndPaymentReport} className="w-full flex items-center justify-between p-4 bg-gray-50 hover:bg-indigo-50 border border-gray-100 hover:border-indigo-200 rounded-xl transition-all group text-left">
                  <div className="flex items-center gap-3"><div className="p-2 bg-indigo-100 rounded-lg group-hover:bg-indigo-200 transition-colors"><DollarSign className="w-5 h-5 text-indigo-600" /></div><div><span className="font-bold text-gray-800 block group-hover:text-indigo-700">Taxas e Presença em Jogos</span><span className="text-[10px] text-gray-500 uppercase font-bold tracking-tight">Status de Pagamento por Jogo</span></div></div><ChevronRightIcon className="w-5 h-5 text-gray-300 group-hover:text-indigo-500" />
                </button>
                <button onClick={generateGameGeneralReport} className="w-full flex items-center justify-between p-4 bg-gray-50 hover:bg-yellow-50 border border-gray-100 hover:border-yellow-200 rounded-xl transition-all group text-left">
                  <div className="flex items-center gap-3"><div className="p-2 bg-yellow-100 rounded-lg group-hover:bg-yellow-200 transition-colors"><BarChart3 className="w-5 h-5 text-yellow-600" /></div><div><span className="font-bold text-gray-800 block group-hover:text-yellow-700">Geral dos Jogos</span><span className="text-[10px] text-gray-500 uppercase font-bold tracking-tight">Vitórias, Derrotas e Gols</span></div></div><ChevronRightIcon className="w-5 h-5 text-gray-300 group-hover:text-orange-500" />
                </button>
                <button onClick={generateStudentStatsReport} className="w-full flex items-center justify-between p-4 bg-gray-50 hover:bg-blue-50 border border-gray-100 hover:border-blue-200 rounded-xl transition-all group text-left">
                  <div className="flex items-center gap-3"><div className="p-2 bg-blue-100 rounded-lg group-hover:bg-blue-200 transition-colors"><Goal className="w-5 h-5 text-blue-600" /></div><div><span className="font-bold text-gray-800 block group-hover:text-blue-700">Estatísticas de Atletas</span><span className="text-[10px] text-gray-500 uppercase font-bold tracking-tight">Artilharia e Participações</span></div></div><ChevronRightIcon className="w-5 h-5 text-gray-300 group-hover:text-blue-500" />
                </button>
                <button onClick={generateAttendanceExcelReport} className="w-full flex items-center justify-between p-4 bg-gray-50 hover:bg-green-50 border border-gray-100 hover:border-green-200 rounded-xl transition-all group text-left">
                  <div className="flex items-center gap-3"><div className="p-2 bg-green-100 rounded-lg group-hover:bg-green-200 transition-colors"><FileSpreadsheet className="w-5 h-5 text-green-600" /></div><div><span className="font-bold text-gray-800 block group-hover:text-green-700">Exportar Excel (Geral)</span><span className="text-[10px] text-gray-500 uppercase font-bold tracking-tight">Todas as atividades do período</span></div></div><ChevronRightIcon className="w-5 h-5 text-gray-300 group-hover:text-green-500" />
                </button>
                <button onClick={generateTrainingGameStatsExcel} className="w-full flex items-center justify-between p-4 bg-gray-50 hover:bg-emerald-50 border border-gray-100 hover:border-emerald-200 rounded-xl transition-all group text-left">
                  <div className="flex items-center gap-3"><div className="p-2 bg-emerald-100 rounded-lg group-hover:bg-emerald-200 transition-colors"><FileSpreadsheet className="w-5 h-5 text-emerald-600" /></div><div><span className="font-bold text-gray-800 block group-hover:text-emerald-700">Estatísticas (Excel)</span><span className="text-[10px] text-gray-500 uppercase font-bold tracking-tight">Presença Treino vs Jogo</span></div></div><ChevronRightIcon className="w-5 h-5 text-gray-300 group-hover:text-emerald-500" />
                </button>
              </div>
            </div>
            <div className="flex justify-end mt-8"><button onClick={() => setShowReportModal(false)} className="px-6 py-2 text-gray-500 font-bold hover:bg-gray-100 rounded-lg transition-colors">Cancelar</button></div>
          </div>
        </div>
      )}

      {/* MODAL ENCERRAR JOGO (RESULTADO) */}
      {showFinishModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
             <div className="bg-white rounded-2xl shadow-xl w-full max-md p-6 animate-in zoom-in duration-200">
                <div className="flex justify-between items-center mb-6"><h3 className="text-xl font-bold text-gray-900 flex items-center gap-2"><Flag className="text-orange-600" /> Encerrar Partida</h3><button onClick={() => setShowFinishModal(false)} className="text-gray-400 hover:text-gray-600 transition-colors"><X className="w-6 h-6" /></button></div>
                <form onSubmit={handleFinishMatchSubmit} className="space-y-6">
                    <div className="p-4 bg-gray-50 rounded-xl border border-gray-100">
                      <p className="text-xs font-bold text-gray-400 uppercase mb-3 text-center tracking-widest">Placar Final</p>
                      <div className="mb-4">{walkoverPicker}</div>
                      <div className="flex items-center gap-4">
                          <div className="flex-1 text-center"><label className="block text-[10px] font-black text-primary-600 mb-1 uppercase">Garotos</label><input type="number" min="0" disabled={!!newActivity.walkover} className="w-20 mx-auto border-2 border-gray-200 rounded-xl p-3 text-center text-3xl font-black focus:border-primary-500 outline-none transition-all disabled:bg-gray-100 disabled:text-gray-500" value={newActivity.homeScore} onChange={e => setNewActivity({...newActivity, homeScore: parseInt(e.target.value) || 0})} /></div>
                          <div className="text-2xl font-light text-gray-300 pt-4">X</div>
                          <div className="flex-1 text-center"><label className="block text-[10px] font-black text-gray-400 mb-1 uppercase truncate">{newActivity.opponent || 'Visitante'}</label><input type="number" min="0" disabled={!!newActivity.walkover} className="w-20 mx-auto border-2 border-gray-200 rounded-xl p-3 text-center text-3xl font-black focus:border-gray-400 outline-none transition-all disabled:bg-gray-100 disabled:text-gray-500" value={newActivity.awayScore} onChange={e => setNewActivity({...newActivity, awayScore: parseInt(e.target.value) || 0})} /></div>
                      </div>
                      {newActivity.walkover && <p className="mt-3 text-xs text-center text-gray-500">Resultado por W.O.: não é preciso informar quem marcou os gols.</p>}
                    </div>
                    {!newActivity.walkover && (newActivity.homeScore || 0) > 0 && (<div className="space-y-3"><label className="block text-xs font-black text-gray-500 uppercase tracking-wider">Artilheiros (Garotos)</label><div className="max-h-48 overflow-y-auto pr-2 space-y-2">{Array.from({ length: Math.min(newActivity.homeScore || 0, 20) }).map((_, idx) => (<div key={idx} className="flex items-center gap-2 bg-gray-50 p-2 rounded-lg border border-gray-100"><span className="text-[10px] font-black text-primary-600 w-8">GOL {idx + 1}</span><select className="flex-1 border rounded-lg p-2 bg-white text-xs outline-none focus:ring-2 focus:ring-primary-500" value={newActivity.scorers?.[idx] || ''} onChange={e => updateScorer(idx, e.target.value)} required><option value="">Quem marcou?</option><option value={OWN_GOAL_ID}>⚽ Gol contra (do adversário)</option>{getAttendeesList(newActivity).map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></div>))}</div></div>)}
                    <div className="flex flex-col gap-3 pt-4 border-t"><button type="submit" className="w-full py-4 bg-primary-600 text-white rounded-xl font-black shadow-lg shadow-primary-200 hover:bg-primary-700 transition-all uppercase tracking-tighter">SALVAR RESULTADO</button><button type="button" onClick={() => setShowFinishModal(false)} className="w-full py-3 text-gray-500 font-bold hover:bg-gray-100 rounded-xl transition-colors">Voltar</button></div>
                </form>
             </div>
        </div>
      )}



      {showAddModal && !isGuardian && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
             <div className="bg-white rounded-2xl shadow-xl w-full max-lg p-6 overflow-y-auto max-h-[90vh] animate-in zoom-in duration-200">
                <div className="flex justify-between items-center mb-6"><h3 className="text-xl font-bold text-gray-900">{editingId ? 'Editar Atividade' : 'Novo Agendamento'}</h3><button onClick={() => setShowAddModal(false)} className="text-gray-400 hover:text-gray-600 transition-colors"><X className="w-6 h-6" /></button></div>
                <form onSubmit={handleSubmit} className="space-y-5">
                    <div className="flex gap-4"><label className={`flex-1 flex items-center justify-center gap-2 p-3 rounded-xl border-2 transition-all cursor-pointer font-bold ${newActivity.type === 'TRAINING' ? 'bg-primary-50 border-primary-500 text-primary-700 shadow-sm' : 'bg-white border-gray-100 text-gray-400 hover:border-primary-200'}`}><input type="radio" checked={newActivity.type === 'TRAINING'} onChange={() => setNewActivity({...newActivity, type: 'TRAINING'})} className="hidden" /> <Zap className="w-4 h-4" /> Treino</label><label className={`flex-1 flex items-center justify-center gap-2 p-3 rounded-xl border-2 transition-all cursor-pointer font-bold ${newActivity.type === 'GAME' ? 'bg-yellow-50 border-yellow-500 text-yellow-700 shadow-sm' : 'bg-white border-gray-100 text-gray-400 hover:border-primary-200'}`}><input type="radio" checked={newActivity.type === 'GAME'} onChange={() => setNewActivity({...newActivity, type: 'GAME'})} className="hidden" /> <Trophy className="w-4 h-4" /> Jogo</label></div>
                    <div><label className="block text-sm font-bold text-gray-700 mb-1">Título da Atividade</label><input className="w-full border border-gray-200 rounded-lg p-2.5 outline-none focus:ring-2 focus:ring-primary-500 transition-shadow" placeholder="Ex: Treino Técnico, Amistoso..." required value={newActivity.title} onChange={e => setNewActivity({...newActivity, title: e.target.value})} /></div>
                    {newActivity.type === 'GAME' && (<div className="bg-yellow-50 p-4 rounded-xl border border-yellow-100 space-y-4">
                             <div><label className="block text-[10px] font-black text-yellow-800 uppercase mb-1">Equipe Adversária</label><input type="text" className="w-full border border-yellow-200 rounded-lg p-2 bg-white outline-none focus:ring-2 focus:ring-yellow-500" placeholder="Nome do time..." value={newActivity.opponent} onChange={e => setNewActivity({...newActivity, opponent: e.target.value})} /></div>
                             {walkoverPicker}
                             <div className="flex items-center gap-4 bg-white p-3 rounded-xl border border-yellow-100 shadow-sm">
                                 <div className="flex-1 text-center"><label className="block text-[10px] font-black text-primary-600 mb-1">GAROTOS</label><input type="number" min="0" disabled={!!newActivity.walkover} className="w-16 mx-auto border rounded-lg p-2 text-center text-2xl font-black disabled:bg-gray-100 disabled:text-gray-500" value={newActivity.homeScore ?? ''} onChange={e => setNewActivity({...newActivity, homeScore: e.target.value === '' ? undefined : parseInt(e.target.value)})} /></div>
                                 <div className="text-2xl font-light text-gray-300">X</div>
                                 <div className="flex-1 text-center"><label className="block text-[10px] font-black text-gray-400 mb-1">VISITANTE</label><input type="number" min="0" disabled={!!newActivity.walkover} className="w-16 mx-auto border rounded-lg p-2 text-center text-2xl font-black disabled:bg-gray-100 disabled:text-gray-500" value={newActivity.awayScore ?? ''} onChange={e => setNewActivity({...newActivity, awayScore: e.target.value === '' ? undefined : parseInt(e.target.value)})} /></div>
                             </div>

                             <div><label className="block text-[10px] font-black text-yellow-800 uppercase mb-1">Local de Apresentação</label><input type="text" className="w-full border border-yellow-200 rounded-lg p-2 bg-white outline-none focus:ring-2 focus:ring-yellow-500" placeholder="Ex: Sede do Clube..." value={newActivity.presentationLocation || ''} onChange={e => setNewActivity({...newActivity, presentationLocation: e.target.value})} /></div>
                             <div><label className="block text-[10px] font-black text-yellow-800 uppercase mb-1">Horário de Apresentação</label><input type="time" className="w-full border border-yellow-200 rounded-lg p-2 bg-white outline-none focus:ring-2 focus:ring-yellow-500" value={newActivity.presentationTime || ''} onChange={e => setNewActivity({...newActivity, presentationTime: e.target.value})} /></div>

                             {newActivity.askTransport && (
                                 <div><label className="block text-[10px] font-black text-yellow-800 uppercase mb-1" title="Se for direto para o jogo chegar às">Se for direto para o jogo chegar às</label><input type="time" className="w-full border border-yellow-200 rounded-lg p-2 bg-white outline-none focus:ring-2 focus:ring-yellow-500" value={newActivity.directToGameTime || ''} onChange={e => setNewActivity({...newActivity, directToGameTime: e.target.value})} /></div>
                             )}
                             <div className="flex items-center mt-3">
                                 <input type="checkbox" id="askTransport" className="mr-2 w-4 h-4 text-yellow-600 focus:ring-yellow-500 rounded cursor-pointer" checked={newActivity.askTransport || false} onChange={e => {
                                     const isChecked = e.target.checked;
                                     setNewActivity({
                                         ...newActivity, 
                                         askTransport: isChecked,
                                         directToGameTime: isChecked ? newActivity.directToGameTime : undefined,
                                         presentationLocation: isChecked ? newActivity.presentationLocation : undefined,
                                         presentationTime: isChecked ? newActivity.presentationTime : undefined
                                     });
                                 }} />
                                 <label htmlFor="askTransport" className="text-[10px] font-black text-yellow-800 uppercase cursor-pointer">Ativar enquete de transporte (Direto ou Transporte do Clube)</label>
                             </div>
                        </div>)}
                    <div className={`grid gap-4 ${newActivity.type === 'GAME' ? 'grid-cols-2' : 'grid-cols-2 sm:grid-cols-3'}`}>
                      <div className={newActivity.type === 'GAME' ? '' : 'col-span-2 sm:col-span-1'}><label className="block text-sm font-bold text-gray-700 mb-1">Data</label><input className="w-full border border-gray-200 rounded-lg p-2.5 outline-none focus:ring-2 focus:ring-primary-500" type="date" required value={newActivity.date} onChange={e => setNewActivity({...newActivity, date: e.target.value})} /></div>
                      <div><label className="block text-sm font-bold text-gray-700 mb-1">Início</label><input className="w-full border border-gray-200 rounded-lg p-2.5 outline-none focus:ring-2 focus:ring-primary-500" type="time" required value={newActivity.startTime} onChange={e => changeStartTime(e.target.value)} /></div>
                      {newActivity.type !== 'GAME' && (
                        <div><label className="block text-sm font-bold text-gray-700 mb-1">Término</label><input className="w-full border border-gray-200 rounded-lg p-2.5 outline-none focus:ring-2 focus:ring-primary-500" type="time" required min={newActivity.startTime} value={newActivity.endTime || ''} onChange={e => setNewActivity({...newActivity, endTime: e.target.value})} /></div>
                      )}
                    </div>
                    {newActivity.type === 'TRAINING' && (<div className="animate-in fade-in slide-in-from-top-1 duration-200"><label className="block text-sm font-bold text-gray-700 mb-1 flex items-center gap-2"><Repeat className="w-4 h-4 text-primary-600" />Recorrência</label><select className="w-full border border-gray-200 rounded-lg p-2.5 bg-white outline-none focus:ring-2 focus:ring-primary-500 cursor-pointer text-sm" value={newActivity.recurrence} onChange={e => setNewActivity({...newActivity, recurrence: e.target.value as any})}><option value="none">Evento Único</option><option value="weekly">Semanalmente</option></select>{newActivity.recurrence === 'weekly' && (<div className="mt-2"><label className="block text-xs font-bold text-gray-600 mb-1">Repetir toda semana até</label><input type="date" className="w-full border border-gray-200 rounded-lg p-2.5 outline-none focus:ring-2 focus:ring-primary-500 text-sm" min={newActivity.date} max={newActivity.date ? addDaysIso(newActivity.date, 366) : undefined} value={recurrenceUntil || defaultRecurrenceUntil(newActivity.date)} onChange={e => setRecurrenceUntil(e.target.value)} /><p className="mt-1 text-[11px] text-gray-500">Cria um treino por semana, no mesmo dia e horário. Semanas que já têm esse treino não são duplicadas.</p></div>)}</div>)}
                    <div className="bg-gray-50 p-4 rounded-xl space-y-3"><div className="flex items-center gap-2"><input type="checkbox" id="modal-has-fee" checked={hasFee} onChange={e => setHasFee(e.target.checked)} className="rounded text-primary-600 focus:ring-primary-500 w-4 h-4 cursor-pointer" /><label htmlFor="modal-has-fee" className="text-sm font-bold text-gray-700 cursor-pointer">Possui taxa extra?</label></div>{hasFee && (<div className="animate-in fade-in slide-in-from-top-1 duration-200"><label className="block text-[10px] font-black text-primary-600 uppercase mb-1 tracking-wider">Valor da Taxa (R$)</label><input type="number" step="0.01" className="w-full border border-primary-200 rounded-lg p-2 bg-white outline-none focus:ring-2 focus:ring-primary-500 font-bold" placeholder="0,00" value={newActivity.fee} onChange={e => setNewActivity({...newActivity, fee: parseFloat(e.target.value) || 0})} /></div>)}</div>
                    <div><label className="block text-sm font-bold text-gray-700 mb-1">{newActivity.type === 'GAME' ? 'Local do Jogo' : 'Localização'}</label><input className="w-full border border-gray-200 rounded-lg p-2.5 outline-none focus:ring-2 focus:ring-primary-500 transition-shadow" placeholder="Ex: Quadra 01, Estádio Municipal..." value={newActivity.location} onChange={e => setNewActivity({...newActivity, location: e.target.value})} /></div>
                    {newActivity.type !== 'GAME' && (
                      <div className="bg-blue-50/40 border border-blue-100 rounded-xl p-3">
                        <label className="block text-sm font-bold text-gray-700 mb-2 flex items-center gap-1.5"><ClipboardList className="w-4 h-4 text-blue-600" /> O que será realizado no treino</label>
                        <TrainingPlanEditor
                          value={planDataOf(newActivity.trainingPlan)}
                          onChange={v => setNewActivity({ ...newActivity, trainingPlan: JSON.stringify(v) })}
                          duration={durationOf(newActivity.startTime, newActivity.endTime)}
                        />
                      </div>
                    )}
                    <div><label className="block text-sm font-bold text-gray-700 mb-1">Observação</label><textarea className="w-full border border-gray-200 rounded-lg p-2.5 outline-none focus:ring-2 focus:ring-primary-500 transition-shadow resize-none h-24" placeholder="Informações adicionais sobre a atividade..." value={newActivity.description || ''} onChange={e => setNewActivity({...newActivity, description: e.target.value})} /></div>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div><label className="block text-sm font-bold text-gray-700 mb-1">Público Alvo</label><select className="w-full border border-gray-200 rounded-lg p-2.5 bg-white focus:ring-2 focus:ring-primary-500 outline-none cursor-pointer" value={targetType} onChange={e => setTargetType(e.target.value as any)}><option value="GROUP">Grupo Específico</option><option value="INDIVIDUAL">Lista Manual</option></select></div>
                      {targetType === 'GROUP' ? (<div><label className="block text-sm font-bold text-gray-700 mb-1">Grupo</label><select className="w-full border border-gray-200 rounded-lg p-2.5 bg-white focus:ring-2 focus:ring-primary-500 outline-none cursor-pointer" value={newActivity.groupId} onChange={e => setNewActivity({...newActivity, groupId: e.target.value})}><option value="">Escolha um grupo...</option>{[...groups].sort((a,b) => a.name.localeCompare(b.name)).map(g => <option key={g.id} value={g.id}>{g.name} ({g.type === 'GAME' ? 'Jogo' : 'Treino'})</option>)}</select></div>) : (
                        <div>
                          <label className="block text-sm font-bold text-gray-700 mb-1 flex justify-between items-center">
                            <span>Alunos ({selectedStudentIds.size})</span>
                            {selectedStudentIds.size > 0 && <button type="button" onClick={() => setSelectedStudentIds(new Set())} className="text-[10px] text-red-500 hover:underline uppercase font-black">Limpar</button>}
                          </label>
                          <div className="relative mb-2">
                            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
                            <input 
                              type="text" 
                              placeholder="Buscar atleta por nome..." 
                              className="w-full pl-9 pr-4 py-1.5 border border-gray-200 rounded-lg text-xs focus:ring-2 focus:ring-primary-500 outline-none shadow-sm"
                              value={studentSearch}
                              onChange={e => handleManualSearchChange(e.target.value)}
                            />
                          </div>
                          <div className="max-h-40 overflow-y-auto border border-gray-200 rounded-lg p-1 bg-gray-50 shadow-inner">
                            {filteredStudents.length > 0 ? filteredStudents.map(s => (
                              <div key={s.id} onClick={() => toggleStudentSelection(s.id)} className={`flex items-center gap-2 p-2 cursor-pointer rounded transition-colors mb-1 last:border-0 ${selectedStudentIds.has(s.id) ? 'bg-primary-50 text-primary-900 border border-primary-100' : 'hover:bg-white text-gray-700'}`}>
                                {selectedStudentIds.has(s.id) ? <CheckSquare className="text-primary-600 w-4 h-4" /> : <Square className="text-gray-300 w-4 h-4" />}
                                <span className={`text-xs font-bold ${selectedStudentIds.has(s.id) ? 'font-black' : ''}`}>{s.name}</span>
                              </div>
                            )) : <div className="p-4 text-center text-xs text-gray-400 italic">Nenhum atleta ativo encontrado.</div>}
                          </div>
                        </div>
                      )}
                    </div>
                    <div className="flex justify-end gap-3 pt-6 border-t mt-6"><button type="button" onClick={() => setShowAddModal(false)} className="px-5 py-2.5 text-gray-500 font-bold hover:bg-gray-100 rounded-xl transition-colors">Cancelar</button><button type="submit" className="px-8 py-2.5 bg-primary-600 text-white rounded-xl font-black shadow-lg shadow-primary-200 hover:bg-primary-700 transition-all">SALVAR AGENDAMENTO</button></div>
                </form>
             </div>
        </div>
      )}

      {notifyModalOpen && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <div className="bg-white rounded-2xl shadow-xl w-full max-md p-6 border-t-4 border-blue-500">
            <div className="flex justify-between items-center mb-4"><h3 className="text-lg font-black flex items-center gap-2 text-gray-800 uppercase tracking-tighter"><Megaphone className="w-5 h-5 text-blue-600" /> Disparos WhatsApp</h3>{!notifyIsRunning && <button onClick={() => setNotifyModalOpen(false)}><X className="text-gray-400" /></button>}</div>
            <div className="mb-6"><div className="flex justify-between text-xs font-bold text-gray-500 mb-1 uppercase tracking-wider"><span>Progresso da Fila:</span><span>{notifyCurrentIndex} de {notifyQueue.length}</span></div><div className="w-full bg-gray-100 rounded-full h-2.5 mb-4 overflow-hidden"><div className="bg-blue-600 h-2.5 rounded-full transition-all duration-500 shadow-sm" style={{ width: `${(notifyCurrentIndex / notifyQueue.length) * 100}%` }}></div></div>{notifyIsRunning ? (<div className="bg-blue-50 text-blue-800 p-3 rounded-xl text-sm text-center font-bold animate-pulse">Enviando em {notifyCountdown}s...</div>) : (<div className="bg-green-50 text-green-800 p-3 rounded-xl text-sm text-center font-bold">Processo Concluído!</div>)}</div>
            <div className="bg-gray-900 text-green-400 p-4 rounded-xl h-48 overflow-y-auto text-xs font-mono shadow-inner mb-4">{notifyLogs.map((log, i) => (<div key={i} className="mb-1 border-b border-gray-800 pb-1 last:border-0">{log}</div>))}</div>
            <div className="flex justify-end gap-2">{notifyIsRunning ? (<button onClick={() => setNotifyIsRunning(false)} className="flex-1 px-4 py-2 bg-red-100 text-red-700 rounded-xl text-sm font-bold hover:bg-red-200 transition-colors"><Pause className="w-4 h-4 inline mr-1" /> PAUSAR</button>) : (<button onClick={() => setNotifyIsRunning(true)} className="flex-1 px-4 py-2 bg-green-100 text-green-700 rounded-xl text-sm font-bold hover:bg-green-200 transition-colors" disabled={notifyCurrentIndex >= notifyQueue.length}><Play className="w-4 h-4 inline mr-1" /> CONTINUAR</button>)}<button onClick={() => setNotifyModalOpen(false)} className="flex-1 px-4 py-2 bg-gray-100 text-gray-600 rounded-xl text-sm font-bold hover:bg-gray-200 transition-colors">FECHAR</button></div>
          </div>
        </div>
      )}

      {seriesPrompt && (
        <div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm" onClick={() => setSeriesPrompt(null)}>
          <div role="dialog" aria-modal="true" aria-label="Atividade recorrente" className="bg-white rounded-2xl shadow-xl w-full max-w-sm p-6" onClick={e => e.stopPropagation()}>
            <h3 className="text-lg font-black text-gray-800 flex items-center gap-2"><Repeat className="w-5 h-5 text-primary-600" /> Atividade recorrente</h3>
            <p className="mt-2 text-sm text-gray-600">
              <strong>{seriesPrompt.title}</strong> se repete nas próximas semanas ({seriesPrompt.count}).{' '}
              {seriesPrompt.kind === 'delete' ? 'O que deseja excluir?' : 'Aplicar a alteração também nas próximas?'}
            </p>
            <div className="mt-5 flex flex-col gap-2">
              <button onClick={() => { const p = seriesPrompt; setSeriesPrompt(null); p.run(true); }} className={`w-full py-3 rounded-xl text-sm font-black text-white ${seriesPrompt.kind === 'delete' ? 'bg-red-600 hover:bg-red-700' : 'bg-primary-600 hover:bg-primary-700'}`}>
                {seriesPrompt.kind === 'delete' ? `Excluir esta e as próximas (${seriesPrompt.count + 1})` : `Aplicar nesta e nas próximas (${seriesPrompt.count + 1})`}
              </button>
              <button onClick={() => { const p = seriesPrompt; setSeriesPrompt(null); p.run(false); }} className="w-full py-3 rounded-xl text-sm font-bold bg-gray-100 text-gray-700 hover:bg-gray-200">
                {seriesPrompt.kind === 'delete' ? 'Excluir só esta' : 'Só nesta'}
              </button>
              <button onClick={() => setSeriesPrompt(null)} className="w-full py-2 text-xs font-bold text-gray-400 hover:text-gray-600">Cancelar</button>
            </div>
          </div>
        </div>
      )}

      {attendanceId && (() => {
        const act = activities.find(x => x.id === attendanceId);
        if (!act) return null;
        const hasFee = !!act.fee && act.fee > 0;
        return (
          <AttendanceModal
            activity={act}
            athletes={getAttendeesList(act)}
            isFeePaid={id => isActivityFeePaid(act.id, id)}
            onToggleAttendance={id => onUpdateAttendance(act.id, id)}
            onToggleFeePaid={hasFee && onUpdateFeePayment ? id => onUpdateFeePayment(act.id, id) : undefined}
            onToggleExempt={hasFee && act.type === 'GAME' ? id => toggleFeeExempt(act, id) : undefined}
            onUncall={act.type === 'GAME' && !(typeof act.homeScore === 'number' && typeof act.awayScore === 'number') ? ids => setUncallPrompt({ activityId: act.id, studentIds: ids }) : undefined}
            onClose={() => setAttendanceId(null)}
          />
        );
      })()}

      {uncallPrompt && (() => {
        const act = activities.find(x => x.id === uncallPrompt.activityId);
        if (!act) return null;
        const ids = new Set(uncallPrompt.studentIds);
        const athletes = getAttendeesList(act).filter(s => ids.has(s.id));
        if (!athletes.length) return null;
        return (
          <UncallModal
            activity={act}
            athletes={athletes}
            dateLabel={formatDate(act.date)}
            onCancel={() => setUncallPrompt(null)}
            onConfirm={opts => uncallAthletes(act, uncallPrompt.studentIds, opts)}
          />
        );
      })()}

      {exemptPrompt && (
        <FeeExemptModal
          activity={exemptPrompt.activity}
          athletes={getAttendeesList(exemptPrompt.activity)}
          paidIds={getAttendeesList(exemptPrompt.activity).filter(s => isActivityFeePaid(exemptPrompt.activity.id, s.id)).map(s => s.id)}
          onCancel={() => setExemptPrompt(null)}
          onConfirm={async ids => {
            const { students: targets, individual } = exemptPrompt;
            const updated = await saveFeeExempt(exemptPrompt.activity, ids);
            if (!updated) return;
            setExemptPrompt(null);
            setRecipientPrompt({ activity: updated, students: targets, individual });
          }}
        />
      )}

      {recipientPrompt && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-sm p-6 border-t-4 border-blue-500">
            <div className="flex justify-between items-center mb-2"><h3 className="text-lg font-black flex items-center gap-2 text-gray-800 uppercase tracking-tighter"><Megaphone className="w-5 h-5 text-blue-600" /> Enviar convocação</h3><button onClick={() => setRecipientPrompt(null)}><X className="text-gray-400" /></button></div>
            <p className="text-sm text-gray-600 mb-5">
              {recipientPrompt.individual
                ? <>Para quem enviar a convocação de <strong>{recipientPrompt.students[0]?.name}</strong>?</>
                : <>Para quem enviar a convocação dos <strong>{recipientPrompt.students.length}</strong> atletas?</>}
            </p>
            <div className="flex flex-col gap-2">
              <button onClick={() => handleChooseRecipient('GUARDIAN')} className="w-full flex items-center justify-center gap-2 px-4 py-3 bg-blue-600 text-white rounded-xl text-sm font-bold hover:bg-blue-700 transition-colors"><Users className="w-4 h-4" /> Responsáveis (telefone do responsável)</button>
              <button onClick={() => handleChooseRecipient('STUDENT')} className="w-full flex items-center justify-center gap-2 px-4 py-3 bg-indigo-50 text-indigo-700 rounded-xl text-sm font-bold hover:bg-indigo-100 transition-colors"><UserIcon className="w-4 h-4" /> Alunos (telefone do aluno)</button>
              <button onClick={() => setRecipientPrompt(null)} className="w-full px-4 py-2 bg-gray-100 text-gray-600 rounded-xl text-sm font-bold hover:bg-gray-200 transition-colors">Cancelar</button>
            </div>
          </div>
        </div>
      )}

      {trainingFinishId && (() => {
        const act = activities.find(x => x.id === trainingFinishId);
        if (!act) return null;
        return (
          <TrainingFinishModal
            activity={act}
            athletes={getAttendeesList(act)}
            onClose={() => setTrainingFinishId(null)}
            onSave={async ({ attendance, trainingRatings, trainingItemRatings, finishedAt }) => {
              await onUpdateActivity({ ...act, attendance, trainingRatings, trainingItemRatings, finishedAt });
              setTrainingFinishId(null);
            }}
          />
        );
      })()}

      {planEdit && (() => {
        const act = activities.find(x => x.id === planEdit.id);
        if (!act) return null;
        const duration = durationOf(act.startTime, act.endTime);
        const savePlan = async () => {
          const problem = planProblem(planEdit.data, duration);
          if (problem) return alert(problem);
          await onUpdateActivity({ ...act, trainingPlan: serializePlan(planEdit.data) });
          setPlanEdit(null);
        };
        return (
          <div className="fixed inset-0 z-50 overflow-y-auto bg-black/50 backdrop-blur-sm" onKeyDown={e => { if (e.key === 'Escape') setPlanEdit(null); }}>
            <div className="flex min-h-full items-center justify-center p-2 sm:p-4" onMouseDown={e => { if (e.target === e.currentTarget) setPlanEdit(null); }}>
              <div role="dialog" aria-modal="true" aria-label="O que será realizado no treino" className="bg-white rounded-2xl shadow-xl w-full max-w-xl p-4 sm:p-6">
                <div className="flex justify-between items-start gap-3 mb-4">
                  <div className="min-w-0">
                    <h3 className="text-lg font-bold text-gray-900 flex items-center gap-2"><ClipboardList className="w-5 h-5 text-blue-600" /> O que será realizado no treino</h3>
                    <p className="text-xs text-gray-500 truncate">{act.title} · {formatDate(act.date)} {timeRange(act)}</p>
                  </div>
                  <button onClick={() => setPlanEdit(null)} aria-label="Fechar" className="shrink-0 p-2 -m-2 rounded-lg text-gray-400 hover:text-gray-700 hover:bg-gray-100"><X className="w-6 h-6" /></button>
                </div>
                <TrainingPlanEditor value={planEdit.data} onChange={data => setPlanEdit({ ...planEdit, data })} duration={duration} />
                <div className="flex gap-2 mt-4">
                  <button type="button" onClick={() => setPlanEdit(null)} className="flex-1 py-2.5 border rounded-xl text-sm font-bold text-gray-600 hover:bg-gray-50">Cancelar</button>
                  <button type="button" onClick={() => void savePlan()} className="flex-1 py-2.5 bg-blue-600 text-white rounded-xl text-sm font-black hover:bg-blue-700">Salvar plano</button>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {gameRatingId && (() => {
        const act = activities.find(x => x.id === gameRatingId);
        if (!act) return null;
        return (
          <TrainingFinishModal
            mode="GAME"
            activity={act}
            athletes={getAttendeesList(act)}
            onClose={() => setGameRatingId(null)}
            onSave={async ({ trainingRatings }) => {
              await onUpdateActivity({ ...act, trainingRatings });
              setGameRatingId(null);
            }}
          />
        );
      })()}

      {showLineupModal && selectedActivity && (
        <TacticalLineup 
          activity={selectedActivity}
          students={students}
          onSave={handleSaveLineup}
          onClose={() => setShowLineupModal(false)}
        />
      )}
    </div>
  );
};
