-- Aceite dos termos e da política que aguenta contestação (auditoria de 14/12, A14). Antes, versão e hora ficavam só nos metadados do login
-- (raw_user_meta_data -> termos), com a hora do navegador e reescrevíveis pelo próprio cliente; e conta de antes de 14/12 não tinha aceite.
--
--   - perfis.termos_versao e perfis.termos_aceito_em, SEM grant de update: o cliente não reescreve o próprio aceite.
--   - O gatilho do cadastro copia a versão aceita na tela (metadados do signUp) com a hora do BANCO. Sem versão (ex.: simulador do admin),
--     fica nulo e o painel pede o aceite na primeira entrada.
--   - registrar_aceite(versao): quem aceita depois (conta antiga, ou versão nova dos termos). Hora do banco, só a própria conta.
--   - Contas que aceitaram no cadastro antes desta migration: versão dos metadados, hora do cadastro no banco (auth.users.created_at).
-- Só acrescenta; nada é apagado. Compatível com o painel e o servidor no ar (sem o painel novo, ninguém vê a tela de aceite).
alter table public.perfis add column if not exists termos_versao text;
alter table public.perfis add column if not exists termos_aceito_em timestamptz;

create or replace function public.ao_criar_usuario() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare v text := nullif(left(trim(coalesce(new.raw_user_meta_data -> 'termos' ->> 'versao', '')), 40), '');
begin
  insert into public.perfis (id, nome, termos_versao, termos_aceito_em)
    values (new.id, coalesce(new.raw_user_meta_data ->> 'nome', ''), v, case when v is null then null else now() end);
  insert into public.assinaturas (user_id) values (new.id);
  return new;
end $$;
revoke all on function public.ao_criar_usuario() from public, anon, authenticated;

create or replace function public.registrar_aceite(p_versao text) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if auth.uid() is null then raise exception 'sem login' using errcode = '42501'; end if;
  if p_versao is null or length(trim(p_versao)) = 0 or length(p_versao) > 40 then raise exception 'versão inválida' using errcode = '22023'; end if;
  update public.perfis set termos_versao = trim(p_versao), termos_aceito_em = now() where id = auth.uid();
end $$;
revoke all on function public.registrar_aceite(text) from public, anon;
grant execute on function public.registrar_aceite(text) to authenticated;

update public.perfis p
   set termos_versao = left(trim(u.raw_user_meta_data -> 'termos' ->> 'versao'), 40), termos_aceito_em = u.created_at
  from auth.users u
 where u.id = p.id and p.termos_versao is null and nullif(trim(coalesce(u.raw_user_meta_data -> 'termos' ->> 'versao', '')), '') is not null;
