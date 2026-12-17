
export enum UserRole {
  ADMIN = 'ADMIN',
  PROFESSOR = 'PROFESSOR',
  RESPONSAVEL = 'RESPONSAVEL',
}

export enum PaymentStatus {
  PAID = 'PAID',
  PENDING = 'PENDING',
  LATE = 'LATE',
  CANCELLED = 'CANCELLED',
}

export enum TransactionType {
  INCOME = 'INCOME', // Mensalidades / Receitas
  EXPENSE = 'EXPENSE', // Contas a pagar / Despesas
}

export enum PaymentMethod {
  CASH = 'CASH',
  PIX_MERCADO_PAGO = 'PIX_MERCADO_PAGO',
  PIX_MANUAL = 'PIX_MANUAL',
  CREDIT_CARD = 'CREDIT_CARD',
  DEBIT_CARD = 'DEBIT_CARD',
  BOLETO = 'BOLETO',
  TRANSFER = 'TRANSFER',
  OTHER = 'OTHER'
}

export interface Plan {
  id: string;
  name: string;
  price: number;          // valor integral
  discountPrice?: number; // valor com desconto se pago até o vencimento (opcional)
  dueDay: number; 
  description?: string; 
}

export interface Group {
  id: string;
  name: string;
  type?: 'TRAINING' | 'GAME';
}

export interface Guardian {
  name: string;
  phone: string;
  email: string;
  cpf: string;
}

export interface Address {
  cep: string;
  street: string;
  number: string;
  complement: string;
  district: string;
  city: string;
  state: string;
}

export interface DocumentItem {
    delivered: boolean;
    isDigital: boolean;
}

export interface StudentDocuments {
  rg: boolean | DocumentItem;
  cpf: boolean | DocumentItem;
  medical: boolean | DocumentItem;
  address: boolean | DocumentItem;
  school: boolean | DocumentItem;
}

export interface MonthlyEvaluation {
  id: string;
  month: string; // "YYYY-MM"
  habilidade: number;
  tomadaDecisao: number;
  coordenacaoMovimentacao: number;
  comportamento: number;
  disciplina: number;
  comprometimento: number;
  observacoes?: string;
}

export interface Student {
  id: string;
  name: string;
  birthDate: string; 
  rg: string;        
  cpf: string;       
  phone: string;     
  medicalCertificateExpiry: string; 
  photoUrl?: string;
  address: Address; 
  guardian: Guardian;
  planId: string;
  groupIds: string[]; 
  positions: string[];
  active: boolean;
  inactiveReason?: string;
  competitive?: boolean; // aluno competitivo
  enrollmentDate?: string;
  inactivationDate?: string;
  documents: StudentDocuments;
  createdAt?: string;
  evaluations?: MonthlyEvaluation[];
}

export interface LineupPosition {
  id: string; // e.g., 'GK', 'LB', 'CB1', etc.
  label: string;
  studentId?: string;
  jerseyNumber?: string;
  x: number; // percentage
  y: number; // percentage
}

export interface LineupReserve {
  studentId: string;
  jerseyNumber?: string;
}

export interface Lineup {
  formation: string; // e.g., '4-4-2'
  starting: LineupPosition[];
  reserves: LineupReserve[];
}

export interface ActivityRSVP {
  id: string;
  activityId: string;
  studentId: string;
  status: 'CONFIRMED' | 'DECLINED';
  transportOption?: 'DIRECT' | 'TRANSPORT';
  createdAt: string;
}

export interface PerformanceEvaluation {
  studentId: string;
  habilidade: number;
  tomadaDecisao: number;
  coordenacaoMovimentacao: number;
  comportamento: number;
  disciplina: number;
  comprometimento: number;
}

// Gol contra marcado pelo adversário: conta no placar, mas não vai para nenhum atleta.
export const OWN_GOAL_ID = 'OWN_GOAL';

export interface Activity {
  id: string;
  title: string;
  type: 'TRAINING' | 'GAME' | 'MONTHLY_EVALUATION'; 
  fee?: number; 
  location?: string; 
  presentationLocation?: string;
  presentationTime?: string; 
  directToGameTime?: string;
  askTransport?: boolean;
  opponent?: string; 
  homeScore?: number; 
  awayScore?: number; 
  scorers?: string[]; // id do atleta que marcou cada gol, ou OWN_GOAL_ID (gol contra do adversário)
  walkover?: 'WIN' | 'LOSS';
  trainingPlan?: string;                     // treino: o que será realizado
  trainingRatings?: Record<string, number>;  // treino encerrado: nota de 1 a 5 por aluno presente (média dos itens, se houver)
  trainingItemRatings?: Record<string, number[]>; // treino com plano em etapas: nota de cada etapa por aluno (0 = sem nota)
  finishedAt?: string;                       // treino encerrado em (ISO) // resultado por W.O. (3 x 0 a favor ou 0 x 3 contra), sem artilheiros
  groupId?: string; 
  participants?: string[]; 
  date: string; 
  startTime: string; 
  endTime: string; 
  description?: string;
  recurrence?: 'weekly' | 'none';
  attendance: string[]; 
  feePayments?: string[]; 
  feeExempt?: string[];                      // jogo: atletas isentos da taxa (não geram cobrança nem PIX)
  lineup?: Lineup;
  rsvps?: ActivityRSVP[];
  evaluations?: PerformanceEvaluation[];
  sentAt?: string;
}

export interface Transaction {
  id: string;
  description: string;
  category?: string; // Novo campo
  amount: number;
  type: TransactionType;
  date: string; // Data de vencimento
  paymentDate?: string; // Novo campo: Data efetiva do pagamento
  status: PaymentStatus;
  studentId?: string; 
  paymentMethod?: PaymentMethod; 
  planId?: string; 
  paymentLink?: string; 
  externalReference?: string; 
  preferenceId?: string; 
  recurrence?: 'NONE' | 'MONTHLY'; // Novo campo
  fullAmount?: number;     // mensalidade com desconto: valor integral (vale após o vencimento)
  discountAmount?: number; // mensalidade com desconto: valor se pago até o vencimento
  lateFeeDaily?: number;   // mensalidades novas: juros por dia a partir do 11º dia de atraso
  createdAt?: string;
}

export interface Occurrence {
  id: string;
  studentId: string;
  description: string;
  date: string;
  createdAt: string;
}

export interface User {
  id: string;
  name: string;
  email: string;
  password?: string; 
  role: UserRole;
  avatar: string;
  cpf?: string; 
}
