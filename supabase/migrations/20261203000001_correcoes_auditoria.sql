-- Correções da auditoria de 03/12/2026.
-- 1) Apagar: quem pode "excluir" não apaga config nem histórico; config (fora equipe e setup) só o administrador.
-- 3) Equipe: muda UM membro por vez (função), nunca fica sem administrador (função + gatilho), ninguém grava o doc direto.
-- 4) Salvamentos: mesclar campos no servidor (dados || jsonb) sem desfazer o que outra pessoa gravou.
-- 7) Link do 1º administrador: o uso é consumido de forma atômica antes de criar a conta, com limite de tentativas.
-- 8) Leitura automática: o uso reservado volta quando a leitura falha.

drop policy if exists docs_apagar on public.docs;
create policy docs_apagar on public.docs for delete to authenticated using (
  (colecao not in ('config', 'historico') and public.pode('excluir'))
  or (colecao = 'config' and id not in ('equipe', 'setup') and public.pode('admin'))
  or (colecao = 'envios' and criado_por = auth.uid() and dados ->> 'status' = 'rascunho' and public.hoje(criado_em))
  or (colecao = 'pedidos' and public.pode('admin'))
);

-- config/equipe sai da escrita direta: só pelas funções abaixo.
drop policy if exists docs_criar on public.docs;
create policy docs_criar on public.docs for insert to authenticated with check (
  case colecao
    when 'envios'    then public.pode('ler') or (public.pode('enviar') and dados ->> 'status' in ('rascunho', 'novo'))
    when 'pedidos'   then id = auth.uid()::text
    when 'config'    then public.pode('admin') and id = 'geral'
    when 'historico' then public.pode('admin')
    else public.pode('ler') or public.pode('editar') end
);
drop policy if exists docs_mudar on public.docs;
create policy docs_mudar on public.docs for update to authenticated
using (
  case colecao
    when 'envios'    then public.pode('ler')
                       or (criado_por = auth.uid() and dados ->> 'status' = 'rascunho' and public.hoje(criado_em))
    when 'pedidos'   then public.pode('admin') or id = auth.uid()::text
    when 'config'    then public.pode('admin') and id = 'geral'
    when 'historico' then public.pode('admin')
    else public.pode('ler') or public.pode('editar') end
)
with check (
  case colecao
    when 'envios'  then public.pode('ler') or dados ->> 'status' in ('rascunho', 'novo')
    when 'pedidos' then public.pode('admin') or id = auth.uid()::text
    else true end
);

-- Administrador de verdade, igual ao pode(): a permissão individual vale mais que o papel.
create or replace function public._tem_admin(p jsonb)
returns boolean language sql immutable set search_path = ''
as $$
  select exists (
    select 1 from jsonb_each(case when jsonb_typeof(p -> 'membros') = 'object' then p -> 'membros' else '{}'::jsonb end) e(k, v)
     where jsonb_typeof(v) = 'object' and case
       when jsonb_typeof(v -> 'perms') = 'object' and (v -> 'perms') ? 'admin' then (v -> 'perms' ->> 'admin') in ('1', 'true')
       else v ->> 'papel' = 'admin' end)
$$;
revoke execute on function public._tem_admin(jsonb) from public, anon;

-- Vale para todo mundo, inclusive a chave de serviço: a equipe nunca some nem fica sem administrador.
create or replace function public.docs_equipe_guarda()
returns trigger language plpgsql set search_path = ''
as $$
begin
  if old.colecao = 'config' and old.id = 'equipe' then
    if tg_op = 'DELETE' then raise exception 'A equipe não pode ser apagada.' using errcode = '42501'; end if;
    if public._tem_admin(old.dados) and not public._tem_admin(new.dados) then
      raise exception 'Precisa ficar pelo menos um administrador na equipe.' using errcode = '22023';
    end if;
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;
drop trigger if exists docs_equipe_guarda on public.docs;
create trigger docs_equipe_guarda before update or delete on public.docs for each row execute function public.docs_equipe_guarda();

-- Núcleo: muda um membro (p_membro null = tira da equipe). Só o servidor chama direto.
create or replace function public._equipe_mudar(p_id text, p_membro jsonb)
returns void language plpgsql security definer set search_path = ''
as $$
declare v jsonb; m jsonb; existe boolean;
begin
  if p_id is null or p_id !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    raise exception 'Pessoa inválida.' using errcode = '22023';
  end if;
  if p_membro is not null then
    if jsonb_typeof(p_membro) <> 'object' or coalesce(p_membro ->> 'papel', '') not in ('envio', 'lanca', 'gestor', 'admin') then
      raise exception 'Papel inválido.' using errcode = '22023';
    end if;
    m := jsonb_build_object('nome', left(btrim(coalesce(p_membro ->> 'nome', '')), 80), 'papel', p_membro ->> 'papel',
           'perms', case when jsonb_typeof(p_membro -> 'perms') = 'object' then p_membro -> 'perms' else '{}'::jsonb end)
      || case when jsonb_typeof(p_membro -> 'email') = 'string' then jsonb_build_object('email', left(lower(p_membro ->> 'email'), 200)) else '{}'::jsonb end;
  end if;
  select dados, true into v, existe from public.docs where colecao = 'config' and id = 'equipe' for update;
  v := coalesce(v, '{}'::jsonb);
  v := v || jsonb_build_object('membros', case when m is null
         then coalesce(v -> 'membros', '{}'::jsonb) - p_id
         else coalesce(v -> 'membros', '{}'::jsonb) || jsonb_build_object(p_id, m) end);
  if not public._tem_admin(v) then
    raise exception 'Precisa ficar pelo menos um administrador na equipe.' using errcode = '22023';
  end if;
  if existe then update public.docs set dados = v where colecao = 'config' and id = 'equipe';
  else insert into public.docs (colecao, id, dados) values ('config', 'equipe', v); end if;
end;
$$;
revoke execute on function public._equipe_mudar(text, jsonb) from public, anon, authenticated;
grant execute on function public._equipe_mudar(text, jsonb) to service_role;

-- Para a tela da equipe: só o administrador.
create or replace function public.equipe_mudar(p_id text, p_membro jsonb)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if not public.pode('admin') then raise exception 'Só o administrador faz isso.' using errcode = '42501'; end if;
  perform public._equipe_mudar(p_id, p_membro);
end;
$$;
revoke execute on function public.equipe_mudar(text, jsonb) from public, anon;
grant execute on function public.equipe_mudar(text, jsonb) to authenticated;

-- Conta já existente pelo e-mail (para readmitir quem foi removido).
create or replace function public._conta_por_email(p_email text)
returns uuid language sql stable security definer set search_path = ''
as $$ select id from auth.users where lower(email) = lower(p_email) limit 1 $$;
revoke execute on function public._conta_por_email(text) from public, anon, authenticated;
grant execute on function public._conta_por_email(text) to service_role;

-- Link do 1º administrador: consome um uso de uma vez (com trava da linha). 10 erros seguidos = espera de 15 min.
create or replace function public._consumir_setup(p_hash text)
returns text language plpgsql security definer set search_path = ''
as $$
declare v jsonb; n int;
begin
  select dados into v from public.docs where colecao = 'config' and id = 'setup' for update;
  if v is null or not (v ? 'hash') or coalesce((v ->> 'usos')::int, 1) <= 0 then return 'usado'; end if;
  if (v ->> 'bloqueadoAte') is not null and (v ->> 'bloqueadoAte')::timestamptz > now() then return 'aguarde'; end if;
  if v ->> 'hash' is distinct from p_hash then
    n := coalesce((v ->> 'erros')::int, 0) + 1;
    update public.docs set dados = (dados - 'erros' - 'bloqueadoAte') || case when n >= 10
        then jsonb_build_object('bloqueadoAte', now() + interval '15 minutes') else jsonb_build_object('erros', n) end
     where colecao = 'config' and id = 'setup';
    return 'invalido';
  end if;
  update public.docs set dados = (dados - 'erros' - 'bloqueadoAte') || jsonb_build_object('usos', coalesce((v ->> 'usos')::int, 1) - 1)
   where colecao = 'config' and id = 'setup';
  return 'ok';
end;
$$;
revoke execute on function public._consumir_setup(text) from public, anon, authenticated;
grant execute on function public._consumir_setup(text) to service_role;

-- Devolve o uso quando a conta não pôde ser criada (ex.: e-mail repetido).
create or replace function public._devolver_setup(p_hash text)
returns void language sql security definer set search_path = ''
as $$
  update public.docs set dados = dados || jsonb_build_object('usos', coalesce((dados ->> 'usos')::int, 0) + 1)
   where colecao = 'config' and id = 'setup' and dados ->> 'hash' = p_hash
$$;
revoke execute on function public._devolver_setup(text) from public, anon, authenticated;
grant execute on function public._devolver_setup(text) to service_role;

-- Leitura automática que falhou não conta no teto do dia.
create or replace function public.devolver_leitura()
returns void language sql security definer set search_path = ''
as $$
  update public.leituras_dia set n = greatest(n - 1, 0) where dia = (now() at time zone 'America/Sao_Paulo')::date
$$;
revoke execute on function public.devolver_leitura() from public, anon, authenticated;
grant execute on function public.devolver_leitura() to service_role;

-- Mescla campos no servidor. Roda com as permissões de quem chama (o RLS continua valendo).
-- Devolve a versão nova (atualizado_em) ou nulo quando a linha não existe ou não pode ser mudada.
create or replace function public.docs_mesclar(p_colecao text, p_id text, p_dados jsonb)
returns timestamptz language plpgsql security invoker set search_path = ''
as $$
declare v timestamptz;
begin
  if jsonb_typeof(p_dados) <> 'object' then raise exception 'Dados inválidos.' using errcode = '22023'; end if;
  update public.docs set dados = dados || p_dados where colecao = p_colecao and id = p_id returning atualizado_em into v;
  return v;
end;
$$;
revoke execute on function public.docs_mesclar(text, text, jsonb) from public, anon;
grant execute on function public.docs_mesclar(text, text, jsonb) to authenticated;
