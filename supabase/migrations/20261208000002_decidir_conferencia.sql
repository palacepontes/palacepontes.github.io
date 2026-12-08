-- 08/12/2026: aprovar, aprovar sem conferir e recusar gravam a conferência e a compra numa transação só e conferem o
-- estado na hora (antes eram duas gravações soltas no navegador: tela velha aprovava nota que tinha voltado para a
-- conferência, e internet caindo no meio deixava a compra pendente com a conferência recusada).
create or replace function public.decidir_conferencia(p_id text, p_decisao text, p_motivo text default null)
returns void language plpgsql security definer set search_path = ''
as $$
declare v_doc jsonb; v_agora text := to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
begin
  if not public.pode('ler') then raise exception 'Só o administrador decide as notas.' using errcode = '42501'; end if;
  if p_decisao not in ('aprovar', 'aprovar_sem_conferir', 'recusar') then raise exception 'Decisão inválida.' using errcode = '22023'; end if;
  select dados into v_doc from public.docs where colecao = 'conferencias' and id = p_id for update;
  if v_doc is null then raise exception 'Esta nota não existe mais.' using errcode = '22023'; end if;
  if coalesce(v_doc ->> 'aprovacao', 'pendente') <> 'pendente' then
    raise exception 'Esta nota já foi decidida. Atualize a tela.' using errcode = '22023';
  end if;
  if p_decisao = 'aprovar' and v_doc ->> 'status' = 'aguardando' then
    raise exception 'Esta nota voltou para a conferência. Atualize a tela.' using errcode = '22023';
  end if;
  if p_decisao = 'recusar' then
    update public.docs set dados = dados || jsonb_build_object('aprovacao', 'recusada', 'motivo', left(coalesce(trim(p_motivo), ''), 300),
        'aprovadoPor', auth.uid()::text, 'aprovadoEm', v_agora)
     where colecao = 'conferencias' and id = p_id;
    update public.docs set dados = dados || jsonb_build_object('aprovacao', 'recusada', 'motivoRecusa', left(coalesce(trim(p_motivo), ''), 300))
     where colecao = 'compras' and id = v_doc ->> 'compraId';
  else
    update public.docs set dados = dados || jsonb_build_object('aprovacao', 'aprovada', 'aprovadoPor', auth.uid()::text, 'aprovadoEm', v_agora)
        || case when p_decisao = 'aprovar_sem_conferir' then jsonb_build_object('status', 'dispensada') else '{}'::jsonb end
     where colecao = 'conferencias' and id = p_id;
    update public.docs set dados = dados || jsonb_build_object('aprovacao', 'aprovada')
        || case when p_decisao = 'aprovar_sem_conferir' then jsonb_build_object('conferencia', 'dispensada') else '{}'::jsonb end
     where colecao = 'compras' and id = v_doc ->> 'compraId';
  end if;
end;
$$;
revoke all on function public.decidir_conferencia(text, text, text) from public, anon;
grant execute on function public.decidir_conferencia(text, text, text) to authenticated;
