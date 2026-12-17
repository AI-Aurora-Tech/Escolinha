-- Juros por atraso nas mensalidades NOVAS: a partir do 11º dia de atraso, R$ 0,50 por dia.
-- Mensalidades já geradas ficam sem essa coluna preenchida e seguem a regra anterior.
-- Requer também add_plan_discount.sql (coluna full_amount). Execute uma vez no SQL Editor do Supabase.
ALTER TABLE public.transactions ADD COLUMN IF NOT EXISTS full_amount numeric;
ALTER TABLE public.transactions ADD COLUMN IF NOT EXISTS discount_amount numeric;
ALTER TABLE public.transactions ADD COLUMN IF NOT EXISTS late_fee_daily numeric;
