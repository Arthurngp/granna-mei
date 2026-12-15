-- "Você é MEI?" (pedido do Arthur, 2026-12-15). null: ainda não respondeu (o painel pergunta no Início).
-- false: o painel e o WhatsApp escondem o limite de faturamento do MEI (o lembrete do DAS, se houver, continua).
alter table public.perfis add column if not exists mei boolean;

-- Quem já tem o lembrete do DAS já disse que é MEI (no cadastro): não ouve a pergunta de novo (OK do Arthur, 2026-12-15).
-- Só preenche quem ainda não respondeu; não troca resposta nenhuma. Em 2026-12-15 eram 6 de 15 clientes.
update public.perfis p set mei = true
 where p.mei is null and exists (select 1 from public.fixas f where f.user_id = p.id and f.das);

-- O cliente só grava as colunas do perfil liberadas uma a uma (20261115120000_base.sql revoga o update geral).
grant update (mei) on public.perfis to authenticated;
