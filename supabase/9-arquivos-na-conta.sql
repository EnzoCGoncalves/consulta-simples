-- Consulta Simples · Os arquivos enviados (planilha da Consulta em lote e relatórios de Entradas e Faturamento) ficam
-- guardados na conta da empresa, e não só no navegador: abrem em qualquer computador, até alguém clicar em Limpar.
-- Rode no Supabase: SQL Editor > New query > cole tudo > Run. Pode rodar de novo sem problema.
-- Sem isto, o site continua guardando os arquivos só no navegador de cada computador.

-- Balde (bucket) privado do Supabase Storage. Cada empresa tem uma pasta com o id dela. Até 30 MB por arquivo.
insert into storage.buckets (id, name, public, file_size_limit)
values ('arquivos', 'arquivos', false, 31457280)
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit;

-- Cada empresa (ativa) só mexe na própria pasta.
drop policy if exists "Cada empresa mexe nos proprios arquivos" on storage.objects;
create policy "Cada empresa mexe nos proprios arquivos" on storage.objects
  for all to authenticated
  using (
    bucket_id = 'arquivos'
    and (storage.foldername(name))[1] = (select public.minha_empresa())::text
    and (select public.empresa_ativa())
  )
  with check (
    bucket_id = 'arquivos'
    and (storage.foldername(name))[1] = (select public.minha_empresa())::text
    and (select public.empresa_ativa())
  );

-- O administrador mexe nas pastas de todas as empresas (como em 8-admin-nas-empresas.sql).
drop policy if exists "Administrador mexe nos arquivos de todas as empresas" on storage.objects;
create policy "Administrador mexe nos arquivos de todas as empresas" on storage.objects
  for all to authenticated
  using (bucket_id = 'arquivos' and (select public.eh_admin()))
  with check (bucket_id = 'arquivos' and (select public.eh_admin()));

-- Confira: deve aparecer balde_privado = 1 e regras = 2.
select
  (select count(*) from storage.buckets where id = 'arquivos' and not public) as balde_privado,
  (select count(*) from pg_policies where schemaname = 'storage' and tablename = 'objects'
     and policyname in ('Cada empresa mexe nos proprios arquivos', 'Administrador mexe nos arquivos de todas as empresas')) as regras;
