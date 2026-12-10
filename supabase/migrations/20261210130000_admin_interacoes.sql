-- Volume de interações para a aba "Interações" do admin (pedido do Arthur em 2026-12-10): mensagens recebidas por tipo, respostas e avisos
-- enviados, reações, documentos e áudios recebidos e lidos, minutos de áudio e o custo de IA de cada um, por dia e por hora.
--
-- De onde vem cada número:
--   recebidas      = toda linha de public.mensagens (inclusive as juntadas pela espera de 10 s, que ficam 'ignorada': cada uma chegou)
--   respondidas    = linha com resposta não vazia; avisos = public.avisos e public.envios_manuais enviados no dia
--   reagidas       = a mesma regra de server/src/voz.ts reacaoPara: status 'ok' e (despedida ou gravou lançamento, conta, fixa ou baixa)
--   lido           = o documento passou pela IA de leitura (chamada 'documento'); o áudio foi transcrito (chamada 'audio' ou segundos medidos).
--                    Antes de 25/11 não há ia_chamadas: conta como lido o que terminou em 'ok' ou 'pergunta'.
--   custo          = soma do `usd` de cada chamada de IA (ia_chamadas, desde 25/11); custo_sem_medida = mensagens sem esse registro
-- Os números do simulador do admin (5500900000001 a ...006) ficam de fora: é teste, não uso.
-- Só leitura, security definer com eh_admin(). Idempotente.

create or replace function public.admin_interacoes(p_inicio date, p_fim date) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  ini timestamptz;
  fim timestamptz;
  hoje date := (now() at time zone 'America/Sao_Paulo')::date;
  ultimo date;
begin
  if not public.eh_admin() then raise exception 'acesso negado' using errcode = '42501'; end if;
  if p_inicio is null or p_fim is null or p_fim < p_inicio or p_fim - p_inicio > 366 then
    raise exception 'periodo invalido' using errcode = '22023';
  end if;
  ultimo := least(p_fim, hoje);
  ini := p_inicio::timestamp at time zone 'America/Sao_Paulo';
  fim := (p_fim + 1)::timestamp at time zone 'America/Sao_Paulo';
  return (
    with m as (
      select
        (x.criado_em at time zone 'America/Sao_Paulo')::date as dia,
        extract(hour from x.criado_em at time zone 'America/Sao_Paulo')::int as hora,
        x.tipo,
        coalesce(trim(x.resposta), '') <> '' as respondeu,
        x.status = 'ok' and (
          x.intencao = 'despedida'
          or (jsonb_typeof(x.efeitos) = 'object' and exists (
            select 1 from jsonb_each(x.efeitos) e
            where e.key in ('lancamentos', 'contas', 'fixas', 'contasPagas') and jsonb_typeof(e.value) = 'array' and jsonb_array_length(e.value) > 0))
        ) as reagiu,
        case when jsonb_typeof(x.ia_chamadas) = 'array' then x.ia_chamadas end as ia,
        x.status,
        coalesce(x.audio_seg, 0)::numeric as audio_seg,
        x.custo_usd
      from public.mensagens x
      where x.criado_em >= ini and x.criado_em < fim
        and x.telefone not in ('5500900000001', '5500900000002', '5500900000003', '5500900000004', '5500900000005', '5500900000006')
    ),
    c as (
      select m.*,
        (select coalesce(sum((k->>'usd')::numeric), 0) from jsonb_array_elements(coalesce(m.ia, '[]'::jsonb)) k where k->>'tarefa' = 'audio') as usd_transcricao,
        (select coalesce(sum((k->>'usd')::numeric), 0) from jsonb_array_elements(coalesce(m.ia, '[]'::jsonb)) k where k->>'tarefa' = 'documento') as usd_leitura,
        (select count(*) > 0 from jsonb_array_elements(coalesce(m.ia, '[]'::jsonb)) k where k->>'tarefa' = 'audio') as transcreveu,
        (select count(*) > 0 from jsonb_array_elements(coalesce(m.ia, '[]'::jsonb)) k where k->>'tarefa' = 'documento') as leu
      from m
    ),
    por_dia as (
      select c.dia,
        count(*) as recebidas,
        count(*) filter (where c.tipo = 'texto') as texto,
        count(*) filter (where c.tipo = 'audio') as audio,
        count(*) filter (where c.tipo = 'foto') as foto,
        count(*) filter (where c.tipo = 'pdf') as pdf,
        count(*) filter (where c.tipo not in ('texto', 'audio', 'foto', 'pdf')) as outro,
        count(*) filter (where c.respondeu) as respondidas,
        count(*) filter (where c.reagiu) as reagidas,
        count(*) filter (where c.tipo = 'audio' and (c.transcreveu or c.audio_seg > 0 or (c.ia is null and c.status in ('ok', 'pergunta')))) as audios_lidos,
        count(*) filter (where c.tipo in ('foto', 'pdf') and (c.leu or (c.ia is null and c.status in ('ok', 'pergunta')))) as docs_lidos,
        coalesce(sum(c.audio_seg) filter (where c.tipo = 'audio'), 0) as audio_seg,
        coalesce(sum(c.custo_usd), 0) as custo_usd,
        coalesce(sum(c.custo_usd) filter (where c.tipo = 'texto'), 0) as custo_texto,
        coalesce(sum(c.custo_usd) filter (where c.tipo = 'audio'), 0) as custo_audio,
        coalesce(sum(c.usd_transcricao), 0) as custo_transcricao,
        coalesce(sum(c.custo_usd) filter (where c.tipo in ('foto', 'pdf')), 0) as custo_docs,
        coalesce(sum(c.usd_leitura), 0) as custo_leitura,
        count(*) filter (where c.custo_usd is null) as sem_custo
      from c group by c.dia
    ),
    avisos as (
      select (coalesce(a.enviado_em, a.criado_em) at time zone 'America/Sao_Paulo')::date as dia, count(*) as n
      from public.avisos a
      where a.status = 'enviado' and coalesce(a.enviado_em, a.criado_em) >= ini and coalesce(a.enviado_em, a.criado_em) < fim
      group by 1
      union all
      select (e.enviado_em at time zone 'America/Sao_Paulo')::date, count(*)
      from public.envios_manuais e
      where e.status = 'enviado' and e.enviado_em >= ini and e.enviado_em < fim
      group by 1
    )
    select jsonb_build_object(
      'inicio', p_inicio,
      'fim', ultimo,
      'dias', (select coalesce(jsonb_agg(jsonb_build_object(
          'dia', d::date,
          'recebidas', coalesce(p.recebidas, 0), 'texto', coalesce(p.texto, 0), 'audio', coalesce(p.audio, 0),
          'foto', coalesce(p.foto, 0), 'pdf', coalesce(p.pdf, 0), 'outro', coalesce(p.outro, 0),
          'respondidas', coalesce(p.respondidas, 0), 'reagidas', coalesce(p.reagidas, 0),
          'avisos', coalesce((select sum(a.n) from avisos a where a.dia = d::date), 0),
          'audios_lidos', coalesce(p.audios_lidos, 0), 'docs_lidos', coalesce(p.docs_lidos, 0), 'audio_seg', coalesce(p.audio_seg, 0),
          'custo_usd', coalesce(p.custo_usd, 0), 'custo_texto', coalesce(p.custo_texto, 0), 'custo_audio', coalesce(p.custo_audio, 0),
          'custo_transcricao', coalesce(p.custo_transcricao, 0), 'custo_docs', coalesce(p.custo_docs, 0), 'custo_leitura', coalesce(p.custo_leitura, 0),
          'sem_custo', coalesce(p.sem_custo, 0)
        ) order by d), '[]'::jsonb)
        from generate_series(p_inicio, ultimo, interval '1 day') d
        left join por_dia p on p.dia = d::date),
      'horas', (select coalesce(jsonb_agg(jsonb_build_object('hora', h, 'recebidas', coalesce(q.n, 0)) order by h), '[]'::jsonb)
        from generate_series(0, 23) h
        left join (select c.hora, count(*) n from c group by c.hora) q on q.hora = h)
    )
  );
end;
$$;

revoke all on function public.admin_interacoes(date, date) from public, anon;
grant execute on function public.admin_interacoes(date, date) to authenticated;
