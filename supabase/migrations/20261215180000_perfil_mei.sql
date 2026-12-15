-- "Você é MEI?" (pedido do Arthur, 2026-12-15). null: ainda não respondeu (o painel pergunta no Início).
-- false: o painel e o WhatsApp escondem o limite de faturamento do MEI e o DAS. Só acrescenta: não mexe em nenhum dado.
alter table public.perfis add column if not exists mei boolean;

-- O cliente só grava as colunas do perfil liberadas uma a uma (20261115120000_base.sql revoga o update geral).
grant update (mei) on public.perfis to authenticated;
