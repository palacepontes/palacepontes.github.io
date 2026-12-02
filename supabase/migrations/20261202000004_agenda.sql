-- Agenda de compromissos: quem vê os lançamentos vê e escreve na agenda; apaga quem pode editar ou quem criou.
alter table public.docs drop constraint if exists docs_colecao_check;
alter table public.docs add constraint docs_colecao_check
  check (colecao in ('notas','compras','pagamentos','ponto','envios','pedidos','config','historico','conferencias','agenda'));

drop policy if exists docs_agenda_ler on public.docs;
create policy docs_agenda_ler on public.docs for select to authenticated
  using (colecao = 'agenda' and (public.pode('verLanc') or public.pode('ler')));
drop policy if exists docs_agenda_criar on public.docs;
create policy docs_agenda_criar on public.docs for insert to authenticated
  with check (colecao = 'agenda' and public.pode('verLanc') and criado_por = auth.uid());
drop policy if exists docs_agenda_mudar on public.docs;
create policy docs_agenda_mudar on public.docs for update to authenticated
  using (colecao = 'agenda' and public.pode('verLanc')) with check (colecao = 'agenda');
drop policy if exists docs_agenda_apagar on public.docs;
create policy docs_agenda_apagar on public.docs for delete to authenticated
  using (colecao = 'agenda' and (public.pode('editar') or (public.pode('verLanc') and criado_por = auth.uid())));
