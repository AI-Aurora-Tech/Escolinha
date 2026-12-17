-- Planos com valor integral e valor com desconto (pago até o vencimento).
-- Execute uma vez no SQL Editor do Supabase. Pode ser executado de novo sem problema.

-- Valor com desconto do plano (o "price" continua sendo o valor integral).
ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS discount_price numeric;

-- Nas mensalidades novas: valor integral e valor com desconto.
-- "amount" começa com o valor com desconto e passa para o integral depois do vencimento.
ALTER TABLE public.transactions ADD COLUMN IF NOT EXISTS full_amount numeric;
ALTER TABLE public.transactions ADD COLUMN IF NOT EXISTS discount_amount numeric;
