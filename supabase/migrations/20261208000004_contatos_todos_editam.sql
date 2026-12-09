-- 08/12/2026: quem envia notas pode corrigir qualquer cadastro de fornecedor (pedido do dono); apagar continua só com "excluir".
drop policy docs_contatos_mudar on public.docs;
create policy docs_contatos_mudar on public.docs for update to authenticated
  using (colecao = 'contatos' and (public.pode('ler') or public.pode('enviar')))
  with check (colecao = 'contatos');
