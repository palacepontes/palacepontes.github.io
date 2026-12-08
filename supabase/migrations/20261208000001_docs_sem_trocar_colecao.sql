-- 08/12/2026: um registro nunca muda de coleção nem de código. Sem isto, quem só envia arquivos podia transformar o
-- próprio rascunho em config/setup (a política de UPDATE do resto termina em "else true") e criar um administrador.
create or replace function public.docs_sem_trocar_chave() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.colecao is distinct from old.colecao or new.id is distinct from old.id then
    raise exception 'Registro não pode mudar de coleção.' using errcode = '42501';
  end if;
  return new;
end;
$$;
drop trigger if exists docs_sem_trocar_chave on public.docs;
create trigger docs_sem_trocar_chave before update on public.docs
  for each row execute function public.docs_sem_trocar_chave();
