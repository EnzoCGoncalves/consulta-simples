-- Consulta Simples · Fase 3: acesso até uma data e registro de uso de cada empresa.
-- Rode no Supabase: SQL Editor > New query > cole tudo > Run. Pode rodar de novo sem problema.

-- Último dia de acesso da empresa (vazio = sem data para acabar).
alter table public.empresas add column if not exists ativa_ate date;

-- Empresa ativa = não suspensa e, se tiver data, ainda dentro dela (dia de Brasília).
create or replace function public.empresa_ativa() returns boolean
language sql stable security definer set search_path = ''
as $$
  select coalesce(
    (select e.ativa and (e.ativa_ate is null or e.ativa_ate >= (now() at time zone 'America/Sao_Paulo')::date)
     from public.perfis p join public.empresas e on e.id = p.empresa_id where p.id = auth.uid()),
    false)
$$;
revoke execute on function public.empresa_ativa() from public, anon;
grant execute on function public.empresa_ativa() to authenticated;

-- Registro de uso: entradas no sistema, consultas e verificações na Receita.
create table if not exists public.uso (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references public.empresas (id) on delete cascade,
  usuario_id uuid references public.perfis (id) on delete set null,
  criado_em timestamptz not null default now(),
  tipo text not null check (tipo in ('login', 'consulta', 'receita')),
  pagina text not null default '' check (pagina in ('', 'login', 'lote', 'fornecedores')),
  consultados int not null default 0 check (consultados between 0 and 100000),
  reaproveitados int not null default 0 check (reaproveitados between 0 and 100000),
  falhas int not null default 0 check (falhas between 0 and 100000)
);
create index if not exists uso_empresa_data on public.uso (empresa_id, criado_em desc);

alter table public.uso enable row level security;
revoke all on public.uso from anon, authenticated;
grant select, insert on public.uso to authenticated;
grant usage on schema public to service_role;
grant select, insert, delete on public.uso to service_role;

-- Cada usuário só registra o próprio uso, na própria empresa (ativa). Só o administrador lê.
drop policy if exists "Usuario registra o proprio uso" on public.uso;
create policy "Usuario registra o proprio uso" on public.uso
  for insert to authenticated
  with check (empresa_id = (select public.minha_empresa()) and usuario_id = (select auth.uid()) and (select public.empresa_ativa()));

drop policy if exists "Administrador le o uso" on public.uso;
create policy "Administrador le o uso" on public.uso
  for select to authenticated using ((select public.eh_admin()));

-- Resumo para o painel: último uso de cada empresa e totais dos últimos `dias` dias. Só o administrador recebe linhas.
create or replace function public.resumo_uso(dias int default 30)
returns table (empresa_id uuid, ultimo_uso timestamptz, acessos bigint, consultas bigint, consultados bigint, reaproveitados bigint, receita bigint)
language sql stable security definer set search_path = ''
as $$
  select u.empresa_id,
         max(u.criado_em),
         count(*) filter (where u.tipo = 'login' and u.criado_em >= p.desde),
         count(*) filter (where u.tipo = 'consulta' and u.criado_em >= p.desde),
         coalesce(sum(u.consultados) filter (where u.tipo = 'consulta' and u.criado_em >= p.desde), 0),
         coalesce(sum(u.reaproveitados) filter (where u.tipo = 'consulta' and u.criado_em >= p.desde), 0),
         coalesce(sum(u.consultados) filter (where u.tipo = 'receita' and u.criado_em >= p.desde), 0)
  from public.uso u
  cross join (select now() - make_interval(days => greatest(1, least(dias, 366))) as desde) p
  where public.eh_admin()
  group by u.empresa_id
$$;
revoke execute on function public.resumo_uso(int) from public, anon;
grant execute on function public.resumo_uso(int) to authenticated;

-- Confira: deve aparecer a coluna ativa_ate e a tabela uso com "rls" = true.
select 'empresas.ativa_ate' as item, exists (
         select 1 from information_schema.columns
         where table_schema = 'public' and table_name = 'empresas' and column_name = 'ativa_ate') as ok
union all
select 'uso (rls)', relrowsecurity from pg_class where relnamespace = 'public'::regnamespace and relname = 'uso';
