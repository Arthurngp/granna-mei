-- Histórico do aceite dos termos e da política (prova do consentimento: LGPD art. 8º, §2º, o ônus da prova é nosso).
-- Cada aceite vira uma linha que ninguém edita: quem (conta e o e-mail do momento), quando (hora do banco), o quê (versão),
-- de onde (IP e navegador) e como (no cadastro ou na tela de aceite). perfis.termos_versao/termos_aceito_em seguem com o ÚLTIMO aceite.
-- Depois da exclusão da conta a linha fica (user_id vira null, o e-mail fica) por até 5 anos, como admin_auditoria, para defesa em processo.
--   shortcut: sem rotina de expurgo dos 5 anos; o primeiro vence em 12/2031, criar antes disso (limpeza do servidor).
-- IP: o ÚLTIMO endereço público do x-forwarded-for. O navegador só consegue forjar o que vem antes dele (o proxy do Coolify e o Kong
-- acrescentam no fim); a cadeia crua fica junto, para auditoria. O gatilho do cadastro roda no GoTrue, sem cabeçalho de requisição:
-- por isso o painel chama registrar_aceite logo depois de criar a conta. Assinatura da função igual à de antes (painel no ar segue).
-- Idempotente. Auditoria/pedido do Arthur de 2026-12-16.

create table if not exists public.termos_aceites (
  id bigint generated always as identity primary key,
  user_id uuid references auth.users (id) on delete set null,
  email text,
  versao text not null,
  aceito_em timestamptz not null default now(),
  origem text not null check (origem in ('cadastro', 'tela', 'anterior')),
  ip inet,
  encaminhado text,
  navegador text
);
comment on table public.termos_aceites is 'Prova do aceite dos termos e da política: uma linha por aceite, só registrar_aceite grava. Fica até 5 anos depois da exclusão da conta.';
create index if not exists termos_aceites_user on public.termos_aceites (user_id, aceito_em desc);
alter table public.termos_aceites enable row level security;
revoke all on public.termos_aceites from public, anon, authenticated;

create or replace function public.registrar_aceite(p_versao text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  h json;
  cadeia text;
  parte text;
  candidato inet;
  v_ip inet;
  v_email text;
  v_criada timestamptz;
begin
  if auth.uid() is null then raise exception 'sem login' using errcode = '42501'; end if;
  if p_versao is null or length(trim(p_versao)) = 0 or length(p_versao) > 40 then raise exception 'versão inválida' using errcode = '22023'; end if;
  update public.perfis set termos_versao = trim(p_versao), termos_aceito_em = now() where id = auth.uid();
  begin h := nullif(current_setting('request.headers', true), '')::json; exception when others then h := null; end;
  cadeia := left(h ->> 'x-forwarded-for', 300);
  foreach parte in array coalesce(string_to_array(cadeia, ','), array[]::text[]) loop
    begin
      candidato := trim(parte)::inet;
      if not (candidato <<= any (array['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '127.0.0.0/8', '100.64.0.0/10', '169.254.0.0/16',
                                        '::1/128', 'fc00::/7', 'fe80::/10']::inet[])) then
        v_ip := candidato;
      end if;
    exception when others then null; -- pedaço que não é IP: fica só na cadeia crua
    end;
  end loop;
  select u.email, u.created_at into v_email, v_criada from auth.users u where u.id = auth.uid();
  insert into public.termos_aceites (user_id, email, versao, aceito_em, origem, ip, encaminhado, navegador)
  values (auth.uid(), v_email, trim(p_versao), now(), case when v_criada > now() - interval '10 minutes' then 'cadastro' else 'tela' end,
          v_ip, cadeia, left(h ->> 'user-agent', 300));
end $$;
revoke all on function public.registrar_aceite(text) from public, anon;
grant execute on function public.registrar_aceite(text) to authenticated;

-- Quem já aceitou antes desta tabela: entra com a versão e a hora do perfil, sem IP.
insert into public.termos_aceites (user_id, email, versao, aceito_em, origem)
select p.id, u.email, p.termos_versao, p.termos_aceito_em, 'anterior'
  from public.perfis p join auth.users u on u.id = p.id
 where p.termos_versao is not null and p.termos_aceito_em is not null
   and not exists (select 1 from public.termos_aceites t where t.user_id = p.id);
