-- Voltar para a conferência (clique errado): quem conferiu volta enquanto o administrador não decidiu;
-- quem lança (ler) volta sempre, e a aprovação/recusa também é desfeita. Quem conferiu passa a ver as notas
-- que ele mesmo conferiu e ainda esperam aprovação (conferência não tem valores).
drop policy if exists docs_conferi_ler on public.docs;
create policy docs_conferi_ler on public.docs for select to authenticated using (
  colecao = 'conferencias' and public.pode('conferir')
  and dados ->> 'conferidoPor' = auth.uid()::text and coalesce(dados ->> 'aprovacao', 'pendente') = 'pendente');

create or replace function public.voltar_conferencia(p_id text)
returns void language plpgsql security definer set search_path = ''
as $$
declare v_doc jsonb;
begin
  select dados into v_doc from public.docs where colecao = 'conferencias' and id = p_id for update;
  if v_doc is null or v_doc ->> 'status' = 'aguardando' then raise exception 'Esta nota já está esperando conferência.' using errcode = '22023'; end if;
  if not (public.pode('ler') or (public.pode('conferir') and v_doc ->> 'conferidoPor' = auth.uid()::text
          and coalesce(v_doc ->> 'aprovacao', 'pendente') = 'pendente')) then
    raise exception 'O administrador já decidiu esta nota. Peça a ele para voltar.' using errcode = '22023';
  end if;
  update public.docs set dados = (dados - 'respostas' - 'obsConferencia' - 'conferidoPor' - 'conferidoEm'
      - 'aprovadoPor' - 'aprovadoEm' - 'motivo') || jsonb_build_object('status', 'aguardando', 'aprovacao', 'pendente')
   where colecao = 'conferencias' and id = p_id;
  if v_doc ->> 'compraId' is not null then
    update public.docs set dados = (dados - 'motivoRecusa') || jsonb_build_object('conferencia', 'aguardando', 'aprovacao', 'pendente')
     where colecao = 'compras' and id = v_doc ->> 'compraId';
  end if;
end;
$$;
revoke all on function public.voltar_conferencia(text) from public, anon;
grant execute on function public.voltar_conferencia(text) to authenticated;
