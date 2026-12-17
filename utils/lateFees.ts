import { Transaction } from '../types';

// Juros por atraso das mensalidades NOVAS (geradas com late_fee_daily):
// a partir do 11º dia de atraso, soma o valor diário por dia (R$ 0,50 por padrão).
// Mensalidades antigas (sem late_fee_daily) seguem a regra anterior, sem juros.
export const LATE_GRACE_DAYS = 10;
export const LATE_DAILY_FEE = 0.5;

const toDay = (iso: string) => Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10)));
export const daysLate = (dueDate: string, payDay: string) => Math.max(0, Math.round((toDay(payDay) - toDay(dueDate)) / 86400000));
const round2 = (n: number) => Math.round(n * 100) / 100;

// Juros acumulados numa data (0 se não se aplica).
export const lateInterest = (tx: Pick<Transaction, 'date' | 'lateFeeDaily'>, payDay: string) => {
  if (!tx.lateFeeDaily) return 0;
  const extra = daysLate(tx.date, payDay) - LATE_GRACE_DAYS;
  return extra > 0 ? round2(extra * tx.lateFeeDaily) : 0;
};

// Valor devido numa data:
// - com desconto e pago até o vencimento → valor com desconto;
// - depois → valor integral (+ juros a partir do 11º dia, se a mensalidade tiver a regra).
// Cobranças sem valor integral guardado (antigas/avulsas) ficam com o valor lançado.
export const amountDue = (tx: Transaction, payDay: string) => {
  if (tx.fullAmount == null) return tx.amount;
  if (tx.discountAmount != null && payDay <= tx.date) return tx.discountAmount;
  return round2(tx.fullAmount + lateInterest(tx, payDay));
};
