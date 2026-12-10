-- Consulta Simples · Renovação automática: registro de cada rodada (e trava para não rodarem duas ao mesmo tempo).
-- Rode no Supabase: SQL Editor > New query > cole tudo > Run. Pode rodar de novo sem problema.
-- Sem esta tabela a renovação funciona, mas o painel não mostra quando rodou e quem falha é tentado de novo a cada hora.

create table if not exists public.renovacao (
  id uuid primary key default gen_random_uuid(),
  origem text not null check (origem in ('agendada', 'manual')),
  inicio timestamptz not null default now(),
  fim timestamptz,
  pendentes int not null default 0, -- fornecedores sem resultado valendo, no começo da rodada
  renovados int not null default 0, -- consultados e salvos
  falhas int not null default 0, -- consultados sem resultado (falha ou CNPJ não encontrado)
  adiados int not null default 0, -- já falharam 3 vezes hoje: ficam pendentes
  faltam int not null default 0, -- acabou o tempo da rodada: ficam para a próxima rodada
  falharam text[] not null default '{}', -- CNPJs que falharam nesta rodada
  erro text check (char_length(erro) <= 500)
);
create index if not exists renovacao_inicio on public.renovacao (inicio desc);

alter table public.renovacao enable row level security;
revoke all on public.renovacao from anon, authenticated;
grant select on public.renovacao to authenticated;
grant usage on schema public to service_role;
grant select, insert, update, delete on public.renovacao to service_role;

-- Só o administrador lê (no painel). Quem grava é a função /api/renovar da Vercel, com a chave secreta.
drop policy if exists "Administrador le as renovacoes" on public.renovacao;
create policy "Administrador le as renovacoes" on public.renovacao
  for select to authenticated using ((select public.eh_admin()));

-- Confira: deve aparecer a tabela renovacao com "rls" = true.
select relname as tabela, relrowsecurity as rls
from pg_class
where relnamespace = 'public'::regnamespace and relname = 'renovacao';
