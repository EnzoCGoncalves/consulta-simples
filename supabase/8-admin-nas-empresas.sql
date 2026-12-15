-- Consulta Simples · O administrador trabalha nas empresas clientes com o próprio login (sem senha nova).
-- Rode no Supabase: SQL Editor > New query > cole tudo > Run. Pode rodar de novo sem problema.
-- Sem isto, o administrador até escolhe outra empresa no topo do site, mas o banco não deixa ler nem salvar os
-- resultados dela. As regras de cada empresa não mudam: os usuários dela continuam vendo só o que é dela.

drop policy if exists "Administrador mexe nos resultados de todas as empresas" on public.base_simples;
create policy "Administrador mexe nos resultados de todas as empresas" on public.base_simples
  for all to authenticated
  using ((select public.eh_admin()))
  with check ((select public.eh_admin()));

drop policy if exists "Administrador mexe nos resultados de todas as empresas" on public.base_receita;
create policy "Administrador mexe nos resultados de todas as empresas" on public.base_receita
  for all to authenticated
  using ((select public.eh_admin()))
  with check ((select public.eh_admin()));

drop policy if exists "Administrador mexe nos fornecedores de todas as empresas" on public.fornecedores;
create policy "Administrador mexe nos fornecedores de todas as empresas" on public.fornecedores
  for all to authenticated
  using ((select public.eh_admin()))
  with check ((select public.eh_admin()));

-- O site chama esta função para saber se este arquivo já rodou (e avisar o administrador se não).
create or replace function public.admin_nas_empresas() returns boolean
language sql stable set search_path = ''
as $$ select true $$;
revoke execute on function public.admin_nas_empresas() from public, anon;
grant execute on function public.admin_nas_empresas() to authenticated;

-- Confira: devem aparecer 3 linhas (base_receita, base_simples e fornecedores).
select tablename as tabela, policyname as regra
from pg_policies
where schemaname = 'public' and policyname like 'Administrador mexe%'
order by tablename;
