-- Consulta Simples · Matriz e filiais: empresas do sistema unidas num grupo.
-- Rode no Supabase: SQL Editor > New query > cole tudo > Run. Pode rodar de novo sem problema.
--
-- - Na Administração, cada empresa pode ser filial de outra (a matriz). Só um nível: a matriz não é filial de ninguém.
-- - Os usuários da matriz veem e trabalham nas filiais (arquivos, resultados e o total do grupo). O usuário de uma
--   filial continua vendo só a filial dele.
-- - Os resultados da Consulta em lote valem para o grupo: um fornecedor consultado numa empresa do grupo aparece já
--   consultado nas outras. Cada empresa continua gravando os resultados dela.
-- - O administrador já vê tudo (8-admin-nas-empresas.sql e 9-arquivos-na-conta.sql).

-- A matriz de cada filial (vazio = empresa independente ou matriz).
alter table public.empresas add column if not exists matriz_id uuid references public.empresas (id) on delete set null;
alter table public.empresas drop constraint if exists empresas_matriz_outra;
alter table public.empresas add constraint empresas_matriz_outra check (matriz_id is null or matriz_id <> id);
create index if not exists empresas_matriz_idx on public.empresas (matriz_id);

-- Só um nível: a matriz escolhida não pode ser filial, e uma empresa com filiais não pode virar filial.
create or replace function public.conferir_matriz() returns trigger
language plpgsql set search_path = ''
as $$
begin
  if new.matriz_id is not null then
    if exists (select 1 from public.empresas where id = new.matriz_id and matriz_id is not null) then
      raise exception 'A matriz escolhida já é filial de outra empresa.';
    end if;
    if exists (select 1 from public.empresas where matriz_id = new.id) then
      raise exception 'Esta empresa é matriz de outras: ela não pode ser filial.';
    end if;
  end if;
  return new;
end
$$;
drop trigger if exists empresas_um_nivel on public.empresas;
create trigger empresas_um_nivel before insert or update of matriz_id on public.empresas
  for each row execute function public.conferir_matriz();

-- Filiais da empresa de quem está logado, quando ela é matriz e as duas estão ativas.
create or replace function public.minhas_filiais() returns setof uuid
language sql stable security definer set search_path = ''
as $$
  select f.id from public.empresas f
  where f.matriz_id = public.minha_empresa()
    and public.empresa_ativa()
    and f.ativa and (f.ativa_ate is null or f.ativa_ate >= (now() at time zone 'America/Sao_Paulo')::date)
$$;

-- Empresas do grupo de quem está logado: a matriz e as filiais (só a própria, se não houver grupo).
create or replace function public.empresas_do_grupo() returns setof uuid
language sql stable security definer set search_path = ''
as $$
  select g.id from public.empresas g, public.empresas eu
  where eu.id = public.minha_empresa()
    and public.empresa_ativa()
    and coalesce(g.matriz_id, g.id) = coalesce(eu.matriz_id, eu.id)
$$;

-- Empresas do grupo da empresa `e`, para ler os resultados compartilhados. Vazio se quem pergunta não pode usar `e`
-- (só o administrador, a própria empresa ou a matriz dela).
create or replace function public.grupo_de(e uuid) returns setof uuid
language sql stable security definer set search_path = ''
as $$
  select g.id from public.empresas g, public.empresas x
  where x.id = e
    and (public.eh_admin() or (public.empresa_ativa() and (x.id = public.minha_empresa() or x.id in (select public.minhas_filiais()))))
    and coalesce(g.matriz_id, g.id) = coalesce(x.matriz_id, x.id)
$$;

revoke execute on function public.minhas_filiais(), public.empresas_do_grupo(), public.grupo_de(uuid) from public, anon;
grant execute on function public.minhas_filiais(), public.empresas_do_grupo(), public.grupo_de(uuid) to authenticated;

-- A matriz vê as filiais dela (nome, CNPJ) para escolher em qual trabalhar.
drop policy if exists "A matriz ve as filiais" on public.empresas;
create policy "A matriz ve as filiais" on public.empresas
  for select to authenticated
  using (id in (select public.minhas_filiais()));

-- A matriz mexe nos resultados, na lista de fornecedores e nos arquivos das filiais.
drop policy if exists "A matriz mexe nos resultados das filiais" on public.base_simples;
create policy "A matriz mexe nos resultados das filiais" on public.base_simples
  for all to authenticated
  using (empresa_id in (select public.minhas_filiais()))
  with check (empresa_id in (select public.minhas_filiais()));

drop policy if exists "A matriz mexe nos resultados das filiais" on public.base_receita;
create policy "A matriz mexe nos resultados das filiais" on public.base_receita
  for all to authenticated
  using (empresa_id in (select public.minhas_filiais()))
  with check (empresa_id in (select public.minhas_filiais()));

drop policy if exists "A matriz mexe nos fornecedores das filiais" on public.fornecedores;
create policy "A matriz mexe nos fornecedores das filiais" on public.fornecedores
  for all to authenticated
  using (empresa_id in (select public.minhas_filiais()))
  with check (empresa_id in (select public.minhas_filiais()));

drop policy if exists "A matriz mexe nos arquivos das filiais" on storage.objects;
create policy "A matriz mexe nos arquivos das filiais" on storage.objects
  for all to authenticated
  using (bucket_id = 'arquivos' and (storage.foldername(name))[1] in (select f::text from public.minhas_filiais() f))
  with check (bucket_id = 'arquivos' and (storage.foldername(name))[1] in (select f::text from public.minhas_filiais() f));

-- Os resultados da Consulta em lote valem para o grupo: cada empresa lê os das outras do mesmo grupo (só lê).
drop policy if exists "O grupo le os resultados" on public.base_simples;
create policy "O grupo le os resultados" on public.base_simples
  for select to authenticated
  using (empresa_id in (select public.empresas_do_grupo()));

drop policy if exists "O grupo le os resultados" on public.base_receita;
create policy "O grupo le os resultados" on public.base_receita
  for select to authenticated
  using (empresa_id in (select public.empresas_do_grupo()));

-- Confira: deve aparecer coluna = 1 e regras = 7.
select
  (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'empresas' and column_name = 'matriz_id') as coluna,
  (select count(*) from pg_policies where policyname in (
     'A matriz ve as filiais', 'A matriz mexe nos resultados das filiais', 'A matriz mexe nos fornecedores das filiais',
     'A matriz mexe nos arquivos das filiais', 'O grupo le os resultados')) as regras;
