-- Resultado por W.O. nos jogos da Agenda.
-- Execute uma vez no SQL Editor do Supabase. Pode ser executado de novo sem problema.
-- Valores: 'WIN' (W.O. a favor, 3 x 0) | 'LOSS' (W.O. contra, 0 x 3) | vazio (placar normal).
ALTER TABLE public.activities ADD COLUMN IF NOT EXISTS walkover text;
