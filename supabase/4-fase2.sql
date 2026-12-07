-- Consulta Simples · Fase 2: resultados salvos e fornecedores de cada empresa, e datas de vencimento.
-- Rode no Supabase: SQL Editor > New query > cole tudo > Run. Pode rodar de novo sem problema.

-- Usuário logado e empresa dele ativa?
create or replace function public.empresa_ativa() returns boolean
language sql stable security definer set search_path = ''
as $$
  select coalesce(
    (select e.ativa from public.perfis p join public.empresas e on e.id = p.empresa_id where p.id = auth.uid()),
    false)
$$;
revoke execute on function public.empresa_ativa() from public, anon;
grant execute on function public.empresa_ativa() to authenticated;

-- Datas (mês-dia) em que os resultados salvos vencem. Uma linha só; muda pela Administração.
create table if not exists public.configuracao (
  id int primary key default 1 check (id = 1),
  vencimentos_simples text[] not null default '{02-01,04-01,10-01}',
  vencimentos_receita text[] not null default '{04-01,10-01}',
  atualizado_em timestamptz not null default now()
);
insert into public.configuracao (id) values (1) on conflict (id) do nothing;

-- Simples e SIMEI (Minha Receita, BrasilAPI ou CNPJá), por CNPJ.
create table if not exists public.base_simples (
  empresa_id uuid not null references public.empresas (id) on delete cascade,
  cnpj text not null check (cnpj ~ '^[0-9A-Z]{12}[0-9]{2}$'),
  fonte text not null check (char_length(fonte) <= 40),
  dados jsonb not null check (octet_length(dados::text) <= 20000),
  consultado_em date not null,
  gravado_em timestamptz not null default now(),
  primary key (empresa_id, cnpj)
);

-- Consulta Optantes da Receita (extensão), pela raiz do CNPJ (8 primeiros caracteres).
create table if not exists public.base_receita (
  empresa_id uuid not null references public.empresas (id) on delete cascade,
  raiz text not null check (raiz ~ '^[0-9A-Z]{8}$'),
  dados jsonb not null check (octet_length(dados::text) <= 20000),
  consultado_em timestamptz not null,
  gravado_em timestamptz not null default now(),
  primary key (empresa_id, raiz)
);

-- Lista de fornecedores salvos de cada empresa.
create table if not exists public.fornecedores (
  empresa_id uuid not null references public.empresas (id) on delete cascade,
  cnpj text not null check (cnpj ~ '^[0-9A-Z]{12}[0-9]{2}$'),
  nome text not null default '' check (char_length(nome) <= 200),
  criado_em timestamptz not null default now(),
  primary key (empresa_id, cnpj)
);

alter table public.configuracao enable row level security;
alter table public.base_simples enable row level security;
alter table public.base_receita enable row level security;
alter table public.fornecedores enable row level security;

revoke all on public.configuracao, public.base_simples, public.base_receita, public.fornecedores from anon, authenticated;
grant select on public.configuracao to authenticated;
grant select, insert, update, delete on public.base_simples, public.base_receita, public.fornecedores to authenticated;
grant usage on schema public to service_role;
grant select, insert, update, delete on public.configuracao, public.base_simples, public.base_receita, public.fornecedores to service_role;

drop policy if exists "Quem esta logado le as datas de vencimento" on public.configuracao;
create policy "Quem esta logado le as datas de vencimento" on public.configuracao
  for select to authenticated using (true);

drop policy if exists "Cada empresa so mexe nos proprios resultados" on public.base_simples;
create policy "Cada empresa so mexe nos proprios resultados" on public.base_simples
  for all to authenticated
  using (empresa_id = (select public.minha_empresa()) and (select public.empresa_ativa()))
  with check (empresa_id = (select public.minha_empresa()) and (select public.empresa_ativa()));

drop policy if exists "Cada empresa so mexe nos proprios resultados" on public.base_receita;
create policy "Cada empresa so mexe nos proprios resultados" on public.base_receita
  for all to authenticated
  using (empresa_id = (select public.minha_empresa()) and (select public.empresa_ativa()))
  with check (empresa_id = (select public.minha_empresa()) and (select public.empresa_ativa()));

drop policy if exists "Cada empresa so mexe nos proprios fornecedores" on public.fornecedores;
create policy "Cada empresa so mexe nos proprios fornecedores" on public.fornecedores
  for all to authenticated
  using (empresa_id = (select public.minha_empresa()) and (select public.empresa_ativa()))
  with check (empresa_id = (select public.minha_empresa()) and (select public.empresa_ativa()));

-- Confira: devem aparecer as 4 tabelas, todas com "rls" = true.
select relname as tabela, relrowsecurity as rls
from pg_class
where relnamespace = 'public'::regnamespace and relname in ('configuracao', 'base_simples', 'base_receita', 'fornecedores')
order by relname;
