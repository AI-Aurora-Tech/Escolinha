-- PIX do portal do responsável: um código do Mercado Pago para uma ou várias cobranças.
-- As cobranças pagas juntas recebem a mesma referência em pix_ref.
-- Execute uma vez no SQL Editor do Supabase. Pode ser executado de novo sem problema.
ALTER TABLE public.transactions ADD COLUMN IF NOT EXISTS pix_ref text;
CREATE INDEX IF NOT EXISTS transactions_pix_ref_idx ON public.transactions (pix_ref);
