-- A faixa de renda pessoal (perfis.renda_faixa) foi perguntada no cadastro e a pergunta saiu; ninguém lê a coluna (painel, servidor,
-- admin e funções do banco conferidos em 2026-12-15), e dado pessoal sem uso não fica guardado (LGPD, art. 6º, III). Auditoria de 14/12, A2.
-- Em 2026-12-15 os 16 perfis tinham a renda vazia, mas o cliente ainda podia gravá-la. Apagar a coluna leva junto o grant e o check.
-- Nenhuma view nem função depende dela. Idempotente.
alter table public.perfis drop column if exists renda_faixa;
