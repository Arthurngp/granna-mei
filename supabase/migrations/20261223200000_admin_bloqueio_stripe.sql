-- Admin: bloquear e dar dias grátis não passam por cima de assinatura viva na Stripe (auditoria de 22/12, achado 3).
--
--   - Bloquear com assinatura viva: RECUSA. O painel admin chama antes o servidor (/admin/cancelar-assinatura), que cancela na Stripe
--     na hora e já grava o resultado; a trava aqui só pega quem chamar a função direto (ou um admin velho em cache). Sem ela o cliente
--     bloqueado seguia sendo cobrado e o próximo pagamento aprovado desbloqueava a conta sozinho.
--   - Estender ou voltar o teste com assinatura viva: RECUSA. A Stripe ignorava os dias grátis e cobrava na data de sempre.
--   - "Viva" é a mesma conta que a cortesia já fazia (20261215050000_admin_cortesia_stripe.sql), agora numa variável só.
--
-- Substitui a função admin_acao inteira (create or replace), a partir de 20261215050000_admin_cortesia_stripe.sql: quem roda esta
-- não precisa rodar aquela. TODAS as outras ações seguem exatamente como eram. Idempotente. Rodar só depois do backup.

create or replace function public.admin_acao(p_user uuid, p_acao text, p_motivo text default '', p_dias integer default 0) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare antes jsonb; depois jsonb; previo jsonb; viva boolean;
begin
  if not public.eh_admin() then raise exception 'acesso negado' using errcode = '42501'; end if;
  if p_acao in ('cortesia', 'liberar', 'bloquear', 'estender_teste', 'voltar_teste', 'desfazer_cortesia') and length(trim(coalesce(p_motivo, ''))) < 3 then
    raise exception 'motivo obrigatório' using errcode = '22023';
  end if;
  select to_jsonb(a) into antes from public.assinaturas a where a.user_id = p_user;
  if antes is null and p_acao not in ('verificar_numero', 'desverificar_numero') then raise exception 'cliente sem assinatura' using errcode = '22023'; end if;

  -- Assinatura viva na Stripe = em dia ou atrasada (a Stripe tenta de novo), ou bloqueada pela carência ainda com a fatura em aberto
  -- (atrasada_desde preenchido); sem cancelamento marcado para o fim do período.
  viva := coalesce(antes ->> 'stripe_subscription_id' is not null and antes ->> 'cancela_em' is null
    and (antes ->> 'status' in ('ativa', 'atrasada') or (antes ->> 'status' = 'bloqueada' and antes ->> 'atrasada_desde' is not null)), false);
  if viva and p_acao in ('estender_teste', 'voltar_teste') then
    raise exception 'a conta já tem assinatura paga na Stripe, que cobraria na data de sempre. Dias grátis são só para quem ainda não assina.' using errcode = '22023';
  end if;
  -- Bloqueada pela carência já está bloqueada: repetir o bloqueio não muda nada e não precisa de recusa.
  if viva and p_acao = 'bloquear' and antes ->> 'status' <> 'bloqueada' then
    raise exception 'a conta tem assinatura ativa na Stripe, que seguiria cobrando o cliente bloqueado. Atualize a página do admin e bloqueie de novo: o bloqueio cancela a assinatura antes.' using errcode = '22023';
  end if;

  if p_acao = 'estender_teste' then
    if p_dias < 1 or p_dias > 90 then raise exception 'dias entre 1 e 90' using errcode = '22023'; end if;
    update public.assinaturas set status = 'trial', trial_fim = greatest(trial_fim, current_date) + p_dias, prox_cobranca = greatest(trial_fim, current_date) + p_dias, motivo = p_motivo, atualizado_em = now() where user_id = p_user;
  elsif p_acao = 'cortesia' then
    -- Durante a cortesia a cobrança ignora a Stripe (cobranca-regras.ts) e a tela de assinatura não oferece cancelar: com a assinatura
    -- viva, a Stripe seguiria cobrando quem acha que está de graça.
    if viva then
      raise exception 'a conta tem assinatura ativa na Stripe, que seguiria cobrando durante a cortesia. Cancele a assinatura na Stripe antes de dar a cortesia.' using errcode = '22023';
    end if;
    update public.assinaturas set status = 'cortesia', motivo = p_motivo, atualizado_em = now() where user_id = p_user;
  elsif p_acao = 'desfazer_cortesia' then
    if antes ->> 'status' is distinct from 'cortesia' then
      raise exception 'a conta não está em cortesia' using errcode = '22023';
    end if;
    -- Conta com assinatura na Stripe: durante a cortesia a cobrança ignora os eventos da Stripe (cobranca-regras.ts), então ela pode
    -- ter sido cancelada ou paga nesse meio-tempo e nenhum evento futuro corrige. Restaurar o retrato antigo erraria; o admin decide.
    if antes ->> 'stripe_subscription_id' is not null then
      raise exception 'a conta tem assinatura na Stripe e, durante a cortesia, a Stripe não atualiza o status, então não dá para saber se ela segue valendo. Use "Liberar como em dia" ou "Bloquear acesso".' using errcode = '22023';
    end if;
    select au.detalhes into previo
      from public.admin_auditoria au
     where au.alvo_user_id = p_user and au.acao = 'cortesia'
       and au.detalhes ->> 'depois' = 'cortesia'
       and au.detalhes ->> 'antes' in ('trial', 'ativa', 'atrasada', 'bloqueada')
     order by au.criado_em desc, au.id desc
     limit 1;
    if previo is null then
      raise exception 'não sei como a conta estava antes da cortesia (sem registro). Use "Estender o teste grátis", "Liberar como em dia" ou "Bloquear acesso".' using errcode = '22023';
    end if;
    update public.assinaturas set
      status = previo ->> 'antes',
      trial_fim = case when previo ->> 'antes' = 'trial' and previo ->> 'trial_fim_antes' is not null then (previo ->> 'trial_fim_antes')::date else trial_fim end,
      motivo = p_motivo, atualizado_em = now()
    where user_id = p_user;
  elsif p_acao = 'liberar' then
    -- Zera o atraso: com a data velha, o próximo aviso de falha da Stripe voltaria a conta a "atrasada" já vencida na carência
    -- (cobranca-regras.ts reaproveita atrasada_desde) e o bloqueio automático desfaria a liberação na hora.
    update public.assinaturas set status = 'ativa', atrasada_desde = null, motivo = p_motivo, atualizado_em = now() where user_id = p_user;
  elsif p_acao = 'bloquear' then
    update public.assinaturas set status = 'bloqueada', motivo = p_motivo, atualizado_em = now() where user_id = p_user;
  elsif p_acao = 'voltar_teste' then
    update public.assinaturas set status = 'trial', trial_fim = current_date + greatest(p_dias, 1), motivo = p_motivo, atualizado_em = now() where user_id = p_user;
  elsif p_acao = 'verificar_numero' then
    update public.perfis set whats_verificado = true where id = p_user;
  elsif p_acao = 'desverificar_numero' then
    update public.perfis set whats_verificado = false where id = p_user;
  else
    raise exception 'ação desconhecida' using errcode = '22023';
  end if;

  select to_jsonb(a) into depois from public.assinaturas a where a.user_id = p_user;
  insert into public.admin_auditoria (admin_id, acao, alvo_user_id, detalhes)
  values ((select auth.uid()), p_acao, p_user, jsonb_build_object('motivo', p_motivo, 'dias', p_dias,
    'antes', antes ->> 'status', 'depois', depois ->> 'status', 'trial_fim_antes', antes ->> 'trial_fim', 'trial_fim_depois', depois ->> 'trial_fim'));
  return jsonb_build_object('ok', true, 'situacao', depois ->> 'status', 'trial_fim', depois ->> 'trial_fim');
end $$;

-- Mesmas permissões de sempre: só quem está logado chama, e a função confere eh_admin() lá dentro.
revoke all on function public.admin_acao(uuid, text, text, integer) from public, anon;
grant execute on function public.admin_acao(uuid, text, text, integer) to authenticated;
