-- Caixa Palace e Pontes: banco no Supabase (substitui o banco do Claude).
-- Cada documento do app fica numa linha de `docs` (coleção + id + dados). As permissões valem no servidor:
-- quem "só envia" grava os próprios envios e vê só os rascunhos do dia; depois de enviar, o arquivo some para ela.

create table if not exists public.docs (
  colecao text not null check (colecao in ('notas','compras','pagamentos','ponto','envios','pedidos','config','historico')),
  id text not null check (length(id) between 1 and 200 and id !~ '/'),
  dados jsonb not null default '{}'::jsonb,
  criado_por uuid default auth.uid() references auth.users (id) on delete set null,
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),
  primary key (colecao, id)
);
alter table public.docs enable row level security;
revoke all on public.docs from anon, authenticated;
grant select, insert, update, delete on public.docs to authenticated;

-- Dia de Brasília (o rascunho vale só no dia em que foi criado).
create or replace function public.hoje(p timestamptz)
returns boolean language sql stable set search_path = ''
as $$ select (p at time zone 'America/Sao_Paulo')::date = (now() at time zone 'America/Sao_Paulo')::date $$;

-- Permissão da pessoa logada: igual ao `can()` do app (permissão individual vale mais que a do papel).
create or replace function public.pode(p text)
returns boolean language sql stable security definer set search_path = ''
as $$
  with m as (
    select d.dados -> 'membros' -> (auth.uid()::text) as m
      from public.docs d where d.colecao = 'config' and d.id = 'equipe'
  )
  select coalesce((
    select case
      when jsonb_typeof(m -> 'perms') = 'object' and (m -> 'perms') ? p then (m -> 'perms' ->> p) in ('1', 'true')
      else p = any (case m ->> 'papel'
        when 'envio'  then array['enviar']
        when 'lanca'  then array['enviar','ler','verLanc','verValores','editar','verPonto']
        when 'gestor' then array['enviar','ler','verLanc','verValores','editar','verPonto','verRel','excluir']
        when 'admin'  then array['enviar','ler','verLanc','verValores','editar','verPonto','verRel','excluir','admin']
        else array[]::text[] end)
    end
    from m where auth.uid() is not null and jsonb_typeof(m) = 'object'), false)
$$;
revoke execute on function public.pode(text) from public, anon;
grant execute on function public.pode(text) to authenticated;

-- Quem cria e quando não podem ser trocados pelo navegador.
create or replace function public.docs_carimbo()
returns trigger language plpgsql set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if auth.uid() is not null then new.criado_por := auth.uid(); new.criado_em := now(); end if;
  else
    new.criado_por := old.criado_por; new.criado_em := old.criado_em;
  end if;
  new.atualizado_em := now();
  return new;
end;
$$;
drop trigger if exists docs_carimbo on public.docs;
create trigger docs_carimbo before insert or update on public.docs for each row execute function public.docs_carimbo();

drop policy if exists docs_ler on public.docs;
create policy docs_ler on public.docs for select to authenticated using (
  case colecao
    when 'notas'      then public.pode('verLanc') or public.pode('ler')
    when 'compras'    then public.pode('verLanc') or public.pode('ler')
    when 'pagamentos' then public.pode('verLanc') or public.pode('ler')
    when 'historico'  then public.pode('verLanc')
    when 'ponto'      then public.pode('verPonto') or public.pode('ler')
    when 'envios'     then public.pode('ler')
                        or (criado_por = auth.uid() and dados ->> 'status' = 'rascunho' and public.hoje(criado_em))
    when 'pedidos'    then public.pode('admin') or id = auth.uid()::text
    when 'config'     then (id = 'geral' and (public.pode('verLanc') or public.pode('ler'))) or (id = 'equipe' and public.pode('admin'))
    else false end
);

drop policy if exists docs_criar on public.docs;
create policy docs_criar on public.docs for insert to authenticated with check (
  case colecao
    when 'envios'    then public.pode('ler') or (public.pode('enviar') and dados ->> 'status' in ('rascunho', 'novo'))
    when 'pedidos'   then id = auth.uid()::text
    when 'config'    then public.pode('admin') and id in ('geral', 'equipe')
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
    when 'config'    then public.pode('admin') and id in ('geral', 'equipe')
    when 'historico' then public.pode('admin')
    else public.pode('ler') or public.pode('editar') end
)
with check (
  case colecao
    when 'envios'  then public.pode('ler') or dados ->> 'status' in ('rascunho', 'novo')
    when 'pedidos' then public.pode('admin') or id = auth.uid()::text
    else true end
);

drop policy if exists docs_apagar on public.docs;
create policy docs_apagar on public.docs for delete to authenticated using (
  public.pode('excluir')
  or (colecao = 'envios' and criado_por = auth.uid() and dados ->> 'status' = 'rascunho' and public.hoje(criado_em))
  or (colecao = 'pedidos' and public.pode('admin'))
);

-- Equipe para a tela: o admin recebe todos; os outros recebem só o próprio cadastro.
create or replace function public.equipe_para_mim()
returns jsonb language sql stable security definer set search_path = ''
as $$
  select case when public.pode('admin') then coalesce(d.dados, '{"membros":{}}'::jsonb)
    else jsonb_build_object('membros', coalesce(jsonb_strip_nulls(jsonb_build_object(auth.uid()::text, d.dados -> 'membros' -> (auth.uid()::text))), '{}'::jsonb)) end
  from (select 1) x left join public.docs d on d.colecao = 'config' and d.id = 'equipe'
$$;
revoke execute on function public.equipe_para_mim() from public, anon;
grant execute on function public.equipe_para_mim() to authenticated;

-- Nomes da equipe (para mostrar quem enviou), só para quem lança ou vê lançamentos.
create or replace function public.nomes_equipe()
returns jsonb language sql stable security definer set search_path = ''
as $$
  select case when public.pode('ler') or public.pode('verLanc') then
    coalesce((select jsonb_object_agg(k, v ->> 'nome') from public.docs d, jsonb_each(d.dados -> 'membros') e(k, v)
               where d.colecao = 'config' and d.id = 'equipe'), '{}'::jsonb)
  else '{}'::jsonb end
$$;
revoke execute on function public.nomes_equipe() from public, anon;
grant execute on function public.nomes_equipe() to authenticated;

-- Arquivos (fotos, PDFs, XML): bucket privado, pasta = id de quem enviou.
insert into storage.buckets (id, name, public, file_size_limit)
values ('arquivos', 'arquivos', false, 20971520)
on conflict (id) do update set public = false, file_size_limit = 20971520;

drop policy if exists arquivos_ler on storage.objects;
create policy arquivos_ler on storage.objects for select to authenticated using (
  bucket_id = 'arquivos' and (
    public.pode('ler') or public.pode('verLanc') or public.pode('verPonto')
    or ((storage.foldername(name))[1] = auth.uid()::text and exists (
      select 1 from public.docs d where d.colecao = 'envios' and d.criado_por = auth.uid()
         and d.dados -> 'arquivo' ->> 'id' = name and d.dados ->> 'status' = 'rascunho' and public.hoje(d.criado_em)))
  )
);
drop policy if exists arquivos_enviar on storage.objects;
create policy arquivos_enviar on storage.objects for insert to authenticated with check (
  bucket_id = 'arquivos' and (storage.foldername(name))[1] = auth.uid()::text and (public.pode('enviar') or public.pode('ler'))
);
drop policy if exists arquivos_apagar on storage.objects;
create policy arquivos_apagar on storage.objects for delete to authenticated using (
  bucket_id = 'arquivos' and (
    public.pode('excluir')
    or ((storage.foldername(name))[1] = auth.uid()::text and not exists (
      select 1 from public.docs d where d.colecao = 'envios' and d.dados -> 'arquivo' ->> 'id' = name
         and not (d.criado_por = auth.uid() and d.dados ->> 'status' = 'rascunho' and public.hoje(d.criado_em))))
  )
);

-- Teto diário da leitura automática (só o servidor mexe).
create table if not exists public.leituras_dia (dia date primary key, n int not null default 0);
alter table public.leituras_dia enable row level security;
revoke all on public.leituras_dia from anon, authenticated;

create or replace function public.contar_leitura(p_teto int)
returns boolean language plpgsql security definer set search_path = ''
as $$
declare v int;
begin
  insert into public.leituras_dia (dia, n) values ((now() at time zone 'America/Sao_Paulo')::date, 1)
  on conflict (dia) do update set n = public.leituras_dia.n + 1 returning n into v;
  return v <= p_teto;
end;
$$;
revoke execute on function public.contar_leitura(int) from public, anon, authenticated;
grant execute on function public.contar_leitura(int) to service_role;

-- Notas baixadas automaticamente da Receita (preparado para depois): uma linha por chave de acesso.
create table if not exists public.nfe_recebidas (
  chave text primary key check (chave ~ '^[0-9]{44}$'),
  nsu bigint,
  emitente text,
  cnpj_emitente text,
  valor numeric(14,2),
  emitida_em timestamptz,
  situacao text not null default 'resumo' check (situacao in ('resumo','completa','lancada')),
  xml_path text,
  criado_em timestamptz not null default now()
);
alter table public.nfe_recebidas enable row level security;
revoke all on public.nfe_recebidas from anon, authenticated;
grant select on public.nfe_recebidas to authenticated;
drop policy if exists nfe_ler on public.nfe_recebidas;
create policy nfe_ler on public.nfe_recebidas for select to authenticated using (public.pode('ler'));
