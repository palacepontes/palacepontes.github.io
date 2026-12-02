-- Enviar o rascunho: a linha some para quem enviou no mesmo instante, e o Postgres recusa um UPDATE comum que esconde a
-- própria linha. Esta função só passa para "novo" um rascunho de hoje da própria pessoa.
create or replace function public.enviar_rascunho(p_id text)
returns boolean language plpgsql security definer set search_path = ''
as $$
declare n int;
begin
  update public.docs set dados = dados || jsonb_build_object('status', 'novo', 'enviadoEm', to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
   where colecao = 'envios' and id = p_id and criado_por = auth.uid()
     and dados ->> 'status' = 'rascunho' and public.hoje(criado_em);
  get diagnostics n = row_count;
  return n = 1;
end;
$$;
revoke execute on function public.enviar_rascunho(text) from public, anon;
grant execute on function public.enviar_rascunho(text) to authenticated;
