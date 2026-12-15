-- Lançamento não pode apontar para carteira que não existe (auditoria de 14/12, A19). Sem a chave, apagar uma carteira em uso (painel aberto há
-- tempo, lançamento novo pelo WhatsApp) deixava o lançamento órfão: some do saldo de todas as contas sem aviso.
--
-- NO ACTION (o padrão), de propósito, e não RESTRICT: ao apagar o login (excluir.ts, exclusão em 30 dias), carteiras e lançamentos saem na
-- mesma cascata, e NO ACTION só confere no fim do comando, então não depende da ordem em que a cascata apaga as tabelas. RESTRICT confere na
-- hora e passaria ou não conforme essa ordem (no teste local passou, com os lançamentos saindo antes).
-- carteira_destino_id nulo (lançamento que não é transferência) não é checado (MATCH SIMPLE).
--
-- Antes de rodar, conferir órfãos (precisa dar 0; deu 0 de 53 lançamentos em 2026-12-15):
--   select count(*) from public.lancamentos l where not exists (select 1 from public.carteiras c where c.user_id = l.user_id and c.id = l.carteira_id)
--      or (l.carteira_destino_id is not null and not exists (select 1 from public.carteiras c where c.user_id = l.user_id and c.id = l.carteira_destino_id));
alter table public.lancamentos drop constraint if exists lancamentos_carteira_fk;
alter table public.lancamentos drop constraint if exists lancamentos_carteira_destino_fk;
alter table public.lancamentos
  add constraint lancamentos_carteira_fk foreign key (user_id, carteira_id) references public.carteiras (user_id, id),
  add constraint lancamentos_carteira_destino_fk foreign key (user_id, carteira_destino_id) references public.carteiras (user_id, id);
