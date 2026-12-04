-- Permissão "ponto" (04/12/2026): lançar e corrigir cartão de ponto sem ver valores. Vale só para a coleção `ponto`
-- (que tem só horários), para os arquivos ligados a um cartão de ponto e para a lista de funcionários (nome e jornada,
-- sem salário nem nada da config geral). Políticas separadas: somam às que já existem, não mudam as outras permissões.

drop policy if exists docs_ponto_ler on public.docs;
create policy docs_ponto_ler on public.docs for select to authenticated
  using (colecao = 'ponto' and public.pode('ponto'));

drop policy if exists docs_ponto_criar on public.docs;
create policy docs_ponto_criar on public.docs for insert to authenticated
  with check (colecao = 'ponto' and public.pode('ponto'));

drop policy if exists docs_ponto_mudar on public.docs;
create policy docs_ponto_mudar on public.docs for update to authenticated
  using (colecao = 'ponto' and public.pode('ponto'))
  with check (colecao = 'ponto' and public.pode('ponto'));

-- Arquivos: só os que estão ligados a algum cartão de ponto.
drop policy if exists arquivos_ponto_ler on storage.objects;
create policy arquivos_ponto_ler on storage.objects for select to authenticated using (
  bucket_id = 'arquivos' and public.pode('ponto') and exists (
    select 1 from public.docs d
     where d.colecao = 'ponto' and d.dados -> 'arquivos' @> jsonb_build_array(jsonb_build_object('id', name))));

-- Funcionários para o cartão de ponto: só nome e jornada.
create or replace function public.funcionarios_ponto()
returns jsonb language sql stable security definer set search_path = ''
as $$
  select case when public.pode('ponto') or public.pode('verPonto') or public.pode('ler') then coalesce((
    select jsonb_agg(jsonb_build_object('nome', f ->> 'nome', 'jornada', f ->> 'jornada', 'sabado', f ->> 'sabado', 'entrada', f ->> 'entrada'))
      from public.docs d, jsonb_array_elements(coalesce(d.dados -> 'funcionarios', '[]'::jsonb)) f
     where d.colecao = 'config' and d.id = 'geral' and jsonb_typeof(f) = 'object'), '[]'::jsonb)
  else '[]'::jsonb end;
$$;
revoke execute on function public.funcionarios_ponto() from public, anon;
grant execute on function public.funcionarios_ponto() to authenticated;
