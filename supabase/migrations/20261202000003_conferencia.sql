-- Conferência do material: cada nota de compra nova vira uma "conferência" (só produtos e quantidades, sem valores).
-- Quem recebe o material marca item por item (chegou certo / problema) e confirma; aí ela some para essa pessoa e
-- vai para o administrador aprovar ou recusar. A permissão nova "conferir" vale para todos os papéis.

alter table public.docs drop constraint if exists docs_colecao_check;
alter table public.docs add constraint docs_colecao_check
  check (colecao in ('notas','compras','pagamentos','ponto','envios','pedidos','config','historico','conferencias'));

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
        when 'envio'  then array['enviar','conferir']
        when 'lanca'  then array['enviar','conferir','ler','verLanc','verValores','editar','verPonto']
        when 'gestor' then array['enviar','conferir','ler','verLanc','verValores','editar','verPonto','verRel','excluir']
        when 'admin'  then array['enviar','conferir','ler','verLanc','verValores','editar','verPonto','verRel','excluir','admin']
        else array[]::text[] end)
    end
    from m where auth.uid() is not null and jsonb_typeof(m) = 'object'), false)
$$;

drop policy if exists docs_ler on public.docs;
create policy docs_ler on public.docs for select to authenticated using (
  case colecao
    when 'notas'        then public.pode('verLanc') or public.pode('ler')
    when 'compras'      then public.pode('verLanc') or public.pode('ler')
    when 'pagamentos'   then public.pode('verLanc') or public.pode('ler')
    when 'historico'    then public.pode('verLanc')
    when 'ponto'        then public.pode('verPonto') or public.pode('ler')
    when 'envios'       then public.pode('ler')
                          or (criado_por = auth.uid() and dados ->> 'status' = 'rascunho' and public.hoje(criado_em))
    when 'conferencias' then public.pode('ler') or public.pode('verLanc')
                          or (public.pode('conferir') and dados ->> 'status' = 'aguardando')
    when 'pedidos'      then public.pode('admin') or id = auth.uid()::text
    when 'config'       then (id = 'geral' and (public.pode('verLanc') or public.pode('ler'))) or (id = 'equipe' and public.pode('admin'))
    else false end
);
-- Escrita direta em conferências: só quem lança (políticas de criar/mudar já caem no "else pode('ler') or pode('editar')").

-- Quem confere confirma por aqui: grava só as respostas, valida o formato e manda para o administrador.
create or replace function public.confirmar_conferencia(p_id text, p_respostas jsonb, p_obs text default null)
returns text language plpgsql security definer set search_path = ''
as $$
declare
  v_doc jsonb; v_n int; v_r jsonb; v_out jsonb := '[]'::jsonb; v_prob boolean := false; v_status text; i int;
begin
  if not public.pode('conferir') then raise exception 'Sem permissão' using errcode = '42501'; end if;
  select dados into v_doc from public.docs where colecao = 'conferencias' and id = p_id for update;
  if v_doc is null or v_doc ->> 'status' <> 'aguardando' then raise exception 'Esta nota já foi conferida.' using errcode = '22023'; end if;
  v_n := coalesce(jsonb_array_length(v_doc -> 'itens'), 0);
  if jsonb_typeof(p_respostas) <> 'array' or jsonb_array_length(p_respostas) <> v_n then
    raise exception 'Confira todos os itens.' using errcode = '22023';
  end if;
  for i in 0 .. v_n - 1 loop
    v_r := p_respostas -> i;
    if jsonb_typeof(v_r -> 'ok') <> 'boolean' then raise exception 'Marque todos os itens.' using errcode = '22023'; end if;
    if not (v_r ->> 'ok')::boolean then v_prob := true; end if;
    v_out := v_out || jsonb_build_array(jsonb_build_object(
      'ok', (v_r ->> 'ok')::boolean,
      'recebido', case when jsonb_typeof(v_r -> 'recebido') = 'number' then least(greatest((v_r ->> 'recebido')::numeric, 0), 1000000) end,
      'obs', nullif(left(btrim(coalesce(v_r ->> 'obs', '')), 200), '')));
  end loop;
  v_status := case when v_prob then 'divergencia' else 'conferida' end;
  update public.docs set dados = dados || jsonb_build_object(
      'status', v_status, 'respostas', v_out, 'obsConferencia', nullif(left(btrim(coalesce(p_obs, '')), 300), ''),
      'conferidoPor', auth.uid()::text, 'conferidoEm', to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
   where colecao = 'conferencias' and id = p_id;
  if v_doc ->> 'compraId' is not null then
    update public.docs set dados = dados || jsonb_build_object('conferencia', v_status)
     where colecao = 'compras' and id = v_doc ->> 'compraId';
  end if;
  return v_status;
end;
$$;
revoke execute on function public.confirmar_conferencia(text, jsonb, text) from public, anon;
grant execute on function public.confirmar_conferencia(text, jsonb, text) to authenticated;
