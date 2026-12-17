import { supabase } from '../lib/supabaseClient';
import { getMPAccessToken } from './mercadoPago';
import { sendZApiMessage } from './zapiService';
import { Transaction, PaymentStatus, PaymentMethod } from '../types';

// PIX do portal do responsável: um único código do Mercado Pago para uma ou várias cobranças.
// As cobranças escolhidas recebem a mesma referência na coluna pix_ref (a external_reference
// original, como a da taxa de jogo, não é alterada). Quando o Mercado Pago aprova o pagamento,
// todas as cobranças com essa referência são baixadas — pelo webhook e, como garantia, pelo
// próprio sistema (enquanto o QR Code está aberto e sempre que o sistema é carregado).

export const todaySP = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });

// Valor a pagar hoje: mensalidade com desconto vale o desconto até o vencimento e o integral depois.
export const effectiveAmount = (tx: Transaction, today = todaySP()) =>
  tx.fullAmount != null && tx.discountAmount != null ? (today <= tx.date ? tx.discountAmount : tx.fullAmount) : tx.amount;

export const newPixRef = () => `pix_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

// Data de criação embutida na referência (para não consultar códigos antigos).
const refTime = (ref: string) => Number(ref.split('_')[1]) || 0;
export const isRecentPixRef = (ref: string, days = 3) => Date.now() - refTime(ref) < days * 24 * 60 * 60 * 1000;

// O Mercado Pago aprovou algum pagamento com esta referência?
export const isPixApproved = async (ref: string): Promise<boolean> => {
  const token = await getMPAccessToken();
  if (!token) return false;
  try {
    const res = await fetch(`/api/mp/v1/payments/search?external_reference=${encodeURIComponent(ref)}`, {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
    });
    if (!res.ok) return false;
    const data = await res.json();
    return (data?.results || []).some((p: any) => p?.status === 'approved');
  } catch {
    return false;
  }
};

// Se aprovado, dá baixa nas cobranças da referência que ainda não estão pagas e avisa o responsável.
// Retorna quantas cobranças foram baixadas agora (0 se não aprovado ou se já estavam pagas).
export const settlePixRef = async (ref: string): Promise<number> => {
  if (!(await isPixApproved(ref))) return 0;
  const { data: updated, error } = await supabase
    .from('transactions')
    .update({ status: PaymentStatus.PAID, payment_date: todaySP(), payment_method: PaymentMethod.PIX_MERCADO_PAGO })
    .eq('pix_ref', ref)
    .neq('status', PaymentStatus.PAID)
    .select('id, description, amount, student_id');
  if (error || !updated?.length) return 0;

  // Um aviso por responsável, listando o que foi pago.
  const byStudent = new Map<string, any[]>();
  updated.forEach((t: any) => { if (t.student_id) byStudent.set(t.student_id, [...(byStudent.get(t.student_id) || []), t]); });
  for (const [studentId, txs] of byStudent) {
    const { data: student } = await supabase.from('students').select('name, guardian').eq('id', studentId).maybeSingle();
    const phone = student?.guardian?.phone;
    if (!phone) continue;
    const total = txs.reduce((s, t) => s + Number(t.amount || 0), 0);
    const lines = txs.map(t => `📌 ${t.description} — R$ ${Number(t.amount).toFixed(2)}`).join('\n');
    const msg = `✅ *PAGAMENTO RECEBIDO* ⚽\n\nOlá *${student.guardian.name}*!\nConfirmamos o recebimento do PIX do atleta *${student.name}*:\n\n${lines}\n\n💰 Total: *R$ ${total.toFixed(2)}*\n\nObrigado! Garotos do Martinica.`;
    sendZApiMessage(phone, msg).catch(() => {});
  }
  return updated.length;
};
