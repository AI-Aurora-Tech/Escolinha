-- Atletas isentos da taxa de jogo (marcados antes da convocação).
-- Quem está na lista não recebe cobrança nem PIX ao confirmar presença.
-- Execute uma vez no SQL Editor do Supabase. Pode ser executado de novo sem problema.
ALTER TABLE public.activities ADD COLUMN IF NOT EXISTS fee_exempt jsonb NOT NULL DEFAULT '[]'::jsonb;
