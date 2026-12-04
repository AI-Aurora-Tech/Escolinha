-- Treinos: plano do que será realizado e notas (1 a 5 estrelas) dos alunos ao encerrar.
-- Execute uma vez no SQL Editor do Supabase. Pode ser executado de novo sem problema.
ALTER TABLE public.activities ADD COLUMN IF NOT EXISTS training_plan text;          -- o que será realizado no treino
ALTER TABLE public.activities ADD COLUMN IF NOT EXISTS training_ratings jsonb;      -- { "id_do_aluno": nota de 1 a 5 }
ALTER TABLE public.activities ADD COLUMN IF NOT EXISTS finished_at timestamptz;     -- quando o treino foi encerrado
