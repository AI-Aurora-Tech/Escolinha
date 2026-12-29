
import React, { useState, useRef, useEffect, useMemo } from 'react';
import { Student, Group, Plan, Transaction, TransactionType, PaymentStatus, PaymentMethod, Activity, User, UserRole, Occurrence } from '../types';
import { parsePlan } from '../components/TrainingPlan';
import { monthlyEvaluationsFor, monthLabel, currentMonth } from '../services/monthlyEvaluation';
import { Search, Plus, Phone, User as UserIcon, Edit, Camera, X, CheckSquare, Square, FileSpreadsheet, FileText, Filter, HeartPulse, ShieldCheck, MessageCircle, MapPin, Loader2, Printer, Wallet, QrCode, CheckCircle, Clock, Link as LinkIcon, History, XCircle, Download, Calculator, AlertTriangle, FileWarning, FolderCheck, Upload, RefreshCw, Copy, Send, Lock, PlusCircle, Calendar, CalendarCheck, Ban, Zap, Play, Pause, Ticket, Trophy, Medal, ChevronDown, Layers, Settings2, Banknote as CashIcon, Share2, MessageSquareWarning, Target, Star, UsersRound } from 'lucide-react';
import * as XLSX from 'xlsx';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { supabase } from '../lib/supabaseClient';
import { lateInterest } from '../utils/lateFees';
import { effectiveAmount, newPixRef, todaySP, isPixApproved, settlePixRef } from '../services/pixCharge';
import { createPixPayment, createMPPreference } from '../services/mercadoPago';
import { sendZApiMessage, sendZApiPoll } from '../services/zapiService';
import ReactMarkdown from 'react-markdown';
import { Type } from '@google/genai';

interface StudentsPageProps {
  students: Student[];
  groups: Group[];
  plans: Plan[];
  transactions: Transaction[];
  activities: Activity[];
  occurrences: Occurrence[];
  onAddStudent: (s: Omit<Student, 'id'>) => void;
  onBatchAddStudents: (s: Omit<Student, 'id'>[]) => void;
  onUpdateStudent: (s: Student) => void;
  onUpdateTransaction: (t: Partial<Transaction>) => void;
  onAddTransaction: (t: Omit<Transaction, 'id'>) => void;
  onAddOccurrence: (studentId: string, description: string, date: string) => Promise<boolean>;
  onAddActivity: (a: Omit<Activity, 'id'>) => Promise<void>;
  onUpdateActivity: (a: Activity) => Promise<boolean | void>;
  onGenerateTuitions: (studentId?: string) => Promise<void>;
  initialFilter?: string;
  initialOpen?: { studentId: string; tab?: 'DETAILS' | 'FINANCE' | 'ATTENDANCE' | 'OCCURRENCES' | 'PERFORMANCE' };
  currentUser?: User | null;
  // Menu: Escolinha (alunos sem a marcação CFA) ou CFA (só os marcados). Responsável vê todos os filhos.
  mode?: 'ESCOLINHA' | 'CFA';
}

export const StudentsPage: React.FC<StudentsPageProps> = ({ students, groups, plans, transactions, activities, occurrences, onAddStudent, onBatchAddStudents, onUpdateStudent, onUpdateTransaction, onAddTransaction, onAddOccurrence, onAddActivity, onUpdateActivity, onGenerateTuitions, initialFilter, initialOpen, currentUser, mode }) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [ageFilter, setAgeFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [medicalFilter, setMedicalFilter] = useState('ALL');
  const [financeFilter, setFinanceFilter] = useState('ALL'); 
  const [docsFilter, setDocsFilter] = useState('ALL'); 
  const [planFilter, setPlanFilter] = useState('ALL');
  const [groupFilter, setGroupFilter] = useState('ALL');
  const [competitiveFilter, setCompetitiveFilter] = useState('ALL');

  const studentDerivedData = useMemo(() => {
    const data: Record<string, any> = {};
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
    const currentYear = new Date().getFullYear();

    students.forEach(s => {
        const overdueCount = transactions.filter(t => t.studentId === s.id && t.type === TransactionType.INCOME && t.status !== PaymentStatus.PAID && t.status !== PaymentStatus.CANCELLED && t.date < today).length;
        const birthYear = s.birthDate ? parseInt(s.birthDate.split('-')[0]) : currentYear;
        
        const overdueBorderClass = overdueCount >= 3 
            ? 'border-red-500 bg-red-50/50' 
            : overdueCount === 2 
            ? 'border-orange-500 bg-orange-50/50' 
            : overdueCount === 1 
            ? 'border-red-200 bg-red-50/20' 
            : 'border-gray-100';

        const overdueBadgeClass = overdueCount >= 3
            ? 'bg-red-600 text-white'
            : overdueCount === 2
            ? 'bg-orange-500 text-white'
            : 'bg-red-100 text-red-700';
            
        data[s.id] = { overdueCount, birthYear, overdueBorderClass, overdueBadgeClass };
    });
    return data;
  }, [students, transactions]);
  const [positionFilter, setPositionFilter] = useState('ALL');
  
  const [selectedCategories, setSelectedCategories] = useState<string[]>([]);
  const [isCategoryDropdownOpen, setIsCategoryDropdownOpen] = useState(false);
  const categoryDropdownRef = useRef<HTMLDivElement>(null);

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [showAllMonths, setShowAllMonths] = useState(false); // performance: todas as avaliações mensais
  const [activeTab, setActiveTab] = useState<'DETAILS' | 'FINANCE' | 'ATTENDANCE' | 'OCCURRENCES' | 'PERFORMANCE'>('DETAILS');
  const [editingId, setEditingId] = useState<string | null>(null);

  // Filtros de presença
  const [attendanceMonth, setAttendanceMonth] = useState<number>(new Date().getMonth());
  const [attendanceYear, setAttendanceYear] = useState<number>(new Date().getFullYear());
  
  const [showPixModal, setShowPixModal] = useState(false);
  const [showEvaluateModal, setShowEvaluateModal] = useState(false);
  const [evalData, setEvalData] = useState<any>(null);
  const [pixLoading, setPixLoading] = useState(false);
  const [pixData, setPixData] = useState<{ qrCode: string; qrCodeBase64: string; id: number; externalReference: string; total: number; items: { description: string; amount: number }[] } | null>(null);
  const [pixPaid, setPixPaid] = useState(false);
  const [pixTxIds, setPixTxIds] = useState<string[]>([]);
  
  const [isGenerating, setIsGenerating] = useState(false);
  const [selectedFinanceIds, setSelectedFinanceIds] = useState<Set<string>>(new Set());

  const [isCameraOpen, setIsCameraOpen] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [capturedImage, setCapturedImage] = useState<string | null>(null);

  const [isLoadingCep, setIsLoadingCep] = useState(false);
  const photoUploadRef = useRef<HTMLInputElement>(null);

  const [showChargeModal, setShowChargeModal] = useState(false);
  const [editingChargeId, setEditingChargeId] = useState<string | null>(null);
  const [manualCharge, setManualCharge] = useState({ description: '', amount: 0, date: new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }) });

  const [showOccurrenceModal, setShowOccurrenceModal] = useState(false);
  const [newOccurrence, setNewOccurrence] = useState({ description: '', date: new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }), studentId: '' });

  const [showInactiveReasonModal, setShowInactiveReasonModal] = useState(false);
  const [inactiveReasonText, setInactiveReasonText] = useState('');

  const [showReportModal, setShowReportModal] = useState(false);
  const [reportMonth, setReportMonth] = useState(new Date().getMonth());
  const [reportYear, setReportYear] = useState(new Date().getFullYear());

  const calculateStudentStats = (student: Student, month: number, year: number) => {
      const studentActivities = activities.filter(a => {
          const d = new Date(a.date);
          const isParticipant = (a.groupId && (student.groupIds || []).includes(a.groupId)) || 
                                (a.participants && a.participants.includes(student.id));
          return isParticipant && d.getMonth() === month && d.getFullYear() === year;
      });

      const gameActivities = studentActivities.filter(a => a.type === 'GAME');
      const trainingActivities = studentActivities.filter(a => {
          const isTraining = a.type === 'TRAINING' || !a.type;
          return isTraining;
      });

      const totalGames = gameActivities.length;
      const attendedGames = gameActivities.filter(a => a.attendance.includes(student.id)).length;
      const missedGames = totalGames - attendedGames;

      const totalTrainings = trainingActivities.length;
      const attendedTrainings = trainingActivities.filter(a => a.attendance.includes(student.id)).length;
      const missedTrainings = totalTrainings - attendedTrainings;

      const goals = gameActivities.reduce((acc, a) => {
          const goalsScored = (a.scorers || []).filter(sId => sId === student.id).length;
          return acc + goalsScored;
      }, 0);

      return {
          totalTrainings,
          attendedTrainings,
          missedTrainings,
          totalGames,
          attendedGames,
          missedGames,
          goals
      };
  };

  const getReportMessage = (student: Student, stats: ReturnType<typeof calculateStudentStats>) => {
      return `📊 *Relatório de Presença - ${reportMonth + 1}/${reportYear}*
Atleta: *${student.name}*

*Treinos:*
• Presença: ${stats.attendedTrainings}
• Falta: ${stats.missedTrainings}

*Jogos:*
• Convocações: ${stats.totalGames}
• Presença: ${stats.attendedGames}
• Falta: ${stats.missedGames}
• Gols Marcados: ${stats.goals}

Equipe Garotos do Martinica 🏆`;
  };

  const sendReport = async (student: Student, stats: ReturnType<typeof calculateStudentStats>) => {
      const phone = student.guardian.phone.replace(/\D/g, '');
      if (!phone) return alert(`Responsável pelo atleta ${student.name} sem telefone.`);
      const msg = getReportMessage(student, stats);
      await sendZApiMessage(phone, msg);
  };

  const handleBatchSendReports = async() => {
      const activeStudents = students.filter(s => s.active);
      if (!confirm(`Deseja enviar o relatório para ${activeStudents.length} alunos ativos?`)) return;

      setIsGenerating(true);
      for (const student of activeStudents) {
          const stats = calculateStudentStats(student, reportMonth, reportYear);
          await sendReport(student, stats);
          await new Promise(r => setTimeout(r, 5000)); // Delay for safety
      }
      setIsGenerating(false);
      alert("Relatórios enviados!");
  };

  const isGuardian = currentUser?.role === UserRole.RESPONSAVEL;

  const positionsList = ['Goleiro', 'Lateral Direito', 'Zagueiro', 'Lateral Esquerdo', 'Volante', 'Meia', 'Atacante'];

  // Use local time for YYYY-MM-DD comparison to avoid UTC mismatch (e.g. at night)
  const todayStr = useMemo(() => {
    const now = new Date();
    return now.toLocaleDateString('en-CA'); // en-CA gives YYYY-MM-DD
  }, []);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
        if (categoryDropdownRef.current && !categoryDropdownRef.current.contains(event.target as Node)) {
            setIsCategoryDropdownOpen(false);
        }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => { document.removeEventListener("mousedown", handleClickOutside); };
  }, [categoryDropdownRef]);

  useEffect(() => {
    if (initialFilter === 'DEFAULTING') setFinanceFilter('DEFAULTING');
    else if (initialFilter === 'MISSING_DOCS') setDocsFilter('MISSING_DOCS');
  }, [initialFilter]);

  // Monitora se as transações vinculadas ao QR Code atual foram pagas pelo background reconciliation
  useEffect(() => {
      if (showPixModal && pixTxIds.length > 0) {
          const allPaid = pixTxIds.every(id => {
              const tx = transactions.find(t => t.id === id);
              return tx?.status === PaymentStatus.PAID;
          });
          if (allPaid) setPixPaid(true);
      }
  }, [transactions, showPixModal, pixTxIds]);

  // Enquanto o QR Code está aberto, confere no Mercado Pago a cada 5s e dá baixa assim que for pago.
  useEffect(() => {
    if (!showPixModal || !pixData?.externalReference || pixLoading || pixPaid) return;
    const ref = pixData.externalReference;
    const interval = setInterval(async () => {
      if (await isPixApproved(ref)) {
        await settlePixRef(ref);
        setPixPaid(true);
      }
    }, 5000);
    return () => clearInterval(interval);
  }, [showPixModal, pixData, pixLoading, pixPaid]);

  const calculateAge = (birthDateString: string) => {
    if (!birthDateString) return 0;
    const today = new Date(); const birthDate = new Date(birthDateString);
    let age = today.getFullYear() - birthDate.getFullYear();
    const m = today.getMonth() - birthDate.getMonth();
    if (m < 0 || (m === 0 && today.getDate() < birthDate.getDate())) age--;
    return age;
  };

  const formatDate = (dateString: string) => {
    if (!dateString) return '';
    const parts = dateString.split('-');
    return parts.length === 3 ? `${parts[2]}/${parts[1]}/${parts[0]}` : dateString;
  };

  const isMedicalExpired = (dateString: string) => {
    if (!dateString) return true;
    return new Date(dateString) < new Date();
  };

  const hasMissingDocs = (student: Student) => {
      if (!student.documents) return true;
      const d = student.documents as any;
      const check = (doc: any) => (typeof doc === 'boolean' ? doc : doc?.delivered);
      const medicalPending = !check(d.medical) || isMedicalExpired(student.medicalCertificateExpiry);
      return !check(d.rg) || !check(d.cpf) || medicalPending || !check(d.address) || !check(d.school);
  };

  const getMissingDocsList = (student: Student): string[] => {
    if (!student.documents) {
      return ['RG', 'CPF', 'Atestado Médico', 'Comprovante de Endereço', 'Comprovante Escolar'];
    }
    const missing: string[] = [];
    const d = student.documents as any;
    const check = (doc: any) => (typeof doc === 'boolean' ? doc : doc?.delivered);

    if (!check(d.rg)) missing.push('RG');
    if (!check(d.cpf)) missing.push('CPF');
    if (!check(d.medical) || isMedicalExpired(student.medicalCertificateExpiry)) {
        missing.push('Atestado Médico');
    }
    if (!check(d.address)) missing.push('Comprovante de Endereço');
    if (!check(d.school)) missing.push('Comprovante Escolar');
    
    return missing;
  };

  const getStudentOverdueCount = (studentId: string) => {
    return transactions.filter(t => t.studentId === studentId && t.type === TransactionType.INCOME && t.status !== PaymentStatus.PAID && t.status !== PaymentStatus.CANCELLED && t.date < todayStr).length;
  };

  const handleGenerateContract = (student: Student) => {
    const doc = new jsPDF();
    const plan = plans.find(p => p.id === student.planId);
    const today = new Date().toLocaleDateString('pt-BR');
    
    // Header
    doc.setFontSize(18);
    doc.setFont("helvetica", "bold");
    doc.text("CONTRATO DE PRESTAÇÃO DE SERVIÇOS ESPORTIVOS", 105, 20, { align: 'center' });
    doc.setFontSize(12);
    doc.text("Garotos do Martinica", 105, 28, { align: 'center' });
    
    // Dados da Escola
    doc.setFontSize(10);
    doc.text("DADOS DA UNIDADE:", 14, 40);
    doc.setFont("helvetica", "normal");
    doc.text("Escola: Garotos do Martinica", 14, 45);
    doc.text("Endereço: Unidade Martinica - São Paulo/SP", 14, 50);

    // Dados do Responsável
    doc.setFont("helvetica", "bold");
    doc.text("DADOS DO RESPONSÁVEL (CONTRATANTE):", 14, 60);
    doc.setFont("helvetica", "normal");
    doc.text(`Nome: ${student.guardian.name}`, 14, 65);
    doc.text(`CPF: ${student.guardian.cpf || '-'}`, 14, 70);
    doc.text(`Telefone: ${student.guardian.phone}`, 100, 70);
    doc.text(`Email: ${student.guardian.email || '-'}`, 14, 75);

    // Dados do Aluno
    doc.setFont("helvetica", "bold");
    doc.text("DADOS DO ALUNO (ATLETA):", 14, 85);
    doc.setFont("helvetica", "normal");
    doc.text(`Nome: ${student.name}`, 14, 90);
    doc.text(`Data de Nascimento: ${formatDate(student.birthDate)} (Idade: ${calculateAge(student.birthDate)} anos)`, 14, 95);
    doc.text(`RG: ${student.rg || '-'}`, 14, 100);
    doc.text(`CPF: ${student.cpf || '-'}`, 100, 100);

    // Dados do Plano
    doc.setFont("helvetica", "bold");
    doc.text("DADOS DO PLANO CONTRATADO:", 14, 110);
    doc.setFont("helvetica", "normal");
    doc.text(`Plano: ${plan?.name || 'Não definido'}`, 14, 115);
    doc.text(`Valor da Mensalidade: R$ ${plan?.price.toFixed(2) || '0,00'}`, 14, 120);
    doc.text(`Dia do Vencimento: Todo dia ${plan?.dueDay || '10'}`, 100, 120);

    // Cláusulas
    doc.setFont("helvetica", "bold");
    doc.text("TERMOS E CONDIÇÕES:", 14, 130);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9);
    
    const introText = `Eu, CONTRATANTE, abaixo qualificado, na qualidade de RESPONSÁVEL pelo (ALUNO) acima citado, venho solicitar e formalizar a inscrição, neste TERMO DE CONTRATAÇÃO, na UNIDADE, do ALUNO acima qualificado, declarando e assumindo, nesta oportunidade:`;
    
    const clauses = [
      "1 - Eximir a escola de eventuais acidentes, tais como, lesões, machucados, torções etc., decorrente da prática do futebol. Em caso de ocorrência é dever da escola prestar os primeiros socorros. Em caso de acidente grave fica autorizado o atendimento no posto/hospital publico mais próximo;",
      "2 - Apresentar o ATESTADO MÉDICO em tempo hábil (30 dias), além de declarar que o aluno goza de perfeita saúde, não havendo qualquer impedimento ao se estado de saúde para a prática esportiva;",
      "3 - O Aluno não treinara sem que esteja DEVIDAMENTE UNIFORMIZADO. Portanto, é obrigatório o uso do kit completo, além de chuteiras Society (obs.: É proibido o uso de chuteiras com travas em nosso campo);",
      "4 - Os eventuais problemas de ordem DISCIPLINAR serão resolvidos pela direção da escola e posteriormente comunicados ao responsável pelo aluno.;",
      "5 - Autorizo a utilização da imagem do referido aluno nas mídias sociais do Garotos do Martinica / Martinica Oficial, site e demais ações publicitárias com o intuito de promover o trabalho desenvolvido pela entidade.",
      "6 - Caso o atleta acumule duas ou mais mensalidades em atraso, o mesmo terá o acesso aos treinamentos automaticamente suspenso, permanecendo o bloqueio até a regularização dos débitos pendentes."
    ];

    let currentY = 135;
    const splitIntro = doc.splitTextToSize(introText, 180);
    doc.text(splitIntro, 14, currentY);
    currentY += (splitIntro.length * 5) + 2;

    clauses.forEach(clause => {
      const splitClause = doc.splitTextToSize(clause, 180);
      doc.text(splitClause, 14, currentY);
      currentY += (splitClause.length * 5) + 1.5;
    });

    // Seção de Saúde
    currentY += 5;
    doc.setFont("helvetica", "bold");
    doc.text("SEU FILHO POSSUI ALGUM RESTRIÇÃO DE SAUDE: SIM (  ) NÃO (  )", 14, currentY);
    currentY += 6;
    doc.text("SE SIM, QUAL: ____________________________________________________________________", 14, currentY);

    // Footer
    currentY += 20;
    doc.text(`São Paulo, ${today}.`, 14, currentY);
    currentY += 20;
    doc.text("___________________________________________________", 14, currentY);
    currentY += 5;
    doc.text("Assinatura do Responsável", 14, currentY);

    doc.save(`Contrato_Martinica_${student.name.replace(/\s+/g, '_')}.pdf`);
  };

  const handleManualTuitionGen = async (studentId?: string) => {
      const isGlobal = !studentId;
      const msg = isGlobal 
        ? "Deseja gerar as mensalidades ainda não lançadas até Dezembro para todos os alunos ativos?"
        : "Deseja gerar as mensalidades ainda não lançadas até Dezembro para este aluno?";

      if (confirm(msg)) {
          setIsGenerating(true);
          try {
              await onGenerateTuitions(studentId);
              alert("Processamento de mensalidades concluído!");
          } catch (error) {
              alert("Erro ao processar mensalidades.");
          } finally {
              setIsGenerating(false);
          }
      }
  };

  const handleBatchSendDocReminders = async () => {
      const studentsWithMissingDocs = students.filter(s => s.active && hasMissingDocs(s));

      if (studentsWithMissingDocs.length === 0) {
          alert("Não há atletas ativos com documentos pendentes para notificar.");
          return;
      }

      const confirmMsg = `Deseja enviar lembretes de documentos via WhatsApp para ${studentsWithMissingDocs.length} responsáveis?\n\nREGRA DE SEGURANÇA: O sistema enviará 1 mensagem a cada 10 segundos para evitar que seu número seja bloqueado por SPAM.`;
      
      if (!confirm(confirmMsg)) return;

      setIsGenerating(true);
      let successCount = 0;

      for (let i = 0; i < studentsWithMissingDocs.length; i++) {
          const student = studentsWithMissingDocs[i];
          const phone = student.guardian.phone.replace(/\D/g, '');
          
          if (phone) {
              const missingDocs = getMissingDocsList(student);
              const docsListString = missingDocs.map(doc => `• ${doc}`).join('\n');
              const msg = `Olá *${student.guardian.name}*, aqui é da escolinha *Garotos do Martinica*! ⚽\n\nNotamos que o(a) atleta *${student.name}* está com pendências na entrega da seguinte documentação:\n\n${docsListString}\n\nPor favor, entregue o quanto antes na secretaria para regularizar a inscrição. Obrigado!`;
              
              const sent = await sendZApiMessage(phone, msg);
              if (sent) successCount++;
          }

          if (i < studentsWithMissingDocs.length - 1) {
              await new Promise(resolve => setTimeout(resolve, 10000));
          }
      }

      setIsGenerating(false);
      alert(`Processo concluído!\nEnviados com sucesso: ${successCount}\nFalhas/Sem Tel: ${studentsWithMissingDocs.length - successCount}`);
  };

  const handleBatchSendCharges = async () => {
      const debtors = students.filter(s => {
          if (!s.active) return false;
          const overdue = transactions.filter(t => t.studentId === s.id && t.type === TransactionType.INCOME && t.status === PaymentStatus.PENDING && t.date < todayStr);
          return overdue.length > 0;
      });

      if (debtors.length === 0) {
          alert("Não há atletas ativos com mensalidades em atraso para notificar.");
          return;
      }

      const confirmMsg = `Deseja enviar lembretes de cobrança via WhatsApp para ${debtors.length} responsáveis?\n\nREGRA DE SEGURANÇA: O sistema enviará 1 mensagem a cada 10 segundos para evitar que seu número seja bloqueado por SPAM.`;
      
      if (!confirm(confirmMsg)) return;

      setIsGenerating(true);
      let successCount = 0;

      // Execução serial com delay de 10s entre cada aluno
      for (let i = 0; i < debtors.length; i++) {
          const student = debtors[i];
          const overdueTxs = transactions.filter(t => t.studentId === student.id && t.type === TransactionType.INCOME && t.status === PaymentStatus.PENDING && t.date < todayStr);
          const totalDebt = overdueTxs.reduce((acc, t) => acc + t.amount, 0);
          const phone = student.guardian.phone.replace(/\D/g, '');

          if (phone) {
              let message = `Olá *${student.guardian.name}*! ⚽ Aqui é da escolinha *Garotos do Martinica*.\n\nIdentificamos as seguintes pendências para o atleta *${student.name}*:\n\n`;
              
              overdueTxs.forEach(t => {
                  message += `• *${t.description}* - R$ ${t.amount.toFixed(2)} (Venc: ${formatDate(t.date)})\n`;
              });
              
              message += `\n*TOTAL: R$ ${totalDebt.toFixed(2)}*\n\n*Pagamento via PIX (Chave Celular):* 11987019721\nNome: CLUBE DESPORTIVO MUNICIPAL JARDIM MARTINICA\n\nPor favor, realize a regularização via Portal do Aluno ou procure a secretaria para regularizar a situação. Caso já tenha pago, favor desconsiderar.\n\nAgradecemos a confiança e parceria de sempre!`;
              
              const sent = await sendZApiMessage(phone, message);
              if (sent) successCount++;
          }

          // Aguarda 10 segundos antes do próximo, exceto se for o último
          if (i < debtors.length - 1) {
              await new Promise(resolve => setTimeout(resolve, 10000));
          }
      }

      setIsGenerating(false);
      alert(`Processo concluído!\nEnviados com sucesso: ${successCount}\nFalhas/Sem Tel: ${debtors.length - successCount}`);
  };

  const handleExportExcel = () => {
      const currentYear = new Date().getFullYear();
      const data = filteredStudents.map(s => {
          const birthYear = s.birthDate ? parseInt(s.birthDate.split('-')[0]) : currentYear;
          const category = `Sub-${currentYear - birthYear}`;
          const checkDoc = (doc: any) => (typeof doc === 'boolean' ? (doc ? 'Sim' : 'Não') : (doc?.delivered ? 'Sim' : 'Não'));

          return {
              'Nome do Aluno': s.name,
              'Categoria': category,
              'Data de Nascimento': formatDate(s.birthDate),
              'Idade': calculateAge(s.birthDate),
              'RG Aluno': s.rg || '',
              'CPF Aluno': s.cpf || '',
              'Telefone Aluno': s.phone || '',
              'Posições': (s.positions || []).join(', '),
              'Vencimento Atestado': formatDate(s.medicalCertificateExpiry),
              'Responsável': s.guardian.name,
              'CPF Responsável': s.guardian.cpf || '',
              'Telefone Resp.': s.guardian.phone,
              'Email Resp.': s.guardian.email || '',
              'CEP': s.address.cep || '',
              'Rua': s.address.street || '',
              'Número': s.address.number || '',
              'Complemento': s.address.complement || '',
              'Bairro': s.address.district || '',
              'Cidade': s.address.city || '',
              'Estado': s.address.state || '',
              'Plano': plans.find(p => p.id === s.planId)?.name || 'N/A',
              'Grupos': (s.groupIds || []).map(gid => {
                  const g = groups.find(g => g.id === gid);
                  return g ? `${g.name} (${g.type === 'GAME' ? 'Jogo' : 'Treino'})` : null;
              }).filter(Boolean).join(', '),
              'Status': s.active ? 'Ativo' : 'Inativo',
              'CFA': s.competitive ? 'Sim' : 'Não',
              'Mensalidades Atrasadas': getStudentOverdueCount(s.id),
              'Doc: RG': checkDoc(s.documents.rg),
              'Doc: CPF': checkDoc(s.documents.cpf),
              'Doc: Atestado': checkDoc(s.documents.medical),
              'Doc: Endereço': checkDoc(s.documents.address),
              'Doc: Escolar': checkDoc(s.documents.school)
          };
      });
      const ws = XLSX.utils.json_to_sheet(data);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, "Alunos Completo");
      XLSX.writeFile(wb, `Alunos_Martinica_Completo_${new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' })}.xlsx`);
  };

  const handleExportPDF = () => {
      const doc = new jsPDF({ orientation: 'landscape' });
      doc.setFontSize(18);
      doc.text("Relatório Geral de Alunos - Garotos do Martinica", 14, 20);
      doc.setFontSize(10);
      doc.text(`Gerado em: ${new Date().toLocaleDateString('pt-BR')}`, 14, 28);
      
      const currentYear = new Date().getFullYear();
      const body = filteredStudents.map(s => {
          const birthYear = s.birthDate ? parseInt(s.birthDate.split('-')[0]) : currentYear;
          const category = `Sub-${currentYear - birthYear}`;
          return [
              s.name,
              category,
              calculateAge(s.birthDate),
              (s.positions || []).join(', '),
              s.rg || s.cpf || '-',
              s.guardian.name,
              s.guardian.phone,
              plans.find(p => p.id === s.planId)?.name || '-',
              s.active ? 'Ativo' : 'Inativo',
              getStudentOverdueCount(s.id) > 0 ? `Sim (${getStudentOverdueCount(s.id)})` : 'Não'
          ];
      });

      autoTable(doc, {
          startY: 35,
          head: [['Nome', 'Cat.', 'Idade', 'Posições', 'RG/CPF', 'Responsável', 'Telefone', 'Plano', 'Status', 'Atraso']],
          body: body,
          headStyles: { fillColor: [249, 115, 22] },
          styles: { fontSize: 7, cellPadding: 2 }
      });
      doc.save("Relatorio_Completo_Alunos_Martinica.pdf");
  };

  const sendDocReminder = async (student: Student) => {
    const phone = student.guardian.phone.replace(/\D/g, '');
    if (!phone) return alert("Responsável sem telefone cadastrado.");
    
    const missingDocs = getMissingDocsList(student);
    if (missingDocs.length === 0) {
        alert("Este aluno não possui documentos pendentes.");
        return;
    }

    const docsListString = missingDocs.map(doc => `• ${doc}`).join('\n');
    const msg = `Olá *${student.guardian.name}*, aqui é da escolinha *Garotos do Martinica*! ⚽\n\nNotamos que o(a) atleta *${student.name}* está com pendências na entrega da seguinte documentação:\n\n${docsListString}\n\nPor favor, entregue o quanto antes na secretaria para regularizar a inscrição. Obrigado!`;
    
    const sent = await sendZApiMessage(phone, msg);
    if (sent) alert(`Lembrete de documentos enviado para ${student.guardian.name}!`);
    else alert("Erro ao enviar mensagem via WhatsApp. Verifique as configurações no menu Financeiro.");
  };

  const sendMedicalReminder = async (student: Student) => {
    const phone = student.guardian.phone.replace(/\D/g, '');
    if (!phone) return alert("Responsável sem telefone cadastrado.");
    const date = formatDate(student.medicalCertificateExpiry);
    const msg = `Olá *${student.guardian.name}*, tudo bem? Aqui é da *Garotos do Martinica*! ⚽\n\nIdentificamos que o atestado médico do(a) atleta *${student.name}* venceu em *${date}*. \n\nA renovação do exame médico é fundamental para a segurança e continuidade do aluno nos treinos. Por favor, providencie um novo atestado.\n\nQualquer dúvida, estamos à disposição!`;
    const sent = await sendZApiMessage(phone, msg);
    if (sent) alert(`Aviso de atestado enviado para ${student.guardian.name}!`);
    else alert("Erro ao enviar via WhatsApp. Verifique as configurações no menu Financeiro.");
  };

  const handlePayTransaction = (id: string, method: PaymentMethod) => {
      // Incluímos paymentDate para garantir que o trigger de WhatsApp receba a data correta
      onUpdateTransaction({ 
          id, 
          status: PaymentStatus.PAID, 
          paymentMethod: method, 
          paymentDate: new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }) 
      });
  };

  const handleCancelTransaction = (tx: Transaction) => {
      if (confirm(`Deseja realmente cancelar/ignorar a cobrança: ${tx.description}?`)) {
          onUpdateTransaction({ id: tx.id, status: PaymentStatus.CANCELLED });
      }
  };

  const initialFormState: any = {
    name: '', birthDate: '', rg: '', cpf: '', phone: '', medicalCertificateExpiry: '', groupIds: [], planId: '', active: true, competitive: false, inactiveReason: '', enrollmentDate: '', inactivationDate: '', positions: [],
    address: { cep: '', street: '', number: '', complement: '', district: '', city: '', state: '' },
    guardian: { name: '', phone: '', email: '', cpf: '' },
    documents: { rg: { delivered: false, isDigital: false }, cpf: { delivered: false, isDigital: false }, medical: { delivered: false, isDigital: false }, address: { delivered: false, isDigital: false }, school: { delivered: false, isDigital: false } }
  };

  const [studentForm, setStudentForm] = useState(initialFormState);

  const sendChargeMessage = async (tx: Transaction) => {
      const phone = studentForm.guardian.phone.replace(/\D/g, '');
      if (!phone) { alert("Telefone indisponível."); return; }
      
      const cleanCpf = studentForm.guardian.cpf?.replace(/\D/g, '');
      if (!cleanCpf || cleanCpf.length < 11) {
          alert("Erro: O CPF do responsável é necessário para gerar o link de pagamento do Mercado Pago. Por favor, complete o cadastro.");
          return;
      }

      let finalPaymentLink = tx.paymentLink;

      // Gera um link de pagamento em tempo real caso não exista
      if (!finalPaymentLink) {
          try {
              const preference = await createMPPreference({
                  title: tx.description,
                  price: tx.amount,
                  externalReference: tx.externalReference || crypto.randomUUID(),
                  payer: {
                      name: studentForm.guardian.name,
                      email: studentForm.guardian.email || 'financeiro@martinica.com',
                      phone: studentForm.guardian.phone,
                      identification: { type: 'CPF', number: cleanCpf }
                  }
              });

              if (preference) {
                  finalPaymentLink = preference.init_point;
                  onUpdateTransaction({
                      id: tx.id,
                      paymentLink: finalPaymentLink,
                      preferenceId: preference.id
                  });
              }
          } catch (e) {
              console.error("Erro ao gerar link MP:", e);
          }
      }

      let message = `Olá *${studentForm.guardian.name}*, somos da *Garotos do Martinica*. ⚽\n\nConstatamos a pendência: *${tx.description}*\nVencimento: ${formatDate(tx.date)}\nValor: *R$ ${tx.amount.toFixed(2)}*${tx.fullAmount != null && tx.discountAmount != null && tx.date >= todayStr ? ` (pagando até o vencimento; depois R$ ${tx.fullAmount.toFixed(2)})` : ''}`;
      
      message += `\n\n*Pagamento via PIX (Chave Celular):* 11987019721\nNome: CLUBE DESPORTIVO MUNICIPAL JARDIM MARTINICA`;

      if (finalPaymentLink) {
          message += `\n\nOu, se preferir, pague via Cartão clicando no link abaixo:\n${finalPaymentLink}`;
      } else {
          message += `\n\n(Aviso: No momento, pagamentos via cartão/link estão instáveis. Por favor, utilize a chave PIX acima)`;
      }
      
      message += `\n\nObrigado!`;
      
      const sent = await sendZApiMessage(phone, message);
      if (sent) alert("Cobrança enviada com sucesso!"); else alert("Erro ao enviar via WhatsApp. Verifique as configurações.");
  };

  const sendBatchSelectedCharges = async (e?: React.MouseEvent) => {
      if (e) e.stopPropagation();
      if (selectedFinanceIds.size === 0) return;
      
      const phone = studentForm.guardian.phone.replace(/\D/g, '');
      if (!phone) { alert("Responsável sem telefone cadastrado."); return; }

      const selectedTxs = studentTransactions.filter(t => selectedFinanceIds.has(t.id));
      const totalAmount = selectedTxs.reduce((acc, t) => acc + t.amount, 0);
      
      let message = `Olá *${studentForm.guardian.name}*! ⚽ Aqui é da *Garotos do Martinica*.\n\nIdentificamos pendências para o atleta *${studentForm.name}*:\n\n`;
      
      selectedTxs.forEach(t => {
          message += `• *${t.description}* - R$ ${t.amount.toFixed(2)} (Venc: ${formatDate(t.date)})\n`;
      });
      
      message += `\n*TOTAL: R$ ${totalAmount.toFixed(2)}*\n\n*Pagamento via PIX (Chave Celular):* 11987019721\nNome: CLUBE DESPORTIVO MUNICIPAL JARDIM MARTINICA\n\nPor favor, realize a regularização via Portal do Aluno ou procure a secretaria. Caso já tenha pago, favor desconsiderar.`;
      
      const sent = await sendZApiMessage(phone, message);
      if (sent) alert(`${selectedTxs.length} cobrança(s) enviada(s) com sucesso!`);
      else alert("Erro ao enviar mensagens via WhatsApp.");
  };

  const availableCategories = useMemo(() => {
    const cats = new Set<string>(); const currentYear = new Date().getFullYear();
    students.forEach(s => { const birthYear = s.birthDate ? parseInt(s.birthDate.split('-')[0]) : currentYear; cats.add(`Sub-${currentYear - birthYear}`); });
    return Array.from(cats).sort((a, b) => parseInt(a.replace('Sub-', '')) - parseInt(b.replace('Sub-', '')));
  }, [students]);

  const toggleCategory = (cat: string) => { setSelectedCategories(prev => prev.includes(cat) ? prev.filter(c => c !== cat) : [...prev, cat]); };

  const filteredStudents = useMemo(() => {
    return students.filter(s => {
      const ms = s.name.toLowerCase().includes(searchTerm.toLowerCase()) || s.guardian.name.toLowerCase().includes(searchTerm.toLowerCase());
      
      let mage = true;
      if (ageFilter) {
          mage = calculateAge(s.birthDate).toString() === ageFilter;
      }

      let mpos = true;
      if (positionFilter !== 'ALL') {
          mpos = (s.positions || []).includes(positionFilter);
      }

      let mc = true; 
      if (selectedCategories.length > 0) { 
          const birthYear = s.birthDate ? parseInt(s.birthDate.split('-')[0]) : new Date().getFullYear(); 
          mc = selectedCategories.includes(`Sub-${ new Date().getFullYear() - birthYear}`); 
      }

      let mstat = statusFilter === 'ALL' || (statusFilter === 'ACTIVE' ? s.active : !s.active);
      let mmed = medicalFilter === 'ALL' || (medicalFilter === 'VALID' ? !isMedicalExpired(s.medicalCertificateExpiry) : isMedicalExpired(s.medicalCertificateExpiry));
      let mfin = financeFilter === 'ALL' || (financeFilter === 'DEFAULTING' ? getStudentOverdueCount(s.id) > 0 : getStudentOverdueCount(s.id) === 0);
      let mfinOk = financeFilter === 'ALL' || (financeFilter === 'OK' ? getStudentOverdueCount(s.id) === 0 : true);
      let mdoc = docsFilter === 'ALL' || (docsFilter === 'MISSING_DOCS' ? hasMissingDocs(s) : !hasMissingDocs(s));
      let mplan = planFilter === 'ALL' || s.planId === planFilter;
      let mgroup = groupFilter === 'ALL' || (groupFilter === 'NONE' ? !(s.groupIds || []).length : (s.groupIds || []).includes(groupFilter));
      let mcomp = competitiveFilter === 'ALL' || (competitiveFilter === 'YES' ? !!s.competitive : !s.competitive);
      // Menu Escolinha mostra quem não é CFA; menu CFA mostra só os CFA.
      if (!isGuardian && mode) mcomp = mcomp && (mode === 'CFA' ? !!s.competitive : !s.competitive);

      return ms && mage && mpos && mc && mstat && mmed && mfin && mfinOk && mdoc && mplan && mgroup && mcomp;
    }).sort((a, b) => a.name.localeCompare(b.name));
  }, [students, searchTerm, ageFilter, positionFilter, selectedCategories, statusFilter, medicalFilter, financeFilter, docsFilter, planFilter, groupFilter, competitiveFilter]);

  const hasActiveFilters = !!searchTerm || !!ageFilter || positionFilter !== 'ALL' || selectedCategories.length > 0 || statusFilter !== 'ALL' || medicalFilter !== 'ALL' || financeFilter !== 'ALL' || docsFilter !== 'ALL' || planFilter !== 'ALL' || groupFilter !== 'ALL' || competitiveFilter !== 'ALL';

  const clearFilters = () => {
    setSearchTerm(''); setAgeFilter(''); setPositionFilter('ALL'); setSelectedCategories([]);
    setStatusFilter('ALL'); setMedicalFilter('ALL'); setFinanceFilter('ALL'); setDocsFilter('ALL'); setPlanFilter('ALL'); setGroupFilter('ALL'); setCompetitiveFilter('ALL');
  };

  const startCamera = async () => {
    setIsCameraOpen(true);
    try { const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user' } }); if (videoRef.current) videoRef.current.srcObject = stream; } 
    catch (error) { alert("Sem acesso à câmera."); setIsCameraOpen(false); }
  };

  const stopCamera = () => { 
    if (videoRef.current && videoRef.current.srcObject) {
      const stream = videoRef.current.srcObject as MediaStream;
      stream.getTracks().forEach(t => t.stop());
      videoRef.current.srcObject = null;
    }
    setIsCameraOpen(false); 
  };

  const capturePhoto = () => {
    if (videoRef.current && canvasRef.current) {
      const context = canvasRef.current.getContext('2d');
      if (context) { 
        context.drawImage(videoRef.current, 0, 0, 300, 300); 
        setCapturedImage(canvasRef.current.toDataURL('image/jpeg')); 
        stopCamera(); 
      }
    }
  };

  const handlePhotoFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      const reader = new FileReader();
      reader.onloadend = () => {
        setCapturedImage(reader.result as string);
      };
      reader.readAsDataURL(file);
    }
  };

  const handleOpenNew = () => { setEditingId(null); setStudentForm({ ...initialFormState, groupIds: [], positions: [], enrollmentDate: todayStr, competitive: mode === 'CFA' }); setCapturedImage(null); setActiveTab('DETAILS'); setSelectedFinanceIds(new Set()); setIsModalOpen(true); };

  const handleOpenEdit = (student: Student) => {
      setEditingId(student.id);
      const normalizeDocs = (docs: any) => {
          if (!docs) return initialFormState.documents;
          const newDocs: any = {};
          ['rg', 'cpf', 'medical', 'address', 'school'].forEach(k => { const v = docs[k]; newDocs[k] = typeof v === 'boolean' ? { delivered: v, isDigital: false } : v || { delivered: false, isDigital: false }; });
          return newDocs;
      };
      setStudentForm({ 
          ...student, 
          groupIds: Array.isArray(student.groupIds) ? student.groupIds : [], 
          positions: Array.isArray(student.positions) ? student.positions : [],
          documents: normalizeDocs(student.documents) 
      });
      setCapturedImage(student.photoUrl || null); setActiveTab('DETAILS'); setSelectedFinanceIds(new Set()); setIsModalOpen(true);
  };

  const handleOpenHistory = (student: Student) => { handleOpenEdit(student); setActiveTab('FINANCE'); };
  const handleOpenAttendance = (student: Student) => { handleOpenEdit(student); setActiveTab('ATTENDANCE'); };
  const handleOpenOccurrences = (student: Student) => { handleOpenEdit(student); setActiveTab('OCCURRENCES'); };

  // Abre a ficha de um aluno vinda de outra tela (ex.: Estatísticas → cobranças em aberto).
  const openedFromNavRef = useRef<any>(null);
  useEffect(() => {
    if (!initialOpen?.studentId || openedFromNavRef.current === initialOpen) return;
    const student = students.find(s => s.id === initialOpen.studentId);
    if (!student) return; // espera os alunos carregarem
    openedFromNavRef.current = initialOpen;
    handleOpenEdit(student);
    setActiveTab(initialOpen.tab || 'DETAILS');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialOpen, students]);

  const handleOpenEvaluateModal = (e: React.MouseEvent, studentId: string) => {
    e.stopPropagation();
    setEvalData({
      studentId,
      habilidade: 3,
      tomadaDecisao: 3,
      coordenacaoMovimentacao: 3,
      comportamento: 3,
      disciplina: 3,
      comprometimento: 3
    });
    setShowEvaluateModal(true);
  };

  const handleEvaluateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!evalData || !evalData.studentId) return;

    const currentYear = new Date().getFullYear();
    const currentMonth = new Date().getMonth() + 1;
    const title = `Avaliação Mensal - ${currentMonth.toString().padStart(2, '0')}/${currentYear}`;
    
    // Find if there's already a monthly evaluation activity for this month
    const existingActivity = activities.find(a => a.type === 'MONTHLY_EVALUATION' && a.title === title);

    if (existingActivity) {
      const evals = [...(existingActivity.evaluations || [])];
      const idx = evals.findIndex(ev => ev.studentId === evalData.studentId);
      if (idx >= 0) {
        evals[idx] = evalData;
      } else {
        evals.push(evalData);
      }
      await onUpdateActivity({ ...existingActivity, evaluations: evals });
    } else {
      await onAddActivity({
        title,
        type: 'MONTHLY_EVALUATION',
        date: new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }),
        startTime: '00:00',
        endTime: '23:59',
        attendance: [],
        evaluations: [evalData]
      });
    }

    setShowEvaluateModal(false);
    setEvalData(null);
  };

  const handleOpenAddOccurrence = (e: React.MouseEvent, student: Student) => {
    e.stopPropagation();
    setNewOccurrence({ description: '', date: new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }), studentId: student.id });
    setShowOccurrenceModal(true);
  };

  const handleSaveOccurrence = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newOccurrence.description && newOccurrence.studentId) {
        const ok = await onAddOccurrence(newOccurrence.studentId, newOccurrence.description, newOccurrence.date);
        if (ok) {
            alert("Ocorrência registrada e enviada!");
            setShowOccurrenceModal(false);
        } else {
            alert("Erro ao salvar ocorrência.");
        }
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault(); if(isGuardian) return; 
    const studentData = { ...studentForm, photoUrl: capturedImage || `https://ui-avatars.com/api/?name=${encodeURIComponent(studentForm.name)}&background=random&color=fff&size=200` };
    if (editingId) {
      onUpdateStudent({ ...studentData, id: editingId } as Student);
    } else {
      onAddStudent(studentData);
      
      // Send Welcome Message via WhatsApp (WhatsApp)
      if (studentData.guardian?.phone) {
        const phone = studentData.guardian.phone.replace(/\D/g, '');
        if (phone) {
          const message = `Olá, ${studentData.guardian.name || 'Responsável'}! ⚽\n\nSeja muito bem-vindo(a) à família *Escolinha de Futebol Garotos do Martinica*! Estamos muito felizes em ter o(a) ${studentData.name} com a gente. 🎉\n\nPara facilitar o acompanhamento do desenvolvimento, pagamentos e agenda de treinos, disponibilizamos o nosso *Portal do Aluno*.\n\n📱 *Acesse o Portal do Aluno aqui:*\nhttps://escolinha.martinicaoficial.com.br\n\n🎥 *Veja como utilizar o portal neste vídeo rápido:*\nhttps://youtu.be/xT-F6DrgkSI\n\nSe tiver qualquer dúvida, estamos à disposição no nosso WhatsApp oficial:\n📞 *(11) 98701-9721*\n\nUm grande abraço,\nEquipe Garotos do Martinica 🏆`;
          
          sendZApiMessage(phone, message).then(sent => {
            if (!sent) {
              console.error("Falha ao enviar mensagem de boas-vindas via WhatsApp.");
            } else {
              // Send poll after welcome message
              const pollQuestion = "O objetivo do seu filho na escolinha é:";
              const pollOptions = [
                "Diversão",
                "Atividade Física",
                "Ser Jogador de Futebol"
              ];
              sendZApiPoll(phone, pollQuestion, pollOptions, 1).then(pollSent => {
                if (!pollSent) console.error("Falha ao enviar enquete via WhatsApp.");
              });
            }
          });
        }
      }
    }
    setIsModalOpen(false); setCapturedImage(null); setEditingId(null); setStudentForm(initialFormState); setSelectedFinanceIds(new Set());
  };

  const handleSaveManualCharge = (e: React.FormEvent) => {
    e.preventDefault();
    if (manualCharge.description && manualCharge.amount > 0 && editingId) {
      if (editingChargeId) {
        onUpdateTransaction({ 
          id: editingChargeId, 
          description: manualCharge.description, 
          amount: manualCharge.amount, 
          date: manualCharge.date 
        });
      } else {
        onAddTransaction({ ...manualCharge, type: TransactionType.INCOME, status: PaymentStatus.PENDING, studentId: editingId, paymentMethod: PaymentMethod.CASH });
      }
      setShowChargeModal(false); 
      setEditingChargeId(null);
      setManualCharge({ description: '', amount: 0, date: new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }) });
    }
  };

  const handleOpenEditCharge = (e: React.MouseEvent, tx: Transaction) => {
      e.stopPropagation();
      setEditingChargeId(tx.id);
      setManualCharge({ 
          description: tx.description, 
          amount: tx.amount, 
          date: tx.date 
      });
      setShowChargeModal(true);
  };

  const toggleFinanceSelection = (id: string) => {
      const next = new Set(selectedFinanceIds); if (next.has(id)) next.delete(id); else next.add(id); setSelectedFinanceIds(next);
  };

  // PIX do Mercado Pago para uma ou várias cobranças em aberto (vencidas ou a vencer).
  const initiatePixPayment = async (txId?: string) => {
      const ids = txId ? [txId] : Array.from(selectedFinanceIds);
      const sel = transactions.filter(t => ids.includes(t.id) && t.status === PaymentStatus.PENDING && t.type === TransactionType.INCOME);
      if (!sel.length) return;

      const cleanedCpf = (studentForm.guardian.cpf || '').replace(/\D/g, '');
      if (cleanedCpf.length !== 11) {
          alert("Para gerar o PIX é preciso o CPF do responsável (11 dígitos) no cadastro do atleta. Fale com a escolinha para completar o cadastro.");
          return;
      }

      setPixLoading(true); setShowPixModal(true); setPixData(null); setPixPaid(false); setPixTxIds(sel.map(t => t.id));
      try {
          const today = todaySP();
          // Mensalidade com desconto: até o vencimento vale o desconto; depois, o valor integral.
          for (const t of sel) {
              const eff = effectiveAmount(t, today);
              if (Math.abs(eff - t.amount) > 0.001) await supabase.from('transactions').update({ amount: eff }).eq('id', t.id);
          }
          const amount = sel.reduce((a, t) => a + effectiveAmount(t, today), 0);
          const ref = newPixRef();
          // Liga as cobranças escolhidas ao código PIX (sem mexer na referência original da cobrança).
          const { error: linkError } = await supabase.from('transactions').update({ pix_ref: ref }).in('id', sel.map(t => t.id));
          if (linkError) {
              alert(/pix_ref/i.test(linkError.message || '')
                  ? 'O pagamento por PIX ainda não foi ativado. Peça à escolinha para executar o arquivo add_pix_ref.sql no Supabase.'
                  : `Não foi possível preparar o pagamento: ${linkError.message}`);
              setShowPixModal(false);
              return;
          }
          const description = sel.length === 1 ? sel[0].description : `${sel.length} cobranças - ${studentForm.name}`;
          const result = await createPixPayment({
              title: description,
              price: Number(amount.toFixed(2)),
              externalReference: ref,
              payer: {
                  name: studentForm.guardian.name,
                  email: studentForm.guardian.email,
                  phone: studentForm.guardian.phone,
                  identification: { type: 'CPF', number: cleanedCpf }
              }
          });
          if (result) setPixData({ ...result, total: amount, items: sel.map(t => ({ description: t.description, amount: effectiveAmount(t, today) })) });
          else {
              alert("Não foi possível gerar o PIX agora. Confira o CPF do responsável e tente novamente.");
              setShowPixModal(false);
          }
      } catch (error) {
          alert("Erro de comunicação com o Mercado Pago. Tente novamente.");
          setShowPixModal(false);
      } finally {
          setPixLoading(false);
      }
  };

  const confirmPixPaymentSuccess = () => { setSelectedFinanceIds(new Set()); setShowPixModal(false); setPixData(null); setPixTxIds([]); setPixPaid(false); };
  const copyPixCode = () => { if (pixData?.qrCode) { navigator.clipboard.writeText(pixData.qrCode); alert("Código PIX Copiado!"); } };

  const studentTransactions = useMemo(() => {
    const txs = transactions
      .filter(t => t.studentId === editingId)
      .sort((a, b) => b.date.localeCompare(a.date)); // Sort descending (newest first)
    console.log(`Student ${editingId} has ${txs.length} transactions`);
    return txs;
  }, [transactions, editingId]);
  const selectedTotal = studentTransactions.filter(t => selectedFinanceIds.has(t.id)).reduce((acc, t) => acc + effectiveAmount(t, todayStr), 0);

  const studentActivities = activities.filter(a => editingId && (a.groupId && (studentForm.groupIds || []).includes(a.groupId) || a.participants?.includes(editingId) || a.attendance?.includes(editingId))).sort((a, b) => new Date(b.date + 'T' + b.startTime).getTime() - new Date(a.date).getTime());

  // Atividades filtradas por mês, ano e que já aconteceram (histórico)
  const filteredStudentActivities = useMemo(() => {
    return studentActivities.filter(act => {
      const actDate = act.date; // YYYY-MM-DD
      const d = new Date(act.date + 'T00:00:00');
      
      const matchesMonth = attendanceMonth === -1 || d.getMonth() === attendanceMonth;
      const matchesYear = d.getFullYear() === attendanceYear;
      const isPast = actDate <= todayStr;
      
      return matchesMonth && matchesYear && isPast;
    });
  }, [studentActivities, attendanceMonth, attendanceYear, todayStr]);

  const studentOccurrences = useMemo(() => {
      return occurrences.filter(o => o.studentId === editingId).sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
  }, [occurrences, editingId]);

  const updateDoc = (field: string, sub: 'delivered' | 'isDigital', val: boolean) => {
      setStudentForm((prev: any) => { const d = (prev.documents as any)[field] || { delivered: false, isDigital: false }; return { ...prev, documents: { ...prev.documents, [field]: { ...d, [sub]: val } } }; });
  };

  const toggleGroupSelection = (gid: string) => {
      setStudentForm((prev: any) => { const g = prev.groupIds || []; return { ...prev, groupIds: g.includes(gid) ? g.filter((id: any) => id !== gid) : [...g, gid] }; });
  };

  const togglePositionSelection = (pos: string) => {
      setStudentForm((prev: any) => { 
          const currentPositions = prev.positions || [];
          return { 
              ...prev, 
              positions: currentPositions.includes(pos) 
                ? currentPositions.filter((p: any) => p !== pos) 
                : [...currentPositions, pos] 
          }; 
      });
  };

  const fetchAddressByCep = async (cep: string) => {
    const cleanCep = cep.replace(/\D/g, ''); if (cleanCep.length !== 8) return;
    setIsLoadingCep(true);
    try {
        const response = await fetch(`https://viacep.com.br/ws/${cleanCep}/json/`);
        const data = await response.json();
        if (!data.erro) setStudentForm((prev: any) => ({ ...prev, address: { ...prev.address, street: data.logradouro, district: data.bairro, city: data.localidade, state: data.uf, cep: cep } }));
        else alert('CEP não encontrado.');
    } catch (error) { alert('Erro ao buscar CEP.'); } finally { setIsLoadingCep(false); }
  };

  const monthsList = [
    { value: 0, label: 'Janeiro' }, { value: 1, label: 'Fevereiro' }, { value: 2, label: 'Março' },
    { value: 3, label: 'Abril' }, { value: 4, label: 'Maio' }, { value: 5, label: 'Junho' },
    { value: 6, label: 'Julho' }, { value: 7, label: 'Agosto' }, { value: 8, label: 'Setembro' },
    { value: 9, label: 'Outubro' }, { value: 10, label: 'Novembro' }, { value: 11, label: 'Dezembro' }
  ];

  const currentYear = new Date().getFullYear();
  const yearsList = Array.from({ length: 5 }, (_, i) => currentYear - 2 + i);

  const handleExportAttendanceExcel = () => {
    if (!filteredStudentActivities.length) {
      alert("Não há dados para exportar.");
      return;
    }

    const student = students.find(s => s.id === editingId);
    const studentName = student ? student.name : "Aluno";
    
    const data = filteredStudentActivities.map(act => {
      const isPresent = (act.attendance || []).includes(editingId!);
      const goals = act.scorers?.filter(s => s === editingId).length || 0;
      
      return {
        "Data": formatDate(act.date),
        "Hora": act.type !== 'GAME' && act.endTime ? `${act.startTime} às ${act.endTime}` : act.startTime,
        "Tipo": act.type === 'GAME' ? 'Jogo' : 'Treino',
        "Atividade": act.title,
        "Status": isPresent ? 'Presença' : 'Falta',
        "Gols": goals > 0 ? goals : '-'
      };
    });

    const worksheet = XLSX.utils.json_to_sheet(data);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, "Frequência");
    
    const fileName = `Frequencia_${studentName}_${attendanceMonth === -1 ? 'Todos' : monthsList.find(m => m.value === attendanceMonth)?.label}_${attendanceYear}.xlsx`;
    
    XLSX.writeFile(workbook, fileName);
  };

  const handleSendAttendanceReport = async () => {
      const student = students.find(s => s.id === editingId);
      if (!student) return;
      const stats = calculateStudentStats(student, attendanceMonth, attendanceYear);
      await sendReport(student, stats);
      alert("Relatório individual enviado!");
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
        <h2 className="text-xl md:text-2xl font-bold text-gray-800">{isGuardian ? 'Meus Filhos' : mode === 'CFA' ? 'CFA — Atletas' : 'Escolinha — Alunos e Responsáveis'}</h2>
        {!isGuardian && (
            <div className="grid grid-cols-2 sm:flex sm:flex-wrap gap-2 w-full md:w-auto">
                <button onClick={() => handleManualTuitionGen()} disabled={isGenerating} className="justify-center flex items-center gap-2 bg-gray-700 text-white px-3 py-2 rounded-lg hover:bg-gray-800 transition-colors shadow-sm text-xs sm:text-sm disabled:opacity-50">
                    {isGenerating ? <Loader2 className="w-4 h-4 animate-spin" /> : <Calculator className="w-4 h-4" />}
                    <span>Mensalidades</span>
                </button>
                <button onClick={handleBatchSendCharges} disabled={isGenerating} className="justify-center flex items-center gap-2 bg-purple-600 text-white px-3 py-2 rounded-lg hover:bg-purple-700 transition-colors shadow-sm text-xs sm:text-sm disabled:opacity-50">
                    {isGenerating ? <Loader2 className="w-4 h-4 animate-spin" /> : <Zap className="w-4 h-4" />}
                    <span>Cobrar Dívidas</span>
                </button>
                <button onClick={handleBatchSendDocReminders} disabled={isGenerating} className="justify-center flex items-center gap-2 bg-orange-600 text-white px-3 py-2 rounded-lg hover:bg-orange-700 transition-colors shadow-sm text-xs sm:text-sm disabled:opacity-50">
                    {isGenerating ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileWarning className="w-4 h-4" />}
                    <span>Cobrar Docs</span>
                </button>
                <button onClick={handleExportExcel} className="justify-center flex items-center gap-2 bg-green-600 text-white px-3 py-2 rounded-lg hover:bg-green-700 transition-colors shadow-sm text-xs sm:text-sm"><Download className="w-4 h-4" /><span>Excel</span></button>
                <button onClick={handleExportPDF} className="justify-center flex items-center gap-2 bg-red-600 text-white px-3 py-2 rounded-lg hover:bg-red-700 transition-colors shadow-sm text-xs sm:text-sm"><FileText className="w-4 h-4" /><span>PDF</span></button>
                {currentUser?.role === UserRole.ADMIN && (
                    <button onClick={handleBatchSendReports} disabled={isGenerating} className="justify-center flex items-center gap-2 bg-blue-600 text-white px-3 py-2 rounded-lg hover:bg-blue-700 transition-colors shadow-sm text-xs sm:text-sm disabled:opacity-50">
                        {isGenerating ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                        <span>Relatórios</span>
                    </button>
                )}
                <button onClick={handleOpenNew} className="col-span-2 justify-center flex items-center gap-2 bg-primary-600 text-white px-4 py-2 rounded-lg hover:bg-primary-700 transition-colors shadow-sm text-xs sm:text-sm"><Plus className="w-4 h-4" /><span>Novo Aluno</span></button>
            </div>
        )}
      </div>

      {!isGuardian && (
        <div className="bg-white p-4 rounded-xl shadow-sm border border-gray-100 flex flex-col gap-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-4">
                <div className="lg:col-span-2 relative">
                    <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400 w-5 h-5" />
                    <input type="text" placeholder="Buscar atleta ou responsável..." className="w-full pl-10 pr-4 py-2 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500 transition-shadow" value={searchTerm} onChange={(e) => setSearchTerm(e.target.value)} />
                </div>
                <div className="lg:col-span-1 relative">
                    <input type="number" placeholder="Idade" className="w-full px-3 py-2 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500 transition-shadow" value={ageFilter} onChange={(e) => setAgeFilter(e.target.value)} />
                </div>
                <div className="lg:col-span-2 relative">
                    <Target className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400 w-4 h-4" />
                    <select className="w-full pl-9 pr-4 py-2 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500 transition-shadow bg-white text-gray-600 text-sm" value={positionFilter} onChange={(e) => setPositionFilter(e.target.value)}>
                        <option value="ALL">Posição: Todas</option>
                        {positionsList.map(pos => <option key={pos} value={pos}>{pos}</option>)}
                    </select>
                </div>
                <div className="lg:col-span-2 relative" ref={categoryDropdownRef}>
                    <div className="w-full pl-3 pr-4 py-2 border border-gray-200 rounded-lg bg-white text-gray-600 text-sm cursor-pointer flex items-center justify-between hover:border-primary-300 transition-colors" onClick={() => setIsCategoryDropdownOpen(!isCategoryDropdownOpen)}>
                        <div className="flex items-center gap-2 overflow-hidden truncate">
                            <Layers className="w-4 h-4 flex-shrink-0" />
                            <span className="truncate">{selectedCategories.length > 0 ? `${selectedCategories.length} Sel.` : 'Categorias'}</span>
                        </div>
                        <ChevronDown className={`w-4 h-4 transition-transform ${isCategoryDropdownOpen ? 'rotate-180' : ''}`} />
                    </div>
                    {isCategoryDropdownOpen && (
                        <div className="absolute top-full left-0 w-full mt-1 bg-white border border-gray-200 rounded-lg shadow-xl z-20 max-h-60 overflow-y-auto p-1 animate-in fade-in zoom-in-95 duration-100">
                            <div className="p-2 text-xs text-gray-400 font-medium uppercase tracking-wider border-b border-gray-50 mb-1">Categorias</div>
                            {availableCategories.map(cat => (
                                <label key={cat} className="flex items-center gap-2 p-2 hover:bg-primary-50 rounded-md cursor-pointer text-sm transition-colors">
                                    <input type="checkbox" checked={selectedCategories.includes(cat)} onChange={() => toggleCategory(cat)} className="rounded border-gray-300 text-primary-600 focus:ring-primary-500 w-4 h-4" />
                                    <span>{cat}</span>
                                </label>
                            ))}
                            {selectedCategories.length > 0 && (
                                <button onClick={() => { setSelectedCategories([]); setIsCategoryDropdownOpen(false); }} className="w-full text-center text-xs text-red-500 hover:bg-red-50 p-2 rounded mt-1 border-t border-gray-50">Limpar</button>
                            )}
                        </div>
                    )}
                </div>
                <div className="lg:col-span-2 relative">
                    <Ticket className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400 w-4 h-4" />
                    <select className="w-full pl-9 pr-4 py-2 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500 transition-shadow bg-white text-gray-600 text-sm" value={planFilter} onChange={(e) => setPlanFilter(e.target.value)}>
                        <option value="ALL">Plano: Todos</option>
                        {plans.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                    </select>
                </div>
                <div className="lg:col-span-2 relative">
                    <ShieldCheck className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400 w-5 h-5" />
                    <select className="w-full pl-9 pr-4 py-2 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500 transition-shadow bg-white text-gray-600 text-sm" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
                        <option value="ALL">Status: Todos</option>
                        <option value="ACTIVE">Ativos</option>
                        <option value="INACTIVE">Inativos</option>
                    </select>
                </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-4">
                {!mode && (
                <div className="lg:col-span-2 relative">
                    <Trophy className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400 w-4 h-4" />
                    <select className="w-full pl-9 pr-4 py-2 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500 transition-shadow bg-white text-gray-600 text-sm" value={competitiveFilter} onChange={(e) => setCompetitiveFilter(e.target.value)}>
                        <option value="ALL">CFA: Todos</option>
                        <option value="YES">CFA</option>
                        <option value="NO">Escolinha</option>
                    </select>
                </div>
                )}
                <div className="lg:col-span-3 relative">
                    <UsersRound className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400 w-4 h-4" />
                    <select className="w-full pl-9 pr-4 py-2 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500 transition-shadow bg-white text-gray-600 text-sm" value={groupFilter} onChange={(e) => setGroupFilter(e.target.value)}>
                        <option value="ALL">Grupo: Todos</option>
                        {[...groups].sort((a, b) => a.name.localeCompare(b.name)).map(g => <option key={g.id} value={g.id}>{g.name} ({g.type === 'GAME' ? 'Jogo' : 'Treino'})</option>)}
                        <option value="NONE">Sem grupo</option>
                    </select>
                </div>
                <div className="lg:col-span-2 relative">
                    <Wallet className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400 w-5 h-5" />
                    <select className="w-full pl-9 pr-4 py-2 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500 transition-shadow bg-white text-gray-600 text-sm" value={financeFilter} onChange={(e) => setFinanceFilter(e.target.value)}>
                        <option value="ALL">Financeiro: Todos</option>
                        <option value="DEFAULTING">Inadimplentes</option>
                        <option value="OK">Em dia</option>
                    </select>
                </div>
                <div className="lg:col-span-2 relative">
                    <FolderCheck className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400 w-5 h-5" />
                    <select className="w-full pl-9 pr-2 py-2 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500 transition-shadow bg-white text-gray-600 text-sm" value={docsFilter} onChange={(e) => setDocsFilter(e.target.value)}>
                        <option value="ALL">Docs: Todos</option>
                        <option value="MISSING_DOCS">Docs: Pendentes</option>
                        <option value="OK">Docs: OK</option>
                    </select>
                </div>
                <div className="lg:col-span-2 relative">
                    <HeartPulse className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400 w-4 h-4" />
                    <select className="w-full pl-9 pr-2 py-2 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500 transition-shadow bg-white text-gray-600 text-sm" value={medicalFilter} onChange={(e) => setMedicalFilter(e.target.value)}>
                        <option value="ALL">Médico: Todos</option>
                        <option value="VALID">Atestado OK</option>
                        <option value="EXPIRED">Vencido</option>
                    </select>
                </div>
            </div>
            <div className={`flex items-center justify-between gap-2 text-sm rounded-lg px-3 py-2 ${hasActiveFilters ? 'bg-primary-50 text-primary-800' : 'bg-gray-50 text-gray-600'}`}>
                <span>
                    {hasActiveFilters ? 'Filtro aplicado: ' : 'Total: '}
                    <strong>{filteredStudents.length}</strong> {filteredStudents.length === 1 ? 'aluno' : 'alunos'}
                    {hasActiveFilters && <> de {students.length}</>}
                </span>
                {hasActiveFilters && (
                    <button onClick={clearFilters} className="flex items-center gap-1 text-xs font-bold text-primary-700 hover:text-primary-900"><X className="w-3 h-3" /> Limpar filtros</button>
                )}
            </div>
        </div>
      )}

      {/* VISUALIZAÇÃO MOBILE/TABLET EM CARDS (Até LG - 1024px) */}
      <div className="lg:hidden space-y-4">
          {filteredStudents.map((student) => {
              const { overdueCount, birthYear, overdueBorderClass, overdueBadgeClass } = studentDerivedData[student.id];
              const groupBadges = (student.groupIds || []).map(gid => {
                  const g = groups.find(g => g.id === gid);
                  return g ? { name: g.name, type: g.type } : null;
              }).filter(Boolean);
              
              return (
                  <div key={student.id} className={`bg-white p-4 rounded-xl shadow-sm border transition-all ${overdueBorderClass}`}>
                      <div className="flex items-start justify-between gap-3 mb-4">
                          <div className="flex items-center gap-3">
                              <img src={student.photoUrl} alt="" className="w-14 h-14 rounded-full object-cover bg-gray-200 border-2 border-white shadow-sm" />
                              <div>
                                  <h4 className="font-bold text-gray-900 text-base leading-tight">{student.name}</h4>
                                  <span className="text-xs text-gray-500 font-medium">Sub-{currentYear - birthYear} • {calculateAge(student.birthDate)} anos</span>
                              </div>
                          </div>
                          <div className="flex flex-col items-end gap-1">
                              <span className={`px-2 py-1 rounded-full text-[10px] font-black uppercase border ${student.active ? 'bg-green-100 text-green-700 border-green-200' : 'bg-red-100 text-red-700 border-red-200'}`}>
                                  {student.active ? 'Ativo' : 'Inat.'}
                              </span>
                              {student.competitive && (
                                  <span className="px-2 py-1 rounded-full text-[10px] font-black uppercase border bg-amber-100 text-amber-700 border-amber-200 flex items-center gap-1"><Trophy className="w-3 h-3" /> CFA</span>
                              )}
                          </div>
                      </div>

                      <div className="grid grid-cols-1 gap-2 mb-4">
                          <div className="flex items-center gap-2 text-xs">
                              <UserIcon className="w-3.5 h-3.5 text-gray-400" />
                              <span className="text-gray-600 font-bold">{student.guardian.name}</span>
                              {student.guardian.phone && (
                                  <a href={`https://wa.me/55${student.guardian.phone.replace(/\D/g, '')}`} target="_blank" rel="noopener noreferrer" className="bg-green-50 text-white p-1 rounded-md ml-auto">
                                      <MessageCircle className="w-3 h-3 text-green-600" />
                                  </a>
                              )}
                          </div>
                          <div className="flex items-center gap-2 text-[11px]">
                              <Target className="w-3.5 h-3.5 text-gray-400" />
                              <span className="text-gray-500 truncate">{(student.positions || []).join(', ') || 'N/A'}</span>
                          </div>
                          <div className="flex items-center gap-2 text-[11px] flex-wrap">
                              <Layers className="w-3.5 h-3.5 text-gray-400" />
                              {groupBadges.length > 0 ? groupBadges.map((g: any, i: number) => (
                                  <span key={i} className={`px-1.5 py-0.5 rounded text-[9px] font-bold uppercase tracking-wider ${g.type === 'GAME' ? 'bg-green-100 text-green-700' : 'bg-blue-100 text-blue-700'}`}>
                                      {g.name}
                                  </span>
                              )) : <span className="text-gray-500">Sem Grupo</span>}
                          </div>
                      </div>

                      <div className="flex flex-wrap gap-2 mb-4 border-t border-gray-50 pt-3">
                          {overdueCount > 0 && (
                              <span className={`${overdueBadgeClass} text-[10px] px-2 py-1 rounded-lg font-black border border-black/5 flex items-center gap-1 animate-pulse`}>
                                  <AlertTriangle className="w-3 h-3" /> {overdueCount} MENSALIDADES ATRASADAS
                              </span>
                          )}
                          {hasMissingDocs(student) && !isGuardian && (
                              <button onClick={() => sendDocReminder(student)} className="bg-orange-100 text-orange-700 text-[10px] px-2 py-1 rounded-lg font-black border border-orange-200 flex items-center gap-1">
                                  <FileWarning className="w-3 h-3" /> DOCS PENDENTES
                              </button>
                          )}
                          {isMedicalExpired(student.medicalCertificateExpiry) && !isGuardian && (
                              <button onClick={() => sendMedicalReminder(student)} className="bg-orange-100 text-orange-700 text-[10px] px-2 py-1 rounded-lg font-black border border-orange-200 flex items-center gap-1">
                                  <HeartPulse className="w-3 h-3" /> ATESTADO VENCIDO
                              </button>
                          )}
                      </div>

                      <div className="flex items-center gap-2 overflow-x-auto pb-2">
                          <button onClick={() => handleGenerateContract(student)} className="flex-shrink-0 flex items-center justify-center gap-2 bg-gray-50 text-gray-700 p-2 rounded-lg text-xs font-bold border border-gray-200"><Printer className="w-3.5 h-3.5" /></button>
                          <button onClick={() => handleOpenAttendance(student)} className="flex-shrink-0 flex items-center justify-center gap-2 bg-purple-50 text-purple-700 p-2 rounded-lg text-xs font-bold border border-purple-100"><CalendarCheck className="w-3.5 h-3.5" /></button>
                          <button onClick={() => handleOpenHistory(student)} className={`flex-shrink-0 flex items-center justify-center gap-2 p-2 rounded-lg text-xs font-bold border ${overdueCount > 0 ? 'bg-gray-800 text-white' : 'bg-blue-50 text-blue-700 border-blue-100'}`}><History className="w-3.5 h-3.5" /></button>
                          {!isGuardian && <button onClick={(e) => handleOpenAddOccurrence(e, student)} className="flex-shrink-0 flex items-center justify-center gap-2 bg-orange-50 text-orange-700 p-2 rounded-lg text-xs font-bold border border-orange-100"><MessageSquareWarning className="w-3.5 h-3.5" /></button>}
                          <button onClick={() => handleOpenEdit(student)} className="flex-shrink-0 flex items-center justify-center gap-2 bg-gray-50 text-gray-700 p-2 rounded-lg text-xs font-bold border border-gray-200">{isGuardian ? <UserIcon className="w-3.5 h-3.5" /> : <Edit className="w-3.5 h-3.5" />}</button>
                      </div>
                  </div>
              );
          })}
          {filteredStudents.length === 0 && (
              <div className="p-12 text-center text-gray-400 bg-white rounded-xl border border-dashed"><Calculator className="w-10 h-10 mx-auto mb-2 opacity-20" /><p>Nenhum atleta encontrado.</p></div>
          )}
      </div>

      {/* VISUALIZAÇÃO DESKTOP (Somente em telas grandes LG+ - 1024px) */}
      <div className="hidden lg:block bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden">
         <div className="overflow-x-auto min-w-0">
          <table className="w-full text-left border-collapse min-w-[1000px]">
            <thead>
              <tr className="bg-gray-50 border-b border-gray-100">
                <th className="px-6 py-4 text-xs font-semibold text-gray-500 uppercase tracking-wider">Aluno</th>
                <th className="px-6 py-4 text-xs font-semibold text-gray-500 uppercase tracking-wider">Categoria</th>
                <th className="px-6 py-4 text-xs font-semibold text-gray-500 uppercase tracking-wider">Posição</th>
                <th className="px-6 py-4 text-xs font-semibold text-gray-500 uppercase tracking-wider">Grupos</th>
                <th className="px-6 py-4 text-xs font-semibold text-gray-500 uppercase tracking-wider">Responsável</th>
                <th className="px-6 py-4 text-xs font-semibold text-gray-500 uppercase tracking-wider">Status</th>
                <th className="px-6 py-4 text-xs font-semibold text-gray-500 uppercase tracking-wider text-right">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {filteredStudents.map((student) => {
                const groupBadges = (student.groupIds || []).map(gid => {
                    const g = groups.find(g => g.id === gid);
                    return g ? { name: g.name, type: g.type } : null;
                }).filter(Boolean);
                const overdueCount = getStudentOverdueCount(student.id);
                const currentYear = new Date().getFullYear(); const birthYear = student.birthDate ? parseInt(student.birthDate.split('-')[0]) : currentYear;
                
                // Definir cor da linha conforme número de atrasos
                const rowBgClass = overdueCount >= 3 
                    ? 'bg-red-50 hover:bg-red-100/80' 
                    : overdueCount === 2 
                    ? 'bg-orange-50 hover:bg-orange-100/80' 
                    : overdueCount === 1 
                    ? 'bg-red-50/30 hover:bg-red-50/60' 
                    : 'hover:bg-gray-50';

                const overdueBadgeClass = overdueCount >= 3
                    ? 'bg-red-600 text-white'
                    : overdueCount === 2
                    ? 'bg-orange-500 text-white'
                    : 'bg-red-100 text-red-600 border-red-200';

                return (
                  <tr key={student.id} className={`transition-colors ${rowBgClass}`}>
                    <td className="px-6 py-4">
                      <div className="flex items-center gap-3">
                        <img src={student.photoUrl} alt="" className="w-10 h-10 rounded-full object-cover bg-gray-200" />
                        <div>
                          <div className="font-medium text-gray-900 flex items-center gap-2">
                              {student.name}
                              {overdueCount > 0 && (<span className={`${overdueBadgeClass} text-[10px] px-1.5 py-0.5 rounded-full font-bold border flex items-center gap-1 shadow-sm`}><AlertTriangle className="w-3 h-3" /> {overdueCount} Pend.</span>)}
                              {hasMissingDocs(student) && !isGuardian && (
                                <button 
                                  onClick={() => sendDocReminder(student)}
                                  className="bg-orange-100 text-orange-600 text-[10px] px-1.5 py-0.5 rounded-full font-bold border border-orange-200 hover:bg-orange-200 transition-colors flex items-center gap-1"
                                >
                                  <FileWarning className="w-3 h-3" /> DOC
                                </button>
                              )}
                          </div>
                          <div className="text-xs text-gray-500 flex items-center gap-1.5">
                              <span>Tel: {student.phone}</span>
                              {student.phone && (
                                <a 
                                  href={`https://wa.me/55${student.phone.replace(/\D/g, '')}`} 
                                  target="_blank" 
                                  rel="noopener noreferrer" 
                                  className="text-green-500 hover:text-green-600 transition-colors p-0.5 hover:bg-green-50 rounded"
                                  title="Chamar Aluno no WhatsApp"
                                >
                                  <MessageCircle className="w-3.5 h-3.5" />
                                </a>
                              )}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="px-6 py-4"><span className="bg-gray-100 text-gray-700 px-2 py-1 rounded-md text-xs font-bold border">Sub-{currentYear - birthYear}</span></td>
                    <td className="px-6 py-4"><span className="text-sm text-gray-600">{(student.positions || []).slice(0, 2).join(', ') || '-'}</span></td>
                    <td className="px-6 py-4">
                        <div className="flex flex-wrap gap-1 max-w-[200px]">
                            {groupBadges.length > 0 ? groupBadges.map((g: any, i: number) => (
                                <span key={i} className={`px-2 py-1 rounded text-[10px] font-bold uppercase tracking-wider ${g.type === 'GAME' ? 'bg-green-100 text-green-700' : 'bg-blue-100 text-blue-700'}`}>
                                    {g.name}
                                </span>
                            )) : <span className="text-sm text-gray-500">Sem Grupo</span>}
                        </div>
                    </td>
                    <td className="px-6 py-4">
                      <div className="flex flex-col">
                        <span className="text-sm font-medium text-gray-900">{student.guardian.name}</span>
                        <div className="text-xs text-gray-500 flex items-center gap-1.5">
                            <span>{student.guardian.phone}</span>
                            {student.guardian.phone && (
                                <a 
                                  href={`https://wa.me/55${student.guardian.phone.replace(/\D/g, '')}`} 
                                  target="_blank" 
                                  rel="noopener noreferrer" 
                                  className="text-green-500 hover:text-green-600 transition-colors p-0.5 hover:bg-green-50 rounded"
                                  title="Chamar Responsável no WhatsApp"
                                >
                                  <MessageCircle className="w-3.5 h-3.5" />
                                </a>
                            )}
                        </div>
                      </div>
                    </td>
                    <td className="px-6 py-4">
                      <div className="flex flex-col gap-1">
                          <span className={`w-fit px-3 py-1 rounded-full text-xs font-medium border ${student.active ? 'bg-green-50 text-green-700 border-green-200' : 'bg-red-50 text-red-700 border-red-200'}`}>{student.active ? 'Ativo' : 'Inativo'}</span>
                          {student.competitive && (
                            <span className="w-fit px-3 py-1 rounded-full text-xs font-medium border bg-amber-50 text-amber-700 border-amber-200 flex items-center gap-1"><Trophy className="w-3 h-3" /> CFA</span>
                          )}
                          {isMedicalExpired(student.medicalCertificateExpiry) && !isGuardian && (
                            <button 
                              onClick={() => sendMedicalReminder(student)}
                              className="px-2 py-0.5 bg-orange-100 text-orange-600 rounded-md text-[10px] font-bold flex items-center gap-1 hover:bg-orange-200 transition-colors"
                            >
                              <HeartPulse className="w-3 h-3" /> Atestado Vencido
                            </button>
                          )}
                      </div>
                    </td>
                    <td className="px-6 py-4 text-right">
                      <div className="flex justify-end gap-2">
                        <button onClick={() => handleGenerateContract(student)} className="text-gray-600 hover:text-gray-800 p-2 bg-gray-50 rounded-lg" title="Imprimir Contrato"><Printer className="w-4 h-4" /></button>
                        <button onClick={() => handleOpenAttendance(student)} className="text-purple-600 hover:text-purple-800 transition-colors p-2 bg-purple-50 rounded-lg" title="Frequência"><CalendarCheck className="w-4 h-4" /></button>
                        <button onClick={() => handleOpenHistory(student)} className={`p-2 rounded-lg transition-colors ${overdueCount > 0 ? 'bg-gray-800 text-white shadow-md' : 'bg-blue-50 text-blue-600'}`} title="Financeiro"><History className="w-4 h-4" /></button>
                        {!isGuardian && <button onClick={(e) => handleOpenAddOccurrence(e, student)} className="text-orange-600 hover:text-orange-800 p-2 bg-orange-50 rounded-lg transition-colors" title="Enviar Ocorrência"><MessageSquareWarning className="w-4 h-4" /></button>}
                        <button onClick={() => handleOpenEdit(student)} className="text-primary-600 hover:text-primary-800 p-2 bg-primary-50 rounded-lg" title={isGuardian ? "Ver Ficha" : "Editar"}>{isGuardian ? <UserIcon className="w-4 h-4" /> : <Edit className="w-4 h-4" />}</button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {isModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-6xl max-h-[95vh] flex flex-col animate-in zoom-in duration-200">
             <div className="p-4 md:p-6 border-b flex flex-col gap-4 bg-gray-50 rounded-t-2xl">
              <div className="flex justify-between items-center w-full">
                  <h3 className="text-lg md:text-xl font-bold">{isGuardian ? 'Ficha do Atleta' : (editingId ? 'Editar Aluno' : 'Novo Aluno')}</h3>
                  <div className="flex items-center gap-3">
                      {editingId && !isGuardian && (
                          <button 
                              onClick={(e) => handleOpenAddOccurrence(e, students.find(s => s.id === editingId)!)}
                              className="flex items-center gap-2 px-3 py-1.5 bg-orange-100 border border-orange-200 rounded-lg text-xs font-bold text-orange-700 hover:bg-orange-200 transition-colors shadow-sm"
                          >
                              <MessageSquareWarning className="w-4 h-4" />
                              <span className="hidden sm:inline">Nova Ocorrência</span>
                          </button>
                      )}
                      <button onClick={() => { setIsModalOpen(false); stopCamera(); }} className="text-gray-400 hover:text-gray-600">✕</button>
                  </div>
              </div>
              {editingId && (
                  <div className="flex justify-between md:justify-start md:gap-6 overflow-x-auto pb-1 w-full [&::-webkit-scrollbar]:hidden [-ms-overflow-style:none] [scrollbar-width:none]">
                      <button onClick={() => setActiveTab('DETAILS')} className={`pb-2 text-[11px] sm:text-sm font-bold md:font-medium border-b-2 transition-colors whitespace-nowrap ${activeTab === 'DETAILS' ? 'border-primary-600 text-primary-600' : 'border-transparent text-gray-500 hover:text-gray-700'}`}>Dados</button>
                      <button onClick={() => setActiveTab('FINANCE')} className={`pb-2 text-[11px] sm:text-sm font-bold md:font-medium border-b-2 transition-colors whitespace-nowrap ${activeTab === 'FINANCE' ? 'border-primary-600 text-primary-600' : 'border-transparent text-gray-500 hover:text-gray-700'}`}>Financeiro</button>
                      <button onClick={() => setActiveTab('ATTENDANCE')} className={`pb-2 text-[11px] sm:text-sm font-bold md:font-medium border-b-2 transition-colors whitespace-nowrap ${activeTab === 'ATTENDANCE' ? 'border-primary-600 text-primary-600' : 'border-transparent text-gray-500 hover:text-gray-700'}`}>Frequência</button>
                      <button onClick={() => setActiveTab('OCCURRENCES')} className={`pb-2 text-[11px] sm:text-sm font-bold md:font-medium border-b-2 transition-colors whitespace-nowrap ${activeTab === 'OCCURRENCES' ? 'border-primary-600 text-primary-600' : 'border-transparent text-gray-500 hover:text-gray-700'}`}>Ocorrências</button>
                      <button onClick={() => setActiveTab('PERFORMANCE')} className={`pb-2 text-[11px] sm:text-sm font-bold md:font-medium border-b-2 transition-colors whitespace-nowrap ${activeTab === 'PERFORMANCE' ? 'border-primary-600 text-primary-600' : 'border-transparent text-gray-500 hover:text-gray-700'}`}>Performance</button>
                  </div>
              )}
            </div>
            
            {activeTab === 'DETAILS' ? (
                <div className="flex-1 overflow-y-auto p-4 md:p-6">
                    <form id="student-form" onSubmit={handleSubmit} className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                        <div className="space-y-4">
                            <h4 className="text-sm font-bold border-b pb-2">Foto</h4>
                            <div className="flex flex-col items-center gap-4">
                                {/* Hidden canvas for photo capture */}
                                <canvas ref={canvasRef} className="hidden" width="300" height="300"></canvas>
                                {/* Hidden input for file upload */}
                                <input type="file" ref={photoUploadRef} className="hidden" accept="image/*" onChange={handlePhotoFileChange} />
                                
                                {isCameraOpen ? (
                                    <div className="relative w-40 h-40 bg-black rounded-lg overflow-hidden">
                                        <video 
                                          ref={videoRef} 
                                          autoPlay 
                                          playsInline 
                                          muted 
                                          className="w-full h-full object-cover" 
                                        />
                                        <button type="button" onClick={capturePhoto} className="absolute bottom-2 left-1/2 -translate-x-1/2 bg-white rounded-full p-2">
                                          <div className="w-4 h-4 bg-red-600 rounded-full" />
                                        </button>
                                    </div>
                                ) : capturedImage ? (
                                    <div className="relative w-32 h-32 md:w-40 md:h-40"><img src={capturedImage} className="w-full h-full object-cover rounded-xl border-2 border-primary-500" />{!isGuardian && <button type="button" onClick={() => setCapturedImage(null)} className="absolute -top-2 -right-2 bg-red-500 text-white rounded-full p-1 shadow-md">✕</button>}</div>
                                ) : (
                                    <div className="w-32 h-32 md:w-40 md:h-40 bg-gray-100 rounded-xl flex flex-col items-center justify-center border-2 border-dashed border-gray-300 text-gray-400 gap-2"><UserIcon className="w-10 h-10" /><span>Sem foto</span></div>
                                )}
                                {!isGuardian && !isCameraOpen && (
                                  <div className="flex flex-wrap justify-center gap-2">
                                    <button type="button" onClick={startCamera} className="flex items-center gap-2 text-xs text-primary-600 font-bold hover:bg-primary-50 px-3 py-1.5 rounded-lg border border-primary-200 transition-colors"><Camera className="w-4 h-4" /> Tirar Foto</button>
                                    <button type="button" onClick={() => photoUploadRef.current?.click()} className="flex items-center gap-2 text-xs text-gray-600 font-bold hover:bg-gray-50 px-3 py-1.5 rounded-lg border border-gray-200 transition-colors"><Upload className="w-4 h-4" /> Escolher Foto</button>
                                  </div>
                                )}
                                {isCameraOpen && <button type="button" onClick={stopCamera} className="text-sm text-red-600 font-bold">Cancelar Câmera</button>}
                            </div>

                            <div className="space-y-3 pt-4">
                                <h4 className="text-sm font-bold border-b pb-2 flex items-center gap-2"><Lock className="w-4 h-4" /> Acesso e Plano</h4>
                                <div>
                                    <label className="block text-xs font-medium text-gray-500 mb-1">Status do Aluno</label>
                                    <select 
                                        className="w-full border rounded-lg p-2.5 bg-white focus:ring-2 focus:ring-primary-500 outline-none" 
                                        value={studentForm.active ? 'true' : 'false'} 
                                        onChange={e => {
                                            const isActive = e.target.value === 'true';
                                            if (!isActive && studentForm.active) {
                                                setShowInactiveReasonModal(true);
                                                setInactiveReasonText(studentForm.inactiveReason || '');
                                                setStudentForm({...studentForm, active: isActive, inactivationDate: todayStr});
                                            } else if (isActive && !studentForm.active) {
                                                setStudentForm({...studentForm, active: isActive, inactiveReason: '', inactivationDate: ''});
                                            } else {
                                                setStudentForm({...studentForm, active: isActive});
                                            }
                                        }} 
                                        disabled={isGuardian}
                                    >
                                        <option value="true">Ativo</option>
                                        <option value="false">Inativo / Trancado</option>
                                    </select>
                                </div>
                                <label className={`flex items-center gap-3 p-2.5 border rounded-lg ${studentForm.competitive ? 'bg-amber-50 border-amber-300' : 'bg-white'} ${isGuardian ? 'cursor-not-allowed opacity-70' : 'cursor-pointer'}`}>
                                    <input
                                        type="checkbox"
                                        className="w-4 h-4 rounded text-amber-600 focus:ring-amber-500"
                                        checked={!!studentForm.competitive}
                                        onChange={e => setStudentForm({...studentForm, competitive: e.target.checked})}
                                        disabled={isGuardian}
                                    />
                                    <Trophy className={`w-4 h-4 ${studentForm.competitive ? 'text-amber-600' : 'text-gray-400'}`} />
                                    <span className="text-sm font-medium text-gray-700">Atleta CFA <span className="text-xs text-gray-400 font-normal">(vai para o menu CFA)</span></span>
                                </label>
                                <div>
                                    <label className="block text-xs font-medium text-gray-500 mb-1">Data da Matrícula</label>
                                    <input type="date" className="w-full border rounded-lg p-2.5 bg-gray-100 text-gray-500 cursor-not-allowed outline-none" value={studentForm.enrollmentDate || ''} readOnly />
                                </div>
                                {!studentForm.active && (
                                    <div>
                                        <label className="block text-xs font-medium text-gray-500 mb-1">Data da Inativação</label>
                                        <input type="date" className="w-full border rounded-lg p-2.5 bg-gray-100 text-gray-500 cursor-not-allowed outline-none" value={studentForm.inactivationDate || ''} readOnly />
                                    </div>
                                )}
                                {!studentForm.active && (
                                    <div>
                                        <label className="block text-xs font-medium text-gray-500 mb-1">Motivo da Inativação</label>
                                        <div className="flex gap-2">
                                            <textarea 
                                                className="w-full border rounded-lg p-2.5 bg-gray-50 text-sm text-gray-700 resize-none h-20" 
                                                value={studentForm.inactiveReason || ''} 
                                                readOnly
                                                placeholder="Nenhum motivo informado."
                                            />
                                            {!isGuardian && (
                                                <button 
                                                    type="button" 
                                                    onClick={() => {
                                                        setInactiveReasonText(studentForm.inactiveReason || '');
                                                        setShowInactiveReasonModal(true);
                                                    }}
                                                    className="p-2 bg-gray-100 text-gray-600 rounded-lg hover:bg-gray-200 self-start"
                                                    title="Editar Motivo"
                                                >
                                                    <Edit className="w-4 h-4" />
                                                </button>
                                            )}
                                        </div>
                                    </div>
                                )}
                                <div><label className="block text-xs font-medium text-gray-500 mb-1">Plano de Mensalidade</label><select className="w-full border rounded-lg p-2.5 bg-white focus:ring-2 focus:ring-primary-500 outline-none" required value={studentForm.planId} onChange={e => setStudentForm({...studentForm, planId: e.target.value})} disabled={isGuardian}><option value="">Selecione um plano...</option>{plans.map(p => <option key={p.id} value={p.id}>{p.name} - R$ {p.price.toFixed(2)}</option>)}</select></div>
                                <div><label className="block text-xs font-medium text-gray-500 mb-1">Grupos / Categorias</label><div className="border rounded-lg p-2 max-h-32 overflow-y-auto bg-white">{[...groups].sort((a,b) => a.name.localeCompare(b.name)).map(g => (<label key={g.id} className="flex items-center gap-2 p-1.5 hover:bg-gray-50 rounded cursor-pointer"><input type="checkbox" checked={(studentForm.groupIds || []).includes(g.id)} onChange={() => toggleGroupSelection(g.id)} className="rounded text-primary-600" disabled={isGuardian} /><span className="text-sm flex items-center gap-2">{g.name} <span className={`text-[9px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded ${g.type === 'GAME' ? 'bg-green-100 text-green-700' : 'bg-blue-100 text-blue-700'}`}>{g.type === 'GAME' ? 'Jogo' : 'Treino'}</span></span></label>))}</div></div>
                            </div>
                        </div>

                        <div className="lg:col-span-2 space-y-6">
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                                <div className="space-y-4">
                                    <h4 className="text-sm font-bold border-b pb-2 flex items-center gap-2"><UserIcon className="w-4 h-4 text-blue-500" /> Dados do Atleta</h4>
                                    <div className="grid grid-cols-1 gap-4">
                                        <div><label className="block text-xs font-medium text-gray-500 mb-1">Nome Completo</label><input className="w-full border rounded-lg p-2.5 focus:ring-2 focus:ring-primary-500 outline-none" required value={studentForm.name} onChange={e => setStudentForm({...studentForm, name: e.target.value})} disabled={isGuardian} /></div>
                                        <div className="grid grid-cols-2 gap-4">
                                            <div><label className="block text-xs font-medium text-gray-500 mb-1">Nascimento</label><input type="date" className="w-full border rounded-lg p-2.5 focus:ring-2 focus:ring-primary-500 outline-none" required value={studentForm.birthDate} onChange={e => setStudentForm({...studentForm, birthDate: e.target.value})} disabled={isGuardian} /></div>
                                            <div><label className="block text-xs font-medium text-gray-500 mb-1">Telefone Aluno</label><input type="text" className="w-full border rounded-lg p-2.5 focus:ring-2 focus:ring-primary-500 outline-none" placeholder="(00) 00000-0000" value={studentForm.phone || ''} onChange={e => setStudentForm({...studentForm, phone: e.target.value})} disabled={isGuardian} /></div>
                                        </div>
                                        <div className="grid grid-cols-2 gap-4">
                                            <div><label className="block text-xs font-medium text-gray-500 mb-1">RG</label><input className="w-full border rounded-lg p-2.5 focus:ring-2 focus:ring-primary-500 outline-none" value={studentForm.rg || ''} onChange={e => setStudentForm({...studentForm, rg: e.target.value})} disabled={isGuardian} /></div>
                                            <div><label className="block text-xs font-medium text-gray-500 mb-1">CPF</label><input className="w-full border rounded-lg p-2.5 focus:ring-2 focus:ring-primary-500 outline-none" value={studentForm.cpf || ''} onChange={e => setStudentForm({...studentForm, cpf: e.target.value})} disabled={isGuardian} /></div>
                                        </div>
                                        <div><label className="block text-xs font-medium text-gray-500 mb-1">Vencimento Atestado Médico</label><input type="date" className={`w-full border rounded-lg p-2.5 focus:ring-2 outline-none ${isMedicalExpired(studentForm.medicalCertificateExpiry) ? 'border-red-300 bg-red-50 focus:ring-red-500' : 'focus:ring-primary-500'}`} value={studentForm.medicalCertificateExpiry || ''} onChange={e => setStudentForm({...studentForm, medicalCertificateExpiry: e.target.value})} disabled={isGuardian} /></div>
                                        
                                        {/* NOVO CAMPO: POSIÇÕES DE JOGO */}
                                        <div className="pt-2">
                                            <label className="block text-xs font-black text-gray-400 uppercase mb-2 tracking-widest">Posições de Jogo</label>
                                            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                                                {positionsList.map(pos => (
                                                    <label key={pos} className={`flex items-center gap-2 p-2 border rounded-lg cursor-pointer transition-all ${studentForm.positions?.includes(pos) ? 'bg-primary-50 border-primary-500 ring-1 ring-primary-500/20' : 'bg-gray-50 border-gray-100 hover:bg-white'}`}>
                                                        <input 
                                                            type="checkbox" 
                                                            className="rounded text-primary-600 w-4 h-4" 
                                                            checked={studentForm.positions?.includes(pos)} 
                                                            onChange={() => togglePositionSelection(pos)}
                                                            disabled={isGuardian}
                                                        />
                                                        <span className={`text-[10px] font-bold ${studentForm.positions?.includes(pos) ? 'text-primary-700' : 'text-gray-500'}`}>{pos}</span>
                                                    </label>
                                                ))}
                                            </div>
                                        </div>
                                    </div>
                                </div>

                                <div className="space-y-4">
                                    <h4 className="text-sm font-bold border-b pb-2 flex items-center gap-2"><HeartPulse className="w-4 h-4 text-red-500" /> Responsável</h4>
                                    <div className="grid grid-cols-1 gap-4">
                                        <div><label className="block text-sm font-medium text-gray-700 mb-1">Nome do Responsável</label><input className="w-full border rounded-lg p-2.5 focus:ring-2 focus:ring-primary-500 outline-none" required value={studentForm.guardian.name || ''} onChange={e => setStudentForm({...studentForm, guardian: {...studentForm.guardian, name: e.target.value}})} disabled={isGuardian} /></div>
                                        <div><label className="block text-sm font-medium text-gray-700 mb-1">CPF do Responsável (Para PIX e Login)</label><input className="w-full border rounded-lg p-2.5 focus:ring-2 focus:ring-primary-500 outline-none" required value={studentForm.guardian.cpf || ''} onChange={e => setStudentForm({...studentForm, guardian: {...studentForm.guardian, cpf: e.target.value}})} disabled={isGuardian} /></div>
                                        <div className="grid grid-cols-2 gap-4">
                                            <div><label className="block text-xs font-medium text-gray-500 mb-1">Telefone (WhatsApp)</label><input className="w-full border rounded-lg p-2.5 focus:ring-2 focus:ring-primary-500 outline-none" required value={studentForm.guardian.phone || ''} onChange={e => setStudentForm({...studentForm, guardian: {...studentForm.guardian, phone: e.target.value}})} disabled={isGuardian} /></div>
                                            <div><label className="block text-xs font-medium text-gray-500 mb-1">Email</label><input type="email" className="w-full border rounded-lg p-2.5 focus:ring-2 focus:ring-primary-500 outline-none" value={studentForm.guardian.email || ''} onChange={e => setStudentForm({...studentForm, guardian: {...studentForm.guardian, email: e.target.value}})} disabled={isGuardian} /></div>
                                        </div>
                                    </div>
                                </div>
                            </div>

                            <div className="space-y-4">
                                <h4 className="text-sm font-bold border-b pb-2 flex items-center gap-2"><MapPin className="w-4 h-4 text-green-500" /> Endereço</h4>
                                <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                                    <div className="relative"><label className="block text-xs font-medium text-gray-500 mb-1">CEP</label><input className="w-full border rounded-lg p-2.5 focus:ring-2 focus:ring-primary-500 outline-none" value={studentForm.address.cep || ''} onChange={e => { const val = e.target.value; setStudentForm({...studentForm, address: {...studentForm.address, cep: val}}); if(val.length >= 8) fetchAddressByCep(val); }} disabled={isGuardian} />{isLoadingCep && <Loader2 className="w-4 h-4 animate-spin absolute right-3 top-9 text-primary-500" />}</div>
                                    <div className="md:col-span-2"><label className="block text-xs font-medium text-gray-500 mb-1">Rua / Avenida</label><input className="w-full border rounded-lg p-2.5 focus:ring-2 focus:ring-primary-500 outline-none" value={studentForm.address.street || ''} onChange={e => setStudentForm({...studentForm, address: {...studentForm.address, street: e.target.value}})} disabled={isGuardian} /></div>
                                    <div><label className="block text-xs font-medium text-gray-500 mb-1">Número</label><input className="w-full border rounded-lg p-2.5 focus:ring-2 focus:ring-primary-500 outline-none" value={studentForm.address.number || ''} onChange={e => setStudentForm({...studentForm, address: {...studentForm.address, number: e.target.value}})} disabled={isGuardian} /></div>
                                    <div className="md:col-span-2"><label className="block text-xs font-medium text-gray-500 mb-1">Bairro</label><input className="w-full border rounded-lg p-2.5 focus:ring-2 focus:ring-primary-500 outline-none" value={studentForm.address.district || ''} onChange={e => setStudentForm({...studentForm, address: {...studentForm.address, district: e.target.value}})} disabled={isGuardian} /></div>
                                    <div className="md:col-span-2"><label className="block text-xs font-medium text-gray-500 mb-1">Cidade</label><input className="w-full border rounded-lg p-2.5 focus:ring-2 focus:ring-primary-500 outline-none" value={studentForm.address.city || ''} onChange={e => setStudentForm({...studentForm, address: {...studentForm.address, city: e.target.value}})} disabled={isGuardian} /></div>
                                </div>
                            </div>

                            <div className="space-y-4">
                                <h4 className="text-sm font-bold border-b pb-2 flex items-center gap-2"><FolderCheck className="w-4 h-4 text-orange-500" /> Documentação Obrigatória</h4>
                                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-5 gap-4">
                                    {[ {id:'rg', label:'RG Atleta'}, {id:'cpf', label:'CPF Atleta'}, {id:'medical', label:'Atestado'}, {id:'address', label:'Endereço'}, {id:'school', label:'Escolar'} ].map(doc => {
                                        const val = studentForm.documents[doc.id] || { delivered: false, isDigital: false };
                                        return (
                                            <div key={doc.id} className={`p-3 rounded-xl border transition-all ${val.delivered ? 'bg-green-50 border-green-200 shadow-inner' : 'bg-orange-50 border-orange-200'}`}>
                                                <p className="text-[10px] font-black uppercase text-gray-500 mb-2 truncate">{doc.label}</p>
                                                <div className="space-y-2">
                                                    <label className="flex items-center gap-2 cursor-pointer"><input type="checkbox" checked={val.delivered} onChange={e => updateDoc(doc.id, 'delivered', e.target.checked)} className="rounded text-green-600" disabled={isGuardian} /><span className="text-xs font-bold text-gray-700">Entregue</span></label>
                                                    {val.delivered && (<label className="flex items-center gap-2 cursor-pointer"><input type="checkbox" checked={val.isDigital} onChange={e => updateDoc(doc.id, 'isDigital', e.target.checked)} className="rounded text-blue-600" disabled={isGuardian} /><span className="text-[10px] text-gray-500">Formato Digital</span></label>)}
                                                </div>
                                            </div>
                                        );
                                    })}
                                </div>
                            </div>
                        </div>
                    </form>
                </div>
            ) : activeTab === 'FINANCE' ? (
                <div className="flex-1 overflow-hidden flex flex-col md:flex-row">
                    <div className="w-full md:w-80 border-r bg-gray-50 p-4 md:p-6 space-y-6">
                        <div className="bg-white p-4 rounded-xl border shadow-sm space-y-1">
                             <p className="text-xs font-bold text-gray-500 uppercase">Mensalidades em Aberto</p>
                             <h4 className="text-2xl font-black text-red-600">{studentTransactions.filter(t => t.status === PaymentStatus.PENDING).length}</h4>
                        </div>
                        <div className="bg-white p-4 rounded-xl border shadow-sm space-y-1">
                             <p className="text-xs font-bold text-gray-500 uppercase">Total Selecionado</p>
                             <h4 className="text-2xl font-black text-primary-600">R$ {selectedTotal.toFixed(2)}</h4>
                        </div>
                        {selectedFinanceIds.size > 0 && (
                            <div className="space-y-3">
                                <button onClick={() => initiatePixPayment()} disabled={pixLoading} className="w-full py-4 bg-primary-600 hover:bg-primary-700 text-white rounded-xl font-black shadow-lg shadow-primary-200 transition-all flex items-center justify-center gap-3">
                                    {pixLoading ? <Loader2 className="animate-spin w-5 h-5" /> : <QrCode className="w-6 h-6" />} PAGAR {selectedFinanceIds.size} COM PIX (R$ {selectedTotal.toFixed(2)})
                                </button>
                                {!isGuardian && (
                                    <button onClick={(e) => sendBatchSelectedCharges(e)} className="w-full py-3 bg-green-600 hover:bg-green-700 text-white rounded-xl font-black shadow-lg shadow-green-200 transition-all flex items-center justify-center gap-2">
                                        <MessageCircle className="w-5 h-5" /> ENVIAR COBRANÇA (WA)
                                    </button>
                                )}
                            </div>
                        )}
                        {!isGuardian && (
                            <div className="space-y-3">
                                <button onClick={() => handleManualTuitionGen(editingId!)} disabled={isGenerating} className="w-full py-3 bg-gray-800 text-white rounded-xl font-black hover:bg-black transition-all flex items-center justify-center gap-2 shadow-lg shadow-gray-200">
                                    {isGenerating ? <Loader2 className="w-4 h-4 animate-spin" /> : <Calculator className="w-5 h-5" />} Gerar Mensalidades
                                </button>
                                <button onClick={() => { setEditingChargeId(null); setManualCharge({ description: '', amount: 0, date: new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }) }); setShowChargeModal(true); }} className="w-full py-3 bg-white text-gray-700 border border-gray-300 rounded-xl font-bold hover:bg-gray-50 transition-all flex items-center justify-center gap-2">
                                    <PlusCircle className="w-5 h-5" /> Lançar Taxa / Avulso
                                </button>
                            </div>
                        )}
                    </div>
                    <div className="flex-1 overflow-y-auto p-4 md:p-6">
                         <div className="space-y-3">
                             {studentTransactions.map(tx => {
                                 const isOverdue = tx.date < todayStr && tx.status === PaymentStatus.PENDING;
                                 const isCancelled = tx.status === PaymentStatus.CANCELLED;
                                 const isSelected = selectedFinanceIds.has(tx.id);
                                 return (
                                     <div key={tx.id} onClick={() => tx.status === PaymentStatus.PENDING && tx.type === TransactionType.INCOME && toggleFinanceSelection(tx.id)} className={`group relative flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-4 rounded-xl border transition-all cursor-pointer ${tx.status === PaymentStatus.PAID || isCancelled ? 'bg-gray-50 opacity-70' : isSelected ? 'bg-primary-50 border-primary-500 ring-2 ring-primary-500/20' : isOverdue ? 'bg-red-50 border-red-200' : 'bg-white hover:border-primary-300'}`}>
                                         <div className="flex items-start sm:items-center gap-4 w-full sm:w-auto overflow-hidden">
                                             <div className={`p-2 rounded-lg shrink-0 ${tx.status === PaymentStatus.PAID ? 'bg-green-100 text-green-600' : isCancelled ? 'bg-gray-200 text-gray-400' : 'bg-gray-100 text-gray-400'}`}>
                                                 {isSelected ? <CheckSquare className="w-6 h-6 text-primary-600" /> : tx.status === PaymentStatus.PAID ? <CheckCircle className="w-6 h-6" /> : isCancelled ? <XCircle className="w-6 h-6" /> : <Square className="w-6 h-6" />}
                                             </div>
                                             <div className="min-w-0 flex-1">
                                                 <p className="font-bold text-gray-900 truncate">{tx.description}</p>
                                                 <div className="flex flex-wrap items-center gap-2 text-xs text-gray-500 mt-1">
                                                     {tx.type === TransactionType.EXPENSE && <span className="bg-red-100 text-red-700 px-2 py-0.5 rounded border border-red-200 text-[10px] font-medium shrink-0">Despesa</span>}
                                                     {tx.category && <span className="bg-gray-100 px-2 py-0.5 rounded border border-gray-200 text-[10px] font-medium shrink-0">{tx.category}</span>}
                                                     {tx.paymentMethod && <span className="bg-blue-50 text-blue-700 px-2 py-0.5 rounded border border-blue-100 text-[10px] font-medium shrink-0">{tx.paymentMethod}</span>}
                                                     <span className="flex items-center gap-1 font-bold shrink-0"><Calendar className="w-3 h-3" /> Venc.: {formatDate(tx.date)}</span>
                                                     {tx.status === PaymentStatus.PAID && (
                                                          <div className="flex items-center gap-2 shrink-0">
                                                              <span className="bg-green-100 text-green-700 px-2 py-0.5 rounded font-black uppercase text-[9px]">Pago</span>
                                                              {tx.paymentDate && (
                                                                  <span className="flex items-center gap-1 text-green-600 font-bold">
                                                                      <CalendarCheck className="w-3 h-3" /> Pago em: {formatDate(tx.paymentDate)}
                                                                  </span>
                                                              )}
                                                          </div>
                                                      )}
                                                     {isCancelled && <span className="bg-gray-200 text-gray-600 px-2 py-0.5 rounded font-black uppercase text-[9px] shrink-0">Cancelado</span>}
                                                     {isOverdue && <span className="bg-red-100 text-red-700 px-2 py-0.5 rounded font-black uppercase text-[9px] shrink-0">Atrasado</span>}
                                                 </div>
                                             </div>
                                         </div>
                                         <div className="flex items-center justify-between sm:justify-end w-full sm:w-auto gap-4 pl-14 sm:pl-0">
                                              <div className={`font-black text-lg shrink-0 text-right ${isCancelled ? 'text-gray-400 line-through' : 'text-gray-800'}`}>R$ {tx.amount.toFixed(2)}{tx.fullAmount != null && tx.discountAmount != null && tx.status === PaymentStatus.PENDING && tx.date >= todayStr && <span className="block text-[10px] font-bold text-gray-400">R$ {tx.fullAmount.toFixed(2)} após o vencimento</span>}{tx.status === PaymentStatus.PENDING && lateInterest(tx, todayStr) > 0 && <span className="block text-[10px] font-bold text-orange-600">inclui juros R$ {lateInterest(tx, todayStr).toFixed(2)}</span>}</div>
                                              {!isGuardian && tx.status === PaymentStatus.PENDING && (
                                                  <div className="flex items-center gap-1 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity shrink-0">
                                                      <button onClick={(e) => { e.stopPropagation(); handlePayTransaction(tx.id, PaymentMethod.CASH); }} className="p-2 bg-green-600 text-white rounded-lg hover:bg-green-700 shadow-sm" title="Dar Baixa (Dinheiro)"><CashIcon className="w-4 h-4" /></button>
                                                      <button onClick={(e) => { e.stopPropagation(); sendChargeMessage(tx); }} className="p-2 bg-green-50 text-green-600 rounded-lg hover:bg-green-100 border border-green-200" title="Enviar cobrança via WhatsApp"><Send className="w-4 h-4" /></button>
                                                      <button onClick={(e) => { e.stopPropagation(); handleOpenEditCharge(e, tx); }} className="p-2 bg-blue-50 text-blue-600 rounded-lg hover:bg-blue-100 border border-blue-200" title="Editar Cobrança"><Edit className="w-4 h-4" /></button>
                                                      <button onClick={(e) => { e.stopPropagation(); handleCancelTransaction(tx); }} className="p-2 bg-gray-200 text-gray-600 rounded-lg hover:bg-gray-300" title="Cancelar Cobrança"><Ban className="w-4 h-4" /></button>
                                                  </div>
                                              )}
                                              {tx.status === PaymentStatus.PENDING && isGuardian && tx.type === TransactionType.INCOME && (
                                                  <button onClick={(e) => { e.stopPropagation(); initiatePixPayment(tx.id); }} className="px-3 py-2 bg-primary-600 text-white rounded-lg hover:bg-primary-700 shrink-0 flex items-center gap-1 text-xs font-black" title="Pagar só esta cobrança com PIX"><QrCode className="w-4 h-4" /> PIX</button>
                                              )}
                                         </div>
                                     </div>
                                 );
                             })}
                             {studentTransactions.length === 0 && <div className="p-12 text-center text-gray-400 bg-gray-50 rounded-2xl border-2 border-dashed border-gray-200"><Calculator className="w-12 h-12 mx-auto mb-2 opacity-20" /><p>Nenhuma transação financeira registrada.</p></div>}
                         </div>
                    </div>
                </div>
            ) : activeTab === 'ATTENDANCE' ? (
                <div className="flex-1 overflow-y-auto p-4 md:p-6 bg-gray-50/30">
                    <div className="max-w-4xl mx-auto space-y-6">
                        {/* Filtros de Frequência */}
                        <div className="bg-white p-4 rounded-xl border shadow-sm flex flex-wrap items-center gap-4">
                          <div className="flex items-center gap-2">
                            <Filter className="w-4 h-4 text-gray-400" />
                            <span className="text-sm font-bold text-gray-700 uppercase">Filtrar Período:</span>
                          </div>
                          <select 
                            className="border rounded-lg p-2 text-sm bg-white focus:ring-2 focus:ring-primary-500 outline-none"
                            value={attendanceMonth}
                            onChange={(e) => setAttendanceMonth(parseInt(e.target.value))}
                          >
                            <option value={-1}>Todos os Meses</option>
                            {monthsList.map(m => <option key={m.value} value={m.value}>{m.label}</option>)}
                          </select>
                          <select 
                            className="border rounded-lg p-2 text-sm bg-white focus:ring-2 focus:ring-primary-500 outline-none"
                            value={attendanceYear}
                            onChange={(e) => setAttendanceYear(parseInt(e.target.value))}
                          >
                            {yearsList.map(y => <option key={y} value={y}>{y}</option>)}
                          </select>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                             <div className="bg-white p-5 rounded-2xl border shadow-sm flex items-center justify-between"><div><p className="text-xs font-bold text-gray-400 uppercase mb-1">Presenças</p><h4 className="text-3xl font-black text-green-600">{filteredStudentActivities.filter(a => (a.attendance || []).includes(editingId!)).length}</h4></div><div className="bg-green-50 p-3 rounded-xl"><CheckCircle className="w-6 h-6 text-green-600" /></div></div>
                             <div className="bg-white p-5 rounded-2xl border shadow-sm flex items-center justify-between"><div><p className="text-xs font-bold text-gray-400 uppercase mb-1">Faltas</p><h4 className="text-3xl font-black text-red-600">{filteredStudentActivities.filter(a => !(a.attendance || []).includes(editingId!) && a.date <= todayStr).length}</h4></div><div className="bg-red-50 p-3 rounded-xl"><XCircle className="w-6 h-6 text-red-600" /></div></div>
                             <div className="bg-white p-5 rounded-2xl border shadow-sm flex items-center justify-between"><div><p className="text-xs font-bold text-gray-400 uppercase mb-1">Gols Marcados</p><h4 className="text-3xl font-black text-yellow-500">{filteredStudentActivities.reduce((acc, a) => acc + (a.scorers?.filter(s => s === editingId).length || 0), 0)}</h4></div><div className="bg-yellow-50 p-3 rounded-xl"><Medal className="w-6 h-6 text-yellow-600" /></div></div>
                        </div>

                        <div className="bg-white rounded-2xl border shadow-sm overflow-hidden">
                            <div className="p-4 border-b bg-gray-50 flex items-center justify-between font-bold text-gray-700">
                                <div className="flex items-center gap-2">
                                    <History className="w-4 h-4 text-primary-600" /> Histórico de Atividades
                                </div>
                                {!isGuardian && (
                                    <>
                                        <button 
                                            onClick={handleSendAttendanceReport}
                                            className="flex items-center gap-1.5 bg-green-600 hover:bg-green-700 text-white px-3 py-1.5 rounded-lg text-xs font-black transition-colors shadow-sm"
                                        >
                                            <MessageCircle className="w-3.5 h-3.5" /> ENVIAR P/ RESPONSÁVEL
                                        </button>
                                        <button 
                                            onClick={handleExportAttendanceExcel}
                                            className="flex items-center gap-1.5 bg-blue-600 hover:bg-blue-700 text-white px-3 py-1.5 rounded-lg text-xs font-black transition-colors shadow-sm"
                                        >
                                            <FileSpreadsheet className="w-3.5 h-3.5" /> EXCEL
                                        </button>
                                    </>
                                )}
                            </div>
                            
                            {/* SEÇÃO DE JOGOS */}
                            <div className="px-4 py-2 bg-yellow-50 text-yellow-800 text-[10px] font-black uppercase border-b border-yellow-100 flex items-center gap-2">
                                <Trophy className="w-3 h-3" /> Jogos
                            </div>
                            <div className="divide-y divide-gray-100 border-b">
                                {filteredStudentActivities.filter(a => a.type === 'GAME').map(act => {
                                    const isPresent = (act.attendance || []).includes(editingId!);
                                    const goals = act.scorers?.filter(s => s === editingId).length || 0;
                                    return (
                                        <div key={act.id} className="p-4 flex items-center justify-between hover:bg-gray-50 transition-colors">
                                            <div className="flex items-center gap-4">
                                                <div className="p-2 rounded-lg bg-yellow-100 text-yellow-600"><Trophy className="w-5 h-5" /></div>
                                                <div><p className="font-bold text-sm text-gray-800">{act.title}</p><p className="text-xs text-gray-400">{formatDate(act.date)} • {act.startTime}{act.type !== 'GAME' && act.endTime ? ` às ${act.endTime}` : ''}</p></div>
                                            </div>
                                            <div className="flex items-center gap-4">
                                                {goals > 0 && <span className="bg-yellow-100 text-yellow-700 px-3 py-1 rounded-full text-[10px] font-black border border-yellow-200">⚽ {goals} GOLS</span>}
                                                <span className={`px-3 py-1 rounded-full text-[10px] font-black uppercase tracking-tighter border ${isPresent ? 'bg-green-100 text-green-700 border-green-200' : 'bg-red-100 text-red-700 border-red-200'}`}>{isPresent ? 'Presença' : 'Falta'}</span>
                                            </div>
                                        </div>
                                    );
                                })}
                                {filteredStudentActivities.filter(a => a.type === 'GAME').length === 0 && (
                                    <div className="p-8 text-center text-gray-400 text-xs italic">Nenhum jogo registrado neste período.</div>
                                )}
                            </div>

                            {/* SEÇÃO DE TREINOS */}
                            <div className="px-4 py-2 bg-blue-50 text-blue-800 text-[10px] font-black uppercase border-b border-blue-100 flex items-center gap-2">
                                <Zap className="w-3 h-3" /> Treinos
                            </div>
                            <div className="divide-y divide-gray-100">
                                {filteredStudentActivities.filter(a => a.type !== 'GAME').map(act => {
                                    const isPresent = (act.attendance || []).includes(editingId!);
                                    return (
                                        <div key={act.id} className="p-4 flex items-center justify-between hover:bg-gray-50 transition-colors">
                                            <div className="flex items-center gap-4">
                                                <div className="p-2 rounded-lg bg-blue-100 text-blue-600"><Zap className="w-5 h-5" /></div>
                                                <div><p className="font-bold text-sm text-gray-800">{act.title}</p><p className="text-xs text-gray-400">{formatDate(act.date)} • {act.startTime}{act.type !== 'GAME' && act.endTime ? ` às ${act.endTime}` : ''}</p></div>
                                            </div>
                                            <div className="flex items-center gap-4">
                                                <span className={`px-3 py-1 rounded-full text-[10px] font-black uppercase tracking-tighter border ${isPresent ? 'bg-green-100 text-green-700 border-green-200' : 'bg-red-100 text-red-700 border-red-200'}`}>{isPresent ? 'Presença' : 'Falta'}</span>
                                            </div>
                                        </div>
                                    );
                                })}
                                {filteredStudentActivities.filter(a => a.type !== 'GAME').length === 0 && (
                                    <div className="p-8 text-center text-gray-400 text-xs italic">Nenhum treino registrado neste período.</div>
                                )}
                            </div>
                        </div>
                    </div>
                </div>
            ) : activeTab === 'OCCURRENCES' ? (
                <div className="flex-1 overflow-y-auto p-4 md:p-6 bg-gray-50/30">
                    <div className="max-w-4xl mx-auto space-y-6">
                        <div className="flex justify-between items-center bg-white p-4 rounded-xl border shadow-sm">
                            <h4 className="font-bold text-gray-700 flex items-center gap-2">
                                <MessageSquareWarning className="w-5 h-5 text-orange-600" /> Histórico de Comunicados
                            </h4>
                            {!isGuardian && (
                                <button onClick={(e) => handleOpenAddOccurrence(e, students.find(s => s.id === editingId)!)} className="bg-orange-600 hover:bg-orange-700 text-white px-4 py-2 rounded-lg text-xs font-black transition-colors shadow-sm flex items-center gap-2">
                                    <Plus className="w-4 h-4" /> NOVO REGISTRO
                                </button>
                            )}
                        </div>
                        
                        <div className="space-y-4">
                            {studentOccurrences.map(occ => (
                                <div key={occ.id} className="bg-white p-4 rounded-xl border border-gray-100 shadow-sm">
                                    <div className="flex justify-between items-start mb-2">
                                        <span className="bg-orange-50 text-orange-700 text-[10px] font-black px-2 py-0.5 rounded uppercase border border-orange-100">Comunicado WA</span>
                                        <span className="text-xs text-gray-400 font-bold flex items-center gap-1"><Calendar className="w-3 h-3" /> {formatDate(occ.date)}</span>
                                    </div>
                                    <p className="text-sm text-gray-700 leading-relaxed italic">"{occ.description}"</p>
                                    <div className="mt-3 pt-3 border-t border-gray-50 flex items-center justify-between text-[10px] text-gray-400 font-medium">
                                        <span>Registrado em: {new Date(occ.createdAt).toLocaleString('pt-BR')}</span>
                                        <span className="text-green-600 flex items-center gap-1"><CheckCircle className="w-3 h-3" /> Enviado com sucesso</span>
                                    </div>
                                </div>
                            ))}
                            {studentOccurrences.length === 0 && (
                                <div className="p-12 text-center text-gray-400 bg-white rounded-2xl border-2 border-dashed border-gray-100">
                                    <MessageSquareWarning className="w-12 h-12 mx-auto mb-2 opacity-20" />
                                    <p>Nenhuma ocorrência registrada para este atleta.</p>
                                </div>
                            )}
                        </div>
                    </div>
                </div>
            ) : (
                <div className="flex-1 overflow-y-auto p-4 md:p-6 bg-gray-50/30">
                    <div className="max-w-4xl mx-auto space-y-6">
                        {(() => {
                            const currentYear = new Date().getFullYear();
                            
                            const allStudentActivities = activities
                                .filter(a => a.type === 'MONTHLY_EVALUATION' && a.evaluations?.some(e => e.studentId === editingId))
                                .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());

                            const currentYearEvaluations = allStudentActivities
                                .filter(a => new Date(a.date).getFullYear() === currentYear)
                                .map(a => a.evaluations!.find(e => e.studentId === editingId)!);
                            
                            const hasCurrentYearEvaluations = currentYearEvaluations.length > 0;
                            const avgPerformance = hasCurrentYearEvaluations ? {
                                habilidade: currentYearEvaluations.reduce((acc, e) => acc + (e.habilidade || 0), 0) / currentYearEvaluations.length,
                                tomadaDecisao: currentYearEvaluations.reduce((acc, e) => acc + (e.tomadaDecisao || 0), 0) / currentYearEvaluations.length,
                                coordenacaoMovimentacao: currentYearEvaluations.reduce((acc, e) => acc + (e.coordenacaoMovimentacao || 0), 0) / currentYearEvaluations.length,
                                comportamento: currentYearEvaluations.reduce((acc, e) => acc + (e.comportamento || 0), 0) / currentYearEvaluations.length,
                                disciplina: currentYearEvaluations.reduce((acc, e) => acc + (e.disciplina || 0), 0) / currentYearEvaluations.length,
                                comprometimento: currentYearEvaluations.reduce((acc, e) => acc + (e.comprometimento || 0), 0) / currentYearEvaluations.length,
                            } : null;

                            const lastTwoActivities = allStudentActivities.slice(0, 2);

                            // Notas (1 a 5 estrelas) dadas ao aluno no encerramento dos treinos e nas partidas.
                            const ratedActivities = activities
                                .filter(a => a.type !== 'MONTHLY_EVALUATION' && typeof a.trainingRatings?.[editingId!] === 'number')
                                .sort((a, b) => b.date.localeCompare(a.date));
                            const ratedTrainings = ratedActivities.filter(a => a.type !== 'GAME');
                            const ratedGames = ratedActivities.filter(a => a.type === 'GAME');
                            const avgOf = (list: Activity[]) => list.length ? list.reduce((n, a) => n + a.trainingRatings![editingId!], 0) / list.length : null;
                            const yearTrainings = ratedTrainings.filter(a => new Date(a.date).getFullYear() === currentYear);
                            const yearGames = ratedGames.filter(a => new Date(a.date).getFullYear() === currentYear);
                            const trainingAvg = avgOf(yearTrainings);
                            const gameAvg = avgOf(yearGames);
                            const teamAvgOf = (a: Activity) => { const v = Object.values(a.trainingRatings || {}).filter(x => typeof x === 'number'); return v.length ? v.reduce((x, y) => x + y, 0) / v.length : null; };
                            // Notas por item do treino (tipo de treino) no ano: média de cada tipo.
                            const itemsOfAct = (a: Activity) => {
                                const blocks = parsePlan(a.trainingPlan).data?.blocks || [];
                                const mine = a.trainingItemRatings?.[editingId!] || [];
                                return blocks.map((b, i) => ({ type: b.type, value: Number(mine[i]) || 0 })).filter(x => x.value >= 1);
                            };
                            const byType = new Map<string, { sum: number; n: number }>();
                            yearTrainings.forEach(a => itemsOfAct(a).forEach(({ type, value }) => {
                                const k = type.trim() || 'Outro';
                                const cur = byType.get(k) || { sum: 0, n: 0 };
                                byType.set(k, { sum: cur.sum + value, n: cur.n + 1 });
                            }));
                            const typeAverages = [...byType.entries()].map(([type, v]) => ({ type, avg: v.sum / v.n, n: v.n })).sort((a, b) => b.avg - a.avg);
                            const recentTrainings = ratedActivities.slice(0, 8);
                            const starRow = (v: number, size = 'w-4 h-4') => (
                                <span className="flex items-center gap-0.5">{[1, 2, 3, 4, 5].map(i => <Star key={i} className={`${size} ${v >= i - 0.25 ? 'fill-yellow-400 text-yellow-400' : 'text-gray-300'}`} />)}</span>
                            );
                            // Média geral: critérios da avaliação mensal + nota nos treinos + nota nos jogos (mesmo peso).
                            const overallParts = [...(avgPerformance ? Object.values(avgPerformance) : []), ...(trainingAvg != null ? [trainingAvg] : []), ...(gameAvg != null ? [gameAvg] : [])];
                            const overallAvg = overallParts.length ? overallParts.reduce((a, b) => a + b, 0) / overallParts.length : null;

                            const hasAnyEvaluations = allStudentActivities.length > 0;

                            return (
                                <>
                                    {(hasCurrentYearEvaluations || trainingAvg != null || gameAvg != null) && (
                                        <div className="bg-gradient-to-br from-purple-600 to-indigo-700 p-6 rounded-xl border shadow-sm text-white">
                                            <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
                                                <h4 className="font-bold flex items-center gap-2">
                                                    <Trophy className="w-5 h-5 text-yellow-400" /> Média Consolidada ({currentYear})
                                                </h4>
                                                {overallAvg != null && (
                                                    <div className="flex items-center gap-2 bg-white/15 rounded-full px-3 py-1" title="Média dos critérios da avaliação mensal e das notas nos treinos e jogos">
                                                        <span className="text-[10px] font-bold uppercase text-purple-100">Média geral</span>
                                                        <span className="text-lg font-black">{overallAvg.toFixed(1)}</span>
                                                        <span className="text-xs text-purple-200">/5</span>
                                                    </div>
                                                )}
                                            </div>
                                            <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
                                                {(() => { const cur = monthlyEvaluationsFor(activities, editingId!).find(m => m.month === currentMonth()); return cur ? (
                                                    <div className="bg-white/20 p-3 rounded-lg border border-white/40 shadow-sm flex flex-col items-center justify-center backdrop-blur-sm">
                                                        <span className="text-[10px] font-bold text-white uppercase mb-1 text-center">Avaliação do mês</span>
                                                        <div className="flex items-center gap-1">
                                                            <span className="text-xl font-black text-white">{cur.overall.toFixed(1)}</span>
                                                            <span className="text-xs text-purple-200">/5</span>
                                                        </div>
                                                        <span className="text-[10px] text-purple-100 mt-0.5">{monthLabel(cur.month)}</span>
                                                    </div>
                                                ) : null; })()}
                                                {trainingAvg != null && (
                                                    <div className="bg-yellow-400/20 p-3 rounded-lg border border-yellow-300/40 shadow-sm flex flex-col items-center justify-center backdrop-blur-sm">
                                                        <span className="text-[10px] font-bold text-yellow-100 uppercase mb-1 text-center">Nota nos treinos</span>
                                                        <div className="flex items-center gap-1">
                                                            <span className="text-xl font-black text-white">{trainingAvg.toFixed(1)}</span>
                                                            <span className="text-xs text-purple-200">/5</span>
                                                        </div>
                                                        <span className="text-[10px] text-purple-100 mt-0.5">{yearTrainings.length} treino(s)</span>
                                                    </div>
                                                )}
                                                {gameAvg != null && (
                                                    <div className="bg-yellow-400/20 p-3 rounded-lg border border-yellow-300/40 shadow-sm flex flex-col items-center justify-center backdrop-blur-sm">
                                                        <span className="text-[10px] font-bold text-yellow-100 uppercase mb-1 text-center">Nota nos jogos</span>
                                                        <div className="flex items-center gap-1">
                                                            <span className="text-xl font-black text-white">{gameAvg.toFixed(1)}</span>
                                                            <span className="text-xs text-purple-200">/5</span>
                                                        </div>
                                                        <span className="text-[10px] text-purple-100 mt-0.5">{yearGames.length} jogo(s)</span>
                                                    </div>
                                                )}
                                                {[
                                                    { key: 'habilidade', label: 'Habilidade' },
                                                    { key: 'tomadaDecisao', label: 'Tomada de Decisão' },
                                                    { key: 'coordenacaoMovimentacao', label: 'Coordenação' },
                                                    { key: 'comportamento', label: 'Comportamento' },
                                                    { key: 'disciplina', label: 'Disciplina' },
                                                    { key: 'comprometimento', label: 'Comprometimento' }
                                                ].filter(() => !!avgPerformance).map(criterion => (
                                                    <div key={criterion.key} className="bg-white/10 p-3 rounded-lg border border-white/20 shadow-sm flex flex-col items-center justify-center backdrop-blur-sm">
                                                        <span className="text-[10px] font-bold text-purple-100 uppercase mb-1 text-center">{criterion.label}</span>
                                                        <div className="flex items-center gap-1">
                                                            <span className="text-xl font-black text-white">{(avgPerformance as any)[criterion.key].toFixed(1)}</span>
                                                            <span className="text-xs text-purple-200">/5</span>
                                                        </div>
                                                    </div>
                                                ))}
                                            </div>
                                        </div>
                                    )}
                                    <div className="bg-white p-6 rounded-xl border shadow-sm">
                                        <div className="flex flex-wrap justify-between items-center gap-2 mb-4">
                                            <h4 className="font-bold text-gray-700 flex items-center gap-2">
                                                <Star className="w-5 h-5 text-yellow-500 fill-yellow-400" /> Notas nos treinos e jogos
                                            </h4>
                                            {ratedActivities.length > 0 && <span className="text-xs text-gray-400">{ratedTrainings.length} treino(s) e {ratedGames.length} jogo(s) avaliado(s) no total</span>}
                                        </div>
                                        {typeAverages.length > 0 && (
                                            <div className="mb-4">
                                                <p className="text-[11px] font-black uppercase text-gray-500 mb-2">Média por tipo de treino ({currentYear})</p>
                                                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                                                    {typeAverages.map(t => (
                                                        <div key={t.type} className="bg-blue-50 border border-blue-100 rounded-lg px-3 py-2">
                                                            <p className="text-[11px] font-bold text-blue-800 truncate" title={t.type}>{t.type}</p>
                                                            <p className="flex items-center gap-1.5"><span className="text-lg font-black text-gray-900">{t.avg.toFixed(1)}</span>{starRow(t.avg, 'w-3.5 h-3.5')}</p>
                                                            <p className="text-[10px] text-gray-400">{t.n} avaliação(ões)</p>
                                                        </div>
                                                    ))}
                                                </div>
                                            </div>
                                        )}
                                        {recentTrainings.length === 0 ? (
                                            <div className="p-8 text-center text-gray-400 bg-gray-50 rounded-2xl border-2 border-dashed border-gray-200">
                                                <p>Nenhuma nota registrada ainda. As notas aparecem aqui quando o professor encerra o treino ou dá as notas da partida na Agenda.</p>
                                            </div>
                                        ) : (
                                            <div className="divide-y">
                                                {recentTrainings.map(a => {
                                                    const mine = a.trainingRatings![editingId!];
                                                    const team = teamAvgOf(a);
                                                    return (
                                                        <div key={a.id} className="py-2.5 flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-3">
                                                            <div className="flex-1 min-w-0">
                                                                <p className="text-sm font-bold text-gray-800 truncate"><span className={`mr-1.5 text-[10px] font-black uppercase rounded px-1.5 py-0.5 ${a.type === 'GAME' ? 'bg-yellow-100 text-yellow-800' : 'bg-blue-100 text-blue-700'}`}>{a.type === 'GAME' ? 'Jogo' : 'Treino'}</span>{a.title}{a.type === 'GAME' && a.opponent ? ` x ${a.opponent}` : ''}</p>
                                                                <p className="text-xs text-gray-400 flex items-center gap-1"><Calendar className="w-3 h-3" /> {formatDate(a.date)}{team != null ? ` · média ${a.type === 'GAME' ? 'do time' : 'da turma'} ${team.toFixed(1)}` : ''}</p>
                                                                {itemsOfAct(a).length > 0 && (
                                                                    <p className="text-[11px] text-gray-500 mt-0.5">{itemsOfAct(a).map(x => `${x.type} ${x.value}★`).join(' · ')}</p>
                                                                )}
                                                            </div>
                                                            <div className="flex items-center gap-2">
                                                                {starRow(mine)}
                                                                <span className="text-sm font-black text-gray-800 w-8 text-right">{Number(mine).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}</span>
                                                            </div>
                                                        </div>
                                                    );
                                                })}
                                            </div>
                                        )}
                                    </div>
                                    {(() => {
                                        // Avaliação mensal automática: média das notas de treinos e jogos de cada mês.
                                        const months = monthlyEvaluationsFor(activities, editingId!);
                                        const thisMonth = currentMonth();
                                        const shown = showAllMonths ? months : months.slice(0, 6);
                                        return (
                                            <div className="bg-white p-6 rounded-xl border shadow-sm">
                                                <div className="flex flex-wrap justify-between items-center gap-2 mb-4">
                                                    <h4 className="font-bold text-gray-700 flex items-center gap-2">
                                                        <Star className="w-5 h-5 text-purple-600" /> Avaliação mensal
                                                    </h4>
                                                    <span className="text-[11px] text-gray-400">Automática: média das notas dos treinos e jogos do mês</span>
                                                </div>
                                                {months.length === 0 ? (
                                                    <div className="p-10 text-center text-gray-400 bg-gray-50 rounded-2xl border-2 border-dashed border-gray-200">
                                                        <Star className="w-10 h-10 mx-auto mb-2 opacity-20" />
                                                        <p>A avaliação mensal aparece aqui assim que o aluno receber notas nos treinos ou jogos do mês.</p>
                                                    </div>
                                                ) : (
                                                    <div className="space-y-3">
                                                        {shown.map(m => (
                                                            <div key={m.month} className={`p-4 rounded-xl border ${m.month === thisMonth ? 'bg-purple-50 border-purple-200' : 'bg-gray-50 border-gray-100'}`}>
                                                                <div className="flex flex-wrap items-center justify-between gap-3">
                                                                    <div>
                                                                        <p className="font-bold text-gray-800 flex items-center gap-2">{monthLabel(m.month)}{m.month === thisMonth && <span className="text-[10px] font-black uppercase bg-purple-600 text-white rounded px-1.5 py-0.5">mês atual · parcial</span>}</p>
                                                                        <p className="text-xs text-gray-500">{m.count} atividade(s) avaliada(s)</p>
                                                                    </div>
                                                                    <div className="flex items-center gap-2">
                                                                        <span className="text-3xl font-black text-purple-700">{m.overall.toFixed(1)}</span>
                                                                        <div className="flex flex-col"><span className="text-[10px] font-bold uppercase text-gray-400">nota do mês</span>{starRow(m.overall)}</div>
                                                                    </div>
                                                                </div>
                                                                <div className="grid grid-cols-2 gap-2 mt-3">
                                                                    <div className="bg-white rounded-lg border border-gray-100 p-2 text-center">
                                                                        <p className="text-[10px] font-bold uppercase text-gray-400">Treinos</p>
                                                                        <p className="text-lg font-black text-gray-800">{m.trainAvg != null ? m.trainAvg.toFixed(1) : '—'}</p>
                                                                        <p className="text-[10px] text-gray-400">{m.trainCount} treino(s)</p>
                                                                    </div>
                                                                    <div className="bg-white rounded-lg border border-gray-100 p-2 text-center">
                                                                        <p className="text-[10px] font-bold uppercase text-gray-400">Jogos</p>
                                                                        <p className="text-lg font-black text-gray-800">{m.gameAvg != null ? m.gameAvg.toFixed(1) : '—'}</p>
                                                                        <p className="text-[10px] text-gray-400">{m.gameCount} jogo(s)</p>
                                                                    </div>
                                                                </div>
                                                                {m.byType.length > 0 && (
                                                                    <div className="flex flex-wrap gap-1.5 mt-3">
                                                                        {m.byType.map(t => (
                                                                            <span key={t.type} className="text-[11px] bg-white border border-blue-100 text-blue-800 rounded-full px-2 py-0.5"><strong>{t.type}</strong> {t.avg.toFixed(1)}★</span>
                                                                        ))}
                                                                    </div>
                                                                )}
                                                            </div>
                                                        ))}
                                                        {months.length > 6 && (
                                                            <button type="button" onClick={() => setShowAllMonths(v => !v)} className="w-full py-2 rounded-lg border border-dashed text-xs font-bold text-purple-700 hover:bg-purple-50">
                                                                {showAllMonths ? 'Mostrar só os 6 últimos meses' : `Ver todos os meses (${months.length})`}
                                                            </button>
                                                        )}
                                                    </div>
                                                )}
                                                {hasAnyEvaluations && (
                                                    <details className="mt-4">
                                                        <summary className="text-xs font-bold text-gray-500 cursor-pointer">Avaliações manuais anteriores ({allStudentActivities.length})</summary>
                                                        <div className="space-y-3 mt-3">
                                                            {lastTwoActivities.map(activity => {
                                                                const evalData = activity.evaluations?.find(e => e.studentId === editingId);
                                                                if (!evalData) return null;
                                                                return (
                                                                    <div key={activity.id} className="bg-gray-50 p-3 rounded-xl border border-gray-100">
                                                                        <div className="flex justify-between items-center mb-2 text-sm"><span className="font-bold text-gray-700">{activity.title}</span><span className="text-xs text-gray-400">{formatDate(activity.date)}</span></div>
                                                                        <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
                                                                            {[['habilidade', 'Habilidade'], ['tomadaDecisao', 'Decisão'], ['coordenacaoMovimentacao', 'Coordenação'], ['comportamento', 'Comportamento'], ['disciplina', 'Disciplina'], ['comprometimento', 'Compromisso']].map(([k, l]) => (
                                                                                <div key={k} className="bg-white rounded-lg border border-gray-100 p-1.5 text-center"><p className="text-[9px] font-bold uppercase text-gray-400">{l}</p><p className="text-sm font-black text-purple-600">{(evalData as any)[k]}</p></div>
                                                                            ))}
                                                                        </div>
                                                                    </div>
                                                                );
                                                            })}
                                                        </div>
                                                    </details>
                                                )}
                                            </div>
                                        );
                                    })()}
                                </>
                            );
                        })()}
                    </div>
                </div>
            )}
            
            <div className="p-4 md:p-6 border-t bg-gray-50 rounded-b-2xl flex justify-end gap-3">
              <button type="button" onClick={() => { setIsModalOpen(false); stopCamera(); }} className="px-6 py-2.5 text-gray-500 font-bold hover:bg-gray-200 rounded-xl transition-colors">Fechar</button>
              {!isGuardian && activeTab === 'DETAILS' && (<button type="submit" form="student-form" className="px-10 py-2.5 bg-primary-600 text-white rounded-xl font-black shadow-lg shadow-primary-200 hover:bg-primary-700 transition-all">SALVAR ALTERAÇÕES</button>)}
            </div>
          </div>
        </div>
      )}

      {/* MODAL PIX - MERCADO PAGO */}
      {showPixModal && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/80 backdrop-blur-md p-4">
             <div className="bg-white rounded-3xl shadow-2xl w-full max-w-sm overflow-y-auto animate-in zoom-in duration-300" style={{ maxHeight: 'calc(100dvh - 2rem)' }}>
                <div className="bg-primary-600 p-6 text-white text-center">
                    <QrCode className="w-12 h-12 mx-auto mb-3 opacity-80" />
                    <h3 className="text-xl font-black uppercase tracking-tighter">Pagamento Instantâneo</h3>
                    <p className="text-primary-100 text-sm opacity-80">Aponte a câmera para o QR Code</p>
                </div>
                
                <div className="p-8 text-center space-y-6">
                    {pixPaid ? (
                        <div className="py-8 flex flex-col items-center gap-3">
                            <CheckCircle className="w-16 h-16 text-green-500" />
                            <p className="text-lg font-black text-green-700 uppercase">Pagamento confirmado!</p>
                            <p className="text-sm text-gray-500">A baixa foi feita automaticamente. Obrigado!</p>
                            <button onClick={confirmPixPaymentSuccess} className="mt-2 w-full py-3 bg-green-600 text-white rounded-xl font-black hover:bg-green-700">Fechar</button>
                        </div>
                    ) : pixLoading ? (
                        <div className="py-12 flex flex-col items-center gap-4"><Loader2 className="w-12 h-12 text-primary-600 animate-spin" /><p className="text-gray-500 font-bold animate-pulse">Gerando seu QR Code...</p></div>
                    ) : pixData ? (
                        <>
                           <div className="text-left bg-gray-50 rounded-xl border p-3 text-xs space-y-1 max-h-32 overflow-y-auto">
                               {pixData.items.map((it, i) => (<div key={i} className="flex justify-between gap-2"><span className="truncate text-gray-600">{it.description}</span><span className="font-bold whitespace-nowrap">R$ {it.amount.toFixed(2)}</span></div>))}
                               <div className="flex justify-between gap-2 border-t pt-1 mt-1 text-sm"><span className="font-black">Total</span><span className="font-black text-primary-600">R$ {pixData.total.toFixed(2)}</span></div>
                           </div>
                           <div className="relative group mx-auto w-fit p-3 bg-gray-50 rounded-2xl border-2 border-primary-100">
                               <img src={`data:image/jpeg;base64,${pixData.qrCodeBase64}`} alt="QR Code" className="w-56 h-56 mx-auto rounded-lg shadow-sm" />
                               <div className="absolute inset-0 group-hover:bg-primary-600/5 transition-colors pointer-events-none rounded-lg" />
                           </div>
                           <div className="space-y-3">
                               <button onClick={copyPixCode} className="w-full flex items-center justify-center gap-2 bg-gray-900 text-white py-3 rounded-xl font-bold hover:bg-gray-800 transition-all active:scale-95"><Copy className="w-4 h-4" /> Copiar Código PIX</button>
                               <p className="text-[11px] text-gray-500 font-medium px-2 flex items-center justify-center gap-1.5"><Loader2 className="w-3 h-3 animate-spin" /> Aguardando o pagamento... a baixa é automática.</p>
                           </div>
                        </>
                    ) : (
                        <div className="py-12 text-red-500 font-bold"><XCircle className="w-12 h-12 mx-auto mb-2" /> Falha ao gerar pagamento.</div>
                    )}
                </div>
                
                <div className="p-4 bg-gray-50 border-t flex justify-center">
                    <button onClick={() => { setShowPixModal(false); setPixPaid(false); }} className="text-gray-500 font-black text-xs hover:text-gray-700 transition-colors uppercase tracking-widest">{pixPaid ? 'Fechar' : 'Fechar (pago depois cai sozinho)'}</button>
                </div>
             </div>
        </div>
      )}

      {/* MODAL COBRANÇA AVULSA */}
      {showChargeModal && (
        <div className="fixed inset-0 z-[110] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
          <div className="bg-white rounded-2xl shadow-xl w-full max-sm p-6 animate-in slide-in-from-bottom-4 duration-200">
            <div className="flex justify-between items-center mb-6">
                <h3 className="text-lg font-black text-gray-800 uppercase tracking-tighter">{editingChargeId ? 'Editar Cobrança' : 'Lançar Cobrança'}</h3>
                <button onClick={() => { setShowChargeModal(false); setEditingChargeId(null); }} className="text-gray-400 hover:text-gray-600 transition-colors">✕</button>
            </div>
            <form onSubmit={handleSaveManualCharge} className="space-y-4">
                <div><label className="block text-xs font-bold text-gray-500 uppercase mb-1">Descrição</label><input required className="w-full border rounded-xl p-3 focus:ring-2 focus:ring-primary-500 outline-none" placeholder="Ex: Uniforme, Taxa de Torneio..." value={manualCharge.description} onChange={e => setManualCharge({...manualCharge, description: e.target.value})} /></div>
                <div className="grid grid-cols-2 gap-4">
                    <div><label className="block text-xs font-bold text-gray-500 uppercase mb-1">Valor (R$)</label><input required type="number" step="0.01" className="w-full border rounded-xl p-3 focus:ring-2 focus:ring-primary-500 outline-none font-bold" placeholder="0,00" value={manualCharge.amount || ''} onChange={e => setManualCharge({...manualCharge, amount: parseFloat(e.target.value) || 0})} /></div>
                    <div><label className="block text-xs font-bold text-gray-500 uppercase mb-1">Vencimento</label><input required type="date" className="w-full border rounded-xl p-3 focus:ring-2 focus:ring-primary-500 outline-none" value={manualCharge.date} onChange={e => setManualCharge({...manualCharge, date: e.target.value})} /></div>
                </div>
                <div className="pt-4 flex gap-3">
                  <button type="button" onClick={() => { setShowChargeModal(false); setEditingChargeId(null); }} className="flex-1 py-3 text-gray-500 font-bold hover:bg-gray-100 rounded-xl transition-colors">Cancelar</button>
                  <button type="submit" className="flex-1 py-3 bg-gray-900 text-white rounded-xl font-black hover:bg-black transition-all uppercase tracking-tight">{editingChargeId ? 'SALVAR' : 'LANÇAR'}</button>
                </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL NOVA OCORRÊNCIA */}
      {showOccurrenceModal && (
        <div className="fixed inset-0 z-120 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-md p-6 animate-in slide-in-from-bottom-4 duration-200">
            <div className="flex justify-between items-center mb-6">
                <h3 className="text-lg font-black text-gray-800 uppercase tracking-tighter flex items-center gap-2">
                    <MessageSquareWarning className="text-orange-600 w-5 h-5" /> Registrar Ocorrência
                </h3>
                <button onClick={() => setShowOccurrenceModal(false)} className="text-gray-400 hover:text-gray-600 transition-colors">✕</button>
            </div>
            <form onSubmit={handleSaveOccurrence} className="space-y-4">
                <div>
                    <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Descrição do Ocorrido</label>
                    <textarea required rows={4} className="w-full border rounded-xl p-3 focus:ring-2 focus:ring-orange-500 outline-none text-sm" 
                        placeholder="Descreva o comportamento, atraso ou aviso para o responsável..."
                        value={newOccurrence.description} onChange={e => setNewOccurrence({...newOccurrence, description: e.target.value})} />
                </div>
                <div>
                    <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Data da Ocorrência</label>
                    <input required type="date" className="w-full border rounded-xl p-3 focus:ring-2 focus:ring-orange-500 outline-none" 
                        value={newOccurrence.date} onChange={e => setNewOccurrence({...newOccurrence, date: e.target.value})} />
                </div>
                <p className="text-[10px] text-gray-400 italic">Ao salvar, uma mensagem será enviada automaticamente para o WhatsApp do responsável cadastrado.</p>
                <div className="pt-4 flex gap-3">
                    <button type="button" onClick={() => setShowOccurrenceModal(false)} className="flex-1 py-3 text-gray-500 font-bold hover:bg-gray-100 rounded-xl transition-colors">Cancelar</button>
                    <button type="submit" className="flex-1 py-3 bg-orange-600 text-white rounded-xl font-black hover:bg-orange-700 transition-all shadow-lg shadow-orange-100">SALVAR E ENVIAR</button>
                </div>
            </form>
          </div>
        </div>
      )}
      {/* MODAL MOTIVO INATIVAÇÃO */}
      {showInactiveReasonModal && (
        <div className="fixed inset-0 z-[130] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-md p-6 animate-in slide-in-from-bottom-4 duration-200">
            <div className="flex justify-between items-center mb-6">
                <h3 className="text-lg font-black text-gray-800 uppercase tracking-tighter flex items-center gap-2">
                    <Ban className="text-red-600 w-5 h-5" /> Motivo da Inativação
                </h3>
                <button onClick={() => {
                    if (!studentForm.inactiveReason && inactiveReasonText.trim() === '') {
                        setStudentForm({...studentForm, active: true});
                    }
                    setShowInactiveReasonModal(false);
                }} className="text-gray-400 hover:text-gray-600 transition-colors">✕</button>
            </div>
            <div className="space-y-4">
                <div>
                    <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Relate o motivo</label>
                    <textarea 
                        required 
                        rows={4} 
                        className="w-full border rounded-xl p-3 focus:ring-2 focus:ring-red-500 outline-none text-sm" 
                        placeholder="Ex: Mudança de cidade, insatisfação, problemas financeiros..."
                        value={inactiveReasonText} 
                        onChange={e => setInactiveReasonText(e.target.value)} 
                    />
                </div>
                <p className="text-[10px] text-gray-400 italic">Esta informação será guardada para futuras melhorias.</p>
                <div className="pt-4 flex gap-3">
                  <button type="button" onClick={() => {
                      if (!studentForm.inactiveReason && inactiveReasonText.trim() === '') {
                          setStudentForm({...studentForm, active: true});
                      }
                      setShowInactiveReasonModal(false);
                  }} className="flex-1 py-3 text-gray-600 font-bold bg-gray-100 hover:bg-gray-200 rounded-xl transition-colors uppercase tracking-tight">Cancelar</button>
                  <button type="button" onClick={() => {
                      setStudentForm({...studentForm, inactiveReason: inactiveReasonText});
                      setShowInactiveReasonModal(false);
                  }} className="flex-1 py-3 bg-red-600 text-white rounded-xl font-black hover:bg-red-700 transition-all uppercase tracking-tight">Confirmar</button>
                </div>
            </div>
          </div>
        </div>
      )}

      {/* MODAL AVALIAÇÃO MENSAL */}
      {showEvaluateModal && evalData && (
        <div className="fixed inset-0 z-[150] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-md p-6 animate-in slide-in-from-bottom-4 duration-200">
            <div className="flex justify-between items-center mb-6">
                <h3 className="text-lg font-black text-purple-900 uppercase tracking-tighter flex items-center gap-2">
                    <Star className="text-purple-600 w-5 h-5" /> Nova Avaliação Mensal
                </h3>
                <button onClick={() => setShowEvaluateModal(false)} className="text-gray-400 hover:text-gray-600 transition-colors">✕</button>
            </div>
            <form onSubmit={handleEvaluateSubmit} className="space-y-4">
                <div className="grid grid-cols-2 gap-4">
                    {[
                        { key: 'habilidade', label: 'Habilidade' },
                        { key: 'tomadaDecisao', label: 'Tomada de Decisão' },
                        { key: 'coordenacaoMovimentacao', label: 'Coordenação' },
                        { key: 'comportamento', label: 'Comportamento' },
                        { key: 'disciplina', label: 'Disciplina' },
                        { key: 'comprometimento', label: 'Comprometimento' }
                    ].map(criterion => (
                        <div key={criterion.key} className="bg-gray-50 p-3 rounded-xl border border-gray-100">
                            <label className="block text-[10px] font-black text-gray-500 uppercase tracking-wider mb-2">{criterion.label}</label>
                            <div className="flex items-center gap-1">
                                {[1, 2, 3, 4, 5].map(v => {
                                    const isSelected = evalData[criterion.key] >= v;
                                    return (
                                        <button
                                            key={v}
                                            type="button"
                                            onClick={() => setEvalData({ ...evalData, [criterion.key]: v })}
                                            className={`p-1.5 rounded-lg transition-all transform hover:scale-110 ${
                                                isSelected
                                                    ? 'text-yellow-400 bg-yellow-50'
                                                    : 'text-gray-300 hover:text-yellow-200 hover:bg-yellow-50/50'
                                            }`}
                                        >
                                            <Star className={`w-4 h-4 ${isSelected ? 'fill-current' : ''}`} />
                                        </button>
                                    );
                                })}
                            </div>
                        </div>
                    ))}
                </div>
                <div className="pt-4 flex gap-3">
                    <button type="button" onClick={() => setShowEvaluateModal(false)} className="flex-1 py-3 text-gray-500 font-bold hover:bg-gray-100 rounded-xl transition-colors">Cancelar</button>
                    <button type="submit" className="flex-1 py-3 bg-purple-600 text-white rounded-xl font-black hover:bg-purple-700 transition-all shadow-lg shadow-purple-100">SALVAR AVALIAÇÃO</button>
                </div>
            </form>
          </div>
        </div>
      )}




    </div>
  );
};
