-- 08/12/2026: cadastro de fornecedores e clientes com chave Pix (coleção "contatos").
-- Quem envia notas cadastra e vê o cadastro (sem valores); só corrige o que ele mesmo cadastrou.
-- Quem lança/administra vê, corrige e (com "excluir") apaga; o administrativo copia o Pix na conta a pagar.
create policy docs_contatos_ler on public.docs for select to authenticated
  using (colecao = 'contatos' and (public.pode('ler') or public.pode('enviar')));
create policy docs_contatos_criar on public.docs for insert to authenticated
  with check (colecao = 'contatos' and (public.pode('ler') or public.pode('enviar')));
create policy docs_contatos_mudar on public.docs for update to authenticated
  using (colecao = 'contatos' and (public.pode('ler') or (public.pode('enviar') and criado_por = auth.uid())))
  with check (colecao = 'contatos');
