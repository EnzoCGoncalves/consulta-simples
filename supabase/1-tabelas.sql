-- Consulta Simples · Fase 1: empresas, usuários e permissões.
-- Rode uma vez no Supabase: SQL Editor > New query > cole tudo > Run.

create table public.empresas (
  id uuid primary key default gen_random_uuid(),
  nome text not null check (char_length(btrim(nome)) between 2 and 120),
  cnpj text unique check (cnpj ~ '^[0-9A-Z]{12}[0-9]{2}$'),
  ativa boolean not null default true,
  criada_em timestamptz not null default now()
);

create table public.perfis (
  id uuid primary key references auth.users (id) on delete cascade,
  empresa_id uuid not null references public.empresas (id),
  nome text not null check (char_length(btrim(nome)) between 2 and 120),
  email text not null,
  papel text not null default 'usuario' check (papel in ('admin', 'usuario')),
  trocar_senha boolean not null default true,
  criado_em timestamptz not null default now()
);
create index perfis_empresa_id_idx on public.perfis (empresa_id);

alter table public.empresas enable row level security;
alter table public.perfis enable row level security;

-- O site só lê. Criar, editar e remover passa pela função /api/admin da Vercel, que usa a chave secreta.
revoke all on public.empresas, public.perfis from anon, authenticated;
grant select on public.empresas, public.perfis to authenticated;
grant usage on schema public to service_role;
grant select, insert, update, delete on public.empresas, public.perfis to service_role;

create function public.eh_admin() returns boolean
language sql stable security definer set search_path = ''
as $$ select exists (select 1 from public.perfis where id = auth.uid() and papel = 'admin') $$;

create function public.minha_empresa() returns uuid
language sql stable security definer set search_path = ''
as $$ select empresa_id from public.perfis where id = auth.uid() $$;

-- Chamada pelo próprio usuário depois de trocar a senha temporária.
create function public.senha_trocada() returns void
language sql security definer set search_path = ''
as $$ update public.perfis set trocar_senha = false where id = auth.uid() $$;

revoke execute on function public.eh_admin(), public.minha_empresa(), public.senha_trocada() from public, anon;
grant execute on function public.eh_admin(), public.minha_empresa(), public.senha_trocada() to authenticated;

create policy "Cada um ve o proprio perfil; o admin ve todos" on public.perfis
  for select to authenticated
  using (id = (select auth.uid()) or (select public.eh_admin()));

create policy "Cada um ve a propria empresa; o admin ve todas" on public.empresas
  for select to authenticated
  using (id = (select public.minha_empresa()) or (select public.eh_admin()));
