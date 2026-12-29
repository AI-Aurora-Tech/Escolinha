-- Permite excluir planos pelo sistema.
-- 1) Alunos e mensalidades ligados a um plano excluído ficam sem plano (histórico preservado).
-- 2) Garante a permissão de exclusão na tabela de planos.
-- Execute uma vez no SQL Editor do Supabase. Pode ser executado de novo sem problema.

DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT c.conname, t.relname AS tbl, a.attname AS col
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)
    WHERE c.contype = 'f'
      AND c.confrelid = 'public.plans'::regclass
      AND n.nspname = 'public'
  LOOP
    EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I', r.tbl, r.conname);
    EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I FOREIGN KEY (%I) REFERENCES public.plans(id) ON DELETE SET NULL', r.tbl, r.conname, r.col);
  END LOOP;
END $$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_class WHERE oid = 'public.plans'::regclass AND relrowsecurity)
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'plans' AND cmd IN ('DELETE', 'ALL')) THEN
    CREATE POLICY "Permitir excluir planos" ON public.plans FOR DELETE USING (true);
  END IF;
END $$;
